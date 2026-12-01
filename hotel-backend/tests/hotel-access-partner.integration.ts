import 'dotenv/config';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PartnerStatus,
  Prisma,
  PrismaClient,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/client.js';

// Test service với PostgreSQL thật, không gọi HTTP và không tạo booking/payment.
// Các tình huống thay đổi trạng thái chỉ tác động fixture seed trong transaction
// rồi rollback. Chạy trên DB phát triển/kiểm thử khi không có thao tác khác trên fixture.

class RollbackScenario extends Error {}

async function findAccessSource(): Promise<string> {
  const matches: string[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() && entry.name !== 'generated' && entry.name !== 'node_modules') {
        await visit(file);
      } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        const source = await readFile(file, 'utf8');
        if (/\bexport\s+class\s+HotelAccessService\b/.test(source)) matches.push(file);
      }
    }
  }
  await visit(path.resolve('src'));
  if (matches.length !== 1) {
    throw new Error(`Cần đúng một file export HotelAccessService trong src; tìm thấy ${matches.length}.`);
  }
  return matches[0];
}

function emailEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Thiếu ${name} trong .env.`);
  return value;
}

async function expectForbidden(action: () => Promise<unknown>): Promise<void> {
  await assert.rejects(action, (error: unknown) => {
    const candidate = error as { getStatus?: () => number };
    return typeof candidate?.getStatus === 'function' && candidate.getStatus() === 403;
  });
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Không chạy test fixture trên production.');
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Thiếu DATABASE_URL.');
  const sourcePath = await findAccessSource();
  const { HotelAccessService } = await import(pathToFileURL(sourcePath).href);
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  let passed = 0;

  try {
    const account = async (name: string, role: UserRole) => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { email: emailEnv(name) },
        select: { id: true, email: true, fullName: true, role: true, status: true },
      });
      assert.equal(user.role, role, `${name} sai role.`);
      assert.equal(user.status, UserStatus.ACTIVE, `${name} không ACTIVE.`);
      return user;
    };
    const admin = await account('SEED_ADMIN_EMAIL', UserRole.ADMIN);
    const customer = await account('SEED_CUSTOMER_EMAIL', UserRole.CUSTOMER);
    const staffA = await account('SEED_STAFF_A_EMAIL', UserRole.STAFF);
    const staffB = await account('SEED_STAFF_B_EMAIL', UserRole.STAFF);
    const hotelA = await prisma.hotel.findUniqueOrThrow({ where: { slug: 'smart-hotel-saigon' } });
    const hotelB = await prisma.hotel.findUniqueOrThrow({ where: { slug: 'smart-hotel-test-b' } });
    const partnerA = await prisma.partner.findUniqueOrThrow({ where: { code: 'SEED_PARTNER_A' } });
    const partnerB = await prisma.partner.findUniqueOrThrow({ where: { code: 'SEED_PARTNER_B' } });
    assert.equal(hotelA.partnerId, partnerA.id);
    assert.equal(hotelB.partnerId, partnerB.id);
    assert.notEqual(partnerA.id, partnerB.id);
    assert.equal(partnerA.status, PartnerStatus.APPROVED);
    assert.equal(partnerB.status, PartnerStatus.APPROVED);
    const access = new HotelAccessService(prisma);

    async function check(name: string, action: () => Promise<void>) {
      await action();
      passed += 1;
      console.log(`PASS: ${name}`);
    }

    // Luôn rollback cả khi scenario pass; nếu assertion lỗi Prisma cũng rollback.
    async function rolledBackScenario(
      action: (tx: Prisma.TransactionClient) => Promise<void>,
    ) {
      try {
        await prisma.$transaction(async (tx) => {
          await action(tx);
          throw new RollbackScenario();
        }, { maxWait: 10000, timeout: 30000 });
      } catch (error) {
        if (!(error instanceof RollbackScenario)) throw error;
      }
    }

    await check('STAFF A truy cập Hotel A', () => access.assertCanOperateHotel(staffA, hotelA.id));
    await check('STAFF B truy cập Hotel B', () => access.assertCanOperateHotel(staffB, hotelB.id));
    await check('STAFF A bị từ chối Hotel B', () => expectForbidden(() => access.assertCanOperateHotel(staffA, hotelB.id)));
    await check('STAFF B bị từ chối Hotel A', () => expectForbidden(() => access.assertCanOperateHotel(staffB, hotelA.id)));
    await check('ADMIN bị từ chối vận hành Hotel A', () => expectForbidden(() => access.assertCanOperateHotel(admin, hotelA.id)));
    await check('CUSTOMER bị từ chối vận hành Hotel A', () => expectForbidden(() => access.assertCanOperateHotel(customer, hotelA.id)));
    await check('ADMIN đọc toàn nền tảng', async () => { assert.equal(await access.getReadableHotelIds(admin), null); });
    await check('CUSTOMER không đọc danh sách quản lý', () => expectForbidden(() => access.getReadableHotelIds(customer)));
    await check('STAFF A chỉ đọc Hotel A', async () => { assert.deepEqual(await access.getReadableHotelIds(staffA), [hotelA.id]); });
    await check('STAFF B chỉ đọc Hotel B', async () => { assert.deepEqual(await access.getReadableHotelIds(staffB), [hotelB.id]); });

    for (const status of [PartnerStatus.PENDING, PartnerStatus.REJECTED, PartnerStatus.SUSPENDED, PartnerStatus.INACTIVE]) {
      await check(`Partner ${status} bị chặn trong transaction`, () => rolledBackScenario(async (tx) => {
        await tx.partner.update({ where: { id: partnerA.id }, data: { status } });
        await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelA.id, tx));
        assert.deepEqual(await access.getReadableHotelIds(staffA, tx), []);
        await access.assertCanOperateHotel(staffB, hotelB.id, tx);
        assert.equal(await access.getReadableHotelIds(admin, tx), null);
      }));
    }
    await check('membership bị thu hồi bị chặn trong transaction', () => rolledBackScenario(async (tx) => {
      await tx.partnerMember.update({
        where: { partnerId_userId: { partnerId: partnerA.id, userId: staffA.id } },
        data: { isActive: false },
      });
      await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelA.id, tx));
      assert.deepEqual(await access.getReadableHotelIds(staffA, tx), []);
    }));
    await check('assignment bị thu hồi bị chặn trong transaction', () => rolledBackScenario(async (tx) => {
      await tx.hotelStaff.update({
        where: { hotelId_userId: { hotelId: hotelA.id, userId: staffA.id } },
        data: { isActive: false },
      });
      await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelA.id, tx));
      assert.deepEqual(await access.getReadableHotelIds(staffA, tx), []);
    }));
    await check('membership sai Partner không cấp quyền dù có assignment', () => rolledBackScenario(async (tx) => {
      await tx.hotelStaff.upsert({
        where: { hotelId_userId: { hotelId: hotelB.id, userId: staffA.id } },
        update: { isActive: true },
        create: { hotelId: hotelB.id, userId: staffA.id, isActive: true },
      });
      await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelB.id, tx));
      assert.deepEqual(await access.getReadableHotelIds(staffA, tx), [hotelA.id]);
    }));
    await check('hotel không có Partner bị chặn', () => rolledBackScenario(async (tx) => {
      await tx.hotel.update({ where: { id: hotelA.id }, data: { partnerId: null } });
      await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelA.id, tx));
      assert.deepEqual(await access.getReadableHotelIds(staffA, tx), []);
    }));
    await check('user bị BANNED trong DB bị chặn dù actor giữ role cũ', () => rolledBackScenario(async (tx) => {
      await tx.user.update({ where: { id: staffA.id }, data: { status: UserStatus.BANNED } });
      await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelA.id, tx));
    }));
    await check('user đổi role trong DB bị chặn dù actor giữ role cũ', () => rolledBackScenario(async (tx) => {
      await tx.user.update({ where: { id: staffA.id }, data: { role: UserRole.CUSTOMER } });
      await expectForbidden(() => access.assertCanOperateHotel(staffA, hotelA.id, tx));
    }));
    await check('quyền A/B khôi phục sau rollback', async () => {
      await access.assertCanOperateHotel(staffA, hotelA.id);
      await access.assertCanOperateHotel(staffB, hotelB.id);
      const after = await prisma.partner.findUniqueOrThrow({ where: { id: partnerA.id } });
      assert.equal(after.status, PartnerStatus.APPROVED);
      assert.deepEqual(await access.getReadableHotelIds(staffA), [hotelA.id]);
    });
    console.log(`Hoàn tất ${passed} kiểm tra HotelAccess trên PostgreSQL thật.`);
    console.log('Các thay đổi fixture trong scenario đã rollback. Đây chưa phải test HTTP/JWT.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Integration test thất bại:', error instanceof Error ? error.message : 'Lỗi không xác định');
  process.exitCode = 1;
});
