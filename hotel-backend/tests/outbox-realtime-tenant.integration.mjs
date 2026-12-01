import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JwtService } from '@nestjs/jwt';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  createSerializedAdapterFactory,
  createTransactionFacade,
} from './booking-management-http.integration.mjs';

// Services/Gateway + JWT cryptography + PostgreSQL thật.
// Socket giả để quan sát chính xác recipient; chưa kiểm tra transport Socket.IO.
// Không bootstrap worker hoặc claim queue thật. Luôn rollback fixture.
class RollbackFixture extends Error {}
async function built(file, name) {
  const found = new Set();
  const isWorker = name === 'OutboxWorkerService';
  const aliases = isWorker
    ? [
        file,
        'outbox/outbox.worker.service.js',
        'outbox/outbox-worker.service.js',
      ]
    : [file];
  for (const root of ['dist', 'dist/src']) {
    for (const candidate of aliases) {
      const p = path.resolve(root, candidate);
      try {
        await access(p);
        found.add(p);
      } catch {
        // Tiếp tục dò layout khác.
      }
    }
  }
  if (isWorker && found.size === 0) {
    async function walk(dir) {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
      }
      for (const entry of entries) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(p);
        } else if (entry.isFile() && entry.name.endsWith('.js')) {
          const text = await readFile(p, 'utf8');
          if (/\bclass\s+OutboxWorkerService\b/.test(text)) found.add(p);
        }
      }
    }
    await walk(path.resolve('dist'));
  }
  const paths = [...found];
  assert.equal(
    paths.length,
    1,
    paths.length === 0
      ? `Không tìm thấy ${name} trong dist. Kiểm tra file nguồn và build.`
      : `Có nhiều bản build của ${name}: ${paths.join(', ')}. ` +
          'Kiểm tra worker trùng và dọn dist rồi build lại.',
  );
  const value = (await import(pathToFileURL(paths[0]).href))[name];
  assert.ok(value, `Thiếu export ${name} tại ${paths[0]}`);
  if (isWorker) console.log(`Worker được nạp: ${paths[0]}`);
  return value;
}
class VirtualSocket {
  constructor(id, token) {
    this.id = id;
    this.data = {};
    this.connected = true;
    this.rooms = new Set();
    this.messages = [];
    this.handshake = { auth: { token }, headers: {}, query: {} };
  }
  async join(room) {
    this.rooms.add(room);
  }
  emit(event, payload) {
    this.messages.push({ event, payload });
  }
  disconnect() {
    this.connected = false;
  }
}
const secrets = Object.entries(process.env)
  .filter(([k, v]) => v && /SECRET|PASSWORD|DATABASE_URL/.test(k))
  .map(([, v]) => v);
