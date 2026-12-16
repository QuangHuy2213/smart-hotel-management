import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { randomUUID } from 'node:crypto';

import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';

import {
  BookingStatus,
  CommissionStatus,
  PartnerStatus,
  PaymentMethod,
  PaymentStatus,
  Prisma,
  RefundStatus,
  SettlementDirection,
  SettlementPaymentStatus,
  SettlementStatus,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';

import { financePeriod } from '../finance/finance.service.js';

import { HotelAccessService } from '../hotel-access/hotel-access.service.js';

import { PrismaService } from '../prisma/prisma.service.js';

import {
  CreateSettlementDto,
  SettlementBankDto,
  SettlementQueryDto,
  SettlementTransferDto,
} from './settlement.dto.js';

import { SettlementVnpayService, type VnpayQuery } from './settlement-vnpay.service.js';

type Tx = Prisma.TransactionClient;

const include = {
  hotel: {
    select: {
      id: true,
      name: true,
    },
  },
  _count: {
    select: {
      commissions: true,
    },
  },
} satisfies Prisma.HotelSettlementInclude;

@Injectable()
export class SettlementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
    private readonly gateway: SettlementVnpayService,
  ) {}

  private async actor(user: AuthenticatedUser, tx: Tx) {
    const current = await tx.user.findUnique({
      where: { id: user.id },
      select: {
        role: true,
        status: true,
      },
    });

    if (
      !current ||
      current.status !== UserStatus.ACTIVE ||
      current.role !== user.role ||
      !([UserRole.ADMIN, UserRole.STAFF] as UserRole[]).includes(current.role)
    ) {
      throw new ForbiddenException('Quyền tài khoản không còn hiệu lực');
    }
  }

  private async transaction<T>(user: AuthenticatedUser, work: (tx: Tx) => Promise<T>) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.actor(user, tx);
          return work(tx);
        },
        { timeout: 30000 },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Mã giao dịch đã được dùng cho phiếu khác');
      }

      throw error;
    }
  }

  private role(user: AuthenticatedUser, role: UserRole) {
    if (user.role !== role) {
      throw new ForbiddenException('Không có quyền thao tác');
    }
  }

  private async scope(
    user: AuthenticatedUser,
    hotelId: string,
    tx: Tx,
    partnerId?: string,
  ) {
    const ids = await this.access.getReadableHotelIds(user, tx);

    if (ids !== null && !ids.includes(hotelId)) {
      throw new NotFoundException('Không tìm thấy phiếu hoặc khách sạn');
    }

    if (user.role === UserRole.STAFF && partnerId) {
      const member = await tx.partnerMember.findFirst({
        where: {
          userId: user.id,
          partnerId,
          isActive: true,
          partner: {
            is: {
              status: PartnerStatus.APPROVED,
            },
          },
        },
        select: { id: true },
      });

      if (!member) {
        throw new NotFoundException('Không tìm thấy phiếu');
      }
    }
  }

  private async bill(user: AuthenticatedUser, id: string, tx: Tx) {
    await tx.$queryRaw`
      SELECT id FROM hotel_settlements
      WHERE id = ${id}::uuid
      FOR UPDATE
    `;

    const row = await tx.hotelSettlement.findUnique({
      where: { id },
      include,
    });

    if (!row) {
      throw new NotFoundException('Không tìm thấy phiếu đối soát');
    }

    await this.scope(user, row.hotelId, tx, row.partnerId);

    return row;
  }

  private audit(
    tx: Tx,
    actorId: string | null,
    id: string,
    action: string,
    data: Prisma.InputJsonObject,
  ) {
    return tx.auditLog.create({
      data: {
        actorId,
        action,
        entityType: 'HotelSettlement',
        entityId: id,
        afterData: data,
      },
    });
  }

  private eligible(dto: CreateSettlementDto): Prisma.PlatformCommissionWhereInput {
    const period = financePeriod(dto);
    const cash = dto.direction === SettlementDirection.HOTEL_TO_PLATFORM;
    return {
      hotelId: dto.hotelId,
      partner: {
        is: { status: PartnerStatus.APPROVED, hotels: { some: { id: dto.hotelId } } },
      },
      status: CommissionStatus.EARNED,
      settlementId: null,
      currency: 'VND',
      ...(cash ? { commissionAmount: { gt: 0 } } : { partnerNetAmount: { gt: 0 } }),
      booking: {
        is: {
          OR: [
            {
              status: BookingStatus.CHECKED_OUT,
              checkedOutAt: { gte: period.start, lt: period.until },
            },
            {
              status: BookingStatus.CANCELLED,
              cancelledAt: { gte: period.start, lt: period.until },
              cancellationRequests: { some: { state: 'COMPLETED' } },
            },
          ],
        },
      },
      payment: {
        is: {
          status: { in: [PaymentStatus.SUCCESS, PaymentStatus.PARTIALLY_REFUNDED] },
          method: cash ? PaymentMethod.CASH : PaymentMethod.VNPAY,
          refunds: { none: { status: RefundStatus.PENDING } },
        },
      },
    };
  }

  available(user: AuthenticatedUser, dto: CreateSettlementDto) {
    return this.transaction(user, async (tx) => {
      await this.scope(user, dto.hotelId, tx);

      const result = await tx.platformCommission.aggregate({
        where: this.eligible(dto),
        _count: { _all: true },
        _sum: {
          commissionAmount: true,
          partnerNetAmount: true,
          refundedCommissionAmount: true,
          refundedPartnerNetAmount: true,
        },
      });

      const amount =
        dto.direction === SettlementDirection.HOTEL_TO_PLATFORM
          ? (result._sum.commissionAmount ?? new Prisma.Decimal(0)).minus(
              result._sum.refundedCommissionAmount ?? 0,
            )
          : (result._sum.partnerNetAmount ?? new Prisma.Decimal(0)).minus(
              result._sum.refundedPartnerNetAmount ?? 0,
            );

      return {
        count: result._count._all,
        amount: (amount ?? new Prisma.Decimal(0)).toFixed(2),
      };
    });
  }

  list(user: AuthenticatedUser, query: SettlementQueryDto) {
    return this.transaction(user, async (tx) => {
      const ids = await this.access.getReadableHotelIds(user, tx);

      if (query.hotelId) {
        await this.scope(user, query.hotelId, tx);
      }

      const scopeWhere: Prisma.HotelSettlementWhereInput = {
        ...(ids !== null && {
          hotelId: { in: ids },
          partner: {
            is: {
              status: PartnerStatus.APPROVED,
              members: {
                some: {
                  userId: user.id,
                  isActive: true,
                },
              },
            },
          },
        }),

        ...(query.hotelId && {
          hotelId: query.hotelId,
        }),

      };

      // Tổng công nợ theo khách sạn, không thay đổi khi lọc trạng thái/chiều.
      const where: Prisma.HotelSettlementWhereInput = {
        ...scopeWhere,
        ...(query.direction && {
          direction: query.direction,
        }),

        ...(query.status && {
          status: query.status,
        }),
      };

      const data = await tx.hotelSettlement.findMany({
        where,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      });

      const total = await tx.hotelSettlement.count({
        where,
      });

      const groups = await tx.hotelSettlement.groupBy({
        by: ['direction', 'status'],
        where: scopeWhere,
        _sum: { amount: true },
      });

      const sum = (match: (group: (typeof groups)[number]) => boolean) =>
        groups
          .filter(match)
          .reduce(
            (value, group) => value.plus(group._sum.amount ?? 0),
            new Prisma.Decimal(0),
          )
          .toFixed(2);

      return {
        summary: {
          hotelDebt: sum(
            (group) =>
              group.direction === SettlementDirection.HOTEL_TO_PLATFORM &&
              group.status === SettlementStatus.PENDING,
          ),

          platformDebt: sum(
            (group) =>
              group.direction === SettlementDirection.PLATFORM_TO_HOTEL &&
              group.status === SettlementStatus.PENDING,
          ),

          awaiting: sum(
            (group) => group.status === SettlementStatus.AWAITING_CONFIRMATION,
          ),

          disputed: sum((group) => group.status === SettlementStatus.DISPUTED),

          paid: sum((group) => group.status === SettlementStatus.PAID),
        },

        data,

        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    });
  }

  detail(user: AuthenticatedUser, id: string) {
    return this.transaction(user, async (tx) => {
      const row = await tx.hotelSettlement.findUnique({
        where: { id },

        include: {
          ...include,

          commissions: {
            select: {
              id: true,
              rate: true,
              grossAmount: true,
              commissionAmount: true,
              partnerNetAmount: true,
              refundedCommissionAmount: true,
              refundedPartnerNetAmount: true,
              status: true,
              booking: {
                select: {
                  code: true,
                },
              },
            },
          },

          payments: {
            orderBy: {
              createdAt: 'desc',
            },
            select: {
              id: true,
              reference: true,
              amount: true,
              status: true,
              providerTransactionId: true,
              createdAt: true,
              expiresAt: true,
              paidAt: true,
            },
          },
        },
      });

      if (!row) {
        throw new NotFoundException('Không tìm thấy phiếu');
      }

      await this.scope(user, row.hotelId, tx, row.partnerId);

      return row;
    });
  }

  create(user: AuthenticatedUser, dto: CreateSettlementDto) {
    this.role(user, UserRole.ADMIN);

    return this.transaction(user, async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM hotels
        WHERE id = ${dto.hotelId}::uuid
        FOR UPDATE
      `;

      const hotel = await tx.hotel.findUnique({
        where: { id: dto.hotelId },
        select: {
          partnerId: true,
          partner: {
            select: {
              status: true,
            },
          },
        },
      });

      if (!hotel?.partnerId || hotel.partner?.status !== PartnerStatus.APPROVED) {
        throw new ConflictException('Khách sạn cần có Partner APPROVED');
      }

      const rows = await tx.platformCommission.findMany({
        where: this.eligible(dto),
        take: 201,
        orderBy: { id: 'asc' },
      });

      if (!rows.length) {
        throw new ConflictException('Không có khoản đủ điều kiện');
      }

      if (rows.length > 200) {
        throw new BadRequestException('Tối đa 200 khoản mỗi phiếu; hãy thu hẹp kỳ');
      }

      const cash = dto.direction === SettlementDirection.HOTEL_TO_PLATFORM;

      const amount = rows.reduce(
        (sum, row) =>
          sum.plus(
            cash
              ? row.commissionAmount.minus(row.refundedCommissionAmount)
              : row.partnerNetAmount.minus(row.refundedPartnerNetAmount),
          ),
        new Prisma.Decimal(0),
      );

      if (amount.lte(0)) {
        throw new ConflictException('Số tiền ròng của phiếu phải lớn hơn 0');
      }

      const bill = await tx.hotelSettlement.create({
        data: {
          hotelId: dto.hotelId,
          partnerId: hotel.partnerId,
          createdById: user.id,
          direction: dto.direction,
          amount,

          periodFrom: new Date(`${dto.from}T00:00:00Z`),

          periodTo: new Date(`${dto.to}T00:00:00Z`),
        },

        include,
      });

      const allocated = await tx.platformCommission.updateMany({
        where: {
          ...this.eligible(dto),
          id: {
            in: rows.map((row) => row.id),
          },
        },
        data: {
          settlementId: bill.id,
        },
      });

      if (allocated.count !== rows.length) {
        throw new ConflictException('Dữ liệu vừa thay đổi; hãy lập phiếu lại');
      }

      await this.audit(tx, user.id, bill.id, 'SETTLEMENT_CREATE', {
        amount: amount.toFixed(2),
        direction: dto.direction,
        commissionIds: rows.map((row) => row.id),
      });

      return {
        ...bill,
        _count: {
          commissions: rows.length,
        },
      };
    });
  }

  private async sourceValid(
    tx: Tx,
    bill: {
      id: string;
      hotelId: string;
      partnerId: string;
      direction: SettlementDirection;
      amount: Prisma.Decimal;
    },
  ) {
    await tx.$queryRaw`
      SELECT p.id FROM payments p
      JOIN platform_commissions c
        ON c.payment_id = p.id
      WHERE c.settlement_id = ${bill.id}::uuid
      ORDER BY p.id
      FOR UPDATE OF p
    `;

    await tx.$queryRaw`
      SELECT id FROM platform_commissions
      WHERE settlement_id = ${bill.id}::uuid
      ORDER BY id
      FOR UPDATE
    `;

    const rows = await tx.platformCommission.findMany({
      where: {
        settlementId: bill.id,
      },
      include: {
        payment: {
          include: {
            refunds: true,
          },
        },
        booking: {
          include: {
            hotel: {
              select: {
                partnerId: true,
              },
            },
          },
        },
      },
    });

    const cash = bill.direction === SettlementDirection.HOTEL_TO_PLATFORM;

    const valid =
      rows.length > 0 &&
      rows.every(
        (row) =>
          row.status === CommissionStatus.EARNED &&
          row.currency === 'VND' &&
          row.hotelId === bill.hotelId &&
          row.partnerId === bill.partnerId &&
          row.payment.currency === 'VND' &&
          row.grossAmount.equals(row.payment.amount) &&
          [BookingStatus.CHECKED_OUT, BookingStatus.CANCELLED].includes(
            row.booking.status as 'CHECKED_OUT' | 'CANCELLED',
          ) &&
          row.booking.hotel.partnerId === bill.partnerId &&
          [PaymentStatus.SUCCESS, PaymentStatus.PARTIALLY_REFUNDED].includes(
            row.payment.status as 'SUCCESS' | 'PARTIALLY_REFUNDED',
          ) &&
          row.payment.method === (cash ? PaymentMethod.CASH : PaymentMethod.VNPAY) &&
          !row.payment.refunds.some((refund) => refund.status === RefundStatus.PENDING),
      );

    const total = rows.reduce(
      (sum, row) =>
        sum.plus(
          cash
            ? row.commissionAmount.minus(row.refundedCommissionAmount)
            : row.partnerNetAmount.minus(row.refundedPartnerNetAmount),
        ),
      new Prisma.Decimal(0),
    );

    return valid && total.equals(bill.amount);
  }

  bank(user: AuthenticatedUser, id: string, dto: SettlementBankDto) {
    this.role(user, UserRole.STAFF);

    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);

      if (
        bill.direction !== SettlementDirection.PLATFORM_TO_HOTEL ||
        bill.status !== SettlementStatus.PENDING
      ) {
        throw new ConflictException('Không thể sửa tài khoản ở trạng thái này');
      }

      const result = await tx.hotelSettlement.update({
        where: { id },
        data: dto,
      });

      await this.audit(tx, user.id, id, 'SETTLEMENT_BANK', { ...dto });

      return result;
    });
  }

  transfer(user: AuthenticatedUser, id: string, dto: SettlementTransferDto) {
    this.role(user, UserRole.ADMIN);

    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);

      if (
        bill.direction !== SettlementDirection.PLATFORM_TO_HOTEL ||
        bill.status !== SettlementStatus.PENDING ||
        !bill.bankAccount ||
        !bill.bankName ||
        !bill.accountName
      ) {
        throw new ConflictException('Cần phiếu chờ trả và tài khoản khách sạn');
      }

      if (!(await this.sourceValid(tx, bill))) {
        throw new ConflictException('Booking hoặc khoản hoàn tiền đã thay đổi');
      }

      const result = await tx.hotelSettlement.update({
        where: { id },
        data: {
          status: SettlementStatus.AWAITING_CONFIRMATION,
          transferReference: dto.reference,
          proofUrl: dto.proofUrl ?? null,
          transferredAt: new Date(),
        },
      });

      await this.audit(tx, user.id, id, 'SETTLEMENT_TRANSFER', { ...dto });

      return result;
    });
  }

  confirm(user: AuthenticatedUser, id: string) {
    this.role(user, UserRole.STAFF);

    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);

      if (bill.direction !== SettlementDirection.PLATFORM_TO_HOTEL) {
        throw new ConflictException('Hoa hồng chỉ xác nhận bằng VNPay IPN');
      }

      if (bill.status === SettlementStatus.PAID) {
        return bill;
      }

      if (bill.status !== SettlementStatus.AWAITING_CONFIRMATION) {
        throw new ConflictException('Phiếu chưa có chuyển khoản để xác nhận');
      }

      if (!(await this.sourceValid(tx, bill))) {
        throw new ConflictException('Dữ liệu thay đổi; hãy báo cần kiểm tra');
      }

      await this.settle(tx, id, new Date(), user.id);

      await this.audit(tx, user.id, id, 'SETTLEMENT_RECEIVED', { status: 'PAID' });

      return tx.hotelSettlement.findUniqueOrThrow({
        where: { id },
      });
    });
  }

  dispute(user: AuthenticatedUser, id: string, reason: string) {
    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);

      if (bill.status === SettlementStatus.PAID) {
        throw new ConflictException('Phiếu đã hoàn tất được khóa');
      }

      const result = await tx.hotelSettlement.update({
        where: { id },
        data: {
          status: SettlementStatus.DISPUTED,
          disputeReason: reason,
        },
      });

      await this.audit(tx, user.id, id, 'SETTLEMENT_DISPUTE', { reason });

      return result;
    });
  }

  review(user: AuthenticatedUser, id: string, reason: string) {
    this.role(user, UserRole.ADMIN);

    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);

      if (
        bill.status !== SettlementStatus.DISPUTED ||
        !(await this.sourceValid(tx, bill))
      ) {
        throw new ConflictException('Phiếu cần xử lý booking hoặc hoàn tiền trước');
      }

      const receipts = await tx.settlementPayment.findMany({
        where: {
          settlementId: id,
          status: SettlementPaymentStatus.SUCCESS,
        },
      });

      if (receipts.length > 1) {
        throw new ConflictException('Có nhiều khoản thu; cần xử lý tiền thừa trước');
      }

      if (
        bill.direction === SettlementDirection.HOTEL_TO_PLATFORM &&
        receipts.length === 1
      ) {
        if (!receipts[0].amount.equals(bill.amount) || !receipts[0].paidAt) {
          throw new ConflictException('Khoản thu không khớp phiếu');
        }

        await this.settle(tx, id, receipts[0].paidAt);
      } else {
        await tx.hotelSettlement.update({
          where: { id },
          data: {
            status: bill.transferReference
              ? SettlementStatus.AWAITING_CONFIRMATION
              : SettlementStatus.PENDING,
            disputeReason: null,
          },
        });
      }

      await this.audit(tx, user.id, id, 'SETTLEMENT_REVIEW', { reason });

      return tx.hotelSettlement.findUniqueOrThrow({
        where: { id },
      });
    });
  }

  private async settle(tx: Tx, id: string, paidAt: Date, confirmedById?: string) {
    await tx.platformCommission.updateMany({
      where: {
        settlementId: id,
        status: CommissionStatus.EARNED,
      },
      data: {
        status: CommissionStatus.SETTLED,
        settledAt: paidAt,
      },
    });

    await tx.hotelSettlement.update({
      where: { id },
      data: {
        status: SettlementStatus.PAID,
        disputeReason: null,
        paidAt,
        confirmedById,
      },
    });
  }

  pay(user: AuthenticatedUser, id: string, ip: string) {
    this.role(user, UserRole.STAFF);

    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);

      if (
        bill.direction !== SettlementDirection.HOTEL_TO_PLATFORM ||
        bill.status !== SettlementStatus.PENDING
      ) {
        throw new ConflictException('Phiếu không còn chờ trả hoa hồng');
      }

      if (!(await this.sourceValid(tx, bill))) {
        throw new ConflictException('Dữ liệu thay đổi; hãy báo cần kiểm tra');
      }

      const merchantCode = this.gateway.merchant();

      let payment = await tx.settlementPayment.findFirst({
        where: {
          settlementId: id,
          status: SettlementPaymentStatus.PENDING,
        },
        orderBy: {
          createdAt: 'desc',
        },
      });

      if (payment && payment.expiresAt <= new Date()) {
        throw new ConflictException(
          'Giao dịch hết hạn chưa được VNPay xác nhận; ' +
            'cần đối chiếu trước khi trả lại',
        );
      }

      if (!payment) {
        payment = await tx.settlementPayment.create({
          data: {
            settlementId: id,

            reference: 'HS' + randomUUID().replaceAll('-', ''),

            merchantCode,
            amount: bill.amount,

            expiresAt: new Date(Date.now() + 15 * 60 * 1000),
          },
        });

        await this.audit(tx, user.id, id, 'SETTLEMENT_VNPAY_CREATE', {
          reference: payment.reference,
          amount: bill.amount.toFixed(2),
        });
      }

      return {
        paymentUrl: this.gateway.url(payment, ip),
      };
    });
  }

  // Claim under the same settlement lock used by IPN, then release the
  // transaction before contacting VNPay. Both roles remain hotel-scoped.
  async reconcile(user: AuthenticatedUser, id: string, paymentId: string) {
    const payment = await this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);
      if (bill.direction !== SettlementDirection.HOTEL_TO_PLATFORM) {
        throw new ConflictException('Chỉ tra cứu giao dịch hoa hồng VNPay');
      }
      const row = await tx.settlementPayment.findFirst({ where: { id: paymentId, settlementId: id } });
      if (!row) throw new NotFoundException('Không tìm thấy giao dịch VNPay của phiếu');
      if (row.status !== SettlementPaymentStatus.PENDING) return row;
      const previous = row.providerResponse;
      const metadata: Prisma.JsonObject = previous !== null && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
      const last = typeof metadata.lastQueryAt === 'string' ? Date.parse(metadata.lastQueryAt) : 0;
      if (Number.isFinite(last) && Date.now() - last < 60_000) {
        throw new ConflictException('Giao dịch vừa được kiểm tra. Vui lòng chờ 60 giây rồi thử lại.');
      }
      await tx.settlementPayment.update({ where: { id: row.id }, data: { providerResponse: { ...metadata, lastQueryAt: new Date().toISOString() } } });
      return row;
    });
    if (payment.status !== SettlementPaymentStatus.PENDING) {
      return { message: 'Giao dịch đã có kết quả. Xem trạng thái phiếu.', status: payment.status };
    }
    const result = await this.gateway.query(payment);
    return this.transaction(user, async (tx) => {
      const bill = await this.bill(user, id, tx);
      const current = await tx.settlementPayment.findUniqueOrThrow({ where: { id: paymentId } });
      // An IPN may have completed this transaction while the query was running.
      if (current.status !== SettlementPaymentStatus.PENDING) {
        return { message: 'Giao dịch đã được cập nhật. Xem trạng thái phiếu.', status: current.status };
      }
      if (result.outcome === 'PENDING') return { message: result.message, status: current.status };
      if (result.outcome === 'FAILED') {
        await tx.settlementPayment.update({ where: { id: current.id }, data: { status: SettlementPaymentStatus.FAILED, providerResponse: result.params } });
        await this.audit(tx, user.id, id, 'SETTLEMENT_VNPAY_QUERY', { reference: current.reference, outcome: 'FAILED' });
        return { message: 'VNPay xác nhận thất bại. Có thể thanh toán lại nếu phiếu còn chờ thanh toán.', status: SettlementPaymentStatus.FAILED };
      }
      const paidAt = new Date();
      await tx.settlementPayment.update({ where: { id: current.id }, data: { status: SettlementPaymentStatus.SUCCESS, providerTransactionId: result.params.vnp_TransactionNo, providerResponse: result.params, paidAt } });
      if (bill.status === SettlementStatus.PENDING && (await this.sourceValid(tx, bill))) {
        await this.settle(tx, id, paidAt);
      } else {
        await tx.hotelSettlement.update({ where: { id }, data: { status: SettlementStatus.DISPUTED, disputeReason: 'VNPay nhận tiền nhưng phiếu hoặc dữ liệu đã thay đổi' } });
      }
      await this.audit(tx, user.id, id, 'SETTLEMENT_VNPAY_QUERY', { reference: current.reference, outcome: 'SUCCESS', transaction: result.params.vnp_TransactionNo });
      return { message: 'VNPay xác nhận đã nhận tiền. Xem trạng thái phiếu để biết kết quả đối soát.', status: SettlementPaymentStatus.SUCCESS };
    });
  }

  async handleIpn(query: VnpayQuery) {
    const reply = (RspCode: string, Message: string) => ({
      RspCode,
      Message,
    });

    try {
      const p = this.gateway.parse(query);

      if (!this.gateway.verify(p)) {
        return reply('97', 'Invalid signature');
      }

      return await this.prisma.$transaction(
        async (tx) => {
          const payment = await tx.settlementPayment.findUnique({
            where: {
              reference: p.vnp_TxnRef ?? '',
            },
          });

          if (!payment) {
            return reply('01', 'Order not found');
          }

          await tx.$queryRaw`
            SELECT id FROM hotel_settlements
            WHERE id =
              ${payment.settlementId}::uuid
            FOR UPDATE
          `;

          const current = await tx.settlementPayment.findUniqueOrThrow({
            where: {
              id: payment.id,
            },
          });

          if (
            p.vnp_TmnCode !== current.merchantCode ||
            p.vnp_Amount !== current.amount.mul(100).toFixed(0)
          ) {
            return reply('04', 'Invalid amount or merchant');
          }

          if (current.status === SettlementPaymentStatus.SUCCESS) {
            return reply('02', 'Order already confirmed');
          }

          const success = p.vnp_ResponseCode === '00' && p.vnp_TransactionStatus === '00';

          if (!success) {
            if (
              !/^\d{2}$/.test(p.vnp_ResponseCode ?? '') ||
              p.vnp_ResponseCode === '00' ||
              p.vnp_TransactionStatus !== '02'
            ) {
              return reply('99', 'Result requires reconciliation');
            }

            await tx.settlementPayment.update({
              where: {
                id: current.id,
              },
              data: {
                status: SettlementPaymentStatus.FAILED,
                providerResponse: p,
              },
            });

            return reply('00', 'Confirm success');
          }

          if (
            !p.vnp_TransactionNo ||
            !/^\d+$/.test(p.vnp_TransactionNo) ||
            /^0+$/.test(p.vnp_TransactionNo)
          ) {
            return reply('99', 'Missing transaction');
          }

          const paidAt = new Date();

          await tx.settlementPayment.update({
            where: {
              id: current.id,
            },
            data: {
              status: SettlementPaymentStatus.SUCCESS,
              providerTransactionId: p.vnp_TransactionNo,
              providerResponse: p,
              paidAt,
            },
          });

          const bill = await tx.hotelSettlement.findUniqueOrThrow({
            where: {
              id: current.settlementId,
            },
          });

          if (
            bill.status === SettlementStatus.PENDING &&
            bill.direction === SettlementDirection.HOTEL_TO_PLATFORM &&
            (await this.sourceValid(tx, bill))
          ) {
            await this.settle(tx, bill.id, paidAt);
          } else {
            await tx.hotelSettlement.update({
              where: {
                id: bill.id,
              },
              data: {
                status: SettlementStatus.DISPUTED,
                disputeReason:
                  'VNPay nhận tiền nhưng phiếu ' + 'hoặc dữ liệu đã thay đổi',
              },
            });
          }

          await this.audit(tx, null, bill.id, 'SETTLEMENT_VNPAY_IPN', {
            reference: current.reference,
            transaction: p.vnp_TransactionNo,
            amount: current.amount.toFixed(2),
          });

          return reply('00', 'Confirm success');
        },
        { timeout: 30000 },
      );
    } catch {
      return reply('99', 'Retry later');
    }
  }
}