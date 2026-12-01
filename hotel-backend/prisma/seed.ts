import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  BedType,
  HotelModuleCode,
  HotelStatus,
  PartnerMemberRole,
  PartnerStatus,
  Prisma,
  PrismaClient,
  RoomStatus,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/client.js';

// Chỉ gán khách sạn mẫu đã có trong seed cũ; không gán hàng loạt hotel khác.
const FIXTURES = [
  {
    key: 'staffA',
    partnerCode: 'SEED_PARTNER_A',
    partnerName: 'Đối tác mẫu A',
    partnerEmail: 'partner-a@smarthotel.local',
    hotelSlug: 'smart-hotel-saigon',
    hotelName: 'Smart Hotel Sài Gòn',
    addressLine: '123 Nguyễn Huệ, Quận 1',
  },
  {
    key: 'staffB',
    partnerCode: 'SEED_PARTNER_B',
    partnerName: 'Đối tác mẫu B',
    partnerEmail: 'partner-b@smarthotel.local',
    hotelSlug: 'smart-hotel-test-b',
    hotelName: 'Smart Hotel Test B',
    addressLine: 'Khách sạn mẫu B phục vụ kiểm thử',
  },
] as const;

const ACCOUNT_SPECS = [
  { key: 'admin', prefix: 'SEED_ADMIN', name: 'Quản trị viên hệ thống', role: UserRole.ADMIN },
  { key: 'customer', prefix: 'SEED_CUSTOMER', name: 'Khách hàng kiểm thử', role: UserRole.CUSTOMER },
  { key: 'staffA', prefix: 'SEED_STAFF_A', name: 'Nhân viên kiểm thử A', role: UserRole.STAFF },
  { key: 'staffB', prefix: 'SEED_STAFF_B', name: 'Nhân viên kiểm thử B', role: UserRole.STAFF },
] as const;

