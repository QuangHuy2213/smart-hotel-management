import { ConflictException, Injectable } from '@nestjs/common';
import {
  CommissionStatus,
  PaymentStatus,
  PaymentPurpose,
  Prisma,
} from '../generated/prisma/client.js';

@Injectable()
export class CommissionService {
  // Giữ nguyên snapshot gốc; đảo hoa hồng khi đã hoàn toàn bộ payment.
  async reverseFullyRefundedPayment(
    tx: Prisma.TransactionClient,
    paymentId: string,
    reason: string,
  ): Promise<void> {
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { refunds: { where: { status: 'SUCCESS' } } },
    });
    const total = payment.refunds.reduce(
      (sum, row) => sum.plus(row.amount),
      new Prisma.Decimal(0),
    );
    if (payment.status !== PaymentStatus.REFUNDED || !total.equals(payment.amount))
      throw new ConflictException('Chỉ đảo hoa hồng khi đã hoàn đủ payment');
    const commission = await tx.platformCommission.findUnique({
      where: { paymentId },
    });
    if (!commission || commission.status === CommissionStatus.REVERSED) return;
    if (commission.settlementId || commission.status === CommissionStatus.SETTLED)
      throw new ConflictException(
        'Khoản thu đã nằm trong đối soát. Cần xử lý đối soát với ADMIN trước khi hoàn.',
      );
    const changed = await tx.platformCommission.updateMany({
      where: {
        id: commission.id,
        settlementId: null,
        status: { in: [CommissionStatus.PENDING, CommissionStatus.EARNED] },
      },
      data: {
        refundedGrossAmount: commission.grossAmount,
        refundedCommissionAmount: commission.commissionAmount,
        refundedPartnerNetAmount: commission.partnerNetAmount,
        status: CommissionStatus.REVERSED,
        reversedAt: new Date(),
        reversalReason: reason,
      },
    });
    if (changed.count !== 1)
      throw new ConflictException('Hoa hồng vừa thay đổi. Hãy tải lại booking.');
  }

  /** Caller must pass the transaction that changes Payment to SUCCESS. */
  async recordSuccessfulPayment(tx: Prisma.TransactionClient, paymentId: string) {
    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: {
        id: true,
        bookingId: true,
        purpose: true,
        status: true,
        amount: true,
        currency: true,
        paidAt: true,
        booking: {
          select: {
            hotel: {
              select: {
                id: true,
                partnerId: true,
                partner: { select: { id: true, commissionRate: true } },
              },
            },
          },
        },
      },
    });
    if (payment.status !== PaymentStatus.SUCCESS || !payment.paidAt) {
      throw new ConflictException('Chỉ ghi hoa hồng cho payment đã thu tiền');
    }
    const hotel = payment.booking.hotel;
    // Legacy hotels stay unassigned. Historical payments are not backfilled.
    if (!hotel.partnerId || !hotel.partner) return null;

    // Phụ thu thuộc doanh thu khách sạn, không tính hoa hồng nền tảng.
    const rate =
      payment.purpose === PaymentPurpose.PRODUCT_USAGE ||
      payment.purpose === PaymentPurpose.STAY_CHARGE
        ? new Prisma.Decimal(0)
        : hotel.partner.commissionRate;
    const gross = payment.amount;
    if (
      !rate.isFinite() ||
      rate.lt(0) ||
      rate.gt(100) ||
      !gross.isFinite() ||
      gross.lte(0)
    ) {
      throw new ConflictException('Số tiền hoặc tỷ lệ hoa hồng không hợp lệ');
    }
    const commission = gross
      .mul(rate)
      .div(100)
      .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const result = await tx.platformCommission.upsert({
      where: { paymentId: payment.id },
      update: {},
      create: {
        paymentId: payment.id,
        bookingId: payment.bookingId,
        hotelId: hotel.id,
        partnerId: hotel.partnerId,
        rate,
        grossAmount: gross,
        commissionAmount: commission,
        partnerNetAmount: gross.minus(commission),
        currency: payment.currency,
        status: CommissionStatus.EARNED,
        earnedAt: payment.paidAt,
      },
    });
    // A replay never reprices or replaces an existing financial snapshot.
    if (
      result.bookingId !== payment.bookingId ||
      result.hotelId !== hotel.id ||
      result.partnerId !== hotel.partnerId ||
      result.currency !== payment.currency ||
      !result.grossAmount.equals(gross)
    ) {
      throw new ConflictException('Bản ghi hoa hồng không khớp payment');
    }
    return result;
  }
}