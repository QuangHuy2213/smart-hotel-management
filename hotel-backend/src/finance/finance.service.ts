import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  CommissionStatus,
  PaymentStatus,
  Prisma,
  RefundStatus,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BusinessReportQueryDto, FinanceQueryDto } from './dto/finance-query.dto.js';

const DAY = 86_400_000;

export function financePeriod(query: Pick<FinanceQueryDto, 'from' | 'to'>) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  const today = `${part('year')}-${part('month')}-${part('day')}`;
  const from = query.from ?? `${today.slice(0, 7)}-01`;
  const to = query.to ?? today;
  function parse(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException('Ngày phải có định dạng YYYY-MM-DD');
    }
    const utc = new Date(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== value) {
      throw new BadRequestException('Ngày báo cáo không hợp lệ');
    }
    return new Date(utc.getTime() - 7 * 60 * 60 * 1000);
  }
  const start = parse(from);
  const end = parse(to);
  if (end < start || end.getTime() - start.getTime() >= 366 * DAY) {
    throw new BadRequestException('Khoảng báo cáo phải từ 1 đến 366 ngày');
  }
  return { from, to, start, until: new Date(end.getTime() + DAY) };
}

@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
  ) { }

  async business(user: AuthenticatedUser, query: BusinessReportQueryDto) {
    if (user.role !== UserRole.ADMIN && user.role !== UserRole.STAFF)
      throw new ForbiddenException('Bạn không có quyền đọc báo cáo quản lý');
    const period = financePeriod(query);
    const first = new Date(`${period.from}T00:00:00Z`);
    const last = new Date(`${period.to}T00:00:00Z`);
    return this.prisma.$transaction(
      async (tx) => {
        const actor = await tx.user.findUnique({
          where: { id: user.id },
          select: { role: true, status: true },
        });
        if (!actor || actor.status !== UserStatus.ACTIVE || actor.role !== user.role)
          throw new ForbiddenException('Quyền truy cập tài khoản đã thay đổi');
        const ids = await this.access.getReadableHotelIds(user, tx);
        if (query.hotelId && ids !== null && !ids.includes(query.hotelId))
          throw new ForbiddenException('Bạn không có quyền đọc khách sạn này');
        // Các mảnh SQL đều là hằng hoặc giá trị có tham số, không ghép input vào SQL.
        const scope =
          ids === null
            ? Prisma.sql`TRUE`
            : ids.length
              ? Prisma.sql`b.hotel_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
              : Prisma.sql`FALSE`;
        const selected = query.hotelId
          ? Prisma.sql`AND b.hotel_id = ${query.hotelId}::uuid`
          : Prisma.empty;
        const roomScope =
          ids === null
            ? Prisma.sql`TRUE`
            : ids.length
              ? Prisma.sql`r.hotel_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
              : Prisma.sql`FALSE`;
        const roomSelected = query.hotelId
          ? Prisma.sql`AND r.hotel_id = ${query.hotelId}::uuid`
          : Prisma.empty;
        const hotels = await tx.hotel.findMany({
          where: {
            ...(ids !== null && { id: { in: ids } }),
            ...(query.hotelId && { AND: [{ id: query.hotelId }] }),
          },
          select: { id: true, name: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        });
        type MoneyRow = {
          date: string | null;
          hotelId: string | null;
          gross: string;
          refunds: string;
          roomGross: string;
          productGross: string;
          chargeGross: string;
          cashGross: string;
          paymentCount: number;
          receiptDateFallbackCount: number;
          refundDateFallbackCount: number;
        };
        const money = await tx.$queryRaw<MoneyRow[]>(Prisma.sql`
        WITH movements AS (
          SELECT (COALESCE(p.paid_at, p.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
            b.hotel_id, p.amount AS gross, 0::numeric AS refunds,
            CASE WHEN p.purpose = 'ROOM_BOOKING' THEN p.amount ELSE 0 END AS room_gross,
            CASE WHEN p.purpose = 'PRODUCT_USAGE' THEN p.amount ELSE 0 END AS product_gross,
            CASE WHEN p.purpose = 'STAY_CHARGE' THEN p.amount ELSE 0 END AS charge_gross,
            CASE WHEN p.method = 'CASH' THEN p.amount ELSE 0 END AS cash_gross,
            1 AS payment_count, CASE WHEN p.paid_at IS NULL THEN 1 ELSE 0 END AS receipt_fallback,
            0 AS refund_fallback
          FROM payments p JOIN bookings b ON b.id = p.booking_id
          WHERE ${scope} ${selected} AND p.currency = 'VND'
            AND p.status IN ('SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED')
            AND COALESCE(p.paid_at, p.created_at) >= ${period.start}
            AND COALESCE(p.paid_at, p.created_at) < ${period.until}
          UNION ALL
          SELECT (COALESCE(f.completed_at, f.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date,
            b.hotel_id, 0::numeric, f.amount, 0::numeric, 0::numeric, 0::numeric, 0::numeric,
            0, 0, CASE WHEN f.completed_at IS NULL THEN 1 ELSE 0 END
          FROM refunds f JOIN payments p ON p.id = f.payment_id
            JOIN bookings b ON b.id = p.booking_id
          WHERE ${scope} ${selected} AND p.currency = 'VND' AND f.status = 'SUCCESS'
            AND COALESCE(f.completed_at, f.created_at) >= ${period.start}
            AND COALESCE(f.completed_at, f.created_at) < ${period.until}
        ) SELECT day::text AS date, hotel_id::text AS "hotelId",
          SUM(gross)::text AS gross, SUM(refunds)::text AS refunds,
          SUM(room_gross)::text AS "roomGross", SUM(product_gross)::text AS "productGross",
          SUM(charge_gross)::text AS "chargeGross", SUM(cash_gross)::text AS "cashGross",
          SUM(payment_count)::int AS "paymentCount", SUM(receipt_fallback)::int AS "receiptDateFallbackCount",
          SUM(refund_fallback)::int AS "refundDateFallbackCount"
        FROM movements GROUP BY GROUPING SETS ((day), (hotel_id))
      `);
        type BookingRow = {
          date: string | null;
          hotelId: string | null;
          created: number;
          online: number;
          frontDesk: number;
          cancellations: number;
        };
        const events = await tx.$queryRaw<BookingRow[]>(Prisma.sql`
        WITH events AS (
          SELECT (b.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, b.hotel_id,
            1 AS created, CASE WHEN b.origin = 'ONLINE' THEN 1 ELSE 0 END AS online,
            CASE WHEN b.origin = 'FRONT_DESK' THEN 1 ELSE 0 END AS front_desk, 0 AS cancellations
          FROM bookings b WHERE ${scope} ${selected} AND b.currency = 'VND'
            AND b.created_at >= ${period.start} AND b.created_at < ${period.until}
          UNION ALL
          SELECT (b.cancelled_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, b.hotel_id, 0, 0, 0, 1
          FROM bookings b WHERE ${scope} ${selected} AND b.currency = 'VND' AND b.status = 'CANCELLED'
            AND b.cancelled_at >= ${period.start} AND b.cancelled_at < ${period.until}
        ) SELECT day::text AS date, hotel_id::text AS "hotelId", SUM(created)::int AS created,
          SUM(online)::int AS online, SUM(front_desk)::int AS "frontDesk",
          SUM(cancellations)::int AS cancellations
        FROM events GROUP BY GROUPING SETS ((day), (hotel_id))
      `);
        type CapacityRow = {
          date: string;
          hotelId: string;
          capacity: number;
          booked: number;
        };
        const capacity = await tx.$queryRaw<CapacityRow[]>(Prisma.sql`
        WITH days AS (
          SELECT generate_series(${period.from}::date, ${period.to}::date, interval '1 day')::date AS day
        ), inventory AS (
          SELECT r.id, r.hotel_id,
            COALESCE(r.in_service_date, (r.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) AS starts_on
          FROM rooms r WHERE r.is_active = TRUE AND ${roomScope} ${roomSelected}
        ), reserved AS (
          SELECT DISTINCT d.day, r.hotel_id, r.id
          FROM inventory r JOIN booking_details bd ON bd.room_id = r.id
            JOIN bookings b ON b.id = bd.booking_id AND b.hotel_id = r.hotel_id
            JOIN days d ON bd.check_in <= d.day AND bd.check_out > d.day AND r.starts_on <= d.day
          WHERE b.status IN ('CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT')
        ), available_counts AS (
          SELECT d.day, r.hotel_id, COUNT(*)::int AS capacity
          FROM days d JOIN inventory r ON r.starts_on <= d.day GROUP BY d.day, r.hotel_id
        ), reserved_counts AS (
          SELECT day, hotel_id, COUNT(*)::int AS booked FROM reserved GROUP BY day, hotel_id
        ) SELECT a.day::text AS date, a.hotel_id::text AS "hotelId", a.capacity,
          COALESCE(u.booked, 0)::int AS booked
        FROM available_counts a LEFT JOIN reserved_counts u ON u.day = a.day AND u.hotel_id = a.hotel_id
        ORDER BY a.day, a.hotel_id
      `);
        const products = await tx.$queryRaw<
          {
            hotelId: string;
            productId: string;
            name: string;
            unit: string;
            quantity: number;
            bookings: number;
            recordedAmount: string;
          }[]
        >(Prisma.sql`
        SELECT b.hotel_id::text AS "hotelId", u.product_id::text AS "productId",
          p.name, u.unit, SUM(u.quantity)::int AS quantity,
          COUNT(DISTINCT u.booking_id)::int AS bookings, SUM(u.amount)::text AS "recordedAmount"
        FROM booking_product_usages u JOIN bookings b ON b.id = u.booking_id AND b.hotel_id = u.hotel_id
          JOIN hotel_products p ON p.id = u.product_id AND p.hotel_id = u.hotel_id
        WHERE ${scope} ${selected} AND b.currency = 'VND' AND u.voided_at IS NULL
          AND u.created_at >= ${period.start} AND u.created_at < ${period.until}
        GROUP BY b.hotel_id, u.product_id, p.name, u.unit
        ORDER BY SUM(u.quantity) DESC, SUM(u.amount) DESC, u.product_id, u.unit LIMIT 10
      `);
        const zero = () => ({
          gross: new Prisma.Decimal(0),
          refunds: new Prisma.Decimal(0),
          roomGross: new Prisma.Decimal(0),
          productGross: new Prisma.Decimal(0),
          chargeGross: new Prisma.Decimal(0),
          cashGross: new Prisma.Decimal(0),
          paymentCount: 0,
          receiptDateFallbackCount: 0,
          refundDateFallbackCount: 0,
          capacity: 0,
          booked: 0,
          created: 0,
          online: 0,
          frontDesk: 0,
          cancellations: 0,
        });
        type Bucket = ReturnType<typeof zero>;
        const daily = new Map<string, Bucket>();
        for (let d = first.getTime();d <= last.getTime();d += DAY)
          daily.set(new Date(d).toISOString().slice(0, 10), zero());
        const byHotel = new Map(hotels.map((hotel) => [hotel.id, zero()]));
        const amounts = [
          'gross',
          'refunds',
          'roomGross',
          'productGross',
          'chargeGross',
          'cashGross',
        ] as const;
        const mergeMoney = (bucket: Bucket, row: MoneyRow) => {
          for (const key of amounts) bucket[key] = bucket[key].plus(row[key]);
          bucket.paymentCount += row.paymentCount;
          bucket.receiptDateFallbackCount += row.receiptDateFallbackCount;
          bucket.refundDateFallbackCount += row.refundDateFallbackCount;
        };
        for (const row of money) {
          const bucket = row.date
            ? daily.get(row.date)
            : row.hotelId
              ? byHotel.get(row.hotelId)
              : undefined;
          if (bucket) mergeMoney(bucket, row);
        }
        for (const row of events) {
          const bucket = row.date
            ? daily.get(row.date)
            : row.hotelId
              ? byHotel.get(row.hotelId)
              : undefined;
          if (bucket)
            for (const key of [
              'created',
              'online',
              'frontDesk',
              'cancellations',
            ] as const)
              bucket[key] += row[key];
        }
        for (const row of capacity) {
          for (const bucket of [daily.get(row.date), byHotel.get(row.hotelId)])
            if (bucket) {
              bucket.capacity += row.capacity;
              bucket.booked += row.booked;
            }
        }
        const total = zero();
        for (const bucket of daily.values()) {
          for (const key of amounts) total[key] = total[key].plus(bucket[key]);
          for (const key of [
            'paymentCount',
            'capacity',
            'booked',
            'created',
            'online',
            'frontDesk',
            'cancellations',
            'receiptDateFallbackCount',
            'refundDateFallbackCount',
          ] as const)
            total[key] += bucket[key];
        }
        const format = (row: Bucket) => ({
          grossAmount: row.gross.toFixed(2),
          refundedAmount: row.refunds.toFixed(2),
          netAmount: row.gross.minus(row.refunds).toFixed(2),
          roomAmount: row.roomGross.toFixed(2),
          productAmount: row.productGross.toFixed(2),
          chargeAmount: row.chargeGross.toFixed(2),
          cashAmount: row.cashGross.toFixed(2),
          nonCashAmount: row.gross.minus(row.cashGross).toFixed(2),
          paymentCount: row.paymentCount,
          capacityRoomDays: row.capacity,
          bookedRoomDays: row.booked,
          bookingOccupancy: row.capacity
            ? new Prisma.Decimal(row.booked).mul(100).div(row.capacity).toFixed(2)
            : null,
          createdBookings: row.created,
          onlineBookings: row.online,
          frontDeskBookings: row.frontDesk,
          cancellations: row.cancellations,
          receiptDateFallbackCount: row.receiptDateFallbackCount,
          refundDateFallbackCount: row.refundDateFallbackCount,
        });
        return {
          criteria: {
            from: period.from,
            to: period.to,
            timeZone: 'Asia/Ho_Chi_Minh',
            currency: 'VND',
            hotelId: query.hotelId ?? null,
            generatedAt: new Date().toISOString(),
          },
          summary: { ...format(total), hotelCount: hotels.length },
          daily: [...daily].map(([date, row]) => ({ date, ...format(row) })),
          hotels: hotels.map((hotel) => ({
            ...hotel,
            ...format(byHotel.get(hotel.id)!),
          })),
          topProducts: products.map((row) => ({
            ...row,
            hotelName: hotels.find((hotel) => hotel.id === row.hotelId)?.name ?? '',
          })),
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        maxWait: 10000,
        timeout: 30000,
      },
    );
  }

  async report(user: AuthenticatedUser, query: FinanceQueryDto) {
    if (![UserRole.ADMIN, UserRole.STAFF].includes(user.role as 'ADMIN' | 'STAFF')) {
      throw new ForbiddenException('Bạn không có quyền đọc báo cáo quản lý');
    }
    const period = financePeriod(query);
    if (query.currency !== 'VND') {
      throw new BadRequestException('Báo cáo hiện hỗ trợ VND');
    }
    if (
      !Number.isInteger(query.page) ||
      query.page < 1 ||
      !Number.isInteger(query.limit) ||
      query.limit < 1 ||
      query.limit > 100
    ) {
      throw new BadRequestException('Phân trang không hợp lệ');
    }
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.user.findUnique({
          where: { id: user.id },
          select: { role: true, status: true },
        });
        if (
          !current ||
          current.status !== UserStatus.ACTIVE ||
          current.role !== user.role
        ) {
          throw new ForbiddenException('Quyền truy cập tài khoản đã thay đổi');
        }
        const hotelIds = await this.access.getReadableHotelIds(user, tx);
        if (query.hotelId && hotelIds !== null && !hotelIds.includes(query.hotelId)) {
          throw new ForbiddenException('Bạn không có quyền đọc khách sạn này');
        }
        const where: Prisma.PaymentWhereInput = {
          status: {
            in: [
              PaymentStatus.SUCCESS,
              PaymentStatus.PARTIALLY_REFUNDED,
              PaymentStatus.REFUNDED,
            ],
          },
          currency: query.currency,
          ...(query.method && { method: query.method }),
          booking: {
            is: {
              ...(hotelIds !== null && { hotelId: { in: hotelIds } }),
              ...(query.hotelId && { hotelId: query.hotelId }),
            },
          },
          OR: [
            { paidAt: { gte: period.start, lt: period.until } },
            {
              paidAt: null,
              createdAt: { gte: period.start, lt: period.until },
            },
          ],
        };
        // Sequential queries also work with the rollback PostgreSQL test facade.
        // All totals and rows share one RepeatableRead snapshot and hotel scope.
        const collected = await tx.payment.aggregate({
          where,
          _sum: { amount: true },
          _count: { _all: true },
        });
        const earned = await tx.platformCommission.aggregate({
          where: {
            payment: { is: where },
            currency: query.currency,
            status: {
              in: [CommissionStatus.EARNED, CommissionStatus.SETTLED],
            },
          },
          _sum: {
            grossAmount: true,
            commissionAmount: true,
            partnerNetAmount: true,
            refundedGrossAmount: true,
            refundedCommissionAmount: true,
            refundedPartnerNetAmount: true,
          },
          _count: { _all: true },
        });
        const untracked = await tx.payment.aggregate({
          where: { AND: [where, { commission: { is: null } }] },
          _sum: { amount: true },
          _count: { _all: true },
        });
        // Refunds belong to the selected receipts, regardless of refund date.
        const refunded = await tx.refund.aggregate({
          where: { status: RefundStatus.SUCCESS, payment: { is: where } },
          _sum: { amount: true },
        });
        const rows = await tx.payment.findMany({
          where,
          skip: (query.page - 1) * query.limit,
          take: query.limit,
          orderBy: [
            { paidAt: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'desc' },
            { id: 'desc' },
          ],
          select: {
            id: true,
            amount: true,
            currency: true,
            method: true,
            purpose: true,
            status: true,
            paidAt: true,
            createdAt: true,
            booking: {
              select: {
                id: true,
                code: true,
                hotel: { select: { id: true, name: true } },
              },
            },
            commission: {
              select: {
                id: true,
                rate: true,
                status: true,
                grossAmount: true,
                commissionAmount: true,
                partnerNetAmount: true,
                refundedGrossAmount: true,
                refundedCommissionAmount: true,
                refundedPartnerNetAmount: true,
              },
            },
            refunds: {
              where: { status: RefundStatus.SUCCESS },
              select: { amount: true },
            },
          },
        });
        const decimal = (value: Prisma.Decimal | null) => value ?? new Prisma.Decimal(0);
        const gross = decimal(collected._sum.amount);
        const refund = decimal(refunded._sum.amount);
        return {
          criteria: {
            from: period.from,
            to: period.to,
            timeZone: 'Asia/Ho_Chi_Minh',
            currency: query.currency,
            hotelId: query.hotelId ?? null,
            method: query.method ?? null,
          },
          summary: {
            grossAmount: gross.toFixed(2),
            refundedAmount: refund.toFixed(2),
            netCollectedAmount: gross.minus(refund).toFixed(2),
            commissionAmount: decimal(earned._sum.commissionAmount)
              .minus(decimal(earned._sum.refundedCommissionAmount))
              .toFixed(2),
            partnerNetAmount: decimal(earned._sum.partnerNetAmount)
              .minus(decimal(earned._sum.refundedPartnerNetAmount))
              .toFixed(2),
            commissionedGrossAmount: decimal(earned._sum.grossAmount)
              .minus(decimal(earned._sum.refundedGrossAmount))
              .toFixed(2),
            untrackedGrossAmount: decimal(untracked._sum.amount).toFixed(2),
            successfulPaymentCount: collected._count._all,
            commissionedPaymentCount: earned._count._all,
            untrackedPaymentCount: untracked._count._all,
          },
          data: rows.map(({ refunds, commission, ...row }) => ({
            ...row,
            amount: row.amount.toFixed(2),
            recordedAt: row.paidAt ?? row.createdAt,
            recordedAtSource: row.paidAt ? 'PAID_AT' : 'CREATED_AT',
            refundedAmount: refunds
              .reduce((sum, entry) => sum.plus(entry.amount), new Prisma.Decimal(0))
              .toFixed(2),
            commission: commission && {
              id: commission.id,
              status: commission.status,
              rate: commission.rate.toFixed(2),
              grossAmount: commission.grossAmount
                .minus(commission.refundedGrossAmount)
                .toFixed(2),
              commissionAmount: commission.commissionAmount
                .minus(commission.refundedCommissionAmount)
                .toFixed(2),
              partnerNetAmount: commission.partnerNetAmount
                .minus(commission.refundedPartnerNetAmount)
                .toFixed(2),
            },
          })),
          meta: {
            page: query.page,
            limit: query.limit,
            total: collected._count._all,
            totalPages: Math.ceil(collected._count._all / query.limit),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
}