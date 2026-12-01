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

// Nest app kiểm thử imports PartnersModule thật, gồm AuthModule/PrismaModule.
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
  const PartnersModule = await built(
    'partners/partners.module.js',
    'PartnersModule',
  );
  const prisma = new PrismaClient({
    adapter: createSerializedAdapterFactory(
      new PrismaPg({ connectionString: process.env.DATABASE_URL }),
    ),
  });
  const run = randomUUID().replaceAll('-', '').slice(0, 16);
  const password = `Fixture-${randomUUID()}`;
  secrets.add(password);
  const passwordHash = await bcrypt.hash(password, 12);
  secrets.add(passwordHash);
  const userIds = [];
  const partnerIds = [];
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
          const users = [];
          for (const [index, role] of [
            'ADMIN',
            'CUSTOMER',
            'CUSTOMER',
            'STAFF',
          ].entries()) {
            const user = await tx.user.create({
              data: {
                email: `partner-http-${run}-${index}@smarthotel.local`,
                fullName: `Partner HTTP fixture ${index}`,
                passwordHash,
                role,
                status: 'ACTIVE',
              },
            });
            users.push(user);
            userIds.push(user.id);
          }
          const [admin, owner, other, employee] = users;
          const module = await Test.createTestingModule({
            imports: [
              ConfigModule.forRoot({ isGlobal: true }),
              PartnersModule,
            ],
          })
            .overrideProvider(PrismaService)
            .useValue(createTransactionFacade(tx, { beforeWrite: null }))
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
              // Không in response login, token, hash hay nội dung hồ sơ khi assertion lỗi.
              assert.equal(
                response.status,
                expected,
                `${method} ${route}: expected ${expected}, got ${response.status}`,
              );
              return value;
            }
            for (const user of users) {
              await check(
                `${user.role}: login qua AuthModule thật`,
                async () => {
                  const result = await request(
                    'POST',
                    '/auth/login',
                    null,
                    { email: user.email, password },
                    200,
                  );
                  assert.equal(typeof result.accessToken, 'string');
                  assert.equal(result.user.id, user.id);
                  user.token = result.accessToken;
                  secrets.add(user.token);
                },
              );
            }
            const payload = (suffix) => ({
              name: `Partner HTTP ${suffix}`,
              email: `office-${run}-${suffix}@smarthotel.local`,
              phone: '0900000000',
              taxCode: `HTTP-${run}-${suffix}`,
            });
            await check('Không JWT: đăng ký Partner trả 401', () =>
              request(
                'POST',
                '/partners/applications',
                null,
                payload('A'),
                401,
              ),
            );
            await check('ADMIN không được tự đăng ký Partner (403)', () =>
              request(
                'POST',
                '/partners/applications',
                admin.token,
                payload('A'),
                403,
              ),
            );
            await check('DTO chặn client gửi status/rate/OWNER (400)', () =>
              request(
                'POST',
                '/partners/applications',
                owner.token,
                {
                  ...payload('A'),
                  status: 'APPROVED',
                  commissionRate: 0,
                  userId: other.id,
                },
                400,
              ),
            );
            await check('DTO chặn email/phone không hợp lệ (400)', () =>
              request(
                'POST',
                '/partners/applications',
                owner.token,
                { ...payload('A'), email: 'wrong', phone: '1' },
                400,
              ),
            );
            let partner;
            await check(
              'CUSTOMER tạo PENDING/10%/membership STAFF qua HTTP',
              async () => {
                const result = await request(
                  'POST',
                  '/partners/applications',
                  owner.token,
                  payload('A'),
                  201,
                );
                partner = result.partner;
                partnerIds.push(partner.id);
                assert.equal(partner.status, 'PENDING');
                assert.equal(partner.commissionRate, '10.00');
                const membership = await tx.partnerMember.findUniqueOrThrow({
                  where: {
                    partnerId_userId: {
                      partnerId: partner.id,
                      userId: owner.id,
                    },
                  },
                });
                assert.equal(membership.role, 'STAFF');
                assert.equal(
                  (
                    await tx.user.findUniqueOrThrow({
                      where: { id: owner.id },
                    })
                  ).role,
                  'CUSTOMER',
                );
              },
            );
            await check('Đăng ký PENDING lần hai bị chặn (409)', () =>
              request(
                'POST',
                '/partners/applications',
                owner.token,
                payload('C'),
                409,
              ),
            );
            await check('Tax code trùng bị chặn (409)', () =>
              request(
                'POST',
                '/partners/applications',
                other.token,
                payload('A'),
                409,
              ),
            );
            await check(
              'GET /partners/me đi vào route tĩnh đúng',
              async () => {
                const result = await request(
                  'GET',
                  '/partners/me',
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(result.data[0].id, partner.id);
                assert.equal(result.data[0].membershipRole, 'STAFF');
              },
            );
            await check(
              'Tenant khác không đọc hoặc sửa hồ sơ (404)',
              async () => {
                await request(
                  'GET',
                  `/partners/${partner.id}`,
                  other.token,
                  undefined,
                  404,
                );
                await request(
                  'PATCH',
                  `/partners/${partner.id}/application`,
                  other.token,
                  payload('B'),
                  404,
                );
              },
            );
            await check('UUID sai bị ParseUUIDPipe chặn (400)', () =>
              request(
                'GET',
                '/partners/not-a-uuid',
                owner.token,
                undefined,
                400,
              ),
            );
            await check('OWNER sửa hồ sơ PENDING qua HTTP', async () => {
              const result = await request(
                'PATCH',
                `/partners/${partner.id}/application`,
                owner.token,
                { ...payload('A'), legalName: 'Fixture legal name' },
                200,
              );
              assert.equal(result.partner.legalName, 'Fixture legal name');
            });
            await check(
              'CUSTOMER/STAFF không được đọc admin list hoặc duyệt (403)',
              async () => {
                for (const user of [owner, employee]) {
                  await request(
                    'GET',
                    '/partners/admin',
                    user.token,
                    undefined,
                    403,
                  );
                  await request(
                    'PATCH',
                    `/partners/admin/${partner.id}/approve`,
                    user.token,
                    {},
                    403,
                  );
                }
              },
            );
            await check(
              'ADMIN list: query transform, filter và meta.total đúng',
              async () => {
                const result = await request(
                  'GET',
                  `/partners/admin?status=PENDING&search=office-${run}&page=1&limit=5`,
                  admin.token,
                  undefined,
                  200,
                );
                assert.equal(result.meta.page, 1);
                assert.equal(result.meta.limit, 5);
                assert.equal(result.meta.total, 1);
                assert.equal(result.data[0].id, partner.id);
              },
            );
            await check(
              'DTO chặn query ngoài giới hạn/enum sai/trường lạ (400)',
              async () => {
                for (const query of [
                  'limit=101',
                  'page=0',
                  'status=UNKNOWN',
                  'unknown=1',
                ]) {
                  await request(
                    'GET',
                    `/partners/admin?${query}`,
                    admin.token,
                    undefined,
                    400,
                  );
                }
              },
            );
            await check(
              'DTO chặn rate dạng chuỗi/ngoài giới hạn/quá 2 số lẻ (400)',
              async () => {
                for (const commissionRate of ['10', 100.01, -1, 1.234]) {
                  await request(
                    'PATCH',
                    `/partners/admin/${partner.id}/approve`,
                    admin.token,
                    { commissionRate },
                    400,
                  );
                }
              },
            );
            await check(
              'ADMIN duyệt, promote thành viên CUSTOMER lên STAFF và ghi audit',
              async () => {
                const result = await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/approve`,
                  admin.token,
                  { commissionRate: 12.5 },
                  200,
                );
                assert.equal(result.partner.status, 'APPROVED');
                assert.equal(result.partner.commissionRate, '12.50');
                assert.equal(result.partner.approvedById, admin.id);
                assert.equal(
                  await tx.auditLog.count({
                    where: {
                      entityId: owner.id,
                      action: 'PARTNER_MEMBER_ROLE_PROMOTED',
                    },
                  }),
                  1,
                );
                assert.equal(
                  await tx.hotelStaff.count({ where: { userId: owner.id } }),
                  0,
                );
              },
            );
            await check(
              'JWT cũ của OWNER lấy global role STAFF mới từ DB',
              async () => {
                const result = await request(
                  'GET',
                  '/auth/me',
                  owner.token,
                  undefined,
                  200,
                );
                assert.equal(result.role, 'STAFF');
                await request(
                  'GET',
                  `/partners/${partner.id}`,
                  owner.token,
                  undefined,
                  200,
                );
              },
            );
            await check(
              'Duyệt lặp không đổi ngày/rate hoặc ghi audit trùng',
              async () => {
                const before = await tx.partner.findUniqueOrThrow({
                  where: { id: partner.id },
                });
                const audits = await tx.auditLog.count({
                  where: { entityId: partner.id },
                });
                await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/approve`,
                  admin.token,
                  {},
                  200,
                );
                assert.deepEqual(
                  await tx.partner.findUniqueOrThrow({
                    where: { id: partner.id },
                  }),
                  before,
                );
                assert.equal(
                  await tx.auditLog.count({
                    where: { entityId: partner.id },
                  }),
                  audits,
                );
                await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/approve`,
                  admin.token,
                  { commissionRate: 2 },
                  409,
                );
              },
            );
            await check(
              'APPROVED không được sửa như hồ sơ đăng ký (409)',
              () =>
                request(
                  'PATCH',
                  `/partners/${partner.id}/application`,
                  owner.token,
                  payload('A'),
                  409,
                ),
            );
            await check(
              'STAFF member xem /me và hồ sơ Partner của mình, không lộ passwordHash',
              async () => {
                await tx.partnerMember.create({
                  data: {
                    partnerId: partner.id,
                    userId: employee.id,
                    role: 'STAFF',
                  },
                });
                const result = await request(
                  'GET',
                  '/partners/me',
                  employee.token,
                  undefined,
                  200,
                );
                assert.equal(result.data[0].id, partner.id);
                assert.equal('taxCode' in result.data[0], false);
                assert.equal('commissionRate' in result.data[0], false);
                const detail = await request(
                  'GET',
                  `/partners/${partner.id}`,
                  employee.token,
                  undefined,
                  200,
                );
                assert.equal(detail.id, partner.id);
                assert.ok(
                  detail.members.every(
                    (member) => !('passwordHash' in member.user),
                  ),
                );
              },
            );
            await check(
              'OWNER và ADMIN detail không trả passwordHash',
              async () => {
                for (const [route, token] of [
                  [`/partners/${partner.id}`, owner.token],
                  [`/partners/admin/${partner.id}`, admin.token],
                ]) {
                  const result = await request(
                    'GET',
                    route,
                    token,
                    undefined,
                    200,
                  );
                  assert.ok(
                    result.members.every(
                      (member) => !('passwordHash' in member.user),
                    ),
                  );
                }
              },
            );
            await check(
              'DTO chặn reason thiếu/ngắn và rate thiếu (400)',
              async () => {
                await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/suspend`,
                  admin.token,
                  {},
                  400,
                );
                await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/suspend`,
                  admin.token,
                  { reason: 'abc' },
                  400,
                );
                await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/commission-rate`,
                  admin.token,
                  {},
                  400,
                );
              },
            );
            await check(
              'ADMIN suspend/reactivate giữ rate và có audit reason',
              async () => {
                const suspended = await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/suspend`,
                  admin.token,
                  { reason: 'Kiểm tra hồ sơ fixture' },
                  200,
                );
                assert.equal(suspended.partner.status, 'SUSPENDED');
                const audit = await tx.auditLog.findFirstOrThrow({
                  where: {
                    entityId: partner.id,
                    action: 'PARTNER_SUSPENDED',
                  },
                });
                assert.equal(
                  audit.afterData.reason,
                  'Kiểm tra hồ sơ fixture',
                );
                const restored = await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/reactivate`,
                  admin.token,
                  undefined,
                  200,
                );
                assert.equal(restored.partner.status, 'APPROVED');
                assert.equal(restored.partner.commissionRate, '12.50');
              },
            );
            await check(
              'ADMIN đổi rate; STAFF OWNER bị chặn (403)',
              async () => {
                await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/commission-rate`,
                  owner.token,
                  { commissionRate: 8.25 },
                  403,
                );
                const result = await request(
                  'PATCH',
                  `/partners/admin/${partner.id}/commission-rate`,
                  admin.token,
                  { commissionRate: 8.25 },
                  200,
                );
                assert.equal(result.partner.commissionRate, '8.25');
              },
            );
            let second;
            await check(
              'ADMIN reject hồ sơ B, CUSTOMER role giữ nguyên',
              async () => {
                second = (
                  await request(
                    'POST',
                    '/partners/applications',
                    other.token,
                    payload('B'),
                    201,
                  )
                ).partner;
                partnerIds.push(second.id);
                const result = await request(
                  'PATCH',
                  `/partners/admin/${second.id}/reject`,
                  admin.token,
                  { reason: 'Cần bổ sung giấy phép' },
                  200,
                );
                assert.equal(result.partner.status, 'REJECTED');
                assert.equal(
                  (
                    await tx.user.findUniqueOrThrow({
                      where: { id: other.id },
                    })
                  ).role,
                  'CUSTOMER',
                );
              },
            );
            await check(
              'OWNER gửi lại hồ sơ REJECTED thành PENDING',
              async () => {
                const result = await request(
                  'PATCH',
                  `/partners/${second.id}/application`,
                  other.token,
                  payload('B'),
                  200,
                );
                assert.equal(result.partner.status, 'PENDING');
                assert.equal(result.partner.rejectionReason, null);
              },
            );
            await check(
              'Thu hồi OWNER membership: JWT cũ mất quyền detail/update',
              async () => {
                await tx.partnerMember.update({
                  where: {
                    partnerId_userId: {
                      partnerId: second.id,
                      userId: other.id,
                    },
                  },
                  data: { isActive: false },
                });
                await request(
                  'GET',
                  `/partners/${second.id}`,
                  other.token,
                  undefined,
                  404,
                );
                await request(
                  'PATCH',
                  `/partners/${second.id}/application`,
                  other.token,
                  payload('B'),
                  404,
                );
              },
            );
            await check(
              'User BANNED: JwtStrategy chặn JWT cũ (401)',
              async () => {
                await tx.user.update({
                  where: { id: other.id },
                  data: { status: 'BANNED' },
                });
                await request(
                  'GET',
                  '/partners/me',
                  other.token,
                  undefined,
                  401,
                );
              },
            );
            await check(
              'ADMIN đổi thành CUSTOMER: JWT cũ mất quyền admin (403)',
              async () => {
                await tx.user.update({
                  where: { id: admin.id },
                  data: { role: 'CUSTOMER' },
                });
                await request(
                  'GET',
                  '/partners/admin',
                  admin.token,
                  undefined,
                  403,
                );
              },
            );
          } finally {
            await app.close();
          }
          throw new RollbackFixture();
        },
        { isolationLevel: 'Serializable', maxWait: 10000, timeout: 180000 },
      );
    } catch (error) {
      if (!(error instanceof RollbackFixture)) throw error;
    }
    await check(
      'Outer rollback: không còn user/partner/member/audit fixture',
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
          await prisma.partnerMember.count({
            where: { userId: { in: userIds } },
          }),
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
      `Hoàn tất ${passed} scenario PartnersModule/HTTP/JWT/DTO/PostgreSQL; fixture đã rollback.`,
    );
    console.log(
      'Chưa test full AppModule đang chạy, commit, worker hoặc concurrency.',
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