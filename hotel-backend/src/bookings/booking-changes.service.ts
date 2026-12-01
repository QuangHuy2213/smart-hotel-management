import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  BookingChangeStatus,
  BookingOrigin,
  BookingStatus,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  RefundStatus,
  StayPricingUnit,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import {
  assertHeldRoomsBookable,
  assertHotelAcceptsBooking,
  blockingBookingDetailWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { quoteRoomNights, rateDate } from '../room-types/rate-calendar.service.js';
import type {
  CreateBookingChangeDto,
  DecideBookingChangeDto,
  PreviewBookingChangeDto,
  QueryBookingChangesDto,
} from './booking-changes.controller.js';
import { bookingGuestData, bookingGuestSelect } from './booking-guest-data.js';
import {
  bookingStayFields,
  withBookingStay,
  type BookingWithStay,
} from './booking-stay-data.js';
type Client = Prisma.TransactionClient;
const DAY = 86400000;
const bookingInclude = {
  hotel: { select: { id: true, name: true, checkInTime: true, partnerId: true } },
  details: {
    orderBy: { id: 'asc' as const },
    include: { room: { include: { roomType: true } } },
  },
  payments: {
    orderBy: { id: 'asc' as const },
    include: { refunds: { orderBy: { id: 'asc' as const } } },
  },
  _count: { select: { charges: true, productUsages: true, commissions: true } },
} satisfies Prisma.BookingInclude;
type Stay = BookingWithStay<Prisma.BookingGetPayload<{
  include: typeof bookingInclude;
}>>;
const requestInclude = {
  booking: {
    select: {
      ...bookingGuestSelect,
      code: true,
      status: true,
      hotel: { select: { name: true } },
      details: {
        select: {
          ...bookingStayFields
        }
      }
    }
  },
} satisfies Prisma.BookingChangeRequestInclude;
type RequestRow = Prisma.BookingChangeRequestGetPayload<{
  include: typeof requestInclude;
}>;
function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function json(value: unknown): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;
}
function date(value: Date) {
  return value.toISOString().slice(0, 10);
}
function arrival(day: Date, storedTime: Date) {
  const time = storedTime.toISOString().slice(11, 16);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new ConflictException('Khách sạn chưa có giờ nhận phòng hợp lệ');
  return new Date(`${date(day)}T${time}:00+07:00`);
}
function cleanReason(value: string) {
  if (typeof value !== 'string' || value.trim().length < 5 || value.trim().length > 500)
    throw new BadRequestException('Lý do phải có từ 5 đến 500 ký tự');
  return value.trim();
}
function snapshotMoney(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,13}(\.\d{1,2})?$/.test(value))
    throw new ConflictException('Điều kiện ưu đãi đã lưu không hợp lệ');
  return new Prisma.Decimal(value);
}
function voucherDiscount(stay: Stay, subtotal: Prisma.Decimal, nights: number) {
  if (!stay.voucherId) {
    if (!stay.discountAmount.isZero())
      throw new ConflictException('Booking có giảm giá riêng, cần khách sạn xử lý trực tiếp');
    return new Prisma.Decimal(0);
  }
  const data = stay.voucherSnapshot;
  if (!data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    data.id !== stay.voucherId ||
    !Number.isInteger(data.minNights) ||
    Number(data.minNights) < 1)
    throw new ConflictException('Booking thiếu điều kiện mã ưu đãi đã áp dụng');
  const minimum = snapshotMoney(data.minSubtotal);
  const value = snapshotMoney(data.discountValue);
  if (subtotal.lt(minimum) || nights < Number(data.minNights))
    throw new ConflictException('Ngày mới không đáp ứng tiền phòng/số đêm tối thiểu của mã cũ');
  let discount: Prisma.Decimal;
  if (data.discountType === 'PERCENT' && value.gt(0) && value.lte(100))
    discount = subtotal.mul(value).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
  else if (data.discountType === 'FIXED' && value.gt(0))
    discount = value;
  else
    throw new ConflictException('Điều kiện mã ưu đãi đã lưu không hợp lệ');
  if (data.maxDiscount !== null && data.maxDiscount !== undefined)
    discount = Prisma.Decimal.min(discount, snapshotMoney(data.maxDiscount));
  if (discount.lte(0) || discount.gte(subtotal))
    throw new ConflictException('Mức giảm của mã cũ không phù hợp với lịch mới');
  return discount;
}
@Injectable()
export class BookingChangesService {
  constructor(private readonly prisma: PrismaService, private readonly access: HotelAccessService) { }
  private async actor(tx: Client, actor: AuthenticatedUser, roles: UserRole[]) {
    const user = await tx.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (!user ||
      user.status !== UserStatus.ACTIVE ||
      user.role !== actor.role ||
      !roles.includes(user.role))
      throw new ForbiddenException('Tài khoản không còn quyền thực hiện thao tác này');
  }
  private async booking(tx: Client, id: string, customerId?: string) {
    const stay = await tx.booking.findFirst({
      where: {
        id, ...(customerId ? { userId: customerId } : {})
      },
      include: bookingInclude
    }).then(row => withBookingStay(row));
    if (!stay)
      throw new NotFoundException('Không tìm thấy booking');
    return stay;
  }
  private fingerprint(stay: Stay) {
    return hash({
      id: stay.id,
      updatedAt: stay.updatedAt,
      status: stay.status,
      origin: stay.origin,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      subtotal: stay.subtotal,
      discount: stay.discountAmount,
      tax: stay.taxAmount,
      total: stay.totalAmount,
      voucherId: stay.voucherId,
      voucher: stay.voucherSnapshot,
      details: stay.details.map((item) => ({
        id: item.id,
        roomId: item.roomId,
        roomTypeId: item.roomTypeId,
        adults: item.adults,
        children: item.children,
        price: item.pricePerNight,
        subtotal: item.subtotal,
        nightlyPrices: item.nightlyPrices,
        updatedAt: item.updatedAt,
      })),
      payments: stay.payments.map((payment) => ({
        id: payment.id,
        purpose: payment.purpose,
        method: payment.method,
        status: payment.status,
        amount: payment.amount,
        updatedAt: payment.updatedAt,
        refunds: payment.refunds.map((refund) => ({
          id: refund.id,
          status: refund.status,
          amount: refund.amount,
        })),
      })),
      counts: stay._count,
    });
  }
  private paymentMode(stay: Stay) {
    if (stay._count.charges || stay._count.productUsages)
      throw new ConflictException('Booking đã có dịch vụ/phụ thu, cần khách sạn xử lý trực tiếp');
    if (!stay.taxAmount.isZero())
      throw new ConflictException('Booking có thuế điều chỉnh riêng, cần đối soát trực tiếp');
    const payments = stay.payments.filter((p) => p.purpose === PaymentPurpose.ROOM_BOOKING);
    if (payments.some((p) => p.status === PaymentStatus.REFUNDED ||
      p.status === PaymentStatus.PARTIALLY_REFUNDED ||
      p.refunds.some((r) => r.status !== RefundStatus.FAILED)))
      throw new ConflictException('Booking có giao dịch hoàn tiền, không đổi lịch tự động');
    const pending = payments.filter((p) => p.status === PaymentStatus.PENDING);
    const success = payments.filter((p) => p.status === PaymentStatus.SUCCESS);
    if (success.length === 0 &&
      pending.length === 1 &&
      pending[0]!.method === PaymentMethod.CASH &&
      pending[0]!.amount.eq(stay.totalAmount) &&
      stay._count.commissions === 0)
      return { mode: 'UNPAID_CASH' as const, paymentId: pending[0]!.id };
    const paid = success.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
    if (success.length > 0 && pending.length === 0 && paid.eq(stay.totalAmount))
      return { mode: 'PAID' as const, paymentId: null };
    throw new ConflictException('Thanh toán chưa phù hợp để đổi lịch; hãy kiểm tra giao dịch trước');
  }
  private async quote(tx: Client, stay: Stay, input: PreviewBookingChangeDto) {
    const now = new Date();
    if (stay.origin !== BookingOrigin.ONLINE ||
      stay.status !== BookingStatus.CONFIRMED ||
      stay.pricingUnit !== StayPricingUnit.NIGHT ||
      !stay.userId ||
      stay.checkedInAt ||
      stay.arrivalAt ||
      stay.departureAt ||
      stay.currency !== 'VND')
      throw new ConflictException('Chỉ đổi lịch booking online đã xác nhận và chưa nhận phòng');
    const customer = await tx.user.findUnique({
      where: { id: stay.userId },
      select: { role: true, status: true },
    });
    if (!customer ||
      customer.role !== UserRole.CUSTOMER ||
      customer.status !== UserStatus.ACTIVE)
      throw new ConflictException('Tài khoản khách hàng không còn hoạt động để đổi lịch');
    const checkIn = rateDate(input.checkIn), checkOut = rateDate(input.checkOut);
    const nights = (checkOut.getTime() - checkIn.getTime()) / DAY;
    if (nights < 1 || nights > 30)
      throw new BadRequestException('Lịch mới phải có từ 1 đến 30 đêm');
    if (checkIn.getTime() === stay.checkIn.getTime() &&
      checkOut.getTime() === stay.checkOut.getTime())
      throw new BadRequestException('Vui lòng chọn lịch khác lịch hiện tại');
    const deadline = new Date(Math.min(now.getTime() + DAY, arrival(stay.checkIn, stay.hotel.checkInTime).getTime(), arrival(checkIn, stay.hotel.checkInTime).getTime()));
    if (deadline <= now)
      throw new ConflictException('Chỉ gửi/duyệt đổi lịch trước giờ nhận phòng của cả lịch cũ và mới');
    if (!stay.hotel.partnerId)
      throw new ConflictException('Khách sạn chưa có đối tác vận hành; vui lòng liên hệ khách sạn để đổi lịch');
    await assertHotelAcceptsBooking(tx, stay.hotelId);
    await assertHeldRoomsBookable(tx, stay);
    const payment = this.paymentMode(stay);
    const conflict = await tx.bookingDetail.findFirst({
      where: {
        roomId: { in: stay.details.map((item) => item.roomId) },
        bookingId: { not: stay.id },
        ...blockingBookingDetailWhere(checkIn, checkOut, now),
      },
      select: { id: true },
    });
    if (conflict)
      throw new ConflictException('Phòng đã đặt không còn trống trong lịch mới; hãy chọn ngày khác');
    const details = [];
    let subtotal = new Prisma.Decimal(0);
    for (const detail of stay.details) {
      const type = detail.room.roomType;
      if (detail.adults > type.maxAdults || detail.children > type.maxChildren)
        throw new ConflictException('Sức chứa hạng phòng đã thay đổi, cần khách sạn kiểm tra');
      const price = await quoteRoomNights(tx, type, checkIn, checkOut);
      subtotal = subtotal.plus(price.subtotal);
      details.push({
        id: detail.id,
        roomId: detail.roomId,
        roomNumber: detail.room.roomNumber,
        roomTypeName: type.name,
        pricePerNight: price.average.toFixed(2),
        subtotal: price.subtotal.toFixed(2),
        nightlyPrices: price.nightlyPrices,
      });
    }
    const discount = voucherDiscount(stay, subtotal, nights);
    const total = subtotal.minus(discount);
    if (payment.mode === 'PAID' && !total.eq(stay.totalAmount))
      throw new ConflictException('Booking đã thanh toán chỉ đổi sang lịch có cùng tổng tiền. Lịch có chênh lệch cần khách sạn đối soát riêng');
    const bookingHash = this.fingerprint(stay);
    const quote = {
      bookingId: stay.id,
      bookingCode: stay.code,
      hotelName: stay.hotel.name,
      oldCheckIn: date(stay.checkIn),
      oldCheckOut: date(stay.checkOut),
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      nights,
      oldTotalAmount: stay.totalAmount.toFixed(2),
      subtotal: subtotal.toFixed(2),
      discountAmount: discount.toFixed(2),
      taxAmount: '0.00',
      totalAmount: total.toFixed(2),
      difference: total.minus(stay.totalAmount).toFixed(2),
      currency: 'VND',
      paymentMode: payment.mode,
      pendingCashPaymentId: payment.paymentId,
      details,
    };
    return { quote, bookingHash, quoteHash: hash({ bookingHash, quote }), deadline };
  }
  async preview(actor: AuthenticatedUser, id: string, input: PreviewBookingChangeDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.actor(tx, actor, [UserRole.CUSTOMER]);
      const stay = await this.booking(tx, id, actor.id);
      const result = await this.quote(tx, stay, input);
      return { quote: result.quote, quoteHash: result.quoteHash };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  }
  async create(actor: AuthenticatedUser, bookingId: string, input: CreateBookingChangeDto) {
    const reason = cleanReason(input.reason);
    const requestHash = hash({
      bookingId,
      customerId: actor.id,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      reason,
    });
    try {
      return await writeBookingTransaction(this.prisma, async (tx) => {
        await this.actor(tx, actor, [UserRole.CUSTOMER]);
        const owned = await this.booking(tx, bookingId, actor.id);
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${owned.id}::uuid FOR UPDATE`;
        const existing = await tx.bookingChangeRequest.findUnique({
          where: { id: input.requestId },
        });
        if (existing) {
          if (existing.customerId !== actor.id ||
            existing.bookingId !== bookingId ||
            existing.requestHash !== requestHash)
            throw new ConflictException('Mã yêu cầu đã được dùng với nội dung khác');
          return { message: 'Yêu cầu đã được tiếp nhận trước đó', id: existing.id };
        }
        await tx.bookingChangeRequest.updateMany({
          where: {
            bookingId,
            customerId: actor.id,
            status: BookingChangeStatus.PENDING,
            expiresAt: { lte: new Date() },
          },
          data: { status: BookingChangeStatus.EXPIRED, revision: { increment: 1 } },
        });
        const pending = await tx.bookingChangeRequest.findFirst({
          where: { bookingId, status: BookingChangeStatus.PENDING },
          select: { id: true },
        });
        if (pending)
          throw new ConflictException('Booking đã có một yêu cầu đang chờ xử lý');
        const stay = await this.booking(tx, bookingId, actor.id);
        const result = await this.quote(tx, stay, input);
        if (result.quoteHash !== input.expectedQuoteHash)
          throw new ConflictException('Giá hoặc booking vừa thay đổi. Hãy xem lại báo giá trước khi gửi');
        const row = await tx.bookingChangeRequest.create({
          data: {
            id: input.requestId,
            bookingId,
            hotelId: stay.hotelId,
            customerId: actor.id,
            checkIn: rateDate(input.checkIn),
            checkOut: rateDate(input.checkOut),
            reason,
            quote: json(result.quote),
            bookingHash: result.bookingHash,
            quoteHash: result.quoteHash,
            requestHash,
            expiresAt: result.deadline,
          },
        });
        await this.event(tx, row, 'requested');
        await this.audit(tx, actor.id, row.id, 'REQUESTED', {
          bookingId,
          quote: row.quote,
          reason,
        });
        return {
          message: 'Đã gửi yêu cầu; lịch hiện tại được giữ đến khi khách sạn duyệt',
          id: row.id,
        };
      });
    }
    catch (error: unknown) {
      if ((error as {
        code?: string;
      } | null)?.code !== 'P2002')
        throw error;
      const prior = await this.prisma.bookingChangeRequest.findFirst({
        where: {
          id: input.requestId,
          bookingId,
          customerId: actor.id,
          customer: { is: { role: UserRole.CUSTOMER, status: UserStatus.ACTIVE } },
        },
        select: { id: true, requestHash: true },
      });
      if (prior?.requestHash === requestHash)
        return { message: 'Yêu cầu đã được tiếp nhận trước đó', id: prior.id };
      throw new ConflictException('Booking đã có yêu cầu chờ xử lý hoặc mã yêu cầu bị trùng');
    }
  }
  async list(actor: AuthenticatedUser, query: QueryBookingChangesDto, mine: boolean) {
    return this.prisma.$transaction(async (tx) => {
      await this.actor(tx, actor, mine ? [UserRole.CUSTOMER] : [UserRole.ADMIN, UserRole.STAFF]);
      const ids = mine ? null : await this.access.getReadableHotelIds(actor, tx);
      if (query.hotelId && ids !== null && !ids.includes(query.hotelId))
        throw new ForbiddenException('Bạn không có quyền đọc khách sạn này');
      const now = new Date();
      const statusWhere: Prisma.BookingChangeRequestWhereInput = query.status === BookingChangeStatus.EXPIRED
        ? {
          OR: [
            { status: BookingChangeStatus.EXPIRED },
            { status: BookingChangeStatus.PENDING, expiresAt: { lte: now } },
          ],
        }
        : query.status === BookingChangeStatus.PENDING
          ? { status: BookingChangeStatus.PENDING, expiresAt: { gt: now } }
          : query.status
            ? { status: query.status }
            : {};
      const where: Prisma.BookingChangeRequestWhereInput = {
        ...(mine
          ? { customerId: actor.id }
          : ids === null
            ? {}
            : { hotelId: { in: ids } }),
        ...(query.hotelId ? { hotelId: query.hotelId } : {}),
        ...(query.bookingId ? { bookingId: query.bookingId } : {}),
        ...statusWhere,
      };
      const total = await tx.bookingChangeRequest.count({ where });
      const rows = await tx.bookingChangeRequest.findMany({
        where,
        include: requestInclude,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: query.limit,
        skip: (query.page - 1) * query.limit,
      });
      return {
        data: rows.map((row) => this.view(row, now)),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });
  }
  private view(row: RequestRow, now = new Date()) {
    return {
      id: row.id,
      bookingId: row.bookingId,
      hotelId: row.hotelId,
      bookingCode: row.booking.code,
      hotelName: row.booking.hotel.name,
      guestName: bookingGuestData(row.booking).guestName,
      bookingStatus: row.booking.status,
      checkIn: date(row.checkIn),
      checkOut: date(row.checkOut),
      reason: row.reason,
      status: row.status === BookingChangeStatus.PENDING && row.expiresAt <= now
        ? BookingChangeStatus.EXPIRED
        : row.status,
      quote: row.quote,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      decidedAt: row.decidedAt,
      decisionReason: row.decisionReason,
      revision: row.revision,
    };
  }
  private async lockRequest(tx: Client, id: string) {
    await tx.$queryRaw`SELECT id FROM booking_change_requests WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.bookingChangeRequest.findUnique({ where: { id } });
    if (!row)
      throw new NotFoundException('Không tìm thấy yêu cầu đổi lịch');
    return row;
  }
  async cancel(actor: AuthenticatedUser, id: string) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.actor(tx, actor, [UserRole.CUSTOMER]);
      const found = await tx.bookingChangeRequest.findFirst({
        where: { id, customerId: actor.id },
        select: { bookingId: true },
      });
      if (!found)
        throw new NotFoundException('Không tìm thấy yêu cầu đổi lịch');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${found.bookingId}::uuid FOR UPDATE`;
      const row = await this.lockRequest(tx, id);
      if (row.status === BookingChangeStatus.CANCELLED)
        return { message: 'Yêu cầu đã được rút trước đó' };
      if (row.status !== BookingChangeStatus.PENDING || row.expiresAt <= new Date())
        throw new ConflictException('Yêu cầu đã được xử lý hoặc hết hạn');
      await tx.bookingChangeRequest.update({
        where: { id },
        data: {
          status: BookingChangeStatus.CANCELLED,
          revision: { increment: 1 },
        },
      });
      await this.event(tx, row, 'cancelled');
      await this.audit(tx, actor.id, id, 'CANCELLED', { bookingId: row.bookingId });
      return { message: 'Đã rút yêu cầu; lịch đặt phòng hiện tại được giữ nguyên' };
    });
  }
  async decide(actor: AuthenticatedUser, id: string, input: DecideBookingChangeDto) {
    const reason = cleanReason(input.reason);
    if (!['APPROVE', 'REJECT'].includes(input.action))
      throw new BadRequestException('Quyết định không hợp lệ');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.actor(tx, actor, [UserRole.STAFF]);
      const ids = await this.access.getReadableHotelIds(actor, tx);
      const found = await tx.bookingChangeRequest.findFirst({
        where: { id, hotelId: { in: ids ?? [] } },
        select: { bookingId: true },
      });
      if (!found)
        throw new NotFoundException('Không tìm thấy yêu cầu đổi lịch');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${found.bookingId}::uuid FOR UPDATE`;
      const row = await this.lockRequest(tx, id);
      await this.access.assertCanOperateHotel(actor, row.hotelId, tx);
      const target = input.action === 'APPROVE'
        ? BookingChangeStatus.APPROVED
        : BookingChangeStatus.REJECTED;
      if (row.status === target && row.decisionReason === reason)
        return { message: 'Yêu cầu đã được xử lý trước đó' };
      if (row.status !== BookingChangeStatus.PENDING || row.expiresAt <= new Date())
        throw new ConflictException('Yêu cầu đã được xử lý hoặc hết hạn');
      if (row.revision !== input.expectedRevision)
        throw new ConflictException('Yêu cầu vừa thay đổi. Hãy tải lại danh sách');
      if (target === BookingChangeStatus.APPROVED) {
        const stay = await this.booking(tx, row.bookingId);
        // Khóa cùng thứ tự để tránh hai lần duyệt/đổi phòng ghi đè nhau.
        for (const roomId of stay.details.map((d) => d.roomId).sort())
          await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId}::uuid FOR UPDATE`;
        if (this.fingerprint(stay) !== row.bookingHash)
          throw new ConflictException('Booking/thanh toán đã thay đổi. Từ chối yêu cầu và đề nghị khách gửi lại');
        const result = await this.quote(tx, stay, {
          checkIn: date(row.checkIn),
          checkOut: date(row.checkOut),
        });
        if (result.quoteHash !== row.quoteHash)
          throw new ConflictException('Giá ngày đã thay đổi. Khách cần xem giá mới và gửi lại yêu cầu');
        for (const detail of result.quote.details) {
          await tx.bookingDetail.update({
            where: { id: detail.id },
            data: {
              pricePerNight: detail.pricePerNight,
              effectiveUnitPrice: null,
              subtotal: detail.subtotal,
              nightlyPrices: detail.nightlyPrices as unknown as Prisma.InputJsonArray,
            },
          });
        }
        await tx.booking.update({
          where: {
            id: stay.id
          },
          data: {
            discountAmount: result.quote.discountAmount,
            totalAmount: result.quote.totalAmount,
            details: {
              updateMany: {
                where: {},
                data: {
                  checkIn: row.checkIn,
                  checkOut: row.checkOut,
                  nights: result.quote.nights,
                  billedUnits: stay.billedUnits === null ? null : result.quote.nights
                }
              }
            }
          },
          include: {
            details: {
              select: {
                ...bookingStayFields
              }
            }
          }
        }).then(row => withBookingStay(row));
        if (result.quote.pendingCashPaymentId) {
          const changed = await tx.payment.updateMany({
            where: {
              id: result.quote.pendingCashPaymentId,
              bookingId: stay.id,
              purpose: PaymentPurpose.ROOM_BOOKING,
              method: PaymentMethod.CASH,
              status: PaymentStatus.PENDING,
              amount: stay.totalAmount,
            },
            data: { amount: result.quote.totalAmount },
          });
          if (changed.count !== 1)
            throw new ConflictException('Trạng thái thu tiền đã thay đổi');
        }
      }
      await tx.bookingChangeRequest.update({
        where: { id },
        data: {
          status: target,
          decidedById: actor.id,
          decisionReason: reason,
          decidedAt: new Date(),
          revision: { increment: 1 },
        },
      });
      await this.access.assertCanOperateHotel(actor, row.hotelId, tx);
      await this.audit(tx, actor.id, id, target, {
        bookingId: row.bookingId,
        quote: row.quote,
        reason,
      });
      await this.event(tx, row, target === BookingChangeStatus.APPROVED ? 'approved' : 'rejected');
      return {
        message: target === BookingChangeStatus.APPROVED
          ? 'Đã duyệt và cập nhật lịch đặt phòng'
          : 'Đã từ chối yêu cầu đổi lịch',
      };
    });
  }
  private event(tx: Client, row: {
    id: string;
    bookingId: string;
  }, kind: string) {
    return tx.outboxEvent.create({
      data: {
        eventId: randomUUID(),
        aggregateType: 'Booking',
        aggregateId: row.bookingId,
        eventType: `booking.change_${kind}`,
        payload: { bookingId: row.bookingId, changeRequestId: row.id },
      },
    });
  }
  private audit(tx: Client, actorId: string, id: string, action: string, data: unknown) {
    return tx.auditLog.create({
      data: {
        actorId,
        action: `BOOKING_CHANGE_${action}`,
        entityType: 'BookingChangeRequest',
        entityId: id,
        afterData: json(data),
      },
    });
  }
}