type AccountKey = (typeof ACCOUNT_SPECS)[number]['key'];
type AccountInput = {
  email: string;
  password: string;
  fullName: string;
  role: UserRole;
  passwordHash: string;
};
type Accounts = Record<AccountKey, AccountInput>;
type SeedReport = {
  accounts: { email: string; role: UserRole; action: string }[];
  fixtures: {
    partnerCode: string;
    partnerId: string;
    hotelSlug: string;
    hotelId: string;
    staffEmail: string;
    backfilled: boolean;
    roomCount: number;
  }[];
  unassignedHotelCount: number;
  unassignedHotels: { id: string; name: string; slug: string }[];
};

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Thiếu ${name} trong .env. Không gửi mật khẩu/.env lên chat.`);
  }
  return value;
}

async function prepareAccounts(): Promise<Accounts> {
  const inputs = ACCOUNT_SPECS.map((spec) => {
    // Giữ nguyên chữ hoa/thường trong email để khớp seed cũ của project.
    const email = requiredEnv(`${spec.prefix}_EMAIL`).trim();
    const password = requiredEnv(`${spec.prefix}_PASSWORD`);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error(`${spec.prefix}_EMAIL không hợp lệ.`);
    }
    if (Buffer.byteLength(password, 'utf8') > 72) {
      throw new Error(`${spec.prefix}_PASSWORD vượt giới hạn 72 byte của bcrypt.`);
    }
    return { ...spec, email, password };
  });

  if (new Set(inputs.map((input) => input.email.toLowerCase())).size !== inputs.length) {
    throw new Error('ADMIN, CUSTOMER, STAFF A và STAFF B phải có email khác nhau.');
  }

  const accounts = {} as Accounts;
  for (const input of inputs) {
    accounts[input.key] = {
      email: input.email,
      password: input.password,
      fullName: input.name,
      role: input.role,
      passwordHash: await bcrypt.hash(input.password, 12),
    };
  }
  return accounts;
}

// Các bảng mới nằm trong public của Supabase. Không ghi dữ liệu tenant nếu
// anon/authenticated có quyền truy cập bảng mà RLS đang tắt.
async function assertPartnerTablesProtected(tx: Prisma.TransactionClient): Promise<void> {
  const tables = await tx.$queryRaw<{
    tableName: string;
    rlsEnabled: boolean;
    apiHasAccess: boolean;
    backendBypassesRls: boolean;
  }[]>`
    SELECT c.relname AS "tableName",
           c.relrowsecurity AS "rlsEnabled",
           EXISTS (
             SELECT 1
             FROM pg_roles r
             WHERE r.rolname IN ('anon', 'authenticated')
               AND has_table_privilege(r.oid, c.oid, 'SELECT,INSERT,UPDATE,DELETE')
           ) AS "apiHasAccess",
           EXISTS (
             SELECT 1
             FROM pg_roles backend
             WHERE backend.rolname = current_user
               AND (
                 backend.rolsuper OR backend.rolbypassrls OR
                 (c.relowner = backend.oid AND NOT c.relforcerowsecurity)
               )
           ) AS "backendBypassesRls"
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relname IN ('partners', 'partner_members', 'hotel_modules', 'platform_commissions')
  `;

  if (tables.length !== 4) {
    throw new Error('DB đang kết nối chưa có đủ 4 bảng multi-tenant. Kiểm tra DATABASE_URL.');
  }
  const exposed = tables.filter((table) => table.apiHasAccess && !table.rlsEnabled);
  if (exposed.length) {
    throw new Error(
      `Chưa seed: các bảng ${exposed.map((table) => table.tableName).join(', ')} ` +
      'đang có quyền cho anon/authenticated nhưng RLS tắt. ' +
      'Cần bảo vệ bằng migration riêng trước khi thêm dữ liệu; không sửa migration đã applied.',
    );
  }
  if (tables.some((table) => table.rlsEnabled && !table.backendBypassesRls)) {
    throw new Error(
      'DATABASE_URL đang dùng role chịu RLS. Seed này cần role backend/owner phù hợp; ' +
      'không dùng anon/authenticated và không tắt RLS để chạy seed.',
    );
  }
}

async function ensureAccount(tx: Prisma.TransactionClient, input: AccountInput) {
  const existing = await tx.user.findUnique({ where: { email: input.email } });
  if (existing) {
    if (existing.role !== input.role || existing.status !== UserStatus.ACTIVE) {
      throw new Error(
        `Tài khoản ${input.email} đã tồn tại nhưng không phải ${input.role}/ACTIVE. ` +
        'Seed không tự đổi role hoặc mở khóa tài khoản; hãy dùng email test khác.',
      );
    }
    if (!(await bcrypt.compare(input.password, existing.passwordHash))) {
      throw new Error(
        `Mật khẩu seed của ${input.email} không khớp tài khoản hiện có. ` +
        'Seed không đặt lại mật khẩu; cấu hình mật khẩu hiện tại hoặc dùng email mới.',
      );
    }
    return { user: existing, action: 'Giữ tài khoản và mật khẩu hiện có' };
  }
  const user = await tx.user.create({
    data: {
      email: input.email,
      passwordHash: input.passwordHash,
      fullName: input.fullName,
      role: input.role,
      status: UserStatus.ACTIVE,
    },
  });
  return { user, action: 'Tạo mới' };
}

async function ensureLocation(tx: Prisma.TransactionClient) {
  const province = await tx.province.findUnique({ where: { code: '79' } }) ??
    await tx.province.create({ data: { code: '79', name: 'Thành phố Hồ Chí Minh' } });
  const district = await tx.district.findUnique({ where: { code: '760' } }) ??
    await tx.district.create({
      data: { code: '760', name: 'Quận 1', provinceCode: province.code },
    });
  if (district.provinceCode !== province.code) {
    throw new Error('Địa bàn 760 đang thuộc tỉnh khác; seed không sửa dữ liệu địa bàn hiện có.');
  }
  return { provinceCode: province.code, districtCode: district.code };
}

async function ensureAmenities(tx: Prisma.TransactionClient) {
  const definitions = [
    { code: 'WIFI', name: 'Wi-Fi miễn phí', icon: 'wifi', category: 'GENERAL' },
    { code: 'BREAKFAST', name: 'Bữa sáng', icon: 'coffee', category: 'FOOD' },
    { code: 'POOL', name: 'Hồ bơi', icon: 'waves', category: 'RECREATION' },
    { code: 'PARKING', name: 'Bãi đỗ xe', icon: 'car', category: 'GENERAL' },
    { code: 'AIR_CONDITIONER', name: 'Điều hòa', icon: 'snowflake', category: 'ROOM' },
    { code: 'RECEPTION_24H', name: 'Lễ tân 24 giờ', icon: 'clock', category: 'SERVICE' },
  ];
  const ids: string[] = [];
  for (const data of definitions) {
    const amenity = await tx.amenity.findUnique({ where: { code: data.code } }) ??
      await tx.amenity.create({ data });
    ids.push(amenity.id);
  }
  return ids;
}

async function ensureInventory(tx: Prisma.TransactionClient, hotelId: string) {
  const definitions = [
    {
      slug: 'standard-room', name: 'Phòng Standard', basePrice: '650000',
      description: 'Phòng tiêu chuẩn dành cho hai khách.', maxAdults: 2,
      maxChildren: 1, bedType: BedType.QUEEN, bedCount: 1, areaSqm: '25',
      rooms: [{ roomNumber: '101', floor: 1 }, { roomNumber: '102', floor: 1 }],
    },
    {
      slug: 'deluxe-room', name: 'Phòng Deluxe', basePrice: '1200000',
      description: 'Phòng cao cấp có tầm nhìn thành phố.', maxAdults: 2,
      maxChildren: 2, bedType: BedType.KING, bedCount: 1, areaSqm: '38',
      rooms: [{ roomNumber: '201', floor: 2 }, { roomNumber: '202', floor: 2 }],
    },
  ];
  for (const definition of definitions) {
    const { rooms, ...data } = definition;
    const roomType = await tx.roomType.findUnique({
      where: { hotelId_slug: { hotelId, slug: data.slug } },
    }) ?? await tx.roomType.create({ data: { ...data, hotelId, isActive: true } });

    for (const room of rooms) {
      const existing = await tx.room.findUnique({
        where: { hotelId_roomNumber: { hotelId, roomNumber: room.roomNumber } },
      });
      if (!existing) {
        await tx.room.create({
          data: { ...room, hotelId, roomTypeId: roomType.id, status: RoomStatus.AVAILABLE, isActive: true },
        });
      }
      // Giữ nguyên roomType, floor, status, isActive của phòng đã có.
    }
  }
}

async function ensureStaffScope(
  tx: Prisma.TransactionClient,
  userId: string,
  email: string,
  partnerId: string,
  hotelId: string,
) {
  const otherHotel = await tx.hotelStaff.findFirst({
    where: { userId, isActive: true, hotelId: { not: hotelId } },
  });
  const otherPartner = await tx.partnerMember.findFirst({
    where: { userId, isActive: true, partnerId: { not: partnerId } },
  });
  if (otherHotel || otherPartner) {
    throw new Error(
      `${email} đang có assignment/membership ở khách sạn hoặc Partner khác. ` +
      'Dùng email test mới; seed không tự thu hồi quyền đang có.',
    );
  }
  const memberWhere = { partnerId_userId: { partnerId, userId } };
  const member = await tx.partnerMember.findUnique({ where: memberWhere });
  if (member && (!member.isActive || member.role !== PartnerMemberRole.STAFF)) {
    throw new Error(`${email}: membership hiện có không phải STAFF đang hoạt động; seed không sửa quyền.`);
  }
  const assignmentWhere = { hotelId_userId: { hotelId, userId } };
  const assignment = await tx.hotelStaff.findUnique({ where: assignmentWhere });
  if (assignment && !assignment.isActive) {
    throw new Error(`${email}: assignment đã bị vô hiệu hóa; seed không tự kích hoạt lại.`);
  }
  if (!member) {
    await tx.partnerMember.create({ data: { partnerId, userId, role: PartnerMemberRole.STAFF, isActive: true } });
  }
  if (!assignment) {
    await tx.hotelStaff.create({ data: { hotelId, userId, position: 'Nhân viên kiểm thử', isActive: true } });
  }
}

export async function seedFixtures(tx: Prisma.TransactionClient, inputs: Accounts): Promise<SeedReport> {
  await assertPartnerTablesProtected(tx);
  const admin = await ensureAccount(tx, inputs.admin);
  const customer = await ensureAccount(tx, inputs.customer);
  const staffA = await ensureAccount(tx, inputs.staffA);
  const staffB = await ensureAccount(tx, inputs.staffB);
  const staff = { staffA, staffB };

  const customerAssignment = await tx.hotelStaff.findFirst({
    where: { userId: customer.user.id, isActive: true },
  });
  const customerMembership = await tx.partnerMember.findFirst({
    where: { userId: customer.user.id, isActive: true },
  });
  if (customerAssignment || customerMembership) {
    throw new Error('CUSTOMER test đang có quyền vận hành; hãy chọn email CUSTOMER khác.');
  }

  const report: SeedReport = {
    accounts: [admin, customer, staffA, staffB].map(({ user, action }) => ({ email: user.email, role: user.role, action })),
    fixtures: [], unassignedHotelCount: 0, unassignedHotels: [],
  };
  const location = await ensureLocation(tx);
  const amenityIds = await ensureAmenities(tx);

  for (const fixture of FIXTURES) {
    const partner = await tx.partner.findUnique({ where: { code: fixture.partnerCode } }) ??
      await tx.partner.create({
        data: {
          code: fixture.partnerCode, name: fixture.partnerName, email: fixture.partnerEmail,
          phone: '02800000000', status: PartnerStatus.APPROVED, commissionRate: '10',
          approvedById: admin.user.id, approvedAt: new Date(),
        },
      });
    if (partner.name !== fixture.partnerName || partner.status !== PartnerStatus.APPROVED) {
      throw new Error(`${fixture.partnerCode} đã tồn tại với thông tin/trạng thái khác; seed không duyệt lại Partner.`);
    }

    let hotel = await tx.hotel.findUnique({ where: { slug: fixture.hotelSlug } });
    let backfilled = false;
    if (!hotel) {
      hotel = await tx.hotel.create({
        data: {
          ...location, partnerId: partner.id, name: fixture.hotelName, slug: fixture.hotelSlug,
          description: 'Khách sạn mẫu phục vụ quá trình phát triển hệ thống.',
          addressLine: fixture.addressLine, starRating: 4,
          latitude: '10.7731000', longitude: '106.7031000',
          phone: '02800000000', email: fixture.partnerEmail,
          checkInTime: new Date('1970-01-01T14:00:00.000Z'),
          checkOutTime: new Date('1970-01-01T12:00:00.000Z'), status: HotelStatus.ACTIVE,
        },
      });
    } else if (hotel.partnerId === null) {
      const linked = await tx.hotel.updateMany({
        where: { id: hotel.id, partnerId: null }, data: { partnerId: partner.id },
      });
      if (linked.count !== 1) {
        throw new Error(`Hotel ${fixture.hotelSlug} vừa thay đổi Partner; chạy lại seed sau khi kiểm tra.`);
      }
      hotel = { ...hotel, partnerId: partner.id };
      backfilled = true;
    } else if (hotel.partnerId !== partner.id) {
      throw new Error(`Hotel ${fixture.hotelSlug} đã thuộc Partner khác; seed không chuyển tenant.`);
    }

    for (const amenityId of amenityIds) {
      const existing = await tx.hotelAmenity.findUnique({
        where: { hotelId_amenityId: { hotelId: hotel.id, amenityId } },
      });
      if (!existing) {
        await tx.hotelAmenity.create({ data: { hotelId: hotel.id, amenityId } });
      }
    }
    await ensureInventory(tx, hotel.id);
    const actor = staff[fixture.key];
    await ensureStaffScope(tx, actor.user.id, actor.user.email, partner.id, hotel.id);

    // Chưa có bảng/service nghiệp vụ cho hai module này, nên tạo công tắc ở trạng thái tắt.
    for (const code of [HotelModuleCode.PRODUCTS, HotelModuleCode.VEHICLE_RENTAL]) {
      const existing = await tx.hotelModule.findUnique({ where: { hotelId_code: { hotelId: hotel.id, code } } });
      if (!existing) {
        await tx.hotelModule.create({ data: { hotelId: hotel.id, code, isEnabled: false } });
      }
    }
    report.fixtures.push({
      partnerCode: partner.code, partnerId: partner.id, hotelSlug: hotel.slug,
      hotelId: hotel.id, staffEmail: actor.user.email, backfilled,
      roomCount: await tx.room.count({ where: { hotelId: hotel.id } }),
    });
  }

  report.unassignedHotelCount = await tx.hotel.count({ where: { partnerId: null } });
  report.unassignedHotels = await tx.hotel.findMany({
    where: { partnerId: null }, select: { id: true, name: true, slug: true },
    orderBy: { slug: 'asc' }, take: 20,
  });
  return report;
}

class DryRunRollback extends Error {
  constructor(public readonly report: SeedReport) {
    super('DRY_RUN_ROLLBACK');
  }
}

export async function runSeed(prisma: PrismaClient, inputs: Accounts, dryRun: boolean): Promise<SeedReport> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const report = await seedFixtures(tx, inputs);
        if (dryRun) throw new DryRunRollback(report);
        return report;
      }, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10000,
        timeout: 60000,
      });
    } catch (error) {
      if (error instanceof DryRunRollback) return error.report;
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034' && attempt < 2
      ) continue;
      throw error;
    }
  }
  throw new Error('Không hoàn thành seed sau khi thử lại transaction.');
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Đây là seed tài khoản kiểm thử; không chạy trên môi trường production.');
  }
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--dry-run')) {
    throw new Error('Tham số không hợp lệ. Seed hỗ trợ --dry-run hoặc không có tham số.');
  }
  const connectionString = requiredEnv('DATABASE_URL');
  const inputs = await prepareAccounts();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const dryRun = args.includes('--dry-run');
  try {
    const report = await runSeed(prisma, inputs, dryRun);
    console.log(dryRun
      ? 'DRY RUN hoàn tất: transaction đã rollback, không lưu dữ liệu seed.'
      : 'Seed multi-tenant thành công.');
    console.table(report.accounts);
    console.table(report.fixtures);
    if (report.unassignedHotelCount) {
      console.log(`Còn ${report.unassignedHotelCount} hotel chưa có Partner. Giữ nguyên; tối đa 20 hotel hiển thị bên dưới.`);
      console.table(report.unassignedHotels);
    }
    console.log('STAFF A/B có membership STAFF và assignment riêng; seed không tạo OWNER.');
    console.log('Chưa tạo booking/payment/commission. Kiểm tra API tenant isolation là bước riêng.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Không in toàn bộ đối tượng lỗi của adapter để tránh lộ thông tin kết nối.
  console.error('Seed thất bại:', error instanceof Error ? error.message : 'Lỗi không xác định');
  process.exitCode = 1;
});
