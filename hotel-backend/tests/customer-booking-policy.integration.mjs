import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  createSerializedAdapterFactory,
  createTransactionFacade,
} from './booking-management-http.integration.mjs';
import {
  CommissionService,
} from '../dist/finance/commission.service.js';

// Service + PostgreSQL thật; fixture nằm trong outer transaction rollback.
// Không gọi VNPay, không cần tài khoản seed hoặc VNPay credentials thật.
// SAVEPOINT facade không kiểm chứng commit/Serializable/concurrency thật.
class RollbackFixture extends Error {}
async function built(file, name) {
  const matches = [];
  for (const root of ['dist', 'dist/src']) {
    const candidate = path.resolve(root, file);
    try {
      await access(candidate);
      matches.push(candidate);
    } catch {
      /* khác layout */
    }
  }
  assert.equal(matches.length, 1, `Chạy npm run build trước: ${file}`);
  const value = (await import(pathToFileURL(matches[0]).href))[name];
  assert.ok(value, `Thiếu export ${name}`);
  return value;
}
const secrets = Object.entries(process.env)
  .filter(
    ([name, value]) => value && /SECRET|PASSWORD|DATABASE_URL/.test(name),
  )
  .map(([, value]) => value);
async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Chạy test trên DB phát triển/kiểm thử.');
  }
  assert.ok(process.env.DATABASE_URL, 'Thiếu DATABASE_URL');
  const PrismaClient = await built(
    'generated/prisma/client.js',
    'PrismaClient',
  );
  const AvailabilityService = await built(
    'availability/availability.service.js',
    'AvailabilityService',
  );
  const BookingsService = await built(
    'bookings/bookings.service.js',
    'BookingsService',
  );
  const PaymentsService = await built(
    'payments/payments.service.js',
    'PaymentsService',
  );
  const HotelsService = await built(
    'hotels/hotels.service.js',
    'HotelsService',
  );
  const RoomTypesService = await built(
    'room-types/room-types.service.js',
    'RoomTypesService',
  );
  const prisma = new PrismaClient({
    adapter: createSerializedAdapterFactory(
      new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const run = randomUUID().replaceAll('-', '').slice(0, 16);
  const provinceCode = `cp${run}`,
    districtCode = `cd${run}`;
  const hotelIds = [],
    userIds = [],
    partnerIds = [];
  let passed = 0;
  async function check(name, action) {
    await action();
    passed++;
    console.log(`PASS: ${name}`);
  }
  const values = {
    ROOM_HOLD_TTL_SECONDS: '1800',
    VNPAY_TMN_CODE: 'FIXTURE',
    VNPAY_RETURN_URL: 'https://example.invalid/return',
    VNPAY_PAYMENT_URL: 'https://example.invalid/pay',
    VNPAY_HASH_SECRET: `fixture-${randomUUID()}`,
  };
  secrets.push(values.VNPAY_HASH_SECRET);
  const config = {
    get: (key, fallback) => values[key] ?? fallback,
    getOrThrow: (key) => {
      if (!values[key]) throw new Error(`fixture: thiếu ${key}`);
      return values[key];
    },
  };
  const date = (offset) => {
    const value = new Date();
    value.setUTCDate(value.getUTCDate() + offset);
    return value.toISOString().slice(0, 10);
  };
  try {
    try {
      await prisma.$transaction(
        async (tx) => {
          for (let i = 0; i < 2; i++) {
            const user = await tx.user.create({
              data: {
                email: `cp-${run}-${i}@smarthotel.local`,
                fullName: `Fixture ${i}`,
                passwordHash: 'fixture-no-login',
                role: 'CUSTOMER',
                status: 'ACTIVE',
              },
            });
            userIds.push(user.id);
          }
          const [customer, other] = userIds;
          await tx.province.create({
            data: { code: provinceCode, name: 'Tỉnh fixture booking' },
          });
          await tx.district.create({
            data: {
              code: districtCode,
              provinceCode,
              name: 'Quận fixture booking',
            },
          });
          const types = [],
            rooms = [];
          for (const suffix of ['a', 'b', 'legacy']) {
            let partnerId = null;
            if (suffix !== 'legacy') {
              const partner = await tx.partner.create({
                data: {
                  code: `CP-${run}-${suffix}`,
                  name: `Partner ${suffix}`,
                  email: `cp-${run}-${suffix}@smarthotel.local`,
                  phone: '0900000000',
                  status: 'APPROVED',
                },
              });
              partnerId = partner.id;
              partnerIds.push(partner.id);
            }
            const hotel = await tx.hotel.create({
              data: {
                partnerId,
                provinceCode,
                districtCode,
                name: `Hotel ${run} ${suffix}`,
                slug: `cp-${run}-${suffix}`,
                addressLine: '123 Fixture booking',
                status: 'ACTIVE',
                checkInTime: new Date('1970-01-01T14:00:00Z'),
                checkOutTime: new Date('1970-01-01T12:00:00Z'),
              },
            });
            hotelIds.push(hotel.id);
            const type = await tx.roomType.create({
              data: {
                hotelId: hotel.id,
                name: `Type ${suffix}`,
                slug: 'standard',
                basePrice: '650000',
                maxAdults: 2,
                maxChildren: 1,
                bedType: 'QUEEN',
                isActive: true,
              },
            });
            types.push(type);
            const set = [];
            for (const number of ['101', '102']) {
              set.push(
                await tx.room.create({
                  data: {
                    hotelId: hotel.id,
                    roomTypeId: type.id,
                    roomNumber: number,
                    status: 'AVAILABLE',
                    isActive: true,
                  },
                }),
              );
            }
            rooms.push(set);
          }
          const hooks = { beforeWrite: null, failOutbox: false };
          const base = createTransactionFacade(tx, hooks);
          const facade = new Proxy(base, {
            get(target, key) {
              if (key !== '$transaction') return target[key];
              return (callback) =>
                base.$transaction((client) =>
                  callback(
                    hooks.failOutbox
                      ? new Proxy(client, {
                          get(obj, prop) {
                            if (prop === 'outboxEvent')
                              return {
                                create: async () => {
                                  throw new Error('fixture-outbox-failure');
                                },
                              };
                            const v = obj[prop];
                            return typeof v === 'function' ? v.bind(obj) : v;
                          },
                        })
                      : client,
                  ),
                );
            },
          });
          const availability = new AvailabilityService(facade);
          const bookings = new BookingsService(facade, config);
          const payments = new PaymentsService(
            facade,
            config,
            new CommissionService(),
          );
          // Public methods không dùng access dependency.
          const hotels = new HotelsService(facade, null);
          const roomTypes = new RoomTypesService(facade, null);
          const dto = (index = 0, offset = 20) => ({
            roomTypeId: types[index].id,
            checkIn: date(offset),
            checkOut: date(offset + 2),
            adults: 2,
            children: 0,
            guestName: 'Fixture Guest',
            guestEmail: `guest-${run}@smarthotel.local`,
            guestPhone: '0900000000',
          });
          const query = (index = 0, offset = 20) => ({
            hotelId: hotelIds[index],
            checkIn: date(offset),
            checkOut: date(offset + 2),
            adults: 2,
            children: 0,
          });
          const snapshot = async () =>
            JSON.stringify(
              {
                bookings: await tx.booking.findMany({
                  where: { hotelId: { in: hotelIds } },
                  orderBy: { id: 'asc' },
                }),
                details: await tx.bookingDetail.findMany({
                  where: { hotelId: { in: hotelIds } },
                  orderBy: { id: 'asc' },
                }),
                payments: await tx.payment.findMany({
                  where: { booking: { hotelId: { in: hotelIds } } },
                  orderBy: { id: 'asc' },
                }),
                events: await tx.outboxEvent.findMany({
                  where: {
                    OR: userIds.map((userId) => ({
                      payload: { path: ['userId'], equals: userId },
                    })),
                  },
                  orderBy: { id: 'asc' },
                }),
                interactions: await tx.userInteraction.findMany({
                  where: { userId: { in: userIds } },
                  orderBy: { id: 'asc' },
                }),
              },
              (_, value) =>
                typeof value === 'bigint' ? value.toString() : value,
            );
          async function denied(action, status) {
            const before = await snapshot();
            await assert.rejects(action, (e) =>
              (Array.isArray(status) ? status : [status]).includes(
                e.getStatus?.(),
              ),
            );
            assert.equal(
              await snapshot(),
              before,
              'API bị chặn đã ghi dữ liệu',
            );
          }
          const initial = await bookings.createHold(customer, dto());
          const hold = initial.hold;
          const payDto = { holdToken: hold.holdToken, locale: 'vn' };
          await check(
            'APPROVED: search/hold giữ contract, giá và hotel đúng',
            async () => {
              assert.equal(hold.hotel.id, hotelIds[0]);
              assert.equal(hold.pricing.totalAmount, '1300000');
              assert.equal(hold.rooms.length, 1);
              const result = await availability.search(query());
              assert.equal(result.data[0].availableRoomCount, 1);
              assert.equal(result.data[0].estimatedSubtotal, '1300000.00');
            },
          );
          await check(
            'Hold lặp: giữ nguyên booking/token và không ghi thêm',
            async () => {
              const before = await snapshot();
              const result = await bookings.createHold(customer, dto());
              assert.equal(result.hold.bookingId, hold.bookingId);
              assert.equal(result.hold.holdToken, hold.holdToken);
              assert.equal(await snapshot(), before);
            },
          );
          await check(
            'Khách khác không dùng hold của CUSTOMER để CASH/VNPay (404)',
            async () => {
              await denied(
                () =>
                  bookings.confirmBooking(other, {
                    holdToken: hold.holdToken,
                    paymentMethod: 'CASH',
                  }),
                404,
              );
              await denied(
                () => payments.createVnpayPayment(other, payDto, '127.0.0.1'),
                404,
              );
            },
          );
          for (const status of [
            'PENDING',
            'REJECTED',
            'SUSPENDED',
            'INACTIVE',
          ]) {
            await tx.partner.update({
              where: { id: partnerIds[0] },
              data: { status },
            });
            await check(
              `${status}: public/search/hold/CASH/VNPay đều bị chặn, không ghi`,
              async () => {
                await denied(() => availability.search(query()), 404);
                await denied(
                  () => bookings.createHold(customer, dto(0, 30)),
                  404,
                );
                await denied(
                  () =>
                    bookings.confirmBooking(customer, {
                      holdToken: hold.holdToken,
                      paymentMethod: 'CASH',
                    }),
                  404,
                );
                await denied(
                  () =>
                    payments.createVnpayPayment(
                      customer,
                      payDto,
                      '127.0.0.1',
                    ),
                  404,
                );
                await denied(() => hotels.findOne(`cp-${run}-a`), 404);
                await denied(
                  () => roomTypes.findAllByHotel(hotelIds[0]),
                  404,
                );
                await denied(() => roomTypes.findOne(types[0].id), 404);
                const list = await hotels.findAll({
                  page: 1,
                  limit: 20,
                  provinceCode,
                });
                assert.equal(list.meta.total, 2);
                assert.ok(!list.data.some((h) => h.id === hotelIds[0]));
                const search = await hotels.findAll({
                  page: 1,
                  limit: 20,
                  provinceCode,
                  search: `${run} a`,
                });
                assert.equal(
                  search.meta.total,
                  0,
                  'Search OR đã bỏ qua policy Partner',
                );
                assert.equal(
                  (await availability.search(query(1))).hotel.id,
                  hotelIds[1],
                );
                assert.equal(
                  (await bookings.getHold(customer, hold.holdToken)).hold
                    .bookingId,
                  hold.bookingId,
                );
                assert.equal(
                  (await bookings.findMyBooking(customer, hold.bookingId)).id,
                  hold.bookingId,
                );
              },
            );
          }
          await tx.partner.update({
            where: { id: partnerIds[0] },
            data: { status: 'APPROVED' },
          });
          const actions = [
            ['HOLD', () => bookings.createHold(customer, dto(0, 31))],
            [
              'CASH',
              () =>
                bookings.confirmBooking(customer, {
                  holdToken: hold.holdToken,
                  paymentMethod: 'CASH',
                }),
            ],
            [
              'VNPAY',
              () =>
                payments.createVnpayPayment(customer, payDto, '127.0.0.1'),
            ],
          ];
          for (const [label, revoke] of [
            [
              'Partner',
              () =>
                tx.partner.update({
                  where: { id: partnerIds[0] },
                  data: { status: 'SUSPENDED' },
                }),
            ],
            [
              'Hotel',
              () =>
                tx.hotel.update({
                  where: { id: hotelIds[0] },
                  data: { status: 'INACTIVE' },
                }),
            ],
            [
              'RoomType',
              () =>
                tx.roomType.update({
                  where: { id: types[0].id },
                  data: { isActive: false },
                }),
            ],
          ]) {
            await check(
              `Recheck ${label} trong transaction HOLD/CASH/VNPAY, không ghi`,
              async () => {
                for (const [, action] of actions) {
                  hooks.beforeWrite = revoke;
                  await denied(action, [404, 409]);
                  assert.equal(
                    await tx.booking.count({
                      where: {
                        id: hold.bookingId,
                        status: 'PENDING_PAYMENT',
                      },
                    }),
                    1,
                  );
                  assert.equal(
                    await tx.payment.count({
                      where: { bookingId: hold.bookingId },
                    }),
                    0,
                  );
                }
              },
            );
          }
          await check(
            'Room bị deactivate: CASH/VNPay bị chặn (409), không ghi',
            async () => {
              for (const [, action] of actions.slice(1)) {
                hooks.beforeWrite = () =>
                  tx.room.update({
                    where: { id: hold.rooms[0].room.id },
                    data: { isActive: false },
                  });
                await denied(action, 409);
              }
            },
          );
          await check(
            'VNPay thiếu config rollback, không tạo payment',
            async () => {
              const secret = values.VNPAY_HASH_SECRET;
              delete values.VNPAY_HASH_SECRET;
              const before = await snapshot();
              try {
                await assert.rejects(() =>
                  payments.createVnpayPayment(customer, payDto, '127.0.0.1'),
                );
              } finally {
                values.VNPAY_HASH_SECRET = secret;
              }
              assert.equal(await snapshot(), before);
            },
          );
          let payment;
          await check(
            'VNPay tạo URL đã ký; gọi lại không sinh payment mới',
            async () => {
              const result = await payments.createVnpayPayment(
                customer,
                payDto,
                '127.0.0.1',
              );
              payment = result.payment;
              const url = new URL(result.paymentUrl);
              assert.equal(url.hostname, 'example.invalid');
              assert.equal(url.searchParams.get('vnp_Amount'), '130000000');
              assert.equal(
                url.searchParams.get('vnp_TxnRef'),
                payment.transactionReference,
              );
              assert.equal(
                payments.handleVnpayReturn(
                  Object.fromEntries(url.searchParams),
                ).validSignature,
                true,
              );
              const again = await payments.createVnpayPayment(
                customer,
                payDto,
                '127.0.0.1',
              );
              assert.equal(again.payment.id, payment.id);
              assert.equal(
                await tx.payment.count({
                  where: { bookingId: hold.bookingId },
                }),
                1,
              );
            },
          );
          const sign = (overrides = {}) => {
            const params = {
              vnp_TxnRef: payment.transactionReference,
              vnp_Amount: '130000000',
              vnp_ResponseCode: '00',
              vnp_TransactionStatus: '00',
              vnp_TransactionNo: `FIXTURE-${run}`,
              ...overrides,
            };
            const encoded = payments.sortAndEncodeParameters(params);
            const data = Object.entries(encoded)
              .map(([k, v]) => `${k}=${v}`)
              .join('&');
            return {
              ...params,
              vnp_SecureHash: payments.createSecureHash(data),
            };
          };
          await check(
            'Return URL không cập nhật DB; sai chữ ký/amount IPN không ghi',
            async () => {
              const before = await snapshot();
              assert.equal(payments.handleVnpayReturn(sign()).success, true);
              assert.equal(
                (
                  await payments.handleVnpayIpn({
                    ...sign(),
                    vnp_SecureHash: 'bad',
                  })
                ).RspCode,
                '97',
              );
              assert.equal(
                (await payments.handleVnpayIpn(sign({ vnp_Amount: '1' })))
                  .RspCode,
                '04',
              );
              assert.equal(await snapshot(), before);
            },
          );
          await tx.partner.update({
            where: { id: partnerIds[0] },
            data: { status: 'SUSPENDED' },
          });
          await check(
            'Partner tạm ngưng: IPN đã khởi tạo vẫn xác nhận, lặp không tạo event trùng',
            async () => {
              assert.equal(
                (await payments.handleVnpayIpn(sign())).RspCode,
                '00',
              );
              assert.equal(
                (
                  await tx.booking.findUniqueOrThrow({
                    where: { id: hold.bookingId },
                  })
                ).status,
                'CONFIRMED',
              );
              assert.equal(
                (
                  await tx.payment.findUniqueOrThrow({
                    where: { id: payment.id },
                  })
                ).status,
                'SUCCESS',
              );
              const before = await snapshot();
              assert.equal(
                (await payments.handleVnpayIpn(sign())).RspCode,
                '02',
              );
              assert.equal(await snapshot(), before);
              assert.equal(
                (await payments.findMyPayment(customer, payment.id)).id,
                payment.id,
              );
              await denied(
                () => payments.findMyPayment(other, payment.id),
                404,
              );
            },
          );
          await tx.partner.update({
            where: { id: partnerIds[0] },
            data: { status: 'APPROVED' },
          });
          const cash = (await bookings.createHold(customer, dto(0, 40))).hold;
          await check(
            'CASH lỗi outbox rollback booking/payment/interaction',
            async () => {
              const before = await snapshot();
              hooks.failOutbox = true;
              try {
                await assert.rejects(() =>
                  bookings.confirmBooking(customer, {
                    holdToken: cash.holdToken,
                    paymentMethod: 'CASH',
                  }),
                );
              } finally {
                hooks.failOutbox = false;
              }
              assert.equal(await snapshot(), before);
            },
          );
          await check(
            'CASH thành công: CONFIRMED/PENDING, một event, response cũ',
            async () => {
              const result = await bookings.confirmBooking(customer, {
                holdToken: cash.holdToken,
                paymentMethod: 'CASH',
              });
              assert.equal(result.booking.status, 'CONFIRMED');
              assert.equal(result.payment.status, 'PENDING');
              assert.equal(result.booking.pricing.totalAmount, '1300000');
              assert.equal(result.booking.room.id, cash.rooms[0].room.id);
              assert.equal(
                await tx.outboxEvent.count({
                  where: {
                    aggregateId: cash.bookingId,
                    eventType: 'booking.confirmed',
                  },
                }),
                1,
              );
              await denied(
                () =>
                  bookings.confirmBooking(customer, {
                    holdToken: cash.holdToken,
                    paymentMethod: 'CASH',
                  }),
                404,
              );
            },
          );
          await check(
            'Legacy ACTIVE: public/search/hold/VNPay vẫn hoạt động, không tự gán Partner',
            async () => {
              assert.equal(
                (await hotels.findOne(`cp-${run}-legacy`)).id,
                hotelIds[2],
              );
              assert.equal(
                (await availability.search(query(2))).data[0]
                  .availableRoomCount,
                2,
              );
              const legacy = (await bookings.createHold(customer, dto(2)))
                .hold;
              const result = await payments.createVnpayPayment(
                customer,
                { holdToken: legacy.holdToken, locale: 'vn' },
                '127.0.0.1',
              );
              assert.equal(result.payment.bookingId, legacy.bookingId);
              assert.equal(
                (
                  await tx.hotel.findUniqueOrThrow({
                    where: { id: hotelIds[2] },
                  })
                ).partnerId,
                null,
              );
            },
          );
          await check(
            'Phòng 101 quá hạn CHECKED_IN không còn bán; giữ phòng tự chuyển 102',
            async () => {
              const old = (await bookings.createHold(customer, dto(2, 90))).hold;
              assert.equal(old.rooms[0].room.roomNumber, '101');
              await tx.bookingDetail.updateMany({
                where: { bookingId: old.bookingId },
                data: { checkIn: new Date(date(-5) + 'T00:00:00Z'),
                  checkOut: new Date(date(-3) + 'T00:00:00Z') },
              });
              await tx.booking.update({
                where: { id: old.bookingId },
                data: { status: 'CHECKED_IN', holdToken: null, holdExpiresAt: null,
                  checkedInAt: new Date(date(-5) + 'T07:00:00Z') },
              });
              await tx.room.update({
                where: { id: old.rooms[0].room.id }, data: { status: 'OCCUPIED' },
              });
              assert.equal((await availability.search(query(2, 91))).data[0].availableRoomCount, 1);
              const next = (await bookings.createHold(other, dto(2, 91))).hold;
              assert.equal(next.rooms[0].room.roomNumber, '102');
              assert.equal((await availability.search(query(2, 91))).data.length, 0);
              await denied(() => bookings.createHold(customer, dto(2, 91)), 409);
              await tx.booking.update({ where: { id: old.bookingId },
                data: { status: 'CHECKED_OUT', checkedOutAt: new Date() } });
              await tx.room.update({
                where: { id: old.rooms[0].room.id }, data: { status: 'CLEANING' },
              });
              assert.equal((await availability.search(query(2, 91))).data.length, 0);
              await tx.room.update({
                where: { id: old.rooms[0].room.id }, data: { status: 'AVAILABLE' },
              });
              assert.equal((await availability.search(query(2, 91))).data[0].availableRoomCount, 1);
              assert.ok((await bookings.findMyBookings(customer,{page:1,limit:50,group:'COMPLETED'})).data.some(row => row.id === old.bookingId));
              assert.ok(!(await bookings.findMyBookings(customer,{page:1,limit:50,group:'CURRENT'})).data.some(row => row.id === old.bookingId));
            },
          );
          const expired = (await bookings.createHold(customer, dto(0, 50)))
            .hold;
          await tx.booking.update({
            where: { id: expired.bookingId },
            data: { holdExpiresAt: new Date(Date.now() - 1000) },
          });
          await check(
            'Hold hết hạn: CASH/VNPay bị chặn và không tạo payment',
            async () => {
              await assert.rejects(
                () =>
                  bookings.confirmBooking(customer, {
                    holdToken: expired.holdToken,
                    paymentMethod: 'CASH',
                  }),
                (e) => e.getStatus?.() === 410,
              );
              await denied(
                () =>
                  payments.createVnpayPayment(
                    customer,
                    { holdToken: expired.holdToken, locale: 'vn' },
                    '127.0.0.1',
                  ),
                409,
              );
              assert.equal(
                await tx.payment.count({
                  where: { bookingId: expired.bookingId },
                }),
                0,
              );
            },
          );
          await check(
            'Hold hết hạn không chặn availability/hold mới cùng ngày',
            async () => {
              assert.equal(
                (await availability.search(query(0, 50))).data[0]
                  .availableRoomCount,
                2,
              );
              const again = (await bookings.createHold(customer, dto(0, 50)))
                .hold;
              assert.notEqual(again.bookingId, expired.bookingId);
            },
          );
          const cancel = (await bookings.createHold(customer, dto(0, 60)))
            .hold;
          await tx.partner.update({
            where: { id: partnerIds[0] },
            data: { status: 'SUSPENDED' },
          });
          await check(
            'Partner suspended: khách vẫn xem/list và hủy booking của mình',
            async () => {
              const list = await bookings.findMyBookings(customer, {
                page: 1,
                limit: 100,
              });
              assert.ok(list.data.some((b) => b.id === cancel.bookingId));
              const result = await bookings.cancelBooking(
                customer,
                cancel.bookingId,
                { reason: 'Fixture cancel' },
              );
              assert.equal(result.booking.status, 'CANCELLED');
              await denied(
                () => bookings.findMyBooking(other, cancel.bookingId),
                404,
              );
            },
          );
          const foreignExpired = (
            await bookings.createHold(other, dto(1, 70))
          ).hold;
          await tx.booking.update({
            where: { id: foreignExpired.bookingId },
            data: { holdExpiresAt: new Date(Date.now() - 1000) },
          });
          await check(
            'Đọc lịch sử CUSTOMER không expire hold khách khác/tenant khác',
            async () => {
              await bookings.findMyBookings(customer, {
                page: 1,
                limit: 100,
              });
              assert.equal(
                (
                  await tx.booking.findUniqueOrThrow({
                    where: { id: foreignExpired.bookingId },
                  })
                ).status,
                'PENDING_PAYMENT',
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
      'Outer rollback: không còn fixture/booking/payment/interaction/outbox',
      async () => {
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
          await prisma.booking.count({
            where: { hotelId: { in: hotelIds } },
          }),
          0,
        );
        assert.equal(
          await prisma.userInteraction.count({
            where: { userId: { in: userIds } },
          }),
          0,
        );
        assert.equal(
          await prisma.outboxEvent.count({
            where: {
              OR: userIds.map((userId) => ({
                payload: { path: ['userId'], equals: userId },
              })),
            },
          }),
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
      `Hoàn tất ${passed} scenario Service/PostgreSQL; fixture đã rollback.`,
    );
    console.log(
      'Chưa test HTTP/JWT/DTO, full AppModule, commit, worker hoặc concurrency thật.',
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