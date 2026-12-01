import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  BookingStatus,
  CancellationState,
  CommissionStatus,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  RefundStatus,
  RefundTransferState,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import {
  bookableHotelWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { bookingGuestData, bookingGuestSelect } from './booking-guest-data.js';
import { bookingStayFields, withBookingStay } from './booking-stay-data.js';
import { cancellationHash, cancellationPolicy, inputJson, } from './cancellation-policy.js';
import type {
  CancellationDecisionDto,
  CancellationPolicyDto,
  CancellationQueryDto,
  CancellationRequestDto,
  RefundRecordDto,
} from './dto/customer-experience.dto.js';
type Tx = Prisma.TransactionClient;
const activeStates: CancellationState[] = [
  CancellationState.REQUESTED,
  CancellationState.APPROVED,
  CancellationState.COMPLETED,
];
const paidStates: PaymentStatus[] = [
  PaymentStatus.SUCCESS,
  PaymentStatus.PARTIALLY_REFUNDED,
  PaymentStatus.REFUNDED,
];
const zero = () => new Prisma.Decimal(0);
const view = {
  booking: {
    select: {
      ...bookingGuestSelect,
      id: true,
      code: true,
      hotelId: true,
      status: true,
      hotel: { select: { name: true } },
      details: {
        select: {
          ...bookingStayFields
        }
      }
    }
  },
  refunds: {
    include: {
      payment: { select: { id: true, method: true, amount: true, status: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} satisfies Prisma.BookingCancellationInclude;
@Injectable()
export class BookingCancellationsService {
  constructor(private readonly prisma: PrismaService, private readonly access: HotelAccessService, private readonly config: ConfigService) { }
  private async scope(actor: AuthenticatedUser, tx: Tx): Promise<Prisma.BookingWhereInput> {
    const current = await tx.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (!current || current.role !== actor.role || current.status !== UserStatus.ACTIVE)
      throw new ForbiddenException('Quyền tài khoản đã thay đổi');
    if (actor.role === UserRole.CUSTOMER)
      return { userId: actor.id };
    if (actor.role !== UserRole.STAFF && actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Không có quyền truy cập');
    const ids = await this.access.getReadableHotelIds(actor, tx);
    return ids === null ? {} : { hotelId: { in: ids } };
  }
  private async booking(actor: AuthenticatedUser, id: string, tx: Tx, lock = false) {
    const scope = await this.scope(actor, tx);
    const found = await tx.booking.findFirst({
      where: {
        ...scope, id
      },
      select: {
        id: true,
        details: {
          select: {
            ...bookingStayFields
          }
        }
      }
    }).then(row => withBookingStay(row));
    if (!found)
      throw new NotFoundException('Không tìm thấy đơn đặt phòng');
    if (lock)
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.booking.findFirstOrThrow({
      where: {
        ...scope, id
      },
      include: {
        hotel: { select: { name: true, checkInTime: true } },
        payments: {
          where: { purpose: PaymentPurpose.ROOM_BOOKING },
          include: { refunds: true, commission: true },
          orderBy: { id: 'asc' },
        },
        details: {
          select: {
            ...bookingStayFields
          }
        }
      }
    }).then(row => withBookingStay(row));
  }
  private async makeQuote(actor: AuthenticatedUser, id: string, tx: Tx, lock = false) {
    const booking = await this.booking(actor, id, tx, lock);
    if (actor.role !== UserRole.CUSTOMER || booking.userId !== actor.id)
      throw new ForbiddenException('Chỉ khách đặt phòng được gửi yêu cầu hủy');
    if (booking.status !== BookingStatus.CONFIRMED)
      throw new ConflictException('Chỉ hủy đơn chưa nhận phòng và còn hiệu lực');
    if (booking.payments.some((p) => p.method === PaymentMethod.VNPAY && p.status === PaymentStatus.PENDING))
      throw new ConflictException('Giao dịch VNPay đang chờ kết quả. Kiểm tra thanh toán trước khi hủy.');
    if (booking.currency !== 'VND' ||
      booking.payments.some((p) => p.currency !== booking.currency))
      throw new ConflictException('Luồng hoàn tự động hiện hỗ trợ các giao dịch VND đồng nhất');
    const savedTime = inputJson(booking.cancellationPolicySnapshot).checkInTime;
    const arrivalTime = typeof savedTime === 'string' && /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(savedTime)
      ? savedTime
      : booking.hotel.checkInTime.toISOString().slice(11, 19);
    const arrival = booking.arrivalAt ??
      new Date(`${booking.checkIn.toISOString().slice(0, 10)}T${arrivalTime}+07:00`);
    if (arrival.getTime() <= Date.now())
      throw new ConflictException('Đã đến giờ nhận phòng. Vui lòng trao đổi trực tiếp với khách sạn.');
    const policy = cancellationPolicy(booking.cancellationPolicySnapshot);
    const hours = (arrival.getTime() - Date.now()) / 3600000;
    const percentage = !policy.enabled
      ? 100
      : hours >= policy.freeBeforeHours
        ? 100
        : hours >= policy.partialBeforeHours
          ? policy.partialRefundPercent
          : 0;
    const payments = booking.payments
      .filter((p) => paidStates.includes(p.status))
      .map((p) => {
        const refunded = p.refunds
          .filter((r) => r.status === RefundStatus.SUCCESS)
          .reduce((sum, r) => sum.plus(r.amount), zero());
        if (p.refunds.some((r) => r.status === RefundStatus.PENDING))
          throw new ConflictException('Đơn đang có khoản hoàn tiền chờ xử lý');
        return {
          id: p.id,
          method: p.method,
          remaining: Prisma.Decimal.max(p.amount.minus(refunded), 0).toFixed(2),
        };
      });
    const paid = payments.reduce((sum, p) => sum.plus(p.remaining), zero());
    const refund = paid.mul(percentage).div(100).floor();
    const snapshot = {
      arrivalAt: arrival.toISOString(),
      bookingId: id,
      updatedAt: booking.updatedAt.toISOString(),
      policy,
      manualReview: !policy.enabled,
      percentage,
      payments,
      paidAmount: paid.toFixed(2),
      refundAmount: refund.toFixed(2),
    };
    return {
      booking,
      snapshot,
      result: {
        bookingId: id,
        bookingCode: booking.code,
        hotelName: booking.hotel.name,
        checkIn: booking.checkIn,
        arrivalAt: arrival,
        paidAmount: paid.toFixed(2),
        refundAmount: refund.toFixed(2),
        feeAmount: paid.minus(refund).toFixed(2),
        percentage,
        policy,
        manualReview: !policy.enabled,
        quoteHash: cancellationHash(snapshot),
        message: !policy.enabled
          ? 'Đơn chưa lưu chính sách tự động. Số tiền hiển thị là mức tối đa; khách sạn sẽ xem xét khi duyệt.'
          : 'Số tiền được tính theo chính sách đã lưu lúc đặt phòng. Đơn chỉ bị hủy sau khi khách sạn duyệt.',
      },
    };
  }
  async quote(actor: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => (await this.makeQuote(actor, id, tx)).result, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async publicPolicy(id: string) {
    const hotel = await this.prisma.hotel.findFirst({
      where: { id, ...bookableHotelWhere() },
      select: {
        id: true,
        name: true,
        cancellationPolicy: true,
        cancellationPolicyVersion: true,
      },
    });
    if (!hotel)
      throw new NotFoundException('Khách sạn hiện không nhận đặt phòng');
    return {
      hotelId: id,
      hotelName: hotel.name,
      policy: cancellationPolicy(hotel.cancellationPolicy, hotel.cancellationPolicyVersion),
    };
  }
  async policy(actor: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.scope(actor, tx);
      const ids = await this.access.getReadableHotelIds(actor, tx);
      if (ids !== null && !ids.includes(id))
        throw new NotFoundException('Không tìm thấy khách sạn');
      const hotel = await tx.hotel.findUniqueOrThrow({
        where: { id },
        select: { name: true, cancellationPolicy: true, cancellationPolicyVersion: true },
      });
      return {
        hotelId: id,
        hotelName: hotel.name,
        policy: cancellationPolicy(hotel.cancellationPolicy, hotel.cancellationPolicyVersion),
        version: hotel.cancellationPolicyVersion,
      };
    });
  }
  async updatePolicy(actor: AuthenticatedUser, id: string, dto: CancellationPolicyDto) {
    this.access.assertCanOperate(actor);
    if (dto.partialBeforeHours > dto.freeBeforeHours)
      throw new BadRequestException('Mốc hoàn một phần không được lớn hơn mốc miễn phí');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.access.assertCanOperateHotel(actor, id, tx);
      await tx.$queryRaw`SELECT id FROM hotels WHERE id = ${id}::uuid FOR UPDATE`;
      const before = await tx.hotel.findUniqueOrThrow({ where: { id } });
      if (before.cancellationPolicyVersion !== dto.expectedVersion)
        throw new ConflictException('Chính sách vừa thay đổi. Vui lòng tải lại.');
      const { expectedVersion, ...values } = dto;
      const policy = {
        ...values,
        description: values.description.trim(),
        version: expectedVersion + 1,
      };
      await tx.hotel.update({
        where: { id },
        data: { cancellationPolicy: policy, cancellationPolicyVersion: { increment: 1 } },
      });
      await this.access.assertCanOperateHotel(actor, id, tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'HOTEL_CANCELLATION_POLICY_CHANGED',
          entityType: 'Hotel',
          entityId: id,
          beforeData: inputJson(before.cancellationPolicy),
          afterData: policy,
        },
      });
      return {
        message: 'Đã lưu chính sách. Booking cũ giữ nguyên điều kiện đã chốt.',
        policy,
        version: expectedVersion + 1,
      };
    });
  }
  async list(actor: AuthenticatedUser, query: CancellationQueryDto) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.scope(actor, tx);
      const where: Prisma.BookingCancellationWhereInput = {
        booking: {
          is: {
            ...scope,
            ...(query.bookingId ? { id: query.bookingId } : {}),
            ...(query.hotelId ? { hotelId: query.hotelId } : {})
          }
        },
        ...(query.state ? { state: query.state } : {}),
      };
      const data = await tx.bookingCancellation.findMany({
        where,
        include: view,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });
      const total = await tx.bookingCancellation.count({ where });
      return {
        data: data.map((row) => ({
          ...row, booking: {
            ...row.booking, ...bookingGuestData(row.booking)
          },
        })),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async request(actor: AuthenticatedUser, dto: CancellationRequestDto) {
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Chỉ khách hàng được gửi yêu cầu');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.scope(actor, tx);
      const old = await tx.bookingCancellation.findUnique({
        where: { requestId: dto.requestId },
        include: view,
      });
      if (old) {
        if (old.bookingId !== dto.bookingId ||
          old.requestedById !== actor.id ||
          old.reason !== dto.reason.trim())
          throw new ConflictException('Mã yêu cầu đã được dùng cho nội dung khác');
        return { message: 'Yêu cầu đã được gửi trước đó', request: old };
      }
      const quote = await this.makeQuote(actor, dto.bookingId, tx, true);
      if (quote.result.quoteHash !== dto.quoteHash)
        throw new ConflictException('Điều kiện hoặc số tiền đã thay đổi. Xem lại số tiền trước khi gửi.');
      if (await tx.bookingCancellation.count({
        where: { bookingId: dto.bookingId, state: { in: activeStates } },
      }))
        throw new ConflictException('Đơn đã có yêu cầu hủy đang xử lý');
      const row = await tx.bookingCancellation.create({
        data: {
          requestId: dto.requestId,
          bookingId: dto.bookingId,
          hotelId: quote.booking.hotelId,
          requestedById: actor.id,
          reason: dto.reason.trim(),
          quotedPaidAmount: quote.result.paidAmount,
          quotedRefundAmount: quote.result.refundAmount,
          policySnapshot: inputJson(quote.snapshot),
        },
        include: view,
      });
      await this.event(tx, actor.id, row, 'cancellation.requested');
      return {
        message: 'Đã gửi yêu cầu hủy. Booking vẫn được giữ đến khi khách sạn duyệt.',
        request: row,
      };
    });
  }
  private async findCase(actor: AuthenticatedUser, id: string, tx: Tx, lock = true) {
    const scope = await this.scope(actor, tx);
    const row = await tx.bookingCancellation.findFirst({
      where: {
        id, booking: {
          is: scope
        }
      },
      include: view,
    });
    if (!row)
      throw new NotFoundException('Không tìm thấy yêu cầu hủy');
    if (lock) {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${row.bookingId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM booking_cancellations WHERE id = ${id}::uuid FOR UPDATE`;
      return tx.bookingCancellation.findUniqueOrThrow({ where: { id }, include: view });
    }
    return row;
  }
  async withdraw(actor: AuthenticatedUser, id: string, revision: number) {
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Chỉ khách hàng được rút yêu cầu');
    return writeBookingTransaction(this.prisma, async (tx) => {
      const row = await this.findCase(actor, id, tx);
      if (row.state === CancellationState.WITHDRAWN)
        return { message: 'Yêu cầu đã được rút trước đó' };
      if (row.state !== CancellationState.REQUESTED || row.revision !== revision)
        throw new ConflictException('Yêu cầu đã được xử lý. Vui lòng tải lại.');
      const updated = await tx.bookingCancellation.update({
        where: { id },
        data: { state: CancellationState.WITHDRAWN, revision: { increment: 1 } },
      });
      await this.event(tx, actor.id, updated, 'cancellation.withdrawn');
      return { message: 'Đã rút yêu cầu hủy; booking được giữ nguyên.' };
    });
  }
  async decide(actor: AuthenticatedUser, id: string, dto: CancellationDecisionDto) {
    this.access.assertCanOperate(actor);
    return writeBookingTransaction(this.prisma, async (tx) => {
      const row = await this.findCase(actor, id, tx);
      await this.access.assertCanOperateHotel(actor, row.hotelId, tx);
      if (row.state !== CancellationState.REQUESTED ||
        row.revision !== dto.expectedRevision)
        throw new ConflictException('Yêu cầu đã được xử lý. Vui lòng tải lại.');
      const booking = await tx.booking.findUniqueOrThrow({
        where: {
          id: row.bookingId
        },
        include: {
          payments: {
            where: { purpose: PaymentPurpose.ROOM_BOOKING },
            include: { refunds: true, commission: true },
            orderBy: { id: 'asc' },
          },
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (dto.action === 'REJECT') {
        const updated = await tx.bookingCancellation.update({
          where: { id },
          data: {
            state: CancellationState.REJECTED,
            decisionReason: dto.reason.trim(),
            decidedById: actor.id,
            decidedAt: new Date(),
            revision: { increment: 1 },
          },
        });
        await this.event(tx, actor.id, updated, 'cancellation.rejected');
        return { message: 'Đã từ chối yêu cầu. Booking được giữ nguyên.' };
      }
      if (![BookingStatus.CONFIRMED, BookingStatus.PENDING_PAYMENT].includes(booking.status as 'CONFIRMED' | 'PENDING_PAYMENT'))
        throw new ConflictException('Booking đã đổi trạng thái; không thể duyệt hủy');
      if (booking.payments.some((p) => p.status === PaymentStatus.PENDING && p.method === PaymentMethod.VNPAY))
        throw new ConflictException('VNPay còn giao dịch chờ xử lý');
      const payments = booking.payments.filter((p) => paidStates.includes(p.status));
      if (payments.some((p) => p.refunds.some((r) => r.status === RefundStatus.PENDING) ||
        p.commission?.settlementId ||
        p.commission?.status === CommissionStatus.SETTLED))
        throw new ConflictException('Khoản thu đang hoàn hoặc đã đối soát. Cần xử lý đối soát trước khi hủy.');
      const remaining = payments.map((p) => ({
        payment: p,
        amount: p.amount.minus(p.refunds
          .filter((r) => r.status === RefundStatus.SUCCESS)
          .reduce((s, r) => s.plus(r.amount), zero())),
      }));
      const paid = remaining.reduce((s, p) => s.plus(p.amount), zero());
      if (!paid.eq(row.quotedPaidAmount))
        throw new ConflictException('Số tiền thu/hoàn vừa thay đổi. Khách cần gửi lại yêu cầu.');
      const manual = inputJson(row.policySnapshot).manualReview === true;
      const approved = new Prisma.Decimal(dto.approvedAmount ?? row.quotedRefundAmount);
      if (!approved.isInteger() ||
        approved.lt(0) ||
        approved.gt(row.quotedRefundAmount) ||
        (!manual && !approved.eq(row.quotedRefundAmount)))
        throw new BadRequestException('Số tiền hoàn không khớp chính sách hoặc vượt mức yêu cầu');
      let left = approved;
      for (const entry of remaining) {
        const amount = Prisma.Decimal.min(entry.amount, left);
        if (amount.gt(0)) {
          await tx.refund.create({
            data: {
              paymentId: entry.payment.id,
              cancellationId: id,
              amount,
              reason: row.reason,
              status: RefundStatus.PENDING,
              transferState: RefundTransferState.READY,
            },
          });
          left = left.minus(amount);
        }
      }
      if (!left.isZero())
        throw new ConflictException('Không phân bổ được số tiền hoàn');
      const now = new Date();
      await tx.booking.update({
        where: {
          id: booking.id
        },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: now,
          cancellationReason: row.reason,
          holdToken: null,
          holdExpiresAt: null,
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      await tx.payment.updateMany({
        where: { bookingId: booking.id, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.FAILED, failedAt: now },
      });
      await tx.bookingChangeRequest.updateMany({
        where: { bookingId: booking.id, status: 'PENDING' },
        data: {
          status: 'CANCELLED',
          decisionReason: 'Booking đã được duyệt hủy',
          decidedAt: now,
          decidedById: actor.id,
        },
      });
      await tx.bookingServiceRequest.updateMany({
        where: {
          bookingId: booking.id,
          state: { in: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] },
        },
        data: {
          state: 'CANCELLED',
          decisionReason: 'Booking đã hủy',
          revision: { increment: 1 },
        },
      });
      const updated = await tx.bookingCancellation.update({
        where: { id },
        data: {
          state: approved.isZero()
            ? CancellationState.COMPLETED
            : CancellationState.APPROVED,
          approvedRefundAmount: approved,
          decisionReason: dto.reason.trim(),
          decidedAt: now,
          decidedById: actor.id,
          completedAt: approved.isZero() ? now : null,
          revision: { increment: 1 },
        },
      });
      await this.access.assertCanOperateHotel(actor, row.hotelId, tx);
      await this.event(tx, actor.id, updated, 'cancellation.approved');
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Booking',
          aggregateId: booking.id,
          eventType: 'booking.cancelled',
          payload: { bookingId: booking.id, cancellationId: id },
        },
      });
      return {
        message: approved.isZero()
          ? 'Đã hủy booking; không phát sinh khoản hoàn theo điều kiện áp dụng.'
          : 'Đã hủy booking và tạo khoản chờ hoàn. Tiền chưa được trả cho đến khi giao dịch hoàn tất.',
      };
    });
  }
  private async event(tx: Tx, actorId: string, row: {
    id: string;
    bookingId: string;
    revision: number;
    state: CancellationState;
  }, eventType: string) {
    const audit = await tx.auditLog.create({
      data: {
        actorId,
        action: eventType.toUpperCase().replaceAll('.', '_'),
        entityType: 'BookingCancellation',
        entityId: row.id,
        afterData: { bookingId: row.bookingId, state: row.state, revision: row.revision },
      },
    });
    await tx.outboxEvent.create({
      data: {
        aggregateType: 'Booking',
        aggregateId: row.bookingId,
        eventType,
        payload: {
          bookingId: row.bookingId,
          cancellationId: row.id,
          changeEventId: String(audit.id),
        },
      },
    });
  }
  private async refundScope(actor: AuthenticatedUser, id: string, tx: Tx) {
    await this.scope(actor, tx);
    const found = await tx.refund.findUnique({
      where: { id },
      include: { payment: true, cancellation: true },
    });
    if (!found?.cancellation)
      throw new NotFoundException('Không tìm thấy khoản hoàn');
    await this.findCase(actor, found.cancellation.id, tx);
    await tx.$queryRaw`SELECT id FROM payments WHERE id = ${found.paymentId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM refunds WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.refund.findUniqueOrThrow({
      where: { id },
      include: { payment: true, cancellation: true },
    });
  }
  private async finishRefund(tx: Tx, id: string, actorId: string, reference: string, provider: Prisma.InputJsonObject) {
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id },
      include: { payment: true, cancellation: true },
    });
    if (!refund.cancellation)
      throw new ConflictException('Khoản hoàn không gắn yêu cầu hủy');
    if (refund.status === RefundStatus.SUCCESS)
      return;
    const commission = await tx.platformCommission.findUnique({
      where: { paymentId: refund.paymentId },
    });
    if (commission?.settlementId || commission?.status === CommissionStatus.SETTLED)
      throw new ConflictException('Khoản thu đã đối soát; không cập nhật hoàn tự động');
    await tx.refund.update({
      where: { id },
      data: {
        status: RefundStatus.SUCCESS,
        transferState: RefundTransferState.COMPLETED,
        transferReference: reference,
        providerResponse: provider,
        processedById: actorId,
        completedAt: new Date(),
        revision: { increment: 1 },
      },
    });
    const all = await tx.refund.aggregate({
      where: { paymentId: refund.paymentId, status: RefundStatus.SUCCESS },
      _sum: { amount: true },
    });
    const refunded = all._sum.amount ?? zero();
    if (refunded.gt(refund.payment.amount))
      throw new ConflictException('Tổng hoàn vượt số tiền gốc');
    await tx.payment.update({
      where: { id: refund.paymentId },
      data: {
        status: refunded.eq(refund.payment.amount)
          ? PaymentStatus.REFUNDED
          : PaymentStatus.PARTIALLY_REFUNDED,
      },
    });
    if (commission) {
      const fee = refunded.eq(refund.payment.amount)
        ? commission.commissionAmount
        : refunded.mul(commission.rate).div(100).toDecimalPlaces(2);
      await tx.platformCommission.update({
        where: { id: commission.id },
        data: {
          refundedGrossAmount: refunded,
          refundedCommissionAmount: fee,
          refundedPartnerNetAmount: refunded.minus(fee),
          ...(refunded.eq(refund.payment.amount)
            ? {
              status: CommissionStatus.REVERSED,
              reversedAt: new Date(),
              reversalReason: refund.reason,
            }
            : {}),
        },
      });
    }
    const pending = await tx.refund.count({
      where: {
        cancellationId: refund.cancellationId,
        status: { not: RefundStatus.SUCCESS },
      },
    });
    const updated = await tx.bookingCancellation.update({
      where: { id: refund.cancellationId! },
      data: {
        ...(pending === 0
          ? { state: CancellationState.COMPLETED, completedAt: new Date() }
          : {}),
        revision: { increment: 1 },
      },
    });
    await tx.auditLog.create({
      data: {
        actorId,
        action: 'REFUND_TRANSFER_COMPLETED',
        entityType: 'Refund',
        entityId: id,
        afterData: {
          bookingId: refund.cancellation.bookingId,
          paymentId: refund.paymentId,
          amount: refund.amount.toFixed(2),
          reference,
        },
      },
    });
    await this.event(tx, actorId, updated, 'cancellation.refunded');
  }
  async recordRefund(actor: AuthenticatedUser, id: string, dto: RefundRecordDto) {
    if (actor.role !== UserRole.STAFF && actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Không có quyền ghi nhận khoản hoàn');
    return writeBookingTransaction(this.prisma, async (tx) => {
      const row = await this.refundScope(actor, id, tx);
      if (row.payment.method === PaymentMethod.VNPAY && actor.role !== UserRole.ADMIN)
        throw new ForbiddenException('Khoản VNPay do nền tảng xử lý hoàn');
      if (row.payment.method !== PaymentMethod.VNPAY && actor.role !== UserRole.STAFF)
        throw new ForbiddenException('Khoản khách sạn thu do STAFF xử lý hoàn');
      if (actor.role === UserRole.STAFF)
        await this.access.assertCanOperateHotel(actor, row.cancellation!.hotelId, tx);
      if (row.status === RefundStatus.SUCCESS && row.transferReference === dto.reference)
        return { message: 'Khoản hoàn đã được ghi nhận trước đó' };
      if (row.revision !== dto.expectedRevision || row.status === RefundStatus.SUCCESS)
        throw new ConflictException('Khoản hoàn vừa thay đổi');
      if (row.transferState === RefundTransferState.PROCESSING) {
        const submitted = inputJson(row.providerResponse).submittedAt;
        if (typeof submitted !== 'string' ||
          Date.now() - new Date(submitted).getTime() < 90000)
          throw new ConflictException('Giao dịch đang gửi tới cổng thanh toán; cần chờ kết quả trước khi ghi nhận');
      }
      if (row.payment.method === PaymentMethod.VNPAY && dto.channel === 'CASH')
        throw new BadRequestException('Khoản online phải có chứng từ VNPay hoặc chuyển khoản thực tế');
      if (row.payment.method !== PaymentMethod.VNPAY && dto.channel === 'VNPAY')
        throw new BadRequestException('Khoản thu này không thuộc VNPay');
      if (dto.outcome === 'SUCCESS')
        await this.finishRefund(tx, id, actor.id, dto.reference, {
          source: 'MANUAL_RECONCILIATION',
          channel: dto.channel,
          reason: dto.reason.trim(),
        });
      else
        await tx.refund.update({
          where: { id },
          data: {
            status: RefundStatus.FAILED,
            transferState: RefundTransferState.FAILED,
            providerResponse: {
              source: 'MANUAL_RECONCILIATION',
              reason: dto.reason.trim(),
              reference: dto.reference,
            },
            processedById: actor.id,
            revision: { increment: 1 },
          },
        });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: `REFUND_MANUAL_${dto.outcome}`,
          entityType: 'Refund',
          entityId: id,
          afterData: {
            reference: dto.reference,
            channel: dto.channel,
            reason: dto.reason.trim(),
          },
        },
      });
      return {
        message: dto.outcome === 'SUCCESS'
          ? 'Đã ghi nhận khoản tiền đã hoàn và điều chỉnh hoa hồng.'
          : 'Đã lưu kết quả hoàn thất bại. Khoản hoàn vẫn cần được xử lý.',
      };
    });
  }
  async sendVnpay(actor: AuthenticatedUser, id: string, revision: number) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Chỉ ADMIN xử lý hoàn VNPay của nền tảng');
    if (this.config.get<string>('VNPAY_REFUND_ENABLED') !== 'true')
      throw new ConflictException('Chưa bật API hoàn VNPay. Cấu hình merchant hoặc ghi nhận chứng từ hoàn thực tế.');
    const ip = this.config.get<string>('VNPAY_REFUND_IP')?.trim() ||
      this.config.get<string>('VNPAY_QUERY_IP')?.trim();
    if (!ip || !isIP(ip))
      throw new ConflictException('Cần cấu hình IP máy chủ VNPAY_REFUND_IP hoặc VNPAY_QUERY_IP hợp lệ');
    const tmn = this.config.getOrThrow<string>('VNPAY_TMN_CODE');
    const secret = this.config.getOrThrow<string>('VNPAY_HASH_SECRET');
    const endpoint = this.config.get<string>('VNPAY_REFUND_URL', 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction');
    const url = new URL(endpoint);
    if (url.protocol !== 'https:' || url.username || url.password)
      throw new ConflictException('API hoàn tiền phải dùng HTTPS');
    const request = await writeBookingTransaction(this.prisma, async (tx) => {
      const row = await this.refundScope(actor, id, tx);
      if (row.payment.method !== PaymentMethod.VNPAY ||
        row.status === RefundStatus.SUCCESS ||
        row.revision !== revision)
        throw new ConflictException('Khoản hoàn không còn đúng trạng thái');
      if (![RefundTransferState.READY, RefundTransferState.FAILED].includes(row.transferState as 'READY' | 'FAILED'))
        throw new ConflictException('Đã gửi hoặc chưa rõ kết quả. Đối chiếu với VNPay trước khi gửi lại.');
      const source = row.payment.providerResponse &&
        typeof row.payment.providerResponse === 'object' &&
        !Array.isArray(row.payment.providerResponse)
        ? (row.payment.providerResponse as Record<string, unknown>)
        : {};
      const original = typeof source.vnp_TxnRef === 'string'
        ? source.vnp_TxnRef
        : row.payment.idempotencyKey;
      const transactionDate = typeof source.vnp_PayDate === 'string' ? source.vnp_PayDate : '';
      const transactionNo = typeof source.vnp_TransactionNo === 'string'
        ? source.vnp_TransactionNo
        : (row.payment.providerTransactionId ?? '');
      if (!/^\d{14}$/.test(transactionDate) || !transactionNo || !original)
        throw new ConflictException('Thiếu mã hoặc thời điểm giao dịch VNPay gốc để hoàn');
      if (row.amount.mul(100).toFixed(0).length > 12)
        throw new ConflictException('Số tiền vượt giới hạn trường dữ liệu VNPay; cần xử lý hoàn đối chiếu bằng chứng từ');
      const requestId = randomUUID().replaceAll('-', '');
      const timestamp = new Date(Date.now() + 7 * 3600000)
        .toISOString()
        .replace(/[-:T.Z]/g, '')
        .slice(0, 14);
      const body: Record<string, string | number> = {
        vnp_RequestId: requestId,
        vnp_Version: '2.1.0',
        vnp_Command: 'refund',
        vnp_TmnCode: tmn,
        vnp_TransactionType: row.amount.eq(row.payment.amount) ? '02' : '03',
        vnp_TxnRef: original,
        vnp_Amount: row.amount.mul(100).toNumber(),
        vnp_TransactionNo: transactionNo,
        vnp_TransactionDate: transactionDate,
        vnp_CreateBy: actor.id,
        vnp_CreateDate: timestamp,
        vnp_IpAddr: ip,
        vnp_OrderInfo: `Hoan tien ${row.cancellation!.bookingId}`,
      };
      const fields = [
        'vnp_RequestId',
        'vnp_Version',
        'vnp_Command',
        'vnp_TmnCode',
        'vnp_TransactionType',
        'vnp_TxnRef',
        'vnp_Amount',
        'vnp_TransactionNo',
        'vnp_TransactionDate',
        'vnp_CreateBy',
        'vnp_CreateDate',
        'vnp_IpAddr',
        'vnp_OrderInfo',
      ];
      body.vnp_SecureHash = createHmac('sha512', secret)
        .update(fields.map((key) => body[key] ?? '').join('|'))
        .digest('hex');
      await tx.refund.update({
        where: { id },
        data: {
          providerRequestId: requestId,
          transferState: RefundTransferState.PROCESSING,
          providerResponse: { submittedAt: new Date().toISOString() },
          processedById: actor.id,
          revision: { increment: 1 },
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'VNPAY_REFUND_SUBMITTED',
          entityType: 'Refund',
          entityId: id,
          afterData: { providerRequestId: requestId, amount: row.amount.toFixed(2) },
        },
      });
      return { body, requestId, amount: row.amount.mul(100).toFixed(0), original };
    });
    let response: Record<string, unknown>;
    try {
      const raw = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(request.body),
        signal: AbortSignal.timeout(20000),
      });
      if (!raw.ok)
        throw new Error('HTTP_GATEWAY_ERROR');
      const json: unknown = await raw.json();
      if (!json || typeof json !== 'object' || Array.isArray(json))
        throw new Error('INVALID_RESPONSE');
      response = json as Record<string, unknown>;
      const fields = [
        'vnp_ResponseId',
        'vnp_Command',
        'vnp_ResponseCode',
        'vnp_Message',
        'vnp_TmnCode',
        'vnp_TxnRef',
        'vnp_Amount',
        'vnp_BankCode',
        'vnp_PayDate',
        'vnp_TransactionNo',
        'vnp_TransactionType',
        'vnp_TransactionStatus',
        'vnp_OrderInfo',
      ];
      const digest = createHmac('sha512', secret)
        .update(fields.map((key) => response[key] ?? '').join('|'))
        .digest('hex');
      const signature = String(response.vnp_SecureHash ?? '').toLowerCase();
      if (!/^[a-f0-9]{128}$/.test(signature) ||
        !timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(signature, 'hex')) ||
        String(response.vnp_TmnCode) !== tmn ||
        String(response.vnp_TxnRef) !== request.original ||
        String(response.vnp_Amount) !== request.amount ||
        String(response.vnp_TransactionType) !==
        String(request.body.vnp_TransactionType) ||
        response.vnp_Command !== 'refund')
        throw new Error('UNVERIFIED_RESPONSE');
    }
    catch {
      await this.prisma.refund.updateMany({
        where: {
          id,
          providerRequestId: request.requestId,
          transferState: RefundTransferState.PROCESSING,
        },
        data: { transferState: RefundTransferState.UNKNOWN, revision: { increment: 1 } },
      });
      throw new ConflictException('Chưa xác định được kết quả hoàn. Không gửi lại; cần đối chiếu giao dịch với VNPay.');
    }
    return writeBookingTransaction(this.prisma, async (tx) => {
      const found = await tx.refund.findUniqueOrThrow({
        where: { id },
        include: { cancellation: true },
      });
      if (!found.cancellation)
        throw new ConflictException('Khoản hoàn không còn yêu cầu liên quan');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${found.cancellation.bookingId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM refunds WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.refund.findUniqueOrThrow({ where: { id } });
      if (row.providerRequestId !== request.requestId ||
        row.transferState !== RefundTransferState.PROCESSING)
        throw new ConflictException('Giao dịch hoàn đã được đối chiếu ở thao tác khác');
      const code = String(response.vnp_ResponseCode), state = String(response.vnp_TransactionStatus);
      if (code === '00' && state === '00') {
        const reference = String(response.vnp_TransactionNo ?? response.vnp_ResponseId);
        await this.finishRefund(tx, id, actor.id, `VNPAY-${reference}`, inputJson(response));
        return { message: 'VNPay đã xác nhận giao dịch hoàn thành công.' };
      }
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'VNPAY_REFUND_RESULT',
          entityType: 'Refund',
          entityId: id,
          afterData: {
            providerRequestId: request.requestId,
            responseCode: code,
            transactionStatus: state,
          },
        },
      });
      const pending = code === '94' || ['01', '05', '06'].includes(state);
      const rejected = (['02', '03', '91', '95', '97'].includes(code) && state !== '00') ||
        state === '09';
      await tx.refund.update({
        where: { id },
        data: {
          transferState: pending
            ? RefundTransferState.PENDING_PROVIDER
            : rejected
              ? RefundTransferState.FAILED
              : RefundTransferState.UNKNOWN,
          status: rejected ? RefundStatus.FAILED : RefundStatus.PENDING,
          providerResponse: inputJson(response),
          revision: { increment: 1 },
        },
      });
      return {
        message: pending
          ? 'VNPay đã nhận yêu cầu và đang xử lý. Chưa ghi nhận tiền hoàn thành công.'
          : 'Chưa hoàn thành khoản hoàn. Xem kết quả và đối chiếu trước khi xử lý tiếp.',
      };
    });
  }
}