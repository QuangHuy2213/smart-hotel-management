import 'reflect-metadata';
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import bcrypt from 'bcryptjs';
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  createSerializedAdapterFactory,
  createTransactionFacade,
} from './booking-management-http.integration.mjs';

// Nest app kiểm thử imports RoomsModule và RoomTypesModule thật.
// Override PrismaService bằng facade outer transaction; các write dùng SAVEPOINT.
// Luôn rollback fixture. Chưa kiểm tra toàn bộ AppModule/commit/worker/concurrency.
class RollbackFixture extends Error {}
const secrets = new Set(
  Object.entries(process.env)
    .filter(
      ([name, value]) =>
        value && /PASSWORD|SECRET|DATABASE_URL|DIRECT_URL/.test(name),
    )
    .map(([, value]) => value),
);
async function built(file, name) {
  const matches = [];
  for (const root of ['dist', 'dist/src']) {
    const candidate = path.resolve(root, file);
    try {
      await access(candidate);
      matches.push(candidate);
    } catch {
      /* layout khác */
    }
  }
  assert.equal(
    matches.length,
    1,
    `Cần đúng một bản build ${file}; chạy npm run build.`,
  );
  const value = (await import(pathToFileURL(matches[0]).href))[name];
  assert.ok(value, `Thiếu export ${name} trong ${file}`);
  return value;
}
async function main() {
  if (process.env.NODE_ENV === 'production')
    throw new Error('Chỉ chạy trên DB phát triển/kiểm thử.');
  if (!process.env.DATABASE_URL || !process.env.JWT_ACCESS_SECRET)
    throw new Error('Thiếu DATABASE_URL/JWT_ACCESS_SECRET.');
  const PrismaClient = await built(
    'generated/prisma/client.js',
    'PrismaClient',
  );
  const PrismaService = await built(
    'prisma/prisma.service.js',
    'PrismaService',
  );
  const RoomTypesModule = await built(
    'room-types/room-types.module.js',
    'RoomTypesModule',
  );
  const RoomsModule = await built('rooms/rooms.module.js', 'RoomsModule');
  const prisma = new PrismaClient({
    adapter: createSerializedAdapterFactory(
      new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const run = randomUUID().replaceAll('-', '').slice(0, 16),
    provinceCode = `rp${run}`,
    districtCode = `rd${run}`;
  const password = `Fixture-${randomUUID()}`;
  secrets.add(password);
  const passwordHash = await bcrypt.hash(password, 12);
  secrets.add(passwordHash);
  const userIds = [],
    hotelIds = [],
    partnerIds = [],
    bookingIds = [];
  let passed = 0;
  const check = async (name, action) => {
    await action();
    passed++;
    console.log(`PASS: ${name}`);
  };
  try {
    try {
      await prisma.$transaction(
        async (tx) => {
          const users = [],
            labels = [
              'ADMIN',
              'CUSTOMER',
              'OWNER A',
              'MANAGER A',
              'STAFF A',
              'OWNER B',
            ];
          for (const [i, role] of [
            'ADMIN',
            'CUSTOMER',
            'STAFF',
            'STAFF',
            'STAFF',
            'STAFF',
          ].entries()) {
            const user = await tx.user.create({
              data: {
                email: `inventory-${run}-${i}@smarthotel.local`,
                fullName: labels[i],
                passwordHash,
                role,
                status: 'ACTIVE',
              },
            });
            users.push(user);
            userIds.push(user.id);
          }
          const [admin, customer, owner, manager, worker, other] = users;
          await tx.province.create({
            data: { code: provinceCode, name: 'Tỉnh fixture inventory' },
          });
          await tx.district.create({
            data: {
              code: districtCode,
              provinceCode,
              name: 'Quận fixture inventory',
            },
          });
          const amenity = await tx.amenity.create({
            data: {
              code: `RI-${run}`,
              name: 'Tiện nghi fixture',
              category: 'ROOM',
            },
          });
          const partners = [],
            hotels = [];
          for (const suffix of ['A', 'B']) {
            const partner = await tx.partner.create({
              data: {
                code: `RI-${run}-${suffix}`,
                name: `Partner ${suffix}`,
                email: `ri-office-${run}-${suffix}@smarthotel.local`,
                phone: '0900000000',
                status: 'APPROVED',
                approvedById: admin.id,
                approvedAt: new Date(),
              },
            });
            partners.push(partner);
            partnerIds.push(partner.id);
            const hotel = await tx.hotel.create({
              data: {
                partnerId: partner.id,
                provinceCode,
                districtCode,
                name: `Hotel ${run} ${suffix}`,
                slug: `ri-${run}-${suffix.toLowerCase()}`,
                addressLine: '123 Fixture inventory',
                checkInTime: new Date('1970-01-01T14:00:00Z'),
                checkOutTime: new Date('1970-01-01T12:00:00Z'),
                status: 'ACTIVE',
              },
            });
            hotels.push(hotel);
            hotelIds.push(hotel.id);
          }
          const [pa, pb] = partners,
            [ha, hb] = hotels;
          for (const [userId, partnerId, role, hotelId] of [
            [owner.id, pa.id, 'OWNER', ha.id],
            [manager.id, pa.id, 'MANAGER', ha.id],
            [worker.id, pa.id, 'STAFF', ha.id],
            [other.id, pb.id, 'OWNER', hb.id],
          ]) {
            await tx.partnerMember.create({
              data: { userId, partnerId, role },
            });
            await tx.hotelStaff.create({ data: { userId, hotelId } });
          }
          const hooks = { beforeWrite: null, failAudit: false };
          const baseFacade = createTransactionFacade(tx, hooks);
          const facade = new Proxy(baseFacade, {
            get(target, key) {
              if (key !== '$transaction') return target[key];
              return (callback) =>
                baseFacade.$transaction((client) =>
                  callback(
                    hooks.failAudit
                      ? new Proxy(client, {
                          get(base, prop) {
                            if (prop === 'auditLog')
                              return {
                                create: async () => {
                                  throw new Error('fixture-audit-failure');
                                },
                              };
                            const value = base[prop];
                            return typeof value === 'function'
                              ? value.bind(base)
                              : value;
                          },
                        })
                      : client,
                  ),
                );
            },
          });
          const module = await Test.createTestingModule({
            imports: [
              ConfigModule.forRoot({ isGlobal: true }),
              RoomTypesModule,
              RoomsModule,
            ],
          })
            .overrideProvider(PrismaService)
            .useValue(facade)
            .compile();
          const app = module.createNestApplication({ logger: false });
          try {
            app.setGlobalPrefix('api');
            app.useGlobalPipes(
              new ValidationPipe({
                whitelist: true,
                forbidNonWhitelisted: true,
                transform: true,
              }),
            );
            await app.listen(0, '127.0.0.1');
            const base = `${await app.getUrl()}/api`;
            async function request(method, route, token, body, expected) {
              const response = await fetch(`${base}${route}`, {
                method,
                headers: {
                  ...(token ? { Authorization: `Bearer ${token}` } : {}),
                  ...(body !== undefined
                    ? { 'Content-Type': 'application/json' }
                    : {}),
                },
                ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
              });
              const value = await response.json();
              assert.equal(
                response.status,
                expected,
                `${method} ${route}: expected ${expected}, got ${response.status}`,
              );
              return value;
            }
            for (const [i, user] of users.entries())
              await check(`${labels[i]} login thật`, async () => {
                const result = await request(
                  'POST',
                  '/auth/login',
                  null,
                  { email: user.email, password },
                  200,
                );
                assert.equal(typeof result.accessToken, 'string');
                user.token = result.accessToken;
                secrets.add(user.token);
              });
            const typeBody = (suffix, hotelId = ha.id) => ({
              hotelId,
              name: `Room type ${run} ${suffix}`,
              basePrice: 650000,
              maxAdults: 2,
              maxChildren: 1,
              bedType: 'QUEEN',
              bedCount: 1,
              areaSqm: 25,
              isActive: true,
            });
            let ta, tb, ra, rb;
            await check(
              'OWNER A/B tạo hạng phòng trong hotel riêng',
              async () => {
                ta = (
                  await request(
                    'POST',
                    '/room-types',
                    owner.token,
                    typeBody('A'),
                    201,
                  )
                ).roomType;
                tb = (
                  await request(
                    'POST',
                    '/room-types',
                    other.token,
                    typeBody('B', hb.id),
                    201,
                  )
                ).roomType;
                assert.equal(ta.hotelId, ha.id);
                assert.equal(tb.hotelId, hb.id);
              },
            );
            const roomBody = (
              number,
              hotelId = ha.id,
              roomTypeId = ta.id,
            ) => ({
              hotelId,
              roomTypeId,
              roomNumber: number,
              floor: 1,
              status: 'AVAILABLE',
              isActive: true,
            });
            await check('OWNER A/B tạo phòng vật lý riêng', async () => {
              ra = (
                await request(
                  'POST',
                  '/rooms',
                  owner.token,
                  roomBody('101'),
                  201,
                )
              ).room;
              rb = (
                await request(
                  'POST',
                  '/rooms',
                  other.token,
                  roomBody('101', hb.id, tb.id),
                  201,
                )
              ).room;
              assert.equal(ra.hotelId, ha.id);
              assert.equal(rb.hotelId, hb.id);
            });
            const snapshot = async () =>
              JSON.stringify({
                types: await tx.roomType.findMany({
                  where: { hotelId: { in: hotelIds } },
                  orderBy: { id: 'asc' },
                }),
                rooms: await tx.room.findMany({
                  where: { hotelId: { in: hotelIds } },
                  orderBy: { id: 'asc' },
                }),
                images: await tx.roomTypeImage.findMany({
                  where: { roomType: { is: { hotelId: { in: hotelIds } } } },
                  orderBy: { id: 'asc' },
                }),
                amenities: await tx.roomTypeAmenity.findMany({
                  where: { roomType: { is: { hotelId: { in: hotelIds } } } },
                  orderBy: [{ roomTypeId: 'asc' }, { amenityId: 'asc' }],
                }),
                auditCount: await tx.auditLog.count({
                  where: { actorId: { in: userIds } },
                }),
              });
            const noWrite = async (method, route, token, body, expected) => {
              const before = await snapshot();
              await request(method, route, token, body, expected);
              assert.equal(await snapshot(), before);
            };
            const operations = [
              [
                'type create',
                'POST',
                '/room-types',
                () => typeBody('Denied'),
                true,
              ],
              [
                'type update',
                'PATCH',
                `/room-types/${ta.id}`,
                () => ({ basePrice: 700000 }),
                true,
              ],
              [
                'type delete',
                'DELETE',
                `/room-types/${ta.id}`,
                () => undefined,
                true,
              ],
              ['room create', 'POST', '/rooms', () => roomBody('102'), true],
              [
                'room update',
                'PATCH',
                `/rooms/${ra.id}`,
                () => ({ floor: 2 }),
                true,
              ],
              [
                'room status',
                'PATCH',
                `/rooms/${ra.id}/status`,
                () => ({ status: 'CLEANING' }),
                false,
              ],
              [
                'room delete',
                'DELETE',
                `/rooms/${ra.id}`,
                () => undefined,
                true,
              ],
            ];
            for (const [label, token, status] of [
              ['no JWT', null, 401],
              ['ADMIN', admin.token, 403],
              ['CUSTOMER', customer.token, 403],
            ])
              await check(`${label} không ghi qua cả 7 API`, async () => {
                for (const [, method, route, body] of operations)
                  await noWrite(method, route, token, body(), status);
              });
            await check(
              'Tenant B không ghi inventory A qua cả 7 API',
              async () => {
                for (const [, method, route, body] of operations)
                  await noWrite(method, route, other.token, body(), 404);
              },
            );
            await check(
              'STAFF member thực hiện đủ 7 API inventory, có audit',
              async () => {
                const before = await snapshot();
                await tx.$executeRawUnsafe('SAVEPOINT staff_inventory_full');
                try {
                  for (const index of [0, 1, 3, 4, 5, 6, 2]) {
                    const [, method, route, body] = operations[index];
                    await request(
                      method,
                      route,
                      worker.token,
                      body(),
                      method === 'POST' ? 201 : 200,
                    );
                  }
                  assert.equal(
                    await tx.auditLog.count({
                      where: { actorId: worker.id },
                    }),
                    7,
                  );
                } finally {
                  await tx.$executeRawUnsafe(
                    'ROLLBACK TO SAVEPOINT staff_inventory_full',
                  );
                  await tx.$executeRawUnsafe(
                    'RELEASE SAVEPOINT staff_inventory_full',
                  );
                }
                assert.equal(await snapshot(), before);
              },
            );
            await check(
              'RoomTypes management list/detail giữ scope; ADMIN đọc cả B',
              async () => {
                const result = await request(
                  'GET',
                  `/room-types/management/hotel/${ha.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(result.data[0].id, ta.id);
                await request(
                  'GET',
                  `/room-types/management/${tb.id}`,
                  owner.token,
                  undefined,
                  404,
                );
                await request(
                  'GET',
                  `/room-types/management/${tb.id}`,
                  admin.token,
                  undefined,
                  200,
                );
                await request(
                  'GET',
                  `/room-types/admin/hotel/${ha.id}`,
                  owner.token,
                  undefined,
                  403,
                );
                await request(
                  'GET',
                  `/room-types/admin/hotel/${hb.id}`,
                  admin.token,
                  undefined,
                  200,
                );
              },
            );
            await check(
              'Rooms list/detail/count giữ hotel scope và contract cũ',
              async () => {
                const result = await request(
                  'GET',
                  `/rooms/hotel/${ha.id}?page=1&limit=20`,
                  worker.token,
                  undefined,
                  200,
                );
                assert.equal(result.meta.total, 1);
                assert.equal(result.data[0].id, ra.id);
                assert.equal(result.data[0].bookingCount, 0);
                assert.equal(result.data[0]._count.bookings, 0);
                await request(
                  'GET',
                  `/rooms/hotel/${hb.id}`,
                  owner.token,
                  undefined,
                  404,
                );
                await request(
                  'GET',
                  `/rooms/${rb.id}`,
                  owner.token,
                  undefined,
                  404,
                );
                await request(
                  'GET',
                  `/rooms/${rb.id}`,
                  admin.token,
                  undefined,
                  200,
                );
                await request(
                  'GET',
                  `/rooms/${ra.id}`,
                  customer.token,
                  undefined,
                  403,
                );
              },
            );
            await check(
              'Không JWT/CUSTOMER không đọc quản lý; public room-types vẫn hoạt động',
              async () => {
                await request(
                  'GET',
                  `/room-types/management/hotel/${ha.id}`,
                  null,
                  undefined,
                  401,
                );
                await request(
                  'GET',
                  `/room-types/management/hotel/${ha.id}`,
                  customer.token,
                  undefined,
                  403,
                );
                const pub = await request(
                  'GET',
                  `/room-types/hotel/${ha.id}`,
                  null,
                  undefined,
                  200,
                );
                assert.equal(pub.data[0].roomCount, 1);
                await request(
                  'GET',
                  `/room-types/${ta.id}`,
                  null,
                  undefined,
                  200,
                );
              },
            );
            await check(
              'Room number trùng/cross-hotel roomType bị chặn',
              async () => {
                await noWrite(
                  'POST',
                  '/rooms',
                  owner.token,
                  roomBody('101'),
                  409,
                );
                await noWrite(
                  'POST',
                  '/rooms',
                  owner.token,
                  roomBody('102', ha.id, tb.id),
                  404,
                );
              },
            );
            await check(
              'DTO không đổi hotel/tenant, không nhận null/empty/blank',
              async () => {
                await noWrite(
                  'PATCH',
                  `/room-types/${ta.id}`,
                  owner.token,
                  { hotelId: hb.id },
                  400,
                );
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}`,
                  owner.token,
                  { hotelId: hb.id },
                  400,
                );
                await noWrite(
                  'PATCH',
                  `/room-types/${ta.id}`,
                  owner.token,
                  { name: ' ' },
                  400,
                );
                await noWrite(
                  'PATCH',
                  `/room-types/${ta.id}`,
                  owner.token,
                  { images: null },
                  400,
                );
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}`,
                  owner.token,
                  {},
                  400,
                );
              },
            );
            await check(
              'Mọi STAFF có assignment sửa inventory và đổi trạng thái',
              async () => {
                const type = await request(
                  'PATCH',
                  `/room-types/${ta.id}`,
                  worker.token,
                  {
                    basePrice: 700000,
                    images: [
                      { url: 'https://example.com/type.jpg', sortOrder: 1 },
                    ],
                    amenityIds: [amenity.id],
                  },
                  200,
                );
                assert.equal(Number(type.roomType.basePrice), 700000);
                assert.equal(type.roomType.amenities[0].id, amenity.id);
                await request(
                  'PATCH',
                  `/rooms/${ra.id}`,
                  worker.token,
                  { floor: 2 },
                  200,
                );
                await request(
                  'PATCH',
                  `/rooms/${ra.id}/status`,
                  worker.token,
                  { status: 'CLEANING' },
                  200,
                );
              },
            );
            await check('Status lặp lại không ghi audit trùng', async () => {
              const before = await snapshot();
              await request(
                'PATCH',
                `/rooms/${ra.id}/status`,
                worker.token,
                { status: 'CLEANING' },
                200,
              );
              assert.equal(await snapshot(), before);
            });
            const changes = {
              assignment: (client) =>
                client.hotelStaff.update({
                  where: {
                    hotelId_userId: { hotelId: ha.id, userId: owner.id },
                  },
                  data: { isActive: false },
                }),
              membership: (client) =>
                client.partnerMember.update({
                  where: {
                    partnerId_userId: { partnerId: pa.id, userId: owner.id },
                  },
                  data: { isActive: false },
                }),
              partner: (client) =>
                client.partner.update({
                  where: { id: pa.id },
                  data: { status: 'SUSPENDED' },
                }),
              user: (client) =>
                client.user.update({
                  where: { id: owner.id },
                  data: { status: 'BANNED' },
                }),
            };
            for (const [name, change] of Object.entries(changes))
              await check(
                `Recheck ${name} trong transaction cho cả 7 write, không ghi`,
                async () => {
                  for (const [, method, route, body] of operations) {
                    hooks.beforeWrite = change;
                    await noWrite(method, route, owner.token, body(), 403);
                    assert.equal(hooks.beforeWrite, null);
                  }
                },
              );
            await check(
              'Đổi legacy membership OWNER sang STAFF không mất quyền profile',
              async () => {
                await tx.$executeRawUnsafe(
                  'SAVEPOINT staff_inventory_legacy',
                );
                try {
                  hooks.beforeWrite = (client) =>
                    client.partnerMember.update({
                      where: {
                        partnerId_userId: {
                          partnerId: pa.id,
                          userId: owner.id,
                        },
                      },
                      data: { role: 'STAFF' },
                    });
                  await request(
                    'PATCH',
                    `/room-types/${ta.id}`,
                    owner.token,
                    { basePrice: 710000 },
                    200,
                  );
                  assert.equal(hooks.beforeWrite, null);
                } finally {
                  await tx.$executeRawUnsafe(
                    'ROLLBACK TO SAVEPOINT staff_inventory_legacy',
                  );
                  await tx.$executeRawUnsafe(
                    'RELEASE SAVEPOINT staff_inventory_legacy',
                  );
                }
              },
            );
            await check('Audit lỗi rollback cả 7 write', async () => {
              // Status phải khác hiện tại để thực sự gọi audit.
              await tx.room.update({
                where: { id: ra.id },
                data: { status: 'AVAILABLE' },
              });
              hooks.failAudit = true;
              try {
                for (const [, method, route, body] of operations)
                  await noWrite(method, route, owner.token, body(), 500);
              } finally {
                hooks.failAudit = false;
              }
            });
            for (const status of [
              'PENDING',
              'REJECTED',
              'SUSPENDED',
              'INACTIVE',
            ])
              await check(
                `Partner ${status}: JWT cũ mất đọc và vận hành inventory`,
                async () => {
                  await tx.partner.update({
                    where: { id: pa.id },
                    data: { status },
                  });
                  await request(
                    'GET',
                    `/rooms/${ra.id}`,
                    owner.token,
                    undefined,
                    404,
                  );
                  await noWrite(
                    'PATCH',
                    `/room-types/${ta.id}`,
                    owner.token,
                    { basePrice: 900000 },
                    404,
                  );
                  await request(
                    'GET',
                    `/rooms/${ra.id}`,
                    admin.token,
                    undefined,
                    200,
                  );
                  await tx.partner.update({
                    where: { id: pa.id },
                    data: { status: 'APPROVED' },
                  });
                },
              );
            await check(
              'JWT cũ của user BANNED/đổi role bị chặn',
              async () => {
                await tx.user.update({
                  where: { id: owner.id },
                  data: { status: 'BANNED' },
                });
                await request(
                  'GET',
                  `/rooms/${ra.id}`,
                  owner.token,
                  undefined,
                  401,
                );
                await tx.user.update({
                  where: { id: owner.id },
                  data: { status: 'ACTIVE', role: 'CUSTOMER' },
                });
                await request(
                  'GET',
                  `/rooms/${ra.id}`,
                  owner.token,
                  undefined,
                  403,
                );
                await tx.user.update({
                  where: { id: owner.id },
                  data: { role: 'STAFF' },
                });
              },
            );
            await check(
              'OCCUPIED không được đặt thủ công qua cả 3 đường',
              async () => {
                await noWrite(
                  'POST',
                  '/rooms',
                  owner.token,
                  { ...roomBody('103'), status: 'OCCUPIED' },
                  400,
                );
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}`,
                  owner.token,
                  { status: 'OCCUPIED' },
                  400,
                );
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}/status`,
                  worker.token,
                  { status: 'OCCUPIED' },
                  400,
                );
              },
            );
            const booking = await tx.booking.create({
              data: {
                code: `RI-${run}`,
                userId: customer.id,
                hotelId: ha.id,
                checkIn: new Date('2030-01-01T00:00:00Z'),
                checkOut: new Date('2030-01-02T00:00:00Z'),
                guestName: 'Khách fixture',
                guestEmail: customer.email,
                guestPhone: '0900000000',
                nights: 1,
                subtotal: 700000,
                totalAmount: 700000,
                status: 'CHECKED_OUT',
              },
            });
            bookingIds.push(booking.id);
            const detail = await tx.bookingDetail.create({
              data: {
                bookingId: booking.id,
                hotelId: ha.id,
                roomId: ra.id,
                roomTypeId: ta.id,
                adults: 2,
                children: 0,
                pricePerNight: 700000,
                subtotal: 700000,
              },
            });
            await check(
              'Room detail giữ bookings/decimal strings, foreign tenant không xem được',
              async () => {
                const result = await request(
                  'GET',
                  `/rooms/${ra.id}`,
                  worker.token,
                  undefined,
                  200,
                );
                assert.equal(result.bookings[0].bookingDetailId, detail.id);
                assert.equal(result.bookings[0].pricePerNight, '700000');
                await request(
                  'GET',
                  `/rooms/${ra.id}`,
                  other.token,
                  undefined,
                  404,
                );
              },
            );
            let secondType;
            await check('Booking lịch sử chặn đổi roomType', async () => {
              secondType = (
                await request(
                  'POST',
                  '/room-types',
                  owner.token,
                  typeBody('A2'),
                  201,
                )
              ).roomType;
              await noWrite(
                'PATCH',
                `/rooms/${ra.id}`,
                owner.token,
                { roomTypeId: secondType.id },
                409,
              );
            });
            await check(
              'Phòng OCCUPIED hoặc booking CHECKED_IN không bị trả AVAILABLE thủ công',
              async () => {
                await tx.room.update({
                  where: { id: ra.id },
                  data: { status: 'OCCUPIED' },
                });
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}/status`,
                  worker.token,
                  { status: 'AVAILABLE' },
                  409,
                );
                await tx.room.update({
                  where: { id: ra.id },
                  data: { status: 'AVAILABLE' },
                });
                await tx.booking.update({
                  where: { id: booking.id },
                  data: { status: 'CHECKED_IN' },
                });
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}/status`,
                  worker.token,
                  { status: 'CLEANING' },
                  409,
                );
              },
            );
            for (const [status, holdExpiresAt] of [
              ['CONFIRMED', null],
              ['CHECKED_IN', null],
              ['PENDING_PAYMENT', null],
              ['PENDING_PAYMENT', new Date(Date.now() + 60000)],
            ])
              await check(
                `${status}/${holdExpiresAt ? 'future hold' : 'no expiry'}: cả DELETE/PATCH false chặn booking hiệu lực`,
                async () => {
                  await tx.booking.update({
                    where: { id: booking.id },
                    data: { status, holdExpiresAt },
                  });
                  await noWrite(
                    'DELETE',
                    `/rooms/${ra.id}`,
                    owner.token,
                    undefined,
                    409,
                  );
                  await noWrite(
                    'PATCH',
                    `/rooms/${ra.id}`,
                    owner.token,
                    { isActive: false },
                    409,
                  );
                },
              );
            await check(
              'Hold hết hạn cho deactivate; DELETE lặp không audit trùng, không xóa booking',
              async () => {
                await tx.booking.update({
                  where: { id: booking.id },
                  data: {
                    status: 'PENDING_PAYMENT',
                    holdExpiresAt: new Date(Date.now() - 60000),
                  },
                });
                const result = await request(
                  'DELETE',
                  `/rooms/${ra.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(result.room.isActive, false);
                assert.equal(result.room.status, 'OUT_OF_SERVICE');
                const before = await snapshot();
                await request(
                  'DELETE',
                  `/rooms/${ra.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(await snapshot(), before);
                assert.equal(
                  await tx.bookingDetail.count({ where: { id: detail.id } }),
                  1,
                );
                await noWrite(
                  'PATCH',
                  `/rooms/${ra.id}/status`,
                  worker.token,
                  { status: 'AVAILABLE' },
                  409,
                );
              },
            );
            await check(
              'OWNER bật lại phòng qua profile PATCH; STAFF đưa CLEANING về AVAILABLE',
              async () => {
                await request(
                  'PATCH',
                  `/rooms/${ra.id}`,
                  owner.token,
                  { isActive: true, status: 'CLEANING' },
                  200,
                );
                await request(
                  'PATCH',
                  `/rooms/${ra.id}/status`,
                  worker.token,
                  { status: 'AVAILABLE' },
                  200,
                );
              },
            );
            await check(
              'RoomType soft delete idempotent; public 404 và management vẫn đọc',
              async () => {
                await request(
                  'DELETE',
                  `/room-types/${secondType.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                const before = await snapshot();
                await request(
                  'DELETE',
                  `/room-types/${secondType.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(await snapshot(), before);
                await request(
                  'GET',
                  `/room-types/${secondType.id}`,
                  null,
                  undefined,
                  404,
                );
                await request(
                  'GET',
                  `/room-types/management/${secondType.id}`,
                  owner.token,
                  undefined,
                  200,
                );
              },
            );
          } finally {
            await app.close();
          }
          throw new RollbackFixture();
        },
        { isolationLevel: 'Serializable', maxWait: 10000, timeout: 300000 },
      );
    } catch (error) {
      if (!(error instanceof RollbackFixture)) throw error;
    }
    await check(
      'Outer rollback: không còn fixture inventory/booking/actor/tenant/location/audit',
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
          await prisma.roomType.count({
            where: { hotelId: { in: hotelIds } },
          }),
          0,
        );
        assert.equal(
          await prisma.room.count({ where: { hotelId: { in: hotelIds } } }),
          0,
        );
        assert.equal(
          await prisma.booking.count({ where: { id: { in: bookingIds } } }),
          0,
        );
        assert.equal(
          await prisma.bookingDetail.count({
            where: { bookingId: { in: bookingIds } },
          }),
          0,
        );
        assert.equal(
          await prisma.partner.count({ where: { id: { in: partnerIds } } }),
          0,
        );
        assert.equal(
          await prisma.partnerMember.count({
            where: { userId: { in: userIds } },
          }),
          0,
        );
        assert.equal(
          await prisma.hotelStaff.count({
            where: { userId: { in: userIds } },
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
        assert.equal(
          await prisma.amenity.count({ where: { code: `RI-${run}` } }),
          0,
        );
        assert.equal(
          await prisma.auditLog.count({
            where: { actorId: { in: userIds } },
          }),
          0,
        );
      },
    );
    console.log(
      `Hoàn tất ${passed} scenario RoomTypes/Rooms/HTTP/JWT/PostgreSQL; fixture đã rollback.`,
    );
    console.log(
      'Dùng app kiểm thử và transaction facade; chưa test full AppModule, commit, worker hoặc concurrency.',
    );
  } finally {
    await prisma.$disconnect();
  }
}
main().catch((error) => {
  let message = error instanceof Error ? error.message : 'Lỗi không xác định';
  for (const secret of secrets)
    message = message.split(secret).join('[REDACTED]');
  console.error(`FAIL: ${message.slice(0, 2000)}`);
  process.exitCode = 1;
});