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

// Nest app kiểm thử imports HotelsModule thật, gồm HotelAccess/Auth/Prisma modules.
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
    throw new Error('Thiếu DATABASE_URL hoặc JWT_ACCESS_SECRET.');
  const PrismaClient = await built(
    'generated/prisma/client.js',
    'PrismaClient',
  );
  const PrismaService = await built(
    'prisma/prisma.service.js',
    'PrismaService',
  );
  const HotelsModule = await built('hotels/hotels.module.js', 'HotelsModule');
  const prisma = new PrismaClient({
    adapter: createSerializedAdapterFactory(
      new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const run = randomUUID().replaceAll('-', '').slice(0, 16);
  const provinceCode = `hp${run}`;
  const districtCode = `hd${run}`;
  const password = `Fixture-${randomUUID()}`;
  secrets.add(password);
  const passwordHash = await bcrypt.hash(password, 12);
  secrets.add(passwordHash);
  const userIds = [],
    partnerIds = [],
    hotelIds = [];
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
          const roles = [
            'ADMIN',
            'CUSTOMER',
            'STAFF',
            'STAFF',
            'STAFF',
            'STAFF',
          ];
          const labels = [
            'ADMIN',
            'CUSTOMER',
            'OWNER A',
            'MANAGER A',
            'STAFF A',
            'OWNER B',
          ];
          const users = [];
          for (const [index, role] of roles.entries()) {
            const user = await tx.user.create({
              data: {
                email: `hotel-http-${run}-${index}@smarthotel.local`,
                fullName: `Hotel HTTP fixture ${labels[index]}`,
                passwordHash,
                role,
                status: 'ACTIVE',
              },
            });
            userIds.push(user.id);
            users.push(user);
          }
          const [admin, customer, owner, manager, worker, other] = users;
          await tx.province.create({
            data: { code: provinceCode, name: 'Tỉnh fixture hotel HTTP' },
          });
          await tx.district.create({
            data: {
              code: districtCode,
              provinceCode,
              name: 'Quận fixture hotel HTTP',
            },
          });
          const amenity = await tx.amenity.create({
            data: {
              code: `HH-${run}`,
              name: 'Tiện nghi fixture',
              icon: 'wifi',
              category: 'GENERAL',
            },
          });
          const partners = [];
          for (const suffix of ['A', 'B']) {
            const partner = await tx.partner.create({
              data: {
                code: `HH-${run}-${suffix}`,
                name: `Partner HTTP ${suffix}`,
                email: `hotel-office-${run}-${suffix}@smarthotel.local`,
                phone: '0900000000',
                status: 'APPROVED',
                approvedById: admin.id,
                approvedAt: new Date(),
              },
            });
            partners.push(partner);
            partnerIds.push(partner.id);
          }
          const [pa, pb] = partners;
          for (const [userId, partnerId, role] of [
            [owner.id, pa.id, 'OWNER'],
            [manager.id, pa.id, 'MANAGER'],
            [worker.id, pa.id, 'STAFF'],
            [other.id, pb.id, 'OWNER'],
          ]) {
            await tx.partnerMember.create({
              data: { userId, partnerId, role },
            });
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
            imports: [ConfigModule.forRoot({ isGlobal: true }), HotelsModule],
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
            for (const [index, user] of users.entries())
              await check(
                `${labels[index]} login qua AuthModule thật`,
                async () => {
                  const result = await request(
                    'POST',
                    '/auth/login',
                    null,
                    { email: user.email, password },
                    200,
                  );
                  user.token = result.accessToken;
                  assert.equal(typeof user.token, 'string');
                  secrets.add(user.token);
                },
              );
            const payload = (suffix, partnerId = pa.id) => ({
              partnerId,
              provinceCode,
              districtCode,
              name: `Hotel ${run} ${suffix}`,
              addressLine: '123 Đường fixture HTTP',
              checkInTime: '14:00',
              checkOutTime: '12:00',
            });
            const snapshot = async () =>
              JSON.stringify({
                hotels: await tx.hotel.findMany({
                  where: { provinceCode },
                  orderBy: { id: 'asc' },
                }),
                images: await tx.hotelImage.findMany({
                  where: { hotel: { is: { provinceCode } } },
                  orderBy: { id: 'asc' },
                }),
                amenities: await tx.hotelAmenity.findMany({
                  where: { hotel: { is: { provinceCode } } },
                  orderBy: { amenityId: 'asc' },
                }),
                staff: await tx.hotelStaff.findMany({
                  where: { hotel: { is: { provinceCode } } },
                  orderBy: [{ hotelId: 'asc' }, { userId: 'asc' }],
                }),
                auditCount: await tx.auditLog.count({
                  where: { actorId: { in: userIds } },
                }),
              });
            const noWrite = async (method, route, token, body, status) => {
              const before = await snapshot();
              await request(method, route, token, body, status);
              assert.equal(await snapshot(), before);
            };
            await check(
              'POST hotel: không JWT/ADMIN/CUSTOMER bị chặn, không ghi',
              async () => {
                await noWrite(
                  'POST',
                  '/hotels',
                  null,
                  payload('Denied'),
                  401,
                );
                for (const user of [admin, customer])
                  await noWrite(
                    'POST',
                    '/hotels',
                    user.token,
                    payload('Denied'),
                    403,
                  );
              },
            );
            await check(
              'STAFF không tạo hotel cho Partner khác (403)',
              async () => {
                await noWrite(
                  'POST',
                  '/hotels',
                  owner.token,
                  payload('Denied', pb.id),
                  403,
                );
              },
            );
            await check(
              'DTO: partnerId thiếu/sai và trường lạ bị chặn (400)',
              async () => {
                const missing = payload('Denied');
                delete missing.partnerId;
                for (const body of [
                  missing,
                  { ...payload('Denied'), partnerId: 'wrong' },
                  { ...payload('Denied'), userId: other.id },
                ]) {
                  await noWrite('POST', '/hotels', owner.token, body, 400);
                }
              },
            );
            await check(
              'DTO: name trắng, null và giờ sai bị chặn (400)',
              async () => {
                for (const body of [
                  { ...payload('Denied'), name: '  ' },
                  { ...payload('Denied'), phone: null },
                  { ...payload('Denied'), checkInTime: '99:00' },
                ])
                  await noWrite('POST', '/hotels', owner.token, body, 400);
              },
            );
            await check(
              'Location/amenity không tồn tại bị chặn, không ghi',
              async () => {
                await noWrite(
                  'POST',
                  '/hotels',
                  owner.token,
                  { ...payload('Denied'), districtCode: 'no-district' },
                  400,
                );
                await noWrite(
                  'POST',
                  '/hotels',
                  owner.token,
                  { ...payload('Denied'), amenityIds: [randomUUID()] },
                  400,
                );
              },
            );
            for (const status of [
              'PENDING',
              'REJECTED',
              'SUSPENDED',
              'INACTIVE',
            ])
              await check(`Partner ${status} không tạo hotel`, async () => {
                await tx.partner.update({
                  where: { id: pa.id },
                  data: { status },
                });
                await noWrite(
                  'POST',
                  '/hotels',
                  owner.token,
                  payload('Denied'),
                  403,
                );
                await tx.partner.update({
                  where: { id: pa.id },
                  data: { status: 'APPROVED' },
                });
              });
            await check(
              'STAFF member tạo/sửa/xóa mềm hotel và assignment tự động',
              async () => {
                const before = await snapshot();
                await tx.$executeRawUnsafe('SAVEPOINT staff_hotel_create');
                try {
                  const result = await request(
                    'POST',
                    '/hotels',
                    worker.token,
                    payload('StaffFull'),
                    201,
                  );
                  const id = result.hotel.id;
                  assert.equal(result.hotel.partnerId, pa.id);
                  assert.ok(
                    await tx.hotelStaff.findUnique({
                      where: {
                        hotelId_userId: { hotelId: id, userId: worker.id },
                      },
                    }),
                  );
                  await request(
                    'PATCH',
                    `/hotels/${id}`,
                    worker.token,
                    { phone: '0909999999' },
                    200,
                  );
                  await request(
                    'DELETE',
                    `/hotels/${id}`,
                    worker.token,
                    undefined,
                    200,
                  );
                } finally {
                  await tx.$executeRawUnsafe(
                    'ROLLBACK TO SAVEPOINT staff_hotel_create',
                  );
                  await tx.$executeRawUnsafe(
                    'RELEASE SAVEPOINT staff_hotel_create',
                  );
                }
                assert.equal(await snapshot(), before);
              },
            );
            let ha, hb, hc;
            await check(
              'OWNER tạo hotel DRAFT, assignment và audit cùng transaction',
              async () => {
                ha = (
                  await request(
                    'POST',
                    '/hotels',
                    owner.token,
                    payload('A'),
                    201,
                  )
                ).hotel;
                hotelIds.push(ha.id);
                assert.equal(ha.partnerId, pa.id);
                assert.equal(ha.status, 'DRAFT');
                assert.ok(
                  await tx.hotelStaff.findUnique({
                    where: {
                      hotelId_userId: { hotelId: ha.id, userId: owner.id },
                    },
                  }),
                );
                assert.equal(
                  await tx.auditLog.count({
                    where: { entityId: ha.id, action: 'HOTEL_CREATED' },
                  }),
                  1,
                );
              },
            );
            await check('MANAGER và OWNER B tạo hotel riêng', async () => {
              hc = (
                await request(
                  'POST',
                  '/hotels',
                  manager.token,
                  payload('C'),
                  201,
                )
              ).hotel;
              hotelIds.push(hc.id);
              hb = (
                await request(
                  'POST',
                  '/hotels',
                  other.token,
                  payload('B', pb.id),
                  201,
                )
              ).hotel;
              hotelIds.push(hb.id);
              assert.equal(hc.partnerId, pa.id);
              assert.equal(hb.partnerId, pb.id);
            });
            const legacy = await tx.hotel.create({
              data: {
                provinceCode,
                districtCode,
                slug: `legacy-${run}`,
                name: `Hotel ${run} Legacy`,
                addressLine: '123 Đường fixture HTTP',
                checkInTime: new Date('1970-01-01T14:00:00Z'),
                checkOutTime: new Date('1970-01-01T12:00:00Z'),
                status: 'ACTIVE',
              },
            });
            hotelIds.push(legacy.id);
            await tx.hotelStaff.create({
              data: { hotelId: ha.id, userId: worker.id },
            });
            await check(
              'Management list: ADMIN toàn phạm vi, STAFF rows/meta theo assignment',
              async () => {
                for (const [user, expected] of [
                  [admin, hotelIds],
                  [owner, [ha.id]],
                  [manager, [hc.id]],
                  [worker, [ha.id]],
                  [other, [hb.id]],
                ]) {
                  const result = await request(
                    'GET',
                    `/hotels/management/all?search=${run}&page=1&limit=20`,
                    user.token,
                    undefined,
                    200,
                  );
                  assert.equal(result.meta.total, expected.length);
                  assert.deepEqual(
                    result.data.map((h) => h.id).sort(),
                    [...expected].sort(),
                  );
                }
              },
            );
            await check(
              'Route admin/all giữ ADMIN-only; CUSTOMER/no JWT không đọc quản lý',
              async () => {
                await request(
                  'GET',
                  '/hotels/admin/all',
                  owner.token,
                  undefined,
                  403,
                );
                await request(
                  'GET',
                  '/hotels/management/all',
                  customer.token,
                  undefined,
                  403,
                );
                await request(
                  'GET',
                  '/hotels/management/all',
                  null,
                  undefined,
                  401,
                );
                const result = await request(
                  'GET',
                  `/hotels/admin/all?search=${run}`,
                  admin.token,
                  undefined,
                  200,
                );
                assert.equal(result.meta.total, 4);
              },
            );
            await check(
              'Detail quản lý: own 200, tenant khác 404, ADMIN đọc legacy',
              async () => {
                await request(
                  'GET',
                  `/hotels/management/${ha.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                await request(
                  'GET',
                  `/hotels/management/${hb.id}`,
                  owner.token,
                  undefined,
                  404,
                );
                await request(
                  'GET',
                  `/hotels/management/${legacy.id}`,
                  admin.token,
                  undefined,
                  200,
                );
              },
            );
            await check(
              'MANAGER chưa được gán A không tự có quyền sửa A',
              async () => {
                await noWrite(
                  'PATCH',
                  `/hotels/${ha.id}`,
                  manager.token,
                  { name: 'Illegal profile' },
                  404,
                );
              },
            );
            await check(
              'STAFF member đọc/sửa/xóa mềm hotel đã được gán',
              async () => {
                const before = await snapshot();
                await tx.$executeRawUnsafe('SAVEPOINT staff_hotel_profile');
                try {
                  await request(
                    'GET',
                    `/hotels/management/${ha.id}`,
                    worker.token,
                    undefined,
                    200,
                  );
                  await request(
                    'PATCH',
                    `/hotels/${ha.id}`,
                    worker.token,
                    { phone: '0908888888' },
                    200,
                  );
                  await request(
                    'DELETE',
                    `/hotels/${ha.id}`,
                    worker.token,
                    undefined,
                    200,
                  );
                } finally {
                  await tx.$executeRawUnsafe(
                    'ROLLBACK TO SAVEPOINT staff_hotel_profile',
                  );
                  await tx.$executeRawUnsafe(
                    'RELEASE SAVEPOINT staff_hotel_profile',
                  );
                }
                assert.equal(await snapshot(), before);
              },
            );
            await check(
              'PATCH/DELETE: ADMIN/CUSTOMER và tenant khác bị chặn, không ghi',
              async () => {
                for (const [user, status] of [
                  [admin, 403],
                  [customer, 403],
                  [other, 404],
                ]) {
                  await noWrite(
                    'PATCH',
                    `/hotels/${ha.id}`,
                    user.token,
                    { name: 'Illegal profile' },
                    status,
                  );
                  await noWrite(
                    'DELETE',
                    `/hotels/${ha.id}`,
                    user.token,
                    undefined,
                    status,
                  );
                }
              },
            );
            await check(
              'Không đổi partnerId qua PATCH; null/empty DTO và UUID sai bị chặn',
              async () => {
                for (const body of [
                  { partnerId: pb.id },
                  { name: null },
                  { images: null },
                  {},
                ]) {
                  await noWrite(
                    'PATCH',
                    `/hotels/${ha.id}`,
                    owner.token,
                    body,
                    400,
                  );
                }
                await request(
                  'PATCH',
                  '/hotels/not-a-uuid',
                  owner.token,
                  { name: 'Valid name' },
                  400,
                );
              },
            );
            await check(
              'Public không nhận DRAFT; hotel legacy ACTIVE vẫn công khai',
              async () => {
                await request(
                  'GET',
                  `/hotels/${ha.id}`,
                  null,
                  undefined,
                  404,
                );
                const result = await request(
                  'GET',
                  `/hotels/${legacy.slug}`,
                  null,
                  undefined,
                  200,
                );
                assert.equal(result.id, legacy.id);
                assert.ok(Array.isArray(result.amenities));
                assert.ok(Array.isArray(result.roomTypes));
              },
            );
            await check(
              'OWNER sửa hotel ACTIVE cùng images/amenities, response giữ cấu trúc',
              async () => {
                const result = await request(
                  'PATCH',
                  `/hotels/${ha.id}`,
                  owner.token,
                  {
                    status: 'ACTIVE',
                    images: [
                      {
                        url: 'https://example.com/hotel.jpg',
                        altText: 'Fixture',
                        sortOrder: 1,
                      },
                    ],
                    amenityIds: [amenity.id],
                  },
                  200,
                );
                assert.equal(result.hotel.partnerId, pa.id);
                assert.equal(result.hotel.images.length, 1);
                assert.equal(result.hotel.amenities[0].id, amenity.id);
                await request(
                  'GET',
                  `/hotels/${ha.id}`,
                  null,
                  undefined,
                  200,
                );
              },
            );
            await check(
              'MANAGER có assignment mới được sửa hotel A',
              async () => {
                await tx.hotelStaff.create({
                  data: { hotelId: ha.id, userId: manager.id },
                });
                const result = await request(
                  'PATCH',
                  `/hotels/${ha.id}`,
                  manager.token,
                  { phone: '0901234567' },
                  200,
                );
                assert.equal(result.hotel.phone, '0901234567');
              },
            );
            await check(
              'Legacy membership đổi OWNER sang STAFF vẫn được sửa trong transaction',
              async () => {
                await tx.$executeRawUnsafe('SAVEPOINT staff_hotel_legacy');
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
                    `/hotels/${ha.id}`,
                    owner.token,
                    { phone: '0907777777' },
                    200,
                  );
                  assert.equal(hooks.beforeWrite, null);
                } finally {
                  await tx.$executeRawUnsafe(
                    'ROLLBACK TO SAVEPOINT staff_hotel_legacy',
                  );
                  await tx.$executeRawUnsafe(
                    'RELEASE SAVEPOINT staff_hotel_legacy',
                  );
                }
              },
            );
            const revoke = {
              membership: (client) =>
                client.partnerMember.update({
                  where: {
                    partnerId_userId: { partnerId: pa.id, userId: owner.id },
                  },
                  data: { isActive: false },
                }),
              assignment: (client) =>
                client.hotelStaff.update({
                  where: {
                    hotelId_userId: { hotelId: ha.id, userId: owner.id },
                  },
                  data: { isActive: false },
                }),
              'partner status': (client) =>
                client.partner.update({
                  where: { id: pa.id },
                  data: { status: 'SUSPENDED' },
                }),
              'user status': (client) =>
                client.user.update({
                  where: { id: owner.id },
                  data: { status: 'BANNED' },
                }),
            };
            for (const method of ['PATCH', 'DELETE'])
              for (const [name, action] of Object.entries(revoke)) {
                await check(
                  `${method}: recheck ${name} giữa precheck và transaction (403), không ghi`,
                  async () => {
                    hooks.beforeWrite = action;
                    await noWrite(
                      method,
                      `/hotels/${ha.id}`,
                      owner.token,
                      method === 'PATCH'
                        ? { name: `Hotel ${run} Illegal` }
                        : undefined,
                      403,
                    );
                    assert.equal(hooks.beforeWrite, null);
                  },
                );
              }
            await check(
              'POST: membership bị thu hồi trong transaction không tạo hotel',
              async () => {
                hooks.beforeWrite = revoke.membership;
                await noWrite(
                  'POST',
                  '/hotels',
                  owner.token,
                  payload('Denied'),
                  403,
                );
              },
            );
            await check(
              'Audit lỗi: CREATE/UPDATE/DELETE rollback hotel, assignment, images, amenities',
              async () => {
                hooks.failAudit = true;
                try {
                  await noWrite(
                    'POST',
                    '/hotels',
                    owner.token,
                    payload('AuditFail'),
                    500,
                  );
                  await noWrite(
                    'PATCH',
                    `/hotels/${ha.id}`,
                    owner.token,
                    {
                      name: `Hotel ${run} AuditFail`,
                      images: [],
                      amenityIds: [],
                    },
                    500,
                  );
                  await noWrite(
                    'DELETE',
                    `/hotels/${ha.id}`,
                    owner.token,
                    undefined,
                    500,
                  );
                } finally {
                  hooks.failAudit = false;
                }
              },
            );
            await check(
              'Assignment thu hồi: JWT cũ mất hotel, ADMIN vẫn đọc được',
              async () => {
                await revoke.assignment(tx);
                const result = await request(
                  'GET',
                  `/hotels/management/all?search=${run}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(result.meta.total, 0);
                await noWrite(
                  'PATCH',
                  `/hotels/${ha.id}`,
                  owner.token,
                  { phone: '0901111111' },
                  404,
                );
                await request(
                  'GET',
                  `/hotels/management/${ha.id}`,
                  admin.token,
                  undefined,
                  200,
                );
                await tx.hotelStaff.update({
                  where: {
                    hotelId_userId: { hotelId: ha.id, userId: owner.id },
                  },
                  data: { isActive: true },
                });
              },
            );
            await check(
              'Partner SUSPENDED: JWT cũ không đọc quản lý hoặc vận hành profile',
              async () => {
                await revoke['partner status'](tx);
                const result = await request(
                  'GET',
                  `/hotels/management/all?search=${run}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(result.meta.total, 0);
                await noWrite(
                  'DELETE',
                  `/hotels/${ha.id}`,
                  owner.token,
                  undefined,
                  404,
                );
                await tx.partner.update({
                  where: { id: pa.id },
                  data: { status: 'APPROVED' },
                });
              },
            );
            await check('User BANNED: JWT cũ bị từ chối 401', async () => {
              await revoke['user status'](tx);
              await request(
                'GET',
                '/hotels/management/all',
                owner.token,
                undefined,
                401,
              );
              await tx.user.update({
                where: { id: owner.id },
                data: { status: 'ACTIVE' },
              });
            });
            await check(
              'Public list giữ thumbnail/startingPrice và chỉ ACTIVE',
              async () => {
                const result = await request(
                  'GET',
                  `/hotels?search=${run}&page=1&limit=20`,
                  null,
                  undefined,
                  200,
                );
                assert.equal(result.meta.total, 2);
                assert.deepEqual(
                  result.data.map((h) => h.id).sort(),
                  [ha.id, legacy.id].sort(),
                );
                const item = result.data.find((h) => h.id === ha.id);
                assert.ok(item.thumbnail);
                assert.equal(item.startingPrice, null);
              },
            );
            await check(
              'OWNER soft delete idempotent: không xóa hotel/assignment/audit trùng',
              async () => {
                const first = await request(
                  'DELETE',
                  `/hotels/${ha.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(first.hotel.status, 'INACTIVE');
                const count = await tx.auditLog.count({
                  where: { entityId: ha.id },
                });
                await request(
                  'DELETE',
                  `/hotels/${ha.id}`,
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(
                  await tx.auditLog.count({ where: { entityId: ha.id } }),
                  count,
                );
                assert.ok(
                  await tx.hotel.findUnique({ where: { id: ha.id } }),
                );
                assert.equal(
                  await tx.hotelStaff.count({ where: { hotelId: ha.id } }),
                  3,
                );
                await request(
                  'GET',
                  `/hotels/${ha.id}`,
                  null,
                  undefined,
                  404,
                );
              },
            );
            await check(
              'OWNER bật lại hotel INACTIVE qua PATCH',
              async () => {
                const result = await request(
                  'PATCH',
                  `/hotels/${ha.id}`,
                  owner.token,
                  { status: 'ACTIVE' },
                  200,
                );
                assert.equal(result.hotel.status, 'ACTIVE');
              },
            );
          } finally {
            await app.close();
          }
          throw new RollbackFixture();
        },
        { isolationLevel: 'Serializable', maxWait: 10000, timeout: 240000 },
      );
    } catch (error) {
      if (!(error instanceof RollbackFixture)) throw error;
    }
    await check(
      'Outer rollback: không còn toàn bộ fixture hotel/user/partner/location/amenity/audit',
      async () => {
        assert.equal(
          await prisma.user.count({ where: { id: { in: userIds } } }),
          0,
        );
        assert.equal(
          await prisma.partner.count({ where: { id: { in: partnerIds } } }),
          0,
        );
        assert.equal(
          await prisma.hotel.count({ where: { provinceCode } }),
          0,
        );
        assert.equal(
          await prisma.hotelImage.count({
            where: { hotelId: { in: hotelIds } },
          }),
          0,
        );
        assert.equal(
          await prisma.hotelAmenity.count({
            where: { hotelId: { in: hotelIds } },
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
          await prisma.partnerMember.count({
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
          await prisma.amenity.count({ where: { code: `HH-${run}` } }),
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
      `Hoàn tất ${passed} scenario HotelsModule/HTTP/JWT/DTO/PostgreSQL; fixture đã rollback.`,
    );
    console.log(
      'Dùng app kiểm thử và Prisma transaction facade; chưa test full AppModule, commit, worker hoặc concurrency.',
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