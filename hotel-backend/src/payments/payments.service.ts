import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { BookingProductsService } from '../bookings/booking-products.service.js';
import {
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import qs from 'qs';
import {
  BookingStatus,
  InteractionType,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
} from '../generated/prisma/client.js';
import {
  assertHotelAcceptsBooking,
  assertHeldRoomsBookable,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateVnpayPaymentDto } from './dto/create-vnpay-payment.dto.js';
import { CommissionService } from '../finance/commission.service.js';
import { SettlementsService } from '../settlements/settlements.service.js';
type VnpayQuery = Record<string, string | string[] | undefined>;
type VnpayParams = Record<string, string>;
interface CompletePaymentResult {
  paymentUpdated: boolean;
  bookingConfirmed: boolean;
}
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly commissions: CommissionService,
    private readonly settlements: SettlementsService,
    private readonly bookingProducts: BookingProductsService,
  ) {}
  async createVnpayPayment(
    userId: string,
    dto: CreateVnpayPaymentDto,
    clientIp: string,
  ) {
    const { booking, payment } = await writeBookingTransaction(
      this.prisma,
      async (tx) => {
        const booking = await tx.booking.findFirst({
          where: { holdToken: dto.holdToken, userId },
          include: {
            details: { select: { roomId: true, roomTypeId: true } },
          },
        });
        if (!booking) {
          throw new NotFoundException(
            'Không tìm thấy booking giữ phòng',
          );
        }
        if (booking.status !== BookingStatus.PENDING_PAYMENT) {
          throw new ConflictException(
            'Booking không còn ở trạng thái chờ thanh toán',
          );
        }
        const now = new Date();
        if (!booking.holdExpiresAt || booking.holdExpiresAt <= now) {
          throw new GoneException('Thời gian giữ phòng đã hết hạn');
        }
        await assertHotelAcceptsBooking(tx, booking.hotelId);
        await assertHeldRoomsBookable(tx, booking);
        // Kiểm tra cấu hình trước khi lưu payment.
        for (const key of [
          'VNPAY_TMN_CODE',
          'VNPAY_RETURN_URL',
          'VNPAY_PAYMENT_URL',
          'VNPAY_HASH_SECRET',
        ]) {
          this.configService.getOrThrow<string>(key);
        }
        if (booking.currency !== 'VND') {
          throw new ConflictException(
            'VNPay hiện chỉ hỗ trợ booking VND',
          );
        }
        let payment = await tx.payment.findFirst({
          where: {
            bookingId: booking.id,
            purpose: PaymentPurpose.ROOM_BOOKING,
            method: PaymentMethod.VNPAY,
            status: PaymentStatus.PENDING,
          },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            idempotencyKey: true,
            amount: true,
            status: true,
            createdAt: true,
            providerResponse: true,
          },
        });
        if (payment && !payment.amount.equals(booking.totalAmount)) {
          throw new ConflictException(
            'Số tiền payment không khớp booking',
          );
        }
        if (!payment) {
          payment = await tx.payment.create({
            data: {
              bookingId: booking.id,
              idempotencyKey: this.createTransactionReference(),
              method: PaymentMethod.VNPAY,
              status: PaymentStatus.PENDING,
              amount: booking.totalAmount,
              currency: booking.currency,
              createdAt: now,
              providerResponse: {
                provider: 'VNPAY_SANDBOX',
                createdAt: now.toISOString(),
                vnpCreateDate: this.formatVnpDate(now),
              },
            },
            select: {
              id: true,
              idempotencyKey: true,
              amount: true,
              status: true,
              createdAt: true,
              providerResponse: true,
            },
          });
        }
        return { booking, payment };
      },
    );
    const params: VnpayParams = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode:
        this.configService.getOrThrow<string>('VNPAY_TMN_CODE'),
      vnp_Amount: booking.totalAmount.mul(100).toFixed(0),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: payment.idempotencyKey,
      vnp_OrderInfo: `Thanh toan booking ${booking.code}`,
      vnp_OrderType: 'other',
      vnp_Locale: dto.locale,
      vnp_ReturnUrl:
        this.configService.getOrThrow<string>('VNPAY_RETURN_URL'),
      vnp_IpAddr: clientIp,
      vnp_CreateDate: this.getVnpayTransactionDate(payment),
      vnp_ExpireDate: this.formatVnpDate(booking.holdExpiresAt!),
    };
    if (dto.bankCode) {
      params.vnp_BankCode = dto.bankCode;
    }
    const paymentUrl = this.createSignedPaymentUrl(params);
    return {
      message: 'Tạo URL thanh toán VNPay thành công',
      payment: {
        id: payment.id,
        bookingId: booking.id,
        bookingCode: booking.code,
        transactionReference: payment.idempotencyKey,
        amount: payment.amount.toString(),
        currency: booking.currency,
        status: payment.status,
        expiresAt: booking.holdExpiresAt,
      },
      paymentUrl,
    };
  }
  async createProductVnpayPayment(
    actor: AuthenticatedUser,
    bookingId: string,
    clientIp: string,
  ) {
    for (const key of [
      'VNPAY_TMN_CODE', 'VNPAY_RETURN_URL',
      'VNPAY_PAYMENT_URL', 'VNPAY_HASH_SECRET',
    ]) {
      this.configService.getOrThrow<string>(key);
    }
    const { booking, payment } = await this.bookingProducts.prepareVnpay(
      actor, bookingId,
    );
    const params: VnpayParams = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: this.configService.getOrThrow<string>('VNPAY_TMN_CODE'),
      vnp_Amount: payment.amount.mul(100).toFixed(0),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: payment.idempotencyKey,
      vnp_OrderInfo: `Thanh toan san pham booking ${booking.code}`,
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_ReturnUrl: this.configService.getOrThrow<string>('VNPAY_RETURN_URL'),
      vnp_IpAddr: clientIp,
      vnp_CreateDate: this.formatVnpDate(payment.createdAt),
      vnp_ExpireDate: this.formatVnpDate(payment.expiresAt!),
    };
    return {
      message: 'Đã tạo thanh toán sản phẩm VNPay',
      payment: {
        id: payment.id, bookingId, bookingCode: booking.code,
        purpose: payment.purpose,
        transactionReference: payment.idempotencyKey,
        amount: payment.amount.toFixed(2), currency: payment.currency,
        status: payment.status, expiresAt: payment.expiresAt,
      },
      paymentUrl: this.createSignedPaymentUrl(params),
    };
  }

  async reconcileProductVnpay(
    actor: AuthenticatedUser,
    paymentId: string,
  ) {
    return this.reconcileVnpayPayment(actor, paymentId);
  }

  async reconcileVnpayPayment(
    actor: AuthenticatedUser,
    paymentId: string,
  ) {
    let payment = await this.bookingProducts.getVnpayPaymentForReconciliation(
      actor, paymentId,
    );
    if (payment.status !== PaymentStatus.PENDING) {
      return this.reconciliationResult(payment);
    }
    if (payment.currency !== 'VND') {
      throw new ConflictException('Giao dịch VNPay phải dùng VND');
    }

    const apiUrl = this.configService.get<string>('VNPAY_API_URL')?.trim();
    const serverIp = this.configService.get<string>('VNPAY_QUERY_IP')?.trim();
    const tmnCode = this.configService.get<string>('VNPAY_TMN_CODE')?.trim();
    const hashSecret = this.configService.get<string>('VNPAY_HASH_SECRET');
    if (!apiUrl || !serverIp || !tmnCode || !hashSecret || !isIP(serverIp)) {
      throw new ServiceUnavailableException(
        'Thiếu cấu hình VNPay: API_URL, QUERY_IP, TMN_CODE hoặc HASH_SECRET',
      );
    }
    let endpoint: URL;
    try {
      endpoint = new URL(apiUrl);
    } catch {
      throw new ServiceUnavailableException('VNPAY_API_URL không hợp lệ');
    }
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
      throw new ServiceUnavailableException('VNPAY_API_URL phải dùng HTTPS');
    }

    // Claim theo booking lock; không giữ transaction khi gọi mạng.
    payment = await this.bookingProducts.getVnpayPaymentForReconciliation(
      actor, paymentId, true,
    );
    if (payment.status !== PaymentStatus.PENDING) {
      return this.reconciliationResult(payment);
    }
    const request: VnpayParams = {
      vnp_RequestId: randomUUID().replaceAll('-', ''),
      vnp_Version: '2.1.0',
      vnp_Command: 'querydr',
      vnp_TmnCode: tmnCode,
      vnp_TxnRef: payment.idempotencyKey,
      vnp_TransactionDate: this.getVnpayTransactionDate(payment),
      vnp_CreateDate: this.formatVnpDate(new Date()),
      vnp_IpAddr: serverIp,
      vnp_OrderInfo: `Kiem tra thanh toan ${payment.idempotencyKey}`,
    };
    const requestFields = [
      'vnp_RequestId', 'vnp_Version', 'vnp_Command', 'vnp_TmnCode',
      'vnp_TxnRef', 'vnp_TransactionDate', 'vnp_CreateDate',
      'vnp_IpAddr', 'vnp_OrderInfo',
    ];
    request.vnp_SecureHash = this.createSecureHash(
      requestFields.map((key) => request[key] ?? '').join('|'),
    );

    let responseBody: unknown;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('VNPay HTTP error');
      responseBody = await response.json();
    } catch {
      throw new ServiceUnavailableException(
        'Chưa liên hệ được VNPay. Giao dịch vẫn chờ xác nhận; thử lại sau 60 giây.',
      );
    }
    const params = this.parseQuerydrResponse(responseBody);
    if (!this.verifyQuerydrSignature(params)) {
      throw new ServiceUnavailableException(
        'Chữ ký đối soát VNPay không hợp lệ. Chưa cập nhật thanh toán.',
      );
    }
    if (
      !/^[A-Za-z0-9]{1,32}$/.test(params.vnp_ResponseId ?? '') ||
      (params.vnp_Command && params.vnp_Command !== 'querydr') ||
      params.vnp_TmnCode !== tmnCode ||
      params.vnp_TxnRef !== payment.idempotencyKey
    ) {
      throw new ServiceUnavailableException(
        'Phản hồi VNPay không khớp giao dịch cần kiểm tra',
      );
    }

    let message: string;
    if (params.vnp_ResponseCode !== '00') {
      message = params.vnp_ResponseCode === '91'
        ? 'VNPay chưa tìm thấy giao dịch. Giữ chờ xác nhận; chưa thu tiền lại.'
        : params.vnp_ResponseCode === '94'
          ? 'VNPay yêu cầu chờ trước khi kiểm tra lại.'
          : 'VNPay chưa trả được kết quả thanh toán. Vui lòng kiểm tra lại sau.';
    } else {
      if (
        params.vnp_TransactionType !== '01' ||
        !/^\d{1,12}$/.test(params.vnp_Amount ?? '') ||
        params.vnp_Amount !== payment.amount.mul(100).toFixed(0)
      ) {
        throw new ServiceUnavailableException(
          'Loại giao dịch hoặc số tiền VNPay không khớp. Chưa cập nhật thanh toán.',
        );
      }
      const status = params.vnp_TransactionStatus;
      if (status === '00' || status === '02') {
        if (status === '00' &&
          !/^\d{1,15}$/.test(params.vnp_TransactionNo ?? '')) {
          throw new ServiceUnavailableException(
            'VNPay chưa trả mã giao dịch thành công hợp lệ',
          );
        }
        if (payment.purpose === PaymentPurpose.PRODUCT_USAGE) {
          await this.bookingProducts.completeVnpay(
            payment.id, params, status === '00', actor,
          );
        } else if (status === '00') {
          await this.completeSuccessfulPayment(
            payment.id, payment.bookingId, params, new Date(), actor,
          );
        } else {
          await this.completeFailedPayment(payment.id, params, actor);
        }
        message = status === '00'
          ? 'VNPay xác nhận giao dịch đã thanh toán.'
          : 'VNPay xác nhận giao dịch bị lỗi. Có thể chọn thanh toán lại.';
      } else {
        message = status === '01'
          ? 'Giao dịch VNPay chưa hoàn tất. Vui lòng chờ và kiểm tra lại.'
          : 'Giao dịch cần đối soát thêm với VNPay. Chưa thu tiền lại.';
      }
    }
    // IPN có thể đã xác nhận trong lúc QUERYDR đang chạy.
    const current = await this.bookingProducts.getVnpayPaymentForReconciliation(
      actor, paymentId,
    );
    return this.reconciliationResult(current, message);
  }

  private reconciliationResult(
    payment: {
      id: string; bookingId: string; status: PaymentStatus;
      purpose: PaymentPurpose;
    },
    pendingMessage = 'Giao dịch vẫn đang chờ xác nhận.',
  ) {
    const label = payment.purpose === PaymentPurpose.PRODUCT_USAGE
      ? 'tiền sản phẩm' : 'tiền phòng';
    const message = payment.status === PaymentStatus.SUCCESS
      ? `Đã xác nhận thanh toán ${label} thành công.`
      : payment.status === PaymentStatus.FAILED
        ? 'Giao dịch không thành công. Bạn có thể thanh toán lại.'
        : payment.status !== PaymentStatus.PENDING
          ? `Giao dịch đã được xử lý: ${payment.status}.`
          : pendingMessage;
    return {
      message,
      payment: {
        id: payment.id,
        bookingId: payment.bookingId,
        status: payment.status,
        purpose: payment.purpose,
      },
    };
  }

  private parseQuerydrResponse(value: unknown): VnpayParams {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new ServiceUnavailableException('Phản hồi đối soát VNPay không hợp lệ');
    }
    const result: VnpayParams = {};
    for (const [key, item] of Object.entries(value)) {
      if (!key.startsWith('vnp_')) continue;
      if (typeof item === 'string') result[key] = item;
      else if (item === null) result[key] = '';
      else {
        throw new ServiceUnavailableException(
          'Trường dữ liệu VNPay không đúng định dạng',
        );
      }
    }
    return result;
  }

  private verifyQuerydrSignature(params: VnpayParams): boolean {
    const received = params.vnp_SecureHash;
    if (!received || !/^[a-fA-F0-9]{128}$/.test(received)) return false;
    const fields = [
      'vnp_ResponseId', 'vnp_Command', 'vnp_ResponseCode', 'vnp_Message',
      'vnp_TmnCode', 'vnp_TxnRef', 'vnp_Amount', 'vnp_BankCode',
      'vnp_PayDate', 'vnp_TransactionNo', 'vnp_TransactionType',
      'vnp_TransactionStatus', 'vnp_OrderInfo',
      'vnp_PromotionCode', 'vnp_PromotionAmount',
    ];
    const expected = this.createSecureHash(
      fields.map((key) => params[key] ?? '').join('|'),
    );
    return timingSafeEqual(
      Buffer.from(received, 'hex'), Buffer.from(expected, 'hex'),
    );
  }

  // Chỉ trả về thông tin cho trình duyệt.
  // Không thay đổi database ở Return URL.
  handleVnpayReturn(query: VnpayQuery) {
    const params = this.normalizeQuery(query);
    const validSignature = this.verifySignature(params);
    const responseCode = params.vnp_ResponseCode;
    const transactionStatus = params.vnp_TransactionStatus;
    const success =
      validSignature &&
      responseCode === '00' &&
      transactionStatus === '00';
    return {
      validSignature,
      success,
      message: !validSignature
        ? 'Chữ ký VNPay không hợp lệ'
        : success
          ? 'Thanh toán thành công, hệ thống đang xác nhận giao dịch'
          : `Thanh toán không thành công, mã phản hồi: ${
              responseCode ?? 'UNKNOWN'
            }`,
      transactionReference: params.vnp_TxnRef ?? null,
      transactionNumber: params.vnp_TransactionNo ?? null,
      responseCode: responseCode ?? null,
      transactionStatus: transactionStatus ?? null,
      amount: params.vnp_Amount
        ? (Number(params.vnp_Amount) / 100).toString()
        : null,
    };
  }
  // IPN hợp lệ của payment đã tạo vẫn được xử lý khi Partner tạm ngưng.
  // Không đặt điều kiện nhận booking mới vào callback đối soát này.
  // IPN và QUERYDR dùng cùng transaction ghi nhận thanh toán.
  async handleVnpayIpn(query: VnpayQuery) {
    if (
      typeof query.vnp_TxnRef === 'string' &&
      query.vnp_TxnRef.startsWith('HS')
    ) {
      return this.settlements.handleIpn(query);
    }

    try {
      const params = this.normalizeQuery(query);
      if (!this.verifySignature(params)) {
        return {
          RspCode: '97',
          Message: 'Invalid signature',
        };
      }
      const transactionReference = params.vnp_TxnRef;
      if (!transactionReference) {
        return {
          RspCode: '01',
          Message: 'Order not found',
        };
      }
      const payment = await this.prisma.payment.findUnique({
        where: {
          idempotencyKey: transactionReference,
        },
        select: {
          id: true,
          purpose: true,
          method: true,
          amount: true,
          currency: true,
          status: true,
          booking: {
            select: {
              id: true,
              code: true,
              userId: true,
              status: true,
            },
          },
        },
      });
      if (!payment || payment.method !== PaymentMethod.VNPAY) {
        return {
          RspCode: '01',
          Message: 'Order not found',
        };
      }
      const expectedAmount = payment.amount.mul(100).toFixed(0);
      if (expectedAmount !== params.vnp_Amount) {
        return {
          RspCode: '04',
          Message: 'Invalid amount',
        };
      }
      if (payment.status !== PaymentStatus.PENDING) {
        return {
          RspCode: '02',
          Message: 'Order already confirmed',
        };
      }
      const paymentSucceeded =
        params.vnp_ResponseCode === '00' &&
        params.vnp_TransactionStatus === '00';
      if (payment.purpose === PaymentPurpose.PRODUCT_USAGE) {
        const updated = await this.bookingProducts.completeVnpay(
          payment.id, params, paymentSucceeded,
        );
        return updated
          ? { RspCode: '00', Message: 'Confirm success' }
          : { RspCode: '02', Message: 'Order already confirmed' };
      }
      if (paymentSucceeded) {
        const completedAt = new Date();
        const result = await this.completeSuccessfulPayment(
          payment.id,
          payment.booking.id,
          params,
          completedAt,
        );
        if (!result.paymentUpdated) {
          return {
            RspCode: '02',
            Message: 'Order already confirmed',
          };
        }
        // Không phát Socket.IO trực tiếp tại đây.
        // Outbox Worker sẽ phát sau khi transaction commit.
        return {
          RspCode: '00',
          Message: 'Confirm success',
        };
      }
      await this.completeFailedPayment(payment.id, params);
      return {
        RspCode: '00',
        Message: 'Confirm success',
      };
    } catch (error: unknown) {
      console.error('Xử lý VNPay IPN thất bại:', error);
      return {
        RspCode: '99',
        Message: 'Unknown error',
      };
    }
  }
  async findMyPayment(userId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        booking: {
          userId,
        },
      },
      select: {
        id: true,
        purpose: true,
        method: true,
        status: true,
        amount: true,
        currency: true,
        providerTransactionId: true,
        paidAt: true,
        failedAt: true,
        createdAt: true,
        updatedAt: true,
        booking: {
          select: {
            id: true,
            code: true,
            status: true,
            confirmedAt: true,
          },
        },
      },
    });
    if (!payment) {
      throw new NotFoundException(
        'Không tìm thấy giao dịch thanh toán',
      );
    }
    return payment;
  }

  async findMyPaymentByReference(userId: string, reference: string) {
    if (!/^[A-Za-z0-9]{1,100}$/.test(reference)) {
      throw new NotFoundException('Không tìm thấy giao dịch của bạn');
    }
    const payment = await this.prisma.payment.findFirst({
      where: {
        idempotencyKey: reference,
        method: PaymentMethod.VNPAY,
        booking: { userId },
      },
      select: { id: true },
    });
    if (!payment) {
      throw new NotFoundException('Không tìm thấy giao dịch của bạn');
    }
    return this.findMyPayment(userId, payment.id);
  }

  private async completeSuccessfulPayment(
    paymentId: string,
    bookingId: string,
    params: VnpayParams,
    completedAt: Date,
    actor?: AuthenticatedUser,
  ): Promise<CompletePaymentResult> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE
      `;
      if (actor) {
        await this.bookingProducts.assertCanReconcileVnpayPayment(
          actor, paymentId, tx,
        );
      }
      const current = await tx.payment.findUnique({
        where: { id: paymentId },
      });
      if (
        !current || current.bookingId !== bookingId ||
        current.method !== PaymentMethod.VNPAY ||
        current.purpose !== PaymentPurpose.ROOM_BOOKING ||
        current.currency !== 'VND' ||
        current.idempotencyKey !== params.vnp_TxnRef ||
        current.amount.mul(100).toFixed(0) !== params.vnp_Amount ||
        !params.vnp_TransactionNo
      ) {
        throw new ConflictException('Kết quả VNPay không khớp tiền phòng');
      }
      // IPN và QUERYDR lặp lại không tạo thêm hoa hồng/outbox.
      const updatedPayment = await tx.payment.updateMany({
        where: {
          id: paymentId,
          status: PaymentStatus.PENDING,
        },
        data: {
          status: PaymentStatus.SUCCESS,
          providerTransactionId: params.vnp_TransactionNo ?? null,
          providerResponse: params,
          paidAt: completedAt,
          failedAt: null,
        },
      });
      if (updatedPayment.count === 0) {
        return {
          paymentUpdated: false,
          bookingConfirmed: false,
        };
      }
      const updatedBooking = await tx.booking.updateMany({
        where: {
          id: bookingId,
          status: BookingStatus.PENDING_PAYMENT,
        },
        data: {
          status: BookingStatus.CONFIRMED,
          confirmedAt: completedAt,
          holdToken: null,
          holdExpiresAt: null,
        },
      });
      // Không commit Payment.SUCCESS nếu booking
      // không thể chuyển sang CONFIRMED.
      if (updatedBooking.count !== 1) {
        throw new ConflictException(
          'VNPay đã báo thành công nhưng booking không còn chờ xác nhận. Cần đối soát giao dịch.',
        );
      }
      const confirmedBooking = await tx.booking.findUniqueOrThrow({
        where: {
          id: bookingId,
        },
        select: {
          id: true,
          code: true,
          userId: true,
          hotelId: true,
          status: true,
          totalAmount: true,
          currency: true,
          confirmedAt: true,
          details: {
            select: {
              roomId: true,
              roomTypeId: true,
            },
          },
        },
      });
      await this.commissions.recordSuccessfulPayment(tx, paymentId);
      const roomTypeIds = [
        ...new Set(
          confirmedBooking.details.map((detail) => detail.roomTypeId),
        ),
      ];
      if (!confirmedBooking.userId) {
        throw new ConflictException('Thanh toán website phải có khách hàng sở hữu booking');
      }
      // Interaction BOOKING được lưu cùng transaction.
      // Callback lặp lại không tạo thêm interaction.
      await tx.userInteraction.create({
        data: {
          userId: confirmedBooking.userId,
          sessionId: `user:${confirmedBooking.userId}`,
          hotelId: confirmedBooking.hotelId,
          roomTypeId: roomTypeIds.length === 1 ? roomTypeIds[0] : null,
          type: InteractionType.BOOKING,
          weight: 5,
          metadata: {
            source: 'payments_vnpay',
            bookingId: confirmedBooking.id,
            paymentId,
            paymentMethod: PaymentMethod.VNPAY,
            roomTypeIds,
          },
        },
      });
      // Sự kiện booking.confirmed cho cả CASH và VNPay
      // được Outbox Worker xử lý thống nhất.
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Booking',
          aggregateId: confirmedBooking.id,
          eventType: 'booking.confirmed',
          payload: {
            bookingId: confirmedBooking.id,
            bookingCode: confirmedBooking.code,
            userId: confirmedBooking.userId,
            hotelId: confirmedBooking.hotelId,
            roomIds: confirmedBooking.details.map(
              (detail) => detail.roomId,
            ),
            status: confirmedBooking.status,
            paymentId,
            paymentMethod: PaymentMethod.VNPAY,
            paymentStatus: PaymentStatus.SUCCESS,
            totalAmount: confirmedBooking.totalAmount.toString(),
            currency: confirmedBooking.currency,
            confirmedAt:
              confirmedBooking.confirmedAt?.toISOString() ?? null,
          },
        },
      });
      // Sự kiện thanh toán thành công.
      // Worker sẽ tạo Notification và phát payment:success.
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Payment',
          aggregateId: paymentId,
          eventType: 'payment.success',
          payload: {
            paymentId,
            bookingId: confirmedBooking.id,
            bookingCode: confirmedBooking.code,
            userId: confirmedBooking.userId,
            hotelId: confirmedBooking.hotelId,
            amount: confirmedBooking.totalAmount.toString(),
            currency: confirmedBooking.currency,
            method: PaymentMethod.VNPAY,
            status: PaymentStatus.SUCCESS,
            transactionReference: params.vnp_TxnRef ?? null,
            providerTransactionId: params.vnp_TransactionNo ?? null,
            paidAt: completedAt.toISOString(),
          },
        },
      });
      return {
        paymentUpdated: true,
        bookingConfirmed: true,
      };
    });
  }
  private async completeFailedPayment(
    paymentId: string,
    params: VnpayParams,
    actor?: AuthenticatedUser,
  ): Promise<void> {
    if (actor) {
      await this.prisma.$transaction(async (tx) => {
        const first = await tx.payment.findUniqueOrThrow({
          where: { id: paymentId },
        });
        await tx.$queryRaw`
          SELECT id FROM bookings
          WHERE id = ${first.bookingId}::uuid FOR UPDATE
        `;
        await this.bookingProducts.assertCanReconcileVnpayPayment(
          actor, paymentId, tx,
        );
        if (
          first.purpose !== PaymentPurpose.ROOM_BOOKING ||
          first.idempotencyKey !== params.vnp_TxnRef ||
          first.amount.mul(100).toFixed(0) !== params.vnp_Amount
        ) {
          throw new ConflictException('Kết quả VNPay không khớp tiền phòng');
        }
        await tx.payment.updateMany({
          where: { id: paymentId, status: PaymentStatus.PENDING },
          data: {
            status: PaymentStatus.FAILED,
            providerResponse: params,
            failedAt: new Date(),
          },
        });
      });
      return;
    }
    await this.prisma.payment.updateMany({
      where: {
        id: paymentId,
        status: PaymentStatus.PENDING,
      },
      data: {
        status: PaymentStatus.FAILED,
        providerResponse: params,
        failedAt: new Date(),
      },
    });
  }
  private createSignedPaymentUrl(params: VnpayParams): string {
    const paymentUrl = this.configService.getOrThrow<string>(
      'VNPAY_PAYMENT_URL',
    );
    const encodedParams = this.sortAndEncodeParameters(params);
    const signData = qs.stringify(encodedParams, {
      encode: false,
    });
    const secureHash = this.createSecureHash(signData);
    return (
      `${paymentUrl}?${signData}` + `&vnp_SecureHash=${secureHash}`
    );
  }
  private verifySignature(originalParams: VnpayParams): boolean {
    const params = {
      ...originalParams,
    };
    const receivedHash = params.vnp_SecureHash;
    delete params.vnp_SecureHash;
    delete params.vnp_SecureHashType;
    if (!receivedHash) {
      return false;
    }
    const encodedParams = this.sortAndEncodeParameters(params);
    const signData = qs.stringify(encodedParams, {
      encode: false,
    });
    const expectedHash = this.createSecureHash(signData);
    const receivedBuffer = Buffer.from(
      receivedHash.toLowerCase(),
      'utf8',
    );
    const expectedBuffer = Buffer.from(
      expectedHash.toLowerCase(),
      'utf8',
    );
    if (receivedBuffer.length !== expectedBuffer.length) {
      return false;
    }
    return timingSafeEqual(receivedBuffer, expectedBuffer);
  }
  private createSecureHash(signData: string): string {
    const secret = this.configService.getOrThrow<string>(
      'VNPAY_HASH_SECRET',
    );
    return createHmac('sha512', secret)
      .update(signData, 'utf8')
      .digest('hex');
  }
  private sortAndEncodeParameters(params: VnpayParams): VnpayParams {
    return Object.keys(params)
      .sort()
      .reduce<VnpayParams>((result, key) => {
        result[encodeURIComponent(key)] = encodeURIComponent(
          params[key] ?? '',
        ).replace(/%20/g, '+');
        return result;
      }, {});
  }
  private normalizeQuery(query: VnpayQuery): VnpayParams {
    const params: VnpayParams = {};
    for (const [key, value] of Object.entries(query)) {
      if (!key.startsWith('vnp_')) {
        continue;
      }
      if (typeof value === 'string') {
        params[key] = value;
      } else if (Array.isArray(value) && value.length > 0) {
        params[key] = value[0] ?? '';
      }
    }
    return params;
  }
  private createTransactionReference(): string {
    const randomPart = randomUUID()
      .replaceAll('-', '')
      .slice(0, 12)
      .toUpperCase();
    return `VP${Date.now()}` + randomPart;
  }
  private formatVnpDate(date: Date): string {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(date);
    const getPart = (type: string): string =>
      parts.find((part) => part.type === type)?.value ?? '';
    return [
      getPart('year'),
      getPart('month'),
      getPart('day'),
      getPart('hour'),
      getPart('minute'),
      getPart('second'),
    ].join('');
  }

  private getVnpayTransactionDate(payment: {
    createdAt: Date;
    providerResponse: unknown;
  }): string {
    const value = payment.providerResponse;
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      const metadata = value as Record<string, unknown>;
      if (typeof metadata.vnpCreateDate === 'string' &&
        /^\d{14}$/.test(metadata.vnpCreateDate)) {
        return metadata.vnpCreateDate;
      }
      // Các payment tiền phòng cũ đã lưu timestamp khởi tạo trong JSON.
      if (typeof metadata.createdAt === 'string') {
        const date = new Date(metadata.createdAt);
        if (!Number.isNaN(date.getTime())) return this.formatVnpDate(date);
      }
    }
    return this.formatVnpDate(payment.createdAt);
  }
}