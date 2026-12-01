import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { Prisma, UserRole } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import {
  bookableHotelWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { countedWhere } from '../vouchers/vouchers.service.js';
import { assertBusinessActor, businessAudit } from './business-access.js';

/** Gọi trong transaction publication outbox. Unique sourceKey ngăn cộng trùng. */
export async function awardLoyalty(tx: Prisma.TransactionClient, bookingId: string) {
  const booking = await tx.booking.findUnique({
    where: { id: bookingId },
    include: {
      user: true,
      payments: {
        where: {
          purpose: 'ROOM_BOOKING',
          status: { in: ['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED'] },
        },
        include: { refunds: { where: { status: 'SUCCESS' } } },
      },
    },
  });
  if (
    !booking ||
    booking.status !== 'CHECKED_OUT' ||
    !booking.user ||
    booking.user.role !== 'CUSTOMER' ||
    booking.user.status !== 'ACTIVE'
  )
    return;
  await tx.$queryRaw`SELECT id FROM users WHERE id=${booking.user.id}::uuid FOR UPDATE`;
  if (await tx.loyaltyLedger.findUnique({ where: { sourceKey: `EARN:${bookingId}` } }))
    return;
  const net = booking.payments
    .filter((p) => p.currency === 'VND' && p.paidAt)
    .reduce(
      (total, p) =>
        total
          .plus(p.amount)
          .minus(p.refunds.reduce((sum, r) => sum.plus(r.amount), new Prisma.Decimal(0))),
      new Prisma.Decimal(0),
    );
  const points = Math.min(100000, Math.max(0, net.div(10000).floor().toNumber()));
  if (!points) return;
  await tx.loyaltyLedger.create({
    data: {
      userId: booking.user.id,
      bookingId,
      sourceKey: `EARN:${bookingId}`,
      delta: points,
      kind: 'EARN',
      description: `Tích điểm booking ${booking.code} hoàn thành`,
    },
  });
}
@Injectable()
export class LoyaltyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
  ) {}
  async wallet(actor: AuthenticatedUser, page = 1) {
    return this.prisma.$transaction(
      async (tx) => {
        await assertBusinessActor(tx, actor, [UserRole.CUSTOMER]);
        const aggregate = await tx.loyaltyLedger.aggregate({
          where: { userId: actor.id },
          _sum: { delta: true },
        });
        const earned = await tx.loyaltyLedger.aggregate({
          where: { userId: actor.id, kind: 'EARN' },
          _sum: { delta: true },
        });
        const lifetime = earned._sum.delta ?? 0;
        const rows = await tx.loyaltyLedger.findMany({
          where: { userId: actor.id },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 12,
          skip: (page - 1) * 12,
        });
        const total = await tx.loyaltyLedger.count({ where: { userId: actor.id } });
        const redemptions = await tx.loyaltyRedemption.findMany({
          where: { userId: actor.id },
          include: {
            voucher: { include: { hotel: { select: { name: true, slug: true } } } },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        });
        return {
          balance: aggregate._sum.delta ?? 0,
          lifetime,
          tier: lifetime >= 3000 ? 'GOLD' : lifetime >= 1000 ? 'SILVER' : 'MEMBER',
          nextTier:
            lifetime >= 3000
              ? null
              : {
                  name: lifetime >= 1000 ? 'GOLD' : 'SILVER',
                  remaining: (lifetime >= 1000 ? 3000 : 1000) - lifetime,
                },
          rules: {
            earnPerVnd: 10000,
            maximumPerBooking: 100000,
            pointsPerReward: 100,
            rewardValueVnd: 10000,
            validDays: 30,
          },
          data: rows,
          redemptions: redemptions.map((r) => ({
            id: r.id,
            hotelId: r.hotelId,
            hotelName: r.voucher.hotel.name,
            hotelSlug: r.voucher.hotel.slug,
            points: r.points,
            code: r.voucher.code,
            discount: r.voucher.discountValue.toFixed(0),
            minSubtotal: r.voucher.minSubtotal.toFixed(0),
            expiresAt: r.voucher.endsAt,
            cancelledAt: r.cancelledAt,
            isActive: r.voucher.isActive,
          })),
          meta: { page, limit: 12, total, totalPages: Math.ceil(total / 12) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }
  async hotels() {
    return {
      data: await this.prisma.hotel.findMany({
        where: { ...bookableHotelWhere(), loyaltyEnabled: true },
        select: { id: true, name: true, slug: true, loyaltyMaxDiscountPercent: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
    };
  }
  async redeem(
    actor: AuthenticatedUser,
    input: { requestId: string; hotelId: string; points: number },
  ) {
    if (input.points < 100 || input.points > 1000 || input.points % 100 !== 0)
      throw new BadRequestException('Đổi từ 100 đến 1.000 điểm, theo bội số 100');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await assertBusinessActor(tx, actor, [UserRole.CUSTOMER]);
      await tx.$queryRaw`SELECT id FROM users WHERE id=${actor.id}::uuid FOR UPDATE`;
      const previous = await tx.loyaltyRedemption.findUnique({
        where: { requestId: input.requestId },
        include: { voucher: true },
      });
      if (previous) {
        if (
          previous.userId !== actor.id ||
          previous.hotelId !== input.hotelId ||
          previous.points !== input.points
        )
          throw new ConflictException('Mã yêu cầu đã dùng cho giao dịch khác');
        return {
          message: 'Giao dịch đổi điểm đã được ghi nhận',
          code: previous.voucher.code,
        };
      }
      const hotel = await tx.hotel.findFirst({
        where: { id: input.hotelId, ...bookableHotelWhere(), loyaltyEnabled: true },
      });
      if (!hotel)
        throw new NotFoundException(
          'Khách sạn chưa tham gia đổi điểm hoặc đang tạm ngưng',
        );
      const balance = await tx.loyaltyLedger.aggregate({
        where: { userId: actor.id },
        _sum: { delta: true },
      });
      if ((balance._sum.delta ?? 0) < input.points)
        throw new ConflictException('Điểm hiện có không đủ');
      const discount = new Prisma.Decimal(input.points).mul(100);
      const voucher = await tx.hotelVoucher.create({
        data: {
          hotelId: hotel.id,
          code: `SH${randomBytes(8).toString('hex').toUpperCase()}`,
          reservedForUserId: actor.id,
          title: `Ưu đãi đổi ${input.points} điểm`,
          discountType: 'FIXED',
          discountValue: discount,
          minSubtotal: discount.mul(100).div(hotel.loyaltyMaxDiscountPercent).ceil(),
          minNights: 1,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 30 * 86400000),
          usageLimit: 1,
          perUserLimit: 1,
          createdById: actor.id,
        },
      });
      const redemption = await tx.loyaltyRedemption.create({
        data: {
          userId: actor.id,
          hotelId: hotel.id,
          voucherId: voucher.id,
          requestId: input.requestId,
          points: input.points,
        },
      });
      await tx.loyaltyLedger.create({
        data: {
          userId: actor.id,
          redemptionId: redemption.id,
          sourceKey: `REDEEM:${redemption.id}`,
          delta: -input.points,
          kind: 'REDEEM',
          description: `Đổi ưu đãi tại ${hotel.name}`,
        },
      });
      await businessAudit(
        tx,
        actor.id,
        'LOYALTY_REDEEMED',
        'LoyaltyRedemption',
        redemption.id,
        hotel.id,
        null,
        { points: input.points, voucherId: voucher.id },
      );
      return { message: 'Đã đổi điểm thành mã ưu đãi riêng của bạn', code: voucher.code };
    });
  }
  async cancel(actor: AuthenticatedUser, id: string) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      await assertBusinessActor(tx, actor, [UserRole.CUSTOMER]);
      await tx.$queryRaw`SELECT id FROM users WHERE id=${actor.id}::uuid FOR UPDATE`;
      const row = await tx.loyaltyRedemption.findFirst({
        where: { id, userId: actor.id },
        include: { voucher: true },
      });
      if (!row) throw new NotFoundException('Không tìm thấy giao dịch đổi điểm');
      if (row.cancelledAt)
        return { message: 'Mã đã được thu hồi và điểm đã hoàn trước đó' };
      await tx.$queryRaw`SELECT id FROM hotel_vouchers WHERE id=${row.voucherId}::uuid FOR UPDATE`;
      if (
        await tx.booking.count({
          where: { voucherId: row.voucherId, ...countedWhere(new Date()) },
        })
      )
        throw new ConflictException(
          'Mã đã dùng hoặc đang được giữ bởi booking; chưa thể hoàn điểm',
        );
      await tx.hotelVoucher.update({
        where: { id: row.voucherId },
        data: {
          isActive: false,
          reservationVersion: { increment: 1 },
          revision: { increment: 1 },
        },
      });
      await tx.loyaltyRedemption.update({
        where: { id },
        data: { cancelledAt: new Date() },
      });
      await tx.loyaltyLedger.create({
        data: {
          userId: actor.id,
          redemptionId: id,
          sourceKey: `RETURN:${id}`,
          delta: row.points,
          kind: 'RETURN',
          description: 'Hoàn điểm từ mã ưu đãi chưa sử dụng',
        },
      });
      return { message: 'Đã thu hồi mã chưa sử dụng và hoàn điểm' };
    });
  }
  async policy(
    actor: AuthenticatedUser,
    hotelId: string,
    values?: { enabled: boolean; maxDiscountPercent: number },
  ) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const ids = await this.access.getReadableHotelIds(actor, tx);
      await assertBusinessActor(tx, actor);
      if (ids !== null && !ids.includes(hotelId))
        throw new NotFoundException('Không tìm thấy khách sạn trong phạm vi của bạn');
      if (values) {
        await this.access.assertCanOperateHotel(actor, hotelId, tx);
        const before = await tx.hotel.findUniqueOrThrow({ where: { id: hotelId } });
        await tx.hotel.update({
          where: { id: hotelId },
          data: {
            loyaltyEnabled: values.enabled,
            loyaltyMaxDiscountPercent: values.maxDiscountPercent,
          },
        });
        await businessAudit(
          tx,
          actor.id,
          'LOYALTY_POLICY_UPDATED',
          'Hotel',
          hotelId,
          hotelId,
          {
            enabled: before.loyaltyEnabled,
            maxDiscountPercent: before.loyaltyMaxDiscountPercent,
          },
          values,
        );
      }
      const hotel = await tx.hotel.findUniqueOrThrow({
        where: { id: hotelId },
        select: { loyaltyEnabled: true, loyaltyMaxDiscountPercent: true },
      });
      return {
        message: values ? 'Đã lưu chính sách đổi điểm' : 'Chính sách hiện tại',
        enabled: hotel.loyaltyEnabled,
        maxDiscountPercent: hotel.loyaltyMaxDiscountPercent,
      };
    });
  }
}