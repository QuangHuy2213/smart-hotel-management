import { randomUUID } from 'node:crypto';
import { CommissionService } from '../finance/commission.service.js';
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
  HotelModuleCode,
  NotificationType,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

type Client = Prisma.TransactionClient;

export interface RecordBookingProductInput {
  productId: string;
  quantity: number;
  requestId: string;
}

const bookingSelect = {
  id: true,
  code: true,
  userId: true,
  currency: true,
  hotelId: true,
  status: true,
} satisfies Prisma.BookingSelect;

type BookingInfo = Prisma.BookingGetPayload<{
  select: typeof bookingSelect;
}>;

@Injectable()
export class BookingProductsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hotelAccess: HotelAccessService,
    private readonly commissions: CommissionService,
  ) {}

  async findAll(actor: AuthenticatedUser, bookingId: string) {
    return this.transaction(async (tx) => {
      await this.lockBooking(bookingId, tx);
      const booking = await this.readableBooking(actor, bookingId, tx);
      return this.summary(booking, tx);
    });
  }

  async record(
    actor: AuthenticatedUser,
    bookingId: string,
    input: RecordBookingProductInput,
  ) {
    this.hotelAccess.assertCanOperate(actor);
    if (
      !Number.isInteger(input.quantity) ||
      input.quantity < 1 ||
      input.quantity > 1000
    ) {
      throw new BadRequestException('Số lượng phải từ 1 đến 1000');
    }
    await this.readableBooking(actor, bookingId, this.prisma);

    return this.transaction(async (tx) => {
      await this.lockBooking(bookingId, tx);
      const booking = await this.readableBooking(actor, bookingId, tx);
      await this.hotelAccess.assertCanOperateHotel(actor, booking.hotelId, tx);

      if (
        await tx.bookingServiceRequest.findUnique({
          where: { requestId: input.requestId },
          select: { id: true },
        })
      )
        throw new ConflictException(
          'Yêu cầu dịch vụ phải được hoàn thành từ màn hình yêu cầu dịch vụ; không ghi sản phẩm trực tiếp lần nữa.',
        );
      const previous = await tx.bookingProductUsage.findUnique({
        where: {
          bookingId_requestId: { bookingId, requestId: input.requestId },
        },
      });
      if (previous) {
        if (
          previous.productId !== input.productId ||
          previous.quantity !== input.quantity ||
          previous.createdById !== actor.id
        ) {
          throw new ConflictException('Yêu cầu này đã dùng cho dữ liệu khác');
        }
        return {
          message: 'Yêu cầu đã được ghi nhận trước đó',
          ...(await this.summary(booking, tx)),
        };
      }

      this.assertCheckedIn(booking);
      if (!(await this.productsEnabled(booking.hotelId, tx))) {
        throw new ConflictException('Khách sạn chưa bật dịch vụ sản phẩm');
      }
      const product = await tx.hotelProduct.findFirst({
        where: {
          id: input.productId,
          hotelId: booking.hotelId,
          isActive: true,
        },
      });
      if (!product) {
        throw new NotFoundException('Sản phẩm không còn được bán tại khách sạn');
      }
      if (product.price.lte(0)) {
        throw new ConflictException('Giá sản phẩm không hợp lệ');
      }
      const stock = await tx.hotelProduct.updateMany({
        where: {
          id: product.id,
          hotelId: booking.hotelId,
          isActive: true,
          stock: { gte: input.quantity },
        },
        data: { stock: { decrement: input.quantity } },
      });
      if (stock.count !== 1) {
        throw new ConflictException('Sản phẩm không đủ tồn kho');
      }

      const usage = await tx.bookingProductUsage.create({
        data: {
          bookingId: booking.id,
          hotelId: booking.hotelId,
          productId: product.id,
          requestId: input.requestId,
          productName: product.name,
          unit: product.unit,
          unitPrice: product.price,
          quantity: input.quantity,
          amount: product.price.mul(input.quantity),
          createdById: actor.id,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'BOOKING_PRODUCT_RECORDED',
          entityType: 'BookingProductUsage',
          entityId: usage.id,
          afterData: {
            bookingId: booking.id,
            hotelId: booking.hotelId,
            productId: product.id,
            productName: usage.productName,
            unitPrice: usage.unitPrice.toFixed(2),
            quantity: usage.quantity,
            amount: usage.amount.toFixed(2),
          },
        },
      });
      return {
        message: 'Đã ghi nhận sản phẩm và trừ tồn kho',
        ...(await this.summary(booking, tx)),
      };
    });
  }

  async voidUsage(actor: AuthenticatedUser, bookingId: string, usageId: string) {
    this.hotelAccess.assertCanOperate(actor);
    await this.readableBooking(actor, bookingId, this.prisma);

    return this.transaction(async (tx) => {
      await this.lockBooking(bookingId, tx);
      const booking = await this.readableBooking(actor, bookingId, tx);
      await this.hotelAccess.assertCanOperateHotel(actor, booking.hotelId, tx);
      const usage = await tx.bookingProductUsage.findFirst({
        where: { id: usageId, bookingId, hotelId: booking.hotelId },
        include: { payment: { select: { status: true } } },
      });
      if (!usage) {
        throw new NotFoundException('Không tìm thấy dòng sản phẩm');
      }
      if (usage.voidedAt) {
        return {
          message: 'Dòng sản phẩm đã được hủy trước đó',
          ...(await this.summary(booking, tx)),
        };
      }
      if (usage.payment && usage.payment.status !== PaymentStatus.FAILED) {
        throw new ConflictException(
          'Không hủy sản phẩm đã thu tiền hoặc đang chờ VNPay xác nhận',
        );
      }
      this.assertCheckedIn(booking);
      const voidedAt = new Date();
      const changed = await tx.bookingProductUsage.updateMany({
        where: { id: usage.id, bookingId, voidedAt: null },
        data: { voidedAt, voidedById: actor.id },
      });
      if (changed.count !== 1) {
        throw new ConflictException('Dữ liệu đã thay đổi, hãy tải lại');
      }
      const stock = await tx.hotelProduct.updateMany({
        where: {
          id: usage.productId,
          hotelId: booking.hotelId,
          stock: { lte: 1000000 - usage.quantity },
        },
        data: { stock: { increment: usage.quantity } },
      });
      if (stock.count !== 1) {
        throw new ConflictException('Không thể hoàn kho, hãy kiểm tra tồn kho');
      }
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'BOOKING_PRODUCT_VOIDED',
          entityType: 'BookingProductUsage',
          entityId: usage.id,
          beforeData: {
            bookingId,
            hotelId: booking.hotelId,
            productId: usage.productId,
            quantity: usage.quantity,
            amount: usage.amount.toFixed(2),
            voidedAt: null,
          },
          afterData: {
            bookingId,
            hotelId: booking.hotelId,
            productId: usage.productId,
            quantity: usage.quantity,
            amount: usage.amount.toFixed(2),
            voidedAt: voidedAt.toISOString(),
            voidedById: actor.id,
          },
        },
      });
      return {
        message: 'Đã hủy dòng sản phẩm và hoàn lại tồn kho',
        ...(await this.summary(booking, tx)),
      };
    });
  }

  async findMine(actor: AuthenticatedUser, bookingId: string) {
    return this.transaction(async (tx) => {
      const booking = await this.customerBooking(actor, bookingId, tx);
      const result = await this.summary(booking, tx);
      return { ...result, products: [] };
    });
  }

  async collectCash(actor: AuthenticatedUser, bookingId: string, requestId: string) {
    this.hotelAccess.assertCanOperate(actor);
    await this.readableBooking(actor, bookingId, this.prisma);
    return this.transaction(async (tx) => {
      await this.lockBooking(bookingId, tx);
      const booking = await this.readableBooking(actor, bookingId, tx);
      await this.hotelAccess.assertCanOperateHotel(actor, booking.hotelId, tx);
      const key = `PC_${requestId}`;
      const previous = await tx.payment.findUnique({
        where: { idempotencyKey: key },
      });
      if (previous) {
        const metadata = previous.providerResponse as { actorId?: string } | null;
        if (
          previous.bookingId !== bookingId ||
          previous.purpose !== PaymentPurpose.PRODUCT_USAGE ||
          previous.method !== PaymentMethod.CASH ||
          previous.status !== PaymentStatus.SUCCESS ||
          metadata?.actorId !== actor.id
        ) {
          throw new ConflictException('Mã yêu cầu đã được dùng cho giao dịch khác');
        }
        return {
          message: 'Khoản tiền này đã được thu trước đó',
          ...(await this.summary(booking, tx)),
        };
      }
      this.assertCheckedIn(booking);
      if (await this.pendingPayment(bookingId, tx)) {
        throw new ConflictException(
          'VNPay đang chờ xác nhận; không thu tiền mặt để tránh thu trùng',
        );
      }
      const rows = await this.unpaidRows(bookingId, tx);
      const amount = this.rowsTotal(rows);
      if (rows.length === 0 || amount.lte(0)) {
        throw new ConflictException('Không có tiền sản phẩm cần thu');
      }
      const now = new Date();
      const payment = await tx.payment.create({
        data: {
          bookingId,
          purpose: PaymentPurpose.PRODUCT_USAGE,
          idempotencyKey: key,
          method: PaymentMethod.CASH,
          status: PaymentStatus.SUCCESS,
          amount,
          currency: 'VND',
          paidAt: now,
          providerResponse: { source: 'PRODUCT_CASH', actorId: actor.id },
        },
      });
      await tx.bookingProductUsage.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, bookingId },
        data: { paymentId: payment.id },
      });
      await this.commissions.recordSuccessfulPayment(tx, payment.id);
      await this.paymentEvent(booking, payment.id, amount, PaymentMethod.CASH, now, tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'BOOKING_PRODUCT_CASH_COLLECTED',
          entityType: 'Payment',
          entityId: payment.id,
          afterData: {
            bookingId,
            hotelId: booking.hotelId,
            amount: amount.toFixed(2),
            usageIds: rows.map((row) => row.id),
          },
        },
      });
      return {
        message: 'Đã xác nhận thu tiền mặt sản phẩm',
        ...(await this.summary(booking, tx)),
      };
    });
  }

  async prepareVnpay(actor: AuthenticatedUser, bookingId: string) {
    return this.transaction(async (tx) => {
      await this.lockBooking(bookingId, tx);
      const booking = await this.customerBooking(actor, bookingId, tx);
      this.assertCheckedIn(booking);
      if (booking.currency !== 'VND') {
        throw new ConflictException('Thanh toán sản phẩm chỉ hỗ trợ VND');
      }
      let payment = await this.pendingPayment(bookingId, tx);
      if (payment) {
        if (!payment.expiresAt || payment.expiresAt <= new Date()) {
          throw new ConflictException(
            'Giao dịch VNPay hết thời gian mở link nhưng chưa có kết quả. Cần đối soát trước khi thanh toán lại.',
          );
        }
        return { booking, payment };
      }
      const rows = await this.unpaidRows(bookingId, tx);
      const amount = this.rowsTotal(rows);
      if (rows.length === 0 || amount.lte(0)) {
        throw new ConflictException('Không có tiền sản phẩm cần thanh toán');
      }
      if (amount.lt(5000) || amount.mul(100).toFixed(0).length > 12) {
        throw new ConflictException(
          'Khoản VNPay phải từ 5.000đ và trong giới hạn số tiền của cổng thanh toán',
        );
      }
      const now = new Date();
      payment = await tx.payment.create({
        data: {
          bookingId,
          purpose: PaymentPurpose.PRODUCT_USAGE,
          idempotencyKey: `PP${randomUUID().replaceAll('-', '').toUpperCase()}`,
          method: PaymentMethod.VNPAY,
          status: PaymentStatus.PENDING,
          amount,
          currency: 'VND',
          expiresAt: new Date(now.getTime() + 15 * 60 * 1000),
          providerResponse: { source: 'PRODUCT_VNPAY', userId: actor.id },
        },
      });
      await tx.bookingProductUsage.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, bookingId },
        data: { paymentId: payment.id },
      });
      return { booking, payment };
    });
  }

  async getVnpayPaymentForReconciliation(
    actor: AuthenticatedUser,
    paymentId: string,
    claimQuery = false,
  ) {
    return this.transaction(async (tx) => {
      const first = await tx.payment.findUnique({
        where: { id: paymentId },
      });
      if (!first || first.method !== PaymentMethod.VNPAY) {
        throw new NotFoundException('Không tìm thấy thanh toán VNPay');
      }
      await this.lockBooking(first.bookingId, tx);
      await this.assertCanReconcile(actor, first.bookingId, tx);
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      if (!claimQuery || payment.status !== PaymentStatus.PENDING) {
        return payment;
      }
      const previous = payment.providerResponse;
      const metadata: Prisma.JsonObject =
        previous !== null && typeof previous === 'object' && !Array.isArray(previous)
          ? previous
          : {};
      const lastQueryAt =
        typeof metadata.lastQueryAt === 'string' ? Date.parse(metadata.lastQueryAt) : 0;
      const now = new Date();
      if (Number.isFinite(lastQueryAt) && now.getTime() - lastQueryAt < 60_000) {
        throw new ConflictException(
          'Giao dịch vừa được kiểm tra. Vui lòng chờ 60 giây rồi thử lại.',
        );
      }
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          providerResponse: {
            ...metadata,
            lastQueryAt: now.toISOString(),
          },
        },
      });
      return payment;
    });
  }

  private async assertCanReconcile(
    actor: AuthenticatedUser,
    bookingId: string,
    tx: Client,
  ): Promise<void> {
    if (actor.role === UserRole.CUSTOMER) {
      await this.customerBooking(actor, bookingId, tx);
    } else {
      await this.readableBooking(actor, bookingId, tx);
    }
  }

  // Dùng chung kiểm tra actor/tenant cho tiền phòng và sản phẩm.
  // Caller truyền transaction đang ghi nhận kết quả, không mở transaction mới.
  async assertCanReconcileVnpayPayment(
    actor: AuthenticatedUser,
    paymentId: string,
    tx: Client,
  ): Promise<void> {
    const payment = await tx.payment.findUnique({
      where: { id: paymentId },
      select: { bookingId: true, method: true },
    });
    if (!payment || payment.method !== PaymentMethod.VNPAY) {
      throw new NotFoundException('Không tìm thấy thanh toán VNPay');
    }
    await this.assertCanReconcile(actor, payment.bookingId, tx);
  }

  // Chỉ gọi sau khi PaymentsService xác minh chữ ký IPN hoặc QUERYDR.
  async completeVnpay(
    paymentId: string,
    params: Record<string, string>,
    succeeded: boolean,
    actor?: AuthenticatedUser,
  ): Promise<boolean> {
    return this.transaction(async (tx) => {
      const first = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!first || first.purpose !== PaymentPurpose.PRODUCT_USAGE) {
        throw new NotFoundException('Không tìm thấy thanh toán sản phẩm');
      }
      await this.lockBooking(first.bookingId, tx);
      if (actor) {
        // Recheck quyền sau khi chờ phản hồi từ VNPay.
        await this.assertCanReconcile(actor, first.bookingId, tx);
      }
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
        include: { booking: { select: bookingSelect } },
      });
      if (payment.status !== PaymentStatus.PENDING) return false;
      if (
        payment.method !== PaymentMethod.VNPAY ||
        payment.currency !== 'VND' ||
        payment.amount.mul(100).toFixed(0) !== params.vnp_Amount
      ) {
        throw new ConflictException('Giao dịch VNPay không khớp khoản sản phẩm');
      }
      if (succeeded && !params.vnp_TransactionNo) {
        throw new ConflictException('Kết quả thành công thiếu mã giao dịch VNPay');
      }
      if (succeeded) {
        const rows = await tx.bookingProductUsage.findMany({
          where: { paymentId, bookingId: payment.bookingId, voidedAt: null },
          select: { id: true, amount: true },
        });
        if (rows.length === 0 || !this.rowsTotal(rows).equals(payment.amount)) {
          throw new ConflictException('Các dòng sản phẩm không khớp thanh toán');
        }
      }
      const now = new Date();
      const updated = await tx.payment.updateMany({
        where: { id: paymentId, status: PaymentStatus.PENDING },
        data: {
          status: succeeded ? PaymentStatus.SUCCESS : PaymentStatus.FAILED,
          providerResponse: params,
          providerTransactionId: succeeded ? params.vnp_TransactionNo : null,
          paidAt: succeeded ? now : null,
          failedAt: succeeded ? null : now,
        },
      });
      if (updated.count !== 1) return false;
      if (succeeded) {
        await this.commissions.recordSuccessfulPayment(tx, paymentId);
        await this.paymentEvent(
          payment.booking,
          paymentId,
          payment.amount,
          PaymentMethod.VNPAY,
          now,
          tx,
        );
      }
      // Không đổi Booking.status và không trừ tồn kho thêm lần nữa.
      return true;
    });
  }

  private async lockBooking(bookingId: string, tx: Client) {
    await tx.$queryRaw`
      SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE
    `;
  }

  private async customerBooking(
    actor: AuthenticatedUser,
    bookingId: string,
    tx: Client,
  ): Promise<BookingInfo> {
    const current = await tx.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (
      !current ||
      actor.role !== UserRole.CUSTOMER ||
      current.role !== UserRole.CUSTOMER ||
      current.status !== UserStatus.ACTIVE
    ) {
      throw new ForbiddenException('Chỉ khách hàng được thanh toán booking của mình');
    }
    const booking = await tx.booking.findFirst({
      where: { id: bookingId, userId: actor.id },
      select: bookingSelect,
    });
    if (!booking) throw new NotFoundException('Không tìm thấy booking của bạn');
    return booking;
  }

  private pendingPayment(bookingId: string, tx: Client) {
    return tx.payment.findFirst({
      where: {
        bookingId,
        purpose: PaymentPurpose.PRODUCT_USAGE,
        status: PaymentStatus.PENDING,
      },
    });
  }

  private unpaidRows(bookingId: string, tx: Client) {
    return tx.bookingProductUsage.findMany({
      where: {
        bookingId,
        voidedAt: null,
        OR: [{ paymentId: null }, { payment: { is: { status: PaymentStatus.FAILED } } }],
      },
      select: { id: true, amount: true },
    });
  }

  private rowsTotal(rows: { amount: Prisma.Decimal }[]) {
    return rows.reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
  }

  private async paymentEvent(
    booking: BookingInfo,
    paymentId: string,
    amount: Prisma.Decimal,
    method: PaymentMethod,
    paidAt: Date,
    tx: Client,
  ) {
    if (method === PaymentMethod.CASH && booking.userId) {
      // Worker hiện tại tái sử dụng thông báo tiền mặt đã tạo trong transaction.
      await tx.notification.create({
        data: {
          userId: booking.userId,
          type: NotificationType.PAYMENT,
          title: 'Thanh toán thành công',
          body: `Đã thu ${amount.toFixed(2)} VND tiền sản phẩm cho booking ${booking.code}.`,
          data: {
            channel: 'CUSTOMER',
            paymentId,
            bookingId: booking.id,
            bookingCode: booking.code,
            hotelId: booking.hotelId,
            purpose: PaymentPurpose.PRODUCT_USAGE,
          },
        },
      });
    }
    await tx.outboxEvent.create({
      data: {
        aggregateType: 'Payment',
        aggregateId: paymentId,
        eventType: 'payment.success',
        payload: {
          paymentId,
          bookingId: booking.id,
          bookingCode: booking.code,
          hotelId: booking.hotelId,
          userId: booking.userId,
          purpose: PaymentPurpose.PRODUCT_USAGE,
          amount: amount.toFixed(2),
          currency: 'VND',
          method,
          status: PaymentStatus.SUCCESS,
          paidAt: paidAt.toISOString(),
        },
      },
    });
  }

  private async readableBooking(
    actor: AuthenticatedUser,
    bookingId: string,
    client: Client,
  ): Promise<BookingInfo> {
    const current = await client.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (
      !current ||
      current.status !== UserStatus.ACTIVE ||
      current.role !== actor.role ||
      (current.role !== UserRole.ADMIN && current.role !== UserRole.STAFF)
    ) {
      throw new ForbiddenException('Tài khoản không có quyền quản lý booking');
    }
    const ids = await this.hotelAccess.getReadableHotelIds(actor, client);
    const booking = await client.booking.findFirst({
      where: {
        id: bookingId,
        ...(ids !== null && { hotelId: { in: ids } }),
      },
      select: bookingSelect,
    });
    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking trong phạm vi quyền');
    }
    return booking;
  }

  private assertCheckedIn(booking: BookingInfo): void {
    if (booking.status !== BookingStatus.CHECKED_IN) {
      throw new ConflictException(
        'Chỉ ghi nhận hoặc hủy sản phẩm khi khách đang lưu trú',
      );
    }
  }

  private async productsEnabled(hotelId: string, tx: Client) {
    const module = await tx.hotelModule.findUnique({
      where: { hotelId_code: { hotelId, code: HotelModuleCode.PRODUCTS } },
      select: { isEnabled: true },
    });
    return module?.isEnabled ?? false;
  }

  private async summary(booking: BookingInfo, tx: Client) {
    const enabled = await this.productsEnabled(booking.hotelId, tx);
    const products = enabled
      ? await tx.hotelProduct.findMany({
          where: { hotelId: booking.hotelId, isActive: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          select: { id: true, name: true, unit: true, price: true, stock: true },
        })
      : [];
    const rows = await tx.bookingProductUsage.findMany({
      where: { bookingId: booking.id, hotelId: booking.hotelId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        productId: true,
        productName: true,
        unit: true,
        unitPrice: true,
        quantity: true,
        amount: true,
        createdAt: true,
        voidedAt: true,
        payment: { select: { id: true, method: true, status: true } },
      },
    });
    const total = rows.reduce(
      (sum, row) => (row.voidedAt ? sum : sum.plus(row.amount)),
      new Prisma.Decimal(0),
    );
    const paid = this.rowsTotal(
      rows.filter(
        (row) => !row.voidedAt && row.payment?.status === PaymentStatus.SUCCESS,
      ),
    );
    const outstanding = this.rowsTotal(
      rows.filter(
        (row) => !row.voidedAt && row.payment?.status !== PaymentStatus.SUCCESS,
      ),
    );
    const pending = await this.pendingPayment(booking.id, tx);
    return {
      booking,
      enabled,
      products: products.map((product) => ({
        ...product,
        price: product.price.toFixed(2),
      })),
      data: rows.map((row) => ({
        ...row,
        unitPrice: row.unitPrice.toFixed(2),
        amount: row.amount.toFixed(2),
      })),
      totalAmount: total.toFixed(2),
      paidAmount: paid.toFixed(2),
      outstandingAmount: outstanding.toFixed(2),
      pendingPayment: pending
        ? {
            id: pending.id,
            method: pending.method,
            status: pending.status,
            amount: pending.amount.toFixed(2),
            expiresAt: pending.expiresAt,
          }
        : null,
    };
  }

  private async transaction<T>(action: (tx: Client) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(action, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10000,
          timeout: 30000,
        });
      } catch (error: unknown) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2034' || error.code === 'P2002')
        ) {
          if (attempt < 3) continue;
          throw new ConflictException('Dữ liệu vừa thay đổi, hãy thử lại');
        }
        throw error;
      }
    }
  }
}