async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Chỉ dùng DB phát triển/kiểm thử.');
  assert.ok(process.env.DATABASE_URL, 'Thiếu DATABASE_URL');
  const PrismaClient = await built(
    'generated/prisma/client.js',
    'PrismaClient',
  );
  const Prisma = await built('generated/prisma/client.js', 'Prisma');
  const Gateway = await built(
    'realtime/realtime.gateway.js',
    'RealtimeGateway',
  );
  const Worker = await built(
    'outbox/outbox.worker.js',
    'OutboxWorkerService',
  );
  const Notifications = await built(
    'notifications/notifications.service.js',
    'NotificationsService',
  );
  const recipients = await built(
    'notifications/notification-policy.js',
    'operationalRecipientIds',
  );
  const prisma = new PrismaClient({
    adapter: createSerializedAdapterFactory(
      new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const run = randomUUID().replaceAll('-', '').slice(0, 16);
  const secret = `fixture-realtime-${randomUUID()}`;
  secrets.push(secret);
  const jwt = new JwtService({ secret });
  const config = { getOrThrow: () => secret };
  const provinceCode = `np${run}`,
    districtCode = `nd${run}`;
  const userIds = [],
    hotelIds = [],
    partnerIds = [],
    eventIds = [],
    notificationEventIds = [],
    bookingIds = [];
  let passed = 0;
  async function check(name, fn) {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  }
  try {
    try {
      await prisma.$transaction(
        async (tx) => {
          const users = [];
          for (const [i, role] of [
            'ADMIN',
            'CUSTOMER',
            'STAFF',
            'STAFF',
            'STAFF',
            'STAFF',
            'STAFF',
            'STAFF',
            'STAFF',
          ].entries()) {
            const user = await tx.user.create({
              data: {
                email: `rt-${run}-${i}@smarthotel.local`,
                fullName: `RT fixture ${i}`,
                passwordHash: 'fixture-no-login',
                role,
                status: i === 6 ? 'BANNED' : 'ACTIVE',
              },
            });
            users.push(user);
            userIds.push(user.id);
          }
          const [
            admin,
            customer,
            a,
            b,
            stray,
            inactive,
            banned,
            legacyStaff,
            unassigned,
          ] = users;
          await tx.province.create({
            data: { code: provinceCode, name: 'Tỉnh fixture realtime' },
          });
          await tx.district.create({
            data: {
              code: districtCode,
              provinceCode,
              name: 'Quận fixture realtime',
            },
          });
          const hotels = [],
            partners = [],
            bookings = [];
          for (const suffix of ['a', 'b', 'legacy']) {
            let partnerId = null;
            if (suffix !== 'legacy') {
              const partner = await tx.partner.create({
                data: {
                  code: `RT-${run}-${suffix}`,
                  name: `RT Partner ${suffix}`,
                  email: `office-${run}-${suffix}@smarthotel.local`,
                  phone: '0900000000',
                  status: 'APPROVED',
                },
              });
              partners.push(partner);
              partnerIds.push(partner.id);
              partnerId = partner.id;
            }
            const hotel = await tx.hotel.create({
              data: {
                partnerId,
                provinceCode,
                districtCode,
                name: `RT Hotel ${suffix}`,
                slug: `rt-${run}-${suffix}`,
                addressLine: '123 Fixture realtime',
                status: 'ACTIVE',
                checkInTime: new Date('1970-01-01T14:00:00Z'),
                checkOutTime: new Date('1970-01-01T12:00:00Z'),
              },
            });
            hotels.push(hotel);
            hotelIds.push(hotel.id);
            const type = await tx.roomType.create({
              data: {
                hotelId: hotel.id,
                name: 'RT type',
                slug: 'standard',
                basePrice: '650000',
                maxAdults: 2,
                bedType: 'QUEEN',
                isActive: true,
              },
            });
            const room = await tx.room.create({
              data: {
                hotelId: hotel.id,
                roomTypeId: type.id,
                roomNumber: '101',
                status: 'AVAILABLE',
              },
            });
            const booking = await tx.booking.create({
              data: {
                code: `RT-${run}-${suffix}`,
                userId: customer.id,
                hotelId: hotel.id,
                checkIn: new Date('2030-01-01'),
                checkOut: new Date('2030-01-02'),
                guestName: 'Fixture guest',
                guestEmail: `guest-${run}@smarthotel.local`,
                guestPhone: '0900000000',
                nights: 1,
                subtotal: '650000',
                totalAmount: '650000',
                status: 'CONFIRMED',
                details: {
                  create: {
                    roomId: room.id,
                    roomTypeId: type.id,
                    pricePerNight: '650000',
                    subtotal: '650000',
                  },
                },
              },
            });
            bookings.push(booking);
            bookingIds.push(booking.id);
          }
          const [pa, pb] = partners,
            [ha, hb, hl] = hotels,
            [ba, bb, bl] = bookings;
          for (const [user, partner, hotel, active] of [
            [a, pa, ha, true],
            [b, pb, hb, true],
            [stray, pb, ha, true],
            [inactive, pa, ha, false],
            [banned, pa, ha, true],
            [legacyStaff, pa, hl, true],
          ]) {
            await tx.partnerMember.create({
              data: {
                userId: user.id,
                partnerId: partner.id,
                role: 'STAFF',
                isActive: active,
              },
            });
            await tx.hotelStaff.create({
              data: { userId: user.id, hotelId: hotel.id, isActive: true },
            });
          }
          await tx.partnerMember.create({
            data: { userId: unassigned.id, partnerId: pa.id, role: 'OWNER' },
          });
          const payment = await tx.payment.create({
            data: {
              bookingId: ba.id,
              method: 'VNPAY',
              status: 'SUCCESS',
              amount: '650000',
              currency: 'VND',
              idempotencyKey: `rt-${run}-pay`,
            },
          });
          const foreignPayment = await tx.payment.create({
            data: {
              bookingId: bb.id,
              method: 'VNPAY',
              status: 'SUCCESS',
              amount: '650000',
              currency: 'VND',
              idempotencyKey: `rt-${run}-foreign`,
            },
          });
          const hooks = { beforeWrite: null, failNotification: false };
          const base = createTransactionFacade(tx, hooks);
          const facade = new Proxy(base, {
            get(target, key) {
              if (key !== '$transaction') return target[key];
              return (callback) =>
                base.$transaction((client) =>
                  callback(
                    hooks.failNotification
                      ? new Proxy(client, {
                          get(obj, field) {
                            if (field === 'notification')
                              return new Proxy(obj.notification, {
                                get(delegate, operation) {
                                  if (operation === 'createMany')
                                    return async () => {
                                      throw new Error(
                                        'fixture-notification-failure',
                                      );
                                    };
                                  const v = delegate[operation];
                                  return typeof v === 'function'
                                    ? v.bind(delegate)
                                    : v;
                                },
                              });
                            const v = obj[field];
                            return typeof v === 'function' ? v.bind(obj) : v;
                          },
                        })
                      : client,
                  ),
                );
            },
          });
          const gateway = new Gateway(jwt, config, facade);
          const worker = new Worker(facade, gateway);
          const notifications = new Notifications(facade);
          const sockets = new Map();
          gateway.server = {
            in: (room) => ({
              fetchSockets: async () =>
                [...sockets.values()].filter(
                  (s) => s.connected && s.rooms.has(room),
                ),
            }),
          };
          const connect = async (user, token = null) => {
            token ??= await jwt.signAsync(
              { sub: user.id, role: 'ADMIN' },
              { expiresIn: 900 },
            );
            const socket = new VirtualSocket(user.id, token);
            await gateway.handleConnection(socket);
            sockets.set(user.id, socket);
            return socket;
          };
          for (const user of users) await connect(user);
          const clear = () => {
            for (const s of sockets.values()) s.messages = [];
          };
          const targets = (event) =>
            [...sockets.entries()]
              .filter(([, s]) => s.messages.some((m) => m.event === event))
              .map(([id]) => id)
              .sort();
          const expectedA = [customer.id, admin.id, a.id].sort();
          const payloadA = {
            bookingId: ba.id,
            bookingCode: 'FORGED',
            userId: b.id,
            hotelId: hb.id,
            roomIds: ['FORGED'],
          };
          const event = async (type, payload, attempts = 1) => {
            const row = await tx.outboxEvent.create({
              data: {
                aggregateType: type.startsWith('payment.')
                  ? 'Payment'
                  : 'Booking',
                aggregateId:
                  typeof payload.paymentId === 'string'
                    ? payload.paymentId
                    : payload.bookingId,
                eventType: type,
                payload,
                attempts,
                status: 'PENDING',
                availableAt: new Date(Date.now() + 3600000),
              },
            });
            eventIds.push(row.id);
            notificationEventIds.push(row.eventId);
            return row;
          };
          const opRows = async () =>
            tx.notification.findMany({
              where: {
                userId: { in: userIds },
                data: { path: ['channel'], equals: 'OPERATIONS' },
              },
            });
          await check(
            'JWT thật: DB role và socket chỉ join user room, không join management/role',
            async () => {
              assert.equal(sockets.get(a.id).data.user.role, 'STAFF');
              assert.deepEqual(
                [...sockets.get(a.id).rooms],
                [`user:${a.id}`],
              );
              assert.equal(sockets.get(banned.id).connected, false);
            },
          );
          await check(
            'Không token/token không hợp lệ/hết hạn/thiếu exp không kết nối',
            async () => {
              for (const token of [
                '',
                'invalid',
                await jwt.signAsync({ sub: a.id }, { expiresIn: -1 }),
                await jwt.signAsync({ sub: a.id }),
              ]) {
                const socket = new VirtualSocket(randomUUID(), token);
                await gateway.handleConnection(socket);
                assert.equal(socket.connected, false);
                assert.equal(socket.rooms.size, 0);
              }
            },
          );
          await check(
            'Recipients chỉ ADMIN + active member/assignment đúng hotel',
            async () => {
              const adminIds = (
                await tx.user.findMany({
                  where: { role: 'ADMIN', status: 'ACTIVE' },
                  select: { id: true },
                })
              ).map((user) => user.id);
              assert.deepEqual(
                (await recipients(facade, ha.id)).sort(),
                [...adminIds, a.id].sort(),
              );
              assert.deepEqual(
                (await recipients(facade, hb.id)).sort(),
                [...adminIds, b.id].sort(),
              );
              assert.deepEqual(
                (await recipients(facade, hl.id)).sort(),
                adminIds.sort(),
              );
            },
          );
          await check(
            'Domain A/B: không broadcast tenant khác, canonical IDs lấy DB',
            async () => {
              clear();
              await gateway.emitBookingConfirmed(customer.id, payloadA);
              assert.deepEqual(targets('booking:confirmed'), expectedA);
              const p = sockets
                .get(a.id)
                .messages.find(
                  (m) => m.event === 'booking:confirmed',
                ).payload;
              assert.equal(p.hotelId, ha.id);
              assert.equal(p.userId, customer.id);
              assert.equal(p.bookingCode, ba.code);
              assert.notDeepEqual(p.roomIds, ['FORGED']);
              clear();
              await gateway.emitBookingCancelled(customer.id, {
                bookingId: bb.id,
              });
              assert.deepEqual(
                targets('booking:cancelled'),
                [admin.id, customer.id, b.id].sort(),
              );
            },
          );
          await check(
            'Generic role/management/user methods không bypass tenant policy',
            async () => {
              clear();
              await gateway.emitToRole(
                'STAFF',
                'booking:confirmed',
                payloadA,
              );
              assert.deepEqual(targets('booking:confirmed'), [a.id]);
              clear();
              await gateway.emitToManagement('booking:confirmed', {
                hotelId: hb.id,
              });
              assert.deepEqual(targets('booking:confirmed'), []);
              await gateway.emitToUser(b.id, 'booking:confirmed', payloadA);
              assert.deepEqual(targets('booking:confirmed'), []);
            },
          );
          const confirmed = await event('booking.confirmed', payloadA);
          await check(
            'Worker: notification customer/admin/A, không gửi sang B/stray/inactive/banned',
            async () => {
              clear();
              await worker.processOne(confirmed);
              assert.equal(
                (
                  await tx.outboxEvent.findUniqueOrThrow({
                    where: { id: confirmed.id },
                  })
                ).status,
                'PUBLISHED',
              );
              assert.deepEqual(targets('booking:confirmed'), expectedA);
              assert.deepEqual(targets('notification:new'), expectedA);
              assert.deepEqual(
                (await opRows()).map((n) => n.userId).sort(),
                [admin.id, a.id].sort(),
              );
            },
          );
          await check(
            'Replay cùng event và event ID khác cùng nghiệp vụ không tạo thông báo trùng',
            async () => {
              const before = await tx.notification.count({
                where: { userId: { in: userIds } },
              });
              await worker.processOne(confirmed);
              await worker.processOne(
                await event('booking.confirmed', payloadA),
              );
              assert.equal(
                await tx.notification.count({
                  where: { userId: { in: userIds } },
                }),
                before,
              );
            },
          );
          let opA = (await opRows()).find((n) => n.userId === a.id);
          await check(
            'Notification API giữ response/meta/unread và không đọc/mark thông báo người khác',
            async () => {
              const list = await notifications.findMine(a.id, {
                page: 1,
                limit: 20,
              });
              assert.equal(list.meta.total, 1);
              assert.equal(list.data[0].id, opA.id);
              assert.equal(
                (await notifications.unreadCount(a.id)).unreadCount,
                1,
              );
              await assert.rejects(
                () => notifications.markRead(b.id, opA.id),
                (e) => e.getStatus?.() === 404,
              );
            },
          );
          await check(
            'Legacy personal data thiếu channel/SQL NULL/JSON null vẫn đọc được',
            async () => {
              for (const data of [
                { bookingId: ba.id },
                Prisma.DbNull,
                Prisma.JsonNull,
              ]) {
                await tx.notification.create({
                  data: {
                    userId: a.id,
                    type: 'SYSTEM',
                    title: 'Personal',
                    body: 'Legacy',
                    data,
                  },
                });
              }
              assert.equal(
                (await notifications.findMine(a.id, { page: 1, limit: 20 }))
                  .meta.total,
                4,
              );
            },
          );
          for (const [label, revoke, restore] of [
            [
              'assignment',
              () =>
                tx.hotelStaff.update({
                  where: { hotelId_userId: { hotelId: ha.id, userId: a.id } },
                  data: { isActive: false },
                }),
              () =>
                tx.hotelStaff.update({
                  where: { hotelId_userId: { hotelId: ha.id, userId: a.id } },
                  data: { isActive: true },
                }),
            ],
            [
              'membership',
              () =>
                tx.partnerMember.update({
                  where: {
                    partnerId_userId: { partnerId: pa.id, userId: a.id },
                  },
                  data: { isActive: false },
                }),
              () =>
                tx.partnerMember.update({
                  where: {
                    partnerId_userId: { partnerId: pa.id, userId: a.id },
                  },
                  data: { isActive: true },
                }),
            ],
            [
              'Partner',
              () =>
                tx.partner.update({
                  where: { id: pa.id },
                  data: { status: 'SUSPENDED' },
                }),
              () =>
                tx.partner.update({
                  where: { id: pa.id },
                  data: { status: 'APPROVED' },
                }),
            ],
          ]) {
            await check(
              `Thu hồi ${label}: socket mở mất event, ops lịch sử/count/markRead bị chặn`,
              async () => {
                await revoke();
                clear();
                await gateway.emitBookingConfirmed(customer.id, payloadA);
                assert.deepEqual(
                  targets('booking:confirmed'),
                  [admin.id, customer.id].sort(),
                );
                await gateway.emitNotification(a.id, opA);
                assert.ok(
                  !sockets
                    .get(a.id)
                    .messages.some((m) => m.event === 'notification:new'),
                );
                assert.equal(
                  (await notifications.findMine(a.id, { page: 1, limit: 20 }))
                    .meta.total,
                  3,
                );
                await assert.rejects(
                  () => notifications.markRead(a.id, opA.id),
                  (e) => e.getStatus?.() === 404,
                );
                await notifications.markAllRead(a.id);
                assert.equal(
                  (
                    await tx.notification.findUniqueOrThrow({
                      where: { id: opA.id },
                    })
                  ).readAt,
                  null,
                );
                await restore();
              },
            );
          }
          await check(
            'Role đổi/BANNED/token hết hạn: socket cũ bị ngắt trước khi gửi',
            async () => {
              for (const mode of ['role', 'banned', 'expired']) {
                await connect(a);
                clear();
                if (mode === 'role')
                  await tx.user.update({
                    where: { id: a.id },
                    data: { role: 'CUSTOMER' },
                  });
                if (mode === 'banned')
                  await tx.user.update({
                    where: { id: a.id },
                    data: { status: 'BANNED' },
                  });
                if (mode === 'expired')
                  sockets.get(a.id).data.realtimeExpiresAt = 1;
                await gateway.emitToUser(a.id, 'fixture:personal', {
                  ok: true,
                });
                assert.equal(sockets.get(a.id).connected, false);
                assert.deepEqual(targets('fixture:personal'), []);
                await tx.user.update({
                  where: { id: a.id },
                  data: { role: 'STAFF', status: 'ACTIVE' },
                });
              }
              await connect(a);
            },
          );
          await check(
            'ADMIN role đổi mất quyền giám sát và role trong JWT cũ không cấp lại quyền',
            async () => {
              await tx.user.update({
                where: { id: admin.id },
                data: { role: 'CUSTOMER' },
              });
              clear();
              await gateway.emitBookingConfirmed(customer.id, payloadA);
              assert.ok(!targets('booking:confirmed').includes(admin.id));
              assert.equal(
                (
                  await notifications.findMine(admin.id, {
                    page: 1,
                    limit: 20,
                  })
                ).meta.total,
                0,
              );
              await tx.user.update({
                where: { id: admin.id },
                data: { role: 'ADMIN' },
              });
            },
          );
          await check(
            'Notification:new không tin body từ caller và recheck ownership',
            async () => {
              clear();
              await gateway.emitNotification(b.id, opA);
              assert.deepEqual(targets('notification:new'), []);
              await gateway.emitNotification(a.id, {
                id: opA.id,
                body: 'FORGED',
              });
              assert.equal(
                sockets
                  .get(a.id)
                  .messages.find((m) => m.event === 'notification:new')
                  .payload.body,
                opA.body,
              );
            },
          );
          const cashPayment = await tx.payment.create({
            data: {
              bookingId: ba.id,
              method: 'CASH',
              status: 'SUCCESS',
              amount: '650000',
              currency: 'VND',
              idempotencyKey: `rt-${run}-cash`,
            },
          });
          await check(
            'Check-in/check-out và CASH reuse source notification, giữ readAt',
            async () => {
              for (const [type, title] of [
                ['booking.checked_in', 'Check-in thành công'],
                ['booking.checked_out', 'Check-out thành công'],
                ['payment.success', 'Thanh toán thành công'],
              ]) {
                const cash = type === 'payment.success';
                const data = cash
                  ? { paymentId: cashPayment.id }
                  : { bookingId: ba.id };
                const n = await tx.notification.create({
                  data: {
                    userId: customer.id,
                    type: cash ? 'PAYMENT' : 'BOOKING',
                    title,
                    body: 'Source fixture',
                    data,
                    readAt: new Date(),
                  },
                });
                await worker.processOne(
                  await event(type, {
                    bookingId: ba.id,
                    ...(cash
                      ? { paymentId: cashPayment.id, method: 'CASH' }
                      : {}),
                  }),
                );
                assert.equal(
                  await tx.notification.count({
                    where: { userId: customer.id, title },
                  }),
                  1,
                );
                assert.ok(
                  (
                    await tx.notification.findUniqueOrThrow({
                      where: { id: n.id },
                    })
                  ).readAt,
                );
              }
            },
          );
          const vn = await tx.payment.create({
            data: {
              bookingId: ba.id,
              method: 'VNPAY',
              status: 'SUCCESS',
              amount: '650000',
              currency: 'VND',
              idempotencyKey: `rt-${run}-second`,
            },
          });
          await check(
            'VNPay confirmed + payment.success: một PAYMENT notification mỗi recipient',
            async () => {
              await worker.processOne(
                await event('booking.confirmed', {
                  bookingId: ba.id,
                  paymentId: vn.id,
                  paymentMethod: 'VNPAY',
                  paymentStatus: 'SUCCESS',
                }),
              );
              await worker.processOne(
                await event('payment.success', {
                  bookingId: ba.id,
                  paymentId: vn.id,
                  method: 'VNPAY',
                }),
              );
              for (const userId of [admin.id, a.id, customer.id])
                assert.equal(
                  await tx.notification.count({
                    where: {
                      userId,
                      type: 'PAYMENT',
                      data: { path: ['paymentId'], equals: vn.id },
                    },
                  }),
                  1,
                );
            },
          );
          await check(
            'Payload payment thuộc booking khác rollback và reschedule',
            async () => {
              const e = await event('payment.success', {
                bookingId: ba.id,
                paymentId: foreignPayment.id,
              });
              const before = await tx.notification.count({
                where: { userId: { in: userIds } },
              });
              await worker.processOne(e);
              const row = await tx.outboxEvent.findUniqueOrThrow({
                where: { id: e.id },
              });
              assert.equal(row.status, 'PENDING');
              assert.ok(row.lastError);
              assert.equal(
                await tx.notification.count({
                  where: { userId: { in: userIds } },
                }),
                before,
              );
            },
          );
          await check(
            'Lỗi notification rollback publication; maxAttempts đưa event FAILED',
            async () => {
              hooks.failNotification = true;
              try {
                for (const attempts of [1, 5]) {
                  const e = await event(
                    'booking.cancelled',
                    { bookingId: bb.id },
                    attempts,
                  );
                  const before = await tx.notification.count({
                    where: { userId: { in: userIds } },
                  });
                  clear();
                  await worker.processOne(e);
                  const row = await tx.outboxEvent.findUniqueOrThrow({
                    where: { id: e.id },
                  });
                  assert.equal(
                    row.status,
                    attempts === 5 ? 'FAILED' : 'PENDING',
                  );
                  assert.equal(row.lastError, 'fixture-notification-failure');
                  assert.equal(
                    await tx.notification.count({
                      where: { userId: { in: userIds } },
                    }),
                    before,
                  );
                  assert.deepEqual(targets('notification:new'), []);
                }
              } finally {
                hooks.failNotification = false;
              }
            },
          );
          await check(
            'Recheck membership trong transaction worker loại recipient A',
            async () => {
              hooks.beforeWrite = () =>
                tx.partnerMember.update({
                  where: {
                    partnerId_userId: { partnerId: pa.id, userId: a.id },
                  },
                  data: { isActive: false },
                });
              const e = await event('booking.cancelled', {
                bookingId: ba.id,
              });
              await worker.processOne(e);
              assert.equal(
                await tx.notification.count({
                  where: {
                    userId: a.id,
                    data: { path: ['eventId'], equals: e.eventId },
                  },
                }),
                0,
              );
              await tx.partnerMember.update({
                where: {
                  partnerId_userId: { partnerId: pa.id, userId: a.id },
                },
                data: { isActive: true },
              });
            },
          );
          await check(
            'Legacy hotel: customer + ADMIN, không cấp quyền STAFF theo assignment đơn lẻ',
            async () => {
              clear();
              await worker.processOne(
                await event('booking.confirmed', { bookingId: bl.id }),
              );
              assert.deepEqual(
                targets('booking:confirmed'),
                [customer.id, admin.id].sort(),
              );
            },
          );
          throw new RollbackFixture();
        },
        { isolationLevel: 'Serializable', maxWait: 15000, timeout: 300000 },
      );
    } catch (e) {
      if (!(e instanceof RollbackFixture)) throw e;
    }
    await check(
      'Outer rollback: không còn fixture notification/outbox/user/tenant/booking',
      async () => {
        assert.equal(
          await prisma.notification.count({
            where: { userId: { in: userIds } },
          }),
          0,
        );
        // Kiểm tra cả thông báo cho ADMIN đã tồn tại ngoài fixture.
        assert.equal(
          await prisma.notification.count({
            where: {
              OR: notificationEventIds.map((eventId) => ({
                data: { path: ['eventId'], equals: eventId },
              })),
            },
          }),
          0,
        );
        assert.equal(
          await prisma.outboxEvent.count({ where: { id: { in: eventIds } } }),
          0,
        );
        assert.equal(
          await prisma.user.count({ where: { id: { in: userIds } } }),
          0,
        );
        assert.equal(
          await prisma.hotel.count({ where: { id: { in: hotelIds } } }),
          0,
        );
        assert.equal(
          await prisma.partner.count({ where: { id: { in: partnerIds } } }),
          0,
        );
        assert.equal(
          await prisma.booking.count({ where: { id: { in: bookingIds } } }),
          0,
        );
        assert.equal(
          await prisma.province.count({ where: { code: provinceCode } }),
          0,
        );
        assert.equal(
          await prisma.district.count({ where: { code: districtCode } }),
          0,
        );
      },
    );
    console.log(
      `Hoàn tất ${passed} scenario Worker/Gateway/JWT/Notifications/PostgreSQL; fixture đã rollback.`,
    );
    console.log(
      'Socket harness; chưa test transport Socket.IO/HTTP/full AppModule/commit/claim/concurrency nhiều worker.',
    );
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((error) => {
  let message = String(error?.stack ?? error);
  for (const secret of secrets)
    message = message.split(secret).join('[REDACTED]');
  console.error(message);
  process.exitCode = 1;
});