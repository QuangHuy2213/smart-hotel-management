import { getBookingRoomSelections } from '../bookings/dto/create-booking-hold.dto.js';
import { quoteRoomNights } from '../room-types/rate-calendar.service.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  BookingStatus,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  UserRole,
  UserStatus,
  VoucherDiscountType,
} from '../generated/prisma/client.js';
import type { HotelVoucher } from '../generated/prisma/client.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import {
  bookableHotelWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateVoucherDto,
  PreviewVoucherDto,
  QueryVouchersDto,
  UpdateVoucherDto,
} from './vouchers.controller.js';
type Client = Prisma.TransactionClient;

function consumedWhere(): Prisma.BookingWhereInput {
  return {
    OR: [
      {
        status: {
          in: [
            BookingStatus.CONFIRMED,
            BookingStatus.CHECKED_IN,
            BookingStatus.CHECKED_OUT,
            BookingStatus.NO_SHOW,
          ],
        },
      },
      {
        payments: {
          some: {
            purpose: PaymentPurpose.ROOM_BOOKING,
            status: {
              in: [
                PaymentStatus.SUCCESS,
                PaymentStatus.PARTIALLY_REFUNDED,
                PaymentStatus.REFUNDED,
              ],
            },
          },
        },
      },
    ],
  };
}
function reservedWhere(now: Date): Prisma.BookingWhereInput {
  return {
    AND: [
      { NOT: consumedWhere() },
      {
        OR: [
          {
            status: BookingStatus.PENDING_PAYMENT,
            OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
          },
          // Giao dịch VNPay chưa rõ kết quả vẫn giữ lượt, kể cả hold đã hết giờ.
          // Không trả lượt cho người khác rồi tiếp tục chấp nhận IPN đến muộn.
          {
            payments: {
              some: {
                purpose: PaymentPurpose.ROOM_BOOKING,
                method: PaymentMethod.VNPAY,
                status: PaymentStatus.PENDING,
              },
            },
          },
        ],
      },
    ],
  };
}
export function countedWhere(now: Date): Prisma.BookingWhereInput {
  return { OR: [consumedWhere(), reservedWhere(now)] };
}
function amount(value: string, zero = false) {
  if (typeof value !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(value))
    throw new BadRequestException('Số tiền phải là chuỗi số, tối đa 2 số lẻ');
  const result = new Prisma.Decimal(value);
  if (result.lt(0) || (!zero && result.lte(0)))
    throw new BadRequestException('Giá trị giảm phải lớn hơn 0');
  return result;
}
export function normalizeVoucherCode(value: string | undefined): string {
  if (value === undefined) return '';
  if (typeof value !== 'string')
    throw new BadRequestException('Mã giảm giá không hợp lệ');
  const result = value.trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,24}$/.test(result))
    throw new BadRequestException('Mã gồm 4–24 chữ, số, dấu gạch ngang hoặc gạch dưới');
  return result;
}
function calculate(voucher: HotelVoucher, subtotal: Prisma.Decimal, nights: number) {
  if (subtotal.lt(voucher.minSubtotal))
    throw new ConflictException(
      `Mã yêu cầu tiền phòng từ ${voucher.minSubtotal.toFixed(0)} VND`,
    );
  if (nights < voucher.minNights)
    throw new ConflictException(`Mã yêu cầu lưu trú tối thiểu ${voucher.minNights} đêm`);
  let discount =
    voucher.discountType === VoucherDiscountType.PERCENT
      ? subtotal
          .mul(voucher.discountValue)
          .div(100)
          .toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN)
      : voucher.discountValue;
  if (voucher.maxDiscount) discount = Prisma.Decimal.min(discount, voucher.maxDiscount);
  if (discount.lte(0) || discount.gte(subtotal))
    throw new ConflictException(
      'Mức giảm phải nhỏ hơn tiền phòng; booking này chưa phù hợp với mã',
    );
  return discount;
}
function snapshot(voucher: HotelVoucher): Prisma.InputJsonObject {
  return {
    id: voucher.id,
    code: voucher.code,
    title: voucher.title,
    discountType: voucher.discountType,
    discountValue: voucher.discountValue.toFixed(2),
    minSubtotal: voucher.minSubtotal.toFixed(2),
    maxDiscount: voucher.maxDiscount?.toFixed(2) ?? null,
    minNights: voucher.minNights,
    startsAt: voucher.startsAt.toISOString(),
    endsAt: voucher.endsAt.toISOString(),
  };
}

/** Chỉ reserve=true khi tạo hold mới, trong transaction Serializable của booking. */
export async function resolveHotelVoucher(
  tx: Client,
  input: {
    userId: string;
    hotelId: string;
    code: string;
    subtotal: Prisma.Decimal;
    nights: number;
  },
  reserve = false,
) {
  const user = await tx.user.findUnique({
    where: { id: input.userId },
    select: { role: true, status: true },
  });
  if (!user || user.role !== UserRole.CUSTOMER || user.status !== UserStatus.ACTIVE)
    throw new ForbiddenException('Tài khoản khách hàng không còn hiệu lực');
  const code = normalizeVoucherCode(input.code);
  const initial = await tx.hotelVoucher.findUnique({
    where: { hotelId_code: { hotelId: input.hotelId, code } },
  });
  if (!initial)
    throw new NotFoundException('Mã giảm giá không tồn tại tại khách sạn này');
  if (reserve)
    await tx.$queryRaw`SELECT id FROM hotel_vouchers WHERE id = ${initial.id}::uuid FOR UPDATE`;
  const voucher = await tx.hotelVoucher.findUniqueOrThrow({ where: { id: initial.id } });
  if (voucher.reservedForUserId && voucher.reservedForUserId !== input.userId)
    throw new NotFoundException('Mã giảm giá không tồn tại tại khách sạn này');
  const now = new Date();
  if (!voucher.isActive || voucher.startsAt > now || voucher.endsAt <= now)
    throw new ConflictException(
      'Mã đang tạm ngưng, chưa đến thời gian dùng hoặc đã hết hạn',
    );
  const discount = calculate(voucher, input.subtotal, input.nights);
  const quotaWhere = { voucherId: voucher.id, ...countedWhere(now) };
  const all = await tx.booking.count({ where: quotaWhere });
  const mine = await tx.booking.count({ where: { ...quotaWhere, userId: input.userId } });
  if (all >= voucher.usageLimit)
    throw new ConflictException('Mã đã hết lượt hoặc các lượt còn lại đang được giữ');
  if (mine >= voucher.perUserLimit)
    throw new ConflictException('Bạn đã đạt số lượt dùng/giữ của mã này');
  if (reserve) {
    // Tạo xung đột ghi cho transaction có snapshot cũ sau khi chờ khóa.
    // Retry toàn transaction booking, không tái dùng kết quả quota cũ.
    await tx.hotelVoucher.update({
      where: { id: voucher.id },
      data: { reservationVersion: { increment: 1 } },
    });
  }
  return {
    voucherId: voucher.id,
    snapshot: snapshot(voucher),
    discount,
    subtotal: input.subtotal.toFixed(2),
    discountAmount: discount.toFixed(2),
    totalAmount: input.subtotal.minus(discount).toFixed(2),
    code: voucher.code,
    title: voucher.title,
  };
}

@Injectable()
export class VouchersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
  ) {}

  async publicForHotel(hotelId: string, page: number, limit: number) {
    return this.prisma.$transaction(
      async (tx) => {
        const hotel = await tx.hotel.findFirst({
          where: { id: hotelId, ...bookableHotelWhere() },
          select: { id: true },
        });
        if (!hotel) throw new NotFoundException('Khách sạn không còn nhận đặt phòng');
        const now = new Date();
        const where: Prisma.HotelVoucherWhereInput = {
          reservedForUserId: null,
          hotelId,
          isActive: true,
          startsAt: { lte: now },
          endsAt: { gt: now },
        };
        const rows = await tx.hotelVoucher.findMany({
          where,
          skip: (page - 1) * limit,
          take: limit,
          orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
          select: {
            id: true,
            code: true,
            title: true,
            discountType: true,
            discountValue: true,
            minSubtotal: true,
            maxDiscount: true,
            minNights: true,
            startsAt: true,
            endsAt: true,
            perUserLimit: true,
            usageLimit: true,
          },
        });
        const total = await tx.hotelVoucher.count({ where });
        const counts = await tx.booking.groupBy({
          by: ['voucherId'],
          where: { voucherId: { in: rows.map((row) => row.id) }, ...countedWhere(now) },
          _count: { _all: true },
        });
        return {
          data: rows.map((row) => ({
            id: row.id,
            code: row.code,
            title: row.title,
            discountType: row.discountType,
            discountValue: row.discountValue.toFixed(2),
            minSubtotal: row.minSubtotal.toFixed(2),
            maxDiscount: row.maxDiscount?.toFixed(2) ?? null,
            minNights: row.minNights,
            startsAt: row.startsAt,
            endsAt: row.endsAt,
            perUserLimit: row.perUserLimit,
            available:
              (counts.find((item) => item.voucherId === row.id)?._count._all ?? 0) <
              row.usageLimit,
          })),
          meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20000 },
    );
  }

  async preview(actor: AuthenticatedUser, dto: PreviewVoucherDto) {
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Chỉ khách hàng kiểm tra mã thanh toán');
    const selections = getBookingRoomSelections(dto);
    const checkIn = new Date(`${dto.checkIn}T00:00:00Z`),
      checkOut = new Date(`${dto.checkOut}T00:00:00Z`);
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const nights = (checkOut.getTime() - checkIn.getTime()) / 86400000;
    if (
      !Number.isFinite(nights) ||
      checkIn.toISOString().slice(0, 10) !== dto.checkIn ||
      checkOut.toISOString().slice(0, 10) !== dto.checkOut ||
      dto.checkIn < today ||
      !Number.isInteger(nights) ||
      nights < 1 ||
      nights > 30
    )
      throw new BadRequestException('Chọn khoảng ngày hợp lệ từ hôm nay, tối đa 30 đêm');
    return this.prisma.$transaction(
      async (tx) => {
        const types = await tx.roomType.findMany({
          where: {
            id: { in: selections.map((selection) => selection.roomTypeId) },
            isActive: true,
            hotel: { is: bookableHotelWhere() },
          },
          select: { id: true, hotelId: true, basePrice: true },
        });
        if (types.length !== selections.length)
          throw new NotFoundException('Có hạng phòng không còn nhận đặt');
        const type = types[0];
        if (types.some((item) => item.hotelId !== type.hotelId))
          throw new BadRequestException('Các phòng phải cùng khách sạn');
        let subtotal = new Prisma.Decimal(0);
        let nightlyPrices: Awaited<ReturnType<typeof quoteRoomNights>>['nightlyPrices'] | undefined;
        for (const item of types) {
          const selection = selections.find((row) => row.roomTypeId === item.id)!;
          const quote = await quoteRoomNights(tx, item, checkIn, checkOut);
          subtotal = subtotal.plus(quote.subtotal.mul(selection.roomCount));
          if (types.length === 1) nightlyPrices = quote.nightlyPrices;
        }
        if (subtotal.gt('9999999999999.99'))
          throw new BadRequestException('Tổng tiền vượt giới hạn cho một booking');
        const result = await resolveHotelVoucher(tx, {
          userId: actor.id,
          hotelId: type.hotelId,
          code: dto.code,
          subtotal,
          nights,
        });
        return {
          message: 'Mã phù hợp. Mức giảm sẽ được chốt khi giữ phòng thành công',
          code: result.code,
          title: result.title,
          subtotal: result.subtotal,
          discountAmount: result.discountAmount,
          totalAmount: result.totalAmount,
          nightlyPrices,
          currency: 'VND',
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }

  async list(actor: AuthenticatedUser, query: QueryVouchersDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const ids = await this.access.readableIds(actor, tx);
        if (query.hotelId && ids !== null && !ids.includes(query.hotelId))
          throw new ForbiddenException('Bạn không có quyền xem ưu đãi khách sạn này');
        const now = new Date();
        const where: Prisma.HotelVoucherWhereInput = {
          ...(ids !== null && { hotelId: { in: ids } }),
          ...(query.hotelId && { AND: [{ hotelId: query.hotelId }] }),
          ...(query.search?.trim() && {
            OR: [
              { code: { contains: query.search.trim(), mode: 'insensitive' } },
              { title: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }),
          ...(query.state === 'INACTIVE' && { isActive: false }),
          ...(query.state === 'LIVE' && {
            isActive: true,
            startsAt: { lte: now },
            endsAt: { gt: now },
          }),
          ...(query.state === 'UPCOMING' && { isActive: true, startsAt: { gt: now } }),
          ...(query.state === 'ENDED' && { isActive: true, endsAt: { lte: now } }),
        };
        const vouchers = await tx.hotelVoucher.findMany({
          where,
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          include: { hotel: { select: { id: true, name: true } } },
        });
        const total = await tx.hotelVoucher.count({ where });
        const voucherIds = vouchers.map((row) => row.id);
        const used = await tx.booking.groupBy({
          by: ['voucherId'],
          where: { voucherId: { in: voucherIds }, ...consumedWhere() },
          _count: { _all: true },
          _sum: { discountAmount: true },
        });
        const held = await tx.booking.groupBy({
          by: ['voucherId'],
          where: { voucherId: { in: voucherIds }, ...reservedWhere(now) },
          _count: { _all: true },
        });
        const data = vouchers.map(({ reservationVersion: _private, ...row }) => {
          const usage = used.find((item) => item.voucherId === row.id);
          const reservation = held.find((item) => item.voucherId === row.id);
          const usedCount = usage?._count._all ?? 0,
            reservedCount = reservation?._count._all ?? 0;
          return {
            ...row,
            usedCount,
            reservedCount,
            remaining: Math.max(0, row.usageLimit - usedCount - reservedCount),
            discountOnConfirmed: usage?._sum.discountAmount?.toFixed(2) ?? '0.00',
          };
        });
        return {
          data,
          meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20000 },
    );
  }

  async create(actor: AuthenticatedUser, dto: CreateVoucherDto) {
    this.access.assertStaff(actor);
    const code = normalizeVoucherCode(dto.code),
      terms = this.terms(dto);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, dto.hotelId, tx);
      const voucher = await tx.hotelVoucher.create({
        data: { ...terms, code, hotelId: dto.hotelId, createdById: actor.id },
      });
      await this.audit(tx, actor, 'VOUCHER_CREATED', voucher);
      return { message: 'Đã tạo mã giảm giá', voucher };
    });
  }
  async update(actor: AuthenticatedUser, id: string, dto: UpdateVoucherDto) {
    this.access.assertStaff(actor);
    const terms = this.terms(dto);
    return this.write(async (tx) => {
      const before = await this.scoped(actor, id, tx);
      await tx.$queryRaw`SELECT id FROM hotel_vouchers WHERE id = ${id}::uuid FOR UPDATE`;
      if (before.revision !== dto.revision)
        throw new ConflictException('Mã vừa được sửa. Hãy mở lại biểu mẫu');
      const counted = { voucherId: id, ...countedWhere(new Date()) };
      const total = await tx.booking.count({ where: counted });
      const top = await tx.booking.groupBy({
        by: ['userId'],
        where: counted,
        _count: { _all: true },
        orderBy: { _count: { userId: 'desc' } },
        take: 1,
      });
      if (dto.usageLimit < total || dto.perUserLimit < (top[0]?._count._all ?? 0))
        throw new ConflictException(
          'Hạn mức mới thấp hơn số lượt đã xác nhận hoặc đang giữ',
        );
      const voucher = await tx.hotelVoucher.update({
        where: { id, revision: dto.revision },
        data: { ...terms, revision: { increment: 1 } },
      });
      await this.audit(tx, actor, 'VOUCHER_UPDATED', voucher, before);
      return { message: 'Đã cập nhật điều kiện cho lượt đặt mới', voucher };
    });
  }
  async disable(actor: AuthenticatedUser, id: string) {
    this.access.assertStaff(actor);
    return this.write(async (tx) => {
      const before = await this.scoped(actor, id, tx);
      if (!before.isActive) return { message: 'Mã đã tạm ngưng' };
      const voucher = await tx.hotelVoucher.update({
        where: { id },
        data: { isActive: false, revision: { increment: 1 } },
      });
      await this.audit(tx, actor, 'VOUCHER_DISABLED', voucher, before);
      return { message: 'Đã tạm ngưng mã cho lượt đặt mới' };
    });
  }
  async remove(actor: AuthenticatedUser, id: string) {
    this.access.assertStaff(actor);
    return this.write(async (tx) => {
      const before = await this.scoped(actor, id, tx);
      if (before.reservedForUserId || await tx.loyaltyRedemption.count({ where: { voucherId: id } }) ||
          await tx.booking.count({ where: { voucherId: id } })) {
        throw new ConflictException('Mã đã liên kết đặt phòng hoặc đổi điểm. Chỉ được tạm ngưng.');
      }
      await tx.auditLog.create({ data: {
        actorId: actor.id, hotelId: before.hotelId, action: 'VOUCHER_DELETED',
        entityType: 'HotelVoucher', entityId: id,
        beforeData: snapshot(before), afterData: { deleted: true },
      } });
      await tx.hotelVoucher.delete({ where: { id } });
      return { message: 'Đã xóa mã ưu đãi chưa phát sinh giao dịch' };
    });
  }
  private terms(dto: CreateVoucherDto | UpdateVoucherDto) {
    if (
      Object.entries(dto).some(([key, value]) => value === null && key !== 'maxDiscount')
    )
      throw new BadRequestException('Chỉ mức giảm tối đa được nhận null');
    if (dto.title.trim().length < 2)
      throw new BadRequestException('Tên ưu đãi cần ít nhất 2 ký tự');
    const value = amount(dto.discountValue),
      minimum = amount(dto.minSubtotal, true);
    const maximum = dto.maxDiscount != null ? amount(dto.maxDiscount) : null;
    if (dto.discountType === VoucherDiscountType.PERCENT && value.gt(99))
      throw new BadRequestException('Giảm phần trăm trong khoảng lớn hơn 0 đến 99%');
    if (dto.discountType === VoucherDiscountType.FIXED && maximum)
      throw new BadRequestException('Mức giảm tối đa chỉ dùng cho mã giảm phần trăm');
    if (dto.perUserLimit > dto.usageLimit)
      throw new BadRequestException('Lượt mỗi khách không được vượt tổng lượt');
    const startsAt = new Date(dto.startsAt),
      endsAt = new Date(dto.endsAt);
    if (
      !Number.isFinite(startsAt.getTime()) ||
      !Number.isFinite(endsAt.getTime()) ||
      endsAt <= startsAt
    )
      throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
    return {
      title: dto.title.trim(),
      discountType: dto.discountType,
      discountValue: value,
      minSubtotal: minimum,
      maxDiscount: maximum,
      minNights: dto.minNights,
      startsAt,
      endsAt,
      usageLimit: dto.usageLimit,
      perUserLimit: dto.perUserLimit,
      isActive: dto.isActive,
    };
  }
  private async scoped(actor: AuthenticatedUser, id: string, tx: Client) {
    const ids = await this.access.readableIds(actor, tx);
    const row = await tx.hotelVoucher.findFirst({
      where: { id, ...(ids !== null && { hotelId: { in: ids } }) },
    });
    if (!row) throw new NotFoundException('Không tìm thấy ưu đãi trong phạm vi của bạn');
    if (row.reservedForUserId)
      throw new ConflictException(
        'Mã đổi điểm được quản lý tại ví điểm của khách; không sửa trực tiếp',
      );
    await this.access.assertManage(actor, row.hotelId, tx);
    return row;
  }
  private audit(
    tx: Client,
    actor: AuthenticatedUser,
    action: string,
    voucher: HotelVoucher,
    before?: HotelVoucher,
  ) {
    return tx.auditLog.create({
      data: {
        actorId: actor.id,
        action,
        entityType: 'HotelVoucher',
        hotelId: voucher.hotelId,
        entityId: voucher.id,
        ...(before && {
          beforeData: JSON.parse(JSON.stringify(before)) as Prisma.InputJsonObject,
        }),
        afterData: JSON.parse(JSON.stringify(voucher)) as Prisma.InputJsonObject,
      },
    });
  }
  private async write<T>(work: (tx: Client) => Promise<T>): Promise<T> {
    try {
      return await writeBookingTransaction(this.prisma, work);
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002')
        throw new ConflictException('Mã này đã tồn tại trong khách sạn');
      if ((error as { code?: string })?.code === 'P2025')
        throw new ConflictException('Ưu đãi vừa thay đổi. Hãy tải lại');
      throw error;
    }
  }
}