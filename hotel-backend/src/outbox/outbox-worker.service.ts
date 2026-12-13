import { awardLoyalty } from '../business/loyalty.service.js';
import { queueBookingEmail } from '../mail/mail.service.js';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import {
  NotificationType,
  OutboxStatus,
  PaymentMethod,
  PaymentPurpose,
  UserRole,
  UserStatus,
  PaymentStatus,
  Prisma,
} from '../generated/prisma/client.js';
import {
  canonicalEventPayload,
  notificationId,
  operationalRecipientIds,
} from '../notifications/notification-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RealtimeGateway } from '../realtime/realtime.gateway.js';
/* =========================================
   TYPES
   ========================================= */
type EventPayload = Record<string, unknown>;
type ClaimedEvent = {
  id: bigint;
  eventId: string;
  eventType: string;
  attempts: number;
  payload: unknown;
};
type EventDescription = {
  type: NotificationType;
  title: string;
  body: string;
};
type SourceNotificationInfo = {
  type: NotificationType;
  title: string;
  idField: 'bookingId' | 'paymentId';
};
/* =========================================
   NOTIFICATION SELECT
   ========================================= */
const notificationSelect = {
  id: true,
  type: true,
  title: true,
  body: true,
  data: true,
  readAt: true,
  createdAt: true,
} satisfies Prisma.NotificationSelect;
type StoredNotification = Prisma.NotificationGetPayload<{
  select: typeof notificationSelect;
}>;
type ReadyEvent = {
  payload: EventPayload;
  customerId: string | null;
  customerNotification: StoredNotification | null;
  operationalMessages: Array<{
    userId: string;
    notification: StoredNotification;
  }>;
};
/* =========================================
   OUTBOX WORKER
   ========================================= */
@Injectable()
export class OutboxWorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OutboxWorkerService.name);
  private readonly pollIntervalMs = 2000;
  private readonly maxAttempts = 5;
  private readonly maxBatchSize = 20;
  private timer: ReturnType<typeof setInterval> | null = null;
  private isRunning = false;
  private isStopping = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}
  /* =========================================
     START WORKER
     ========================================= */
  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.poll();
    }, this.pollIntervalMs);
    this.timer.unref?.();
    void this.poll();
    this.logger.log('Outbox worker started');
  }
  /* =========================================
     STOP WORKER
     ========================================= */
  onModuleDestroy(): void {
    this.isStopping = true;
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.timer = null;
  }
  /* =========================================
     POLLING
     ========================================= */
  private async poll(): Promise<void> {
    if (this.isRunning || this.isStopping) {
      return;
    }
    this.isRunning = true;
    try {
      for (let index = 0; index < this.maxBatchSize && !this.isStopping; index++) {
        const event = await this.claimOne();
        if (!event) {
          break;
        }
        await this.processOne(event);
      }
    } catch (error: unknown) {
      this.logger.error('Outbox polling failed', this.errorMessage(error));
    } finally {
      this.isRunning = false;
    }
  }
  /* =========================================
     CLAIM ONE EVENT
     ========================================= */
  private async claimOne(): Promise<ClaimedEvent | null> {
    /*
     * FOR UPDATE SKIP LOCKED:
     * Tránh hai worker lấy cùng
     * một event đồng thời.
     *
     * Giữ nguyên cú pháp SQL của
     * worker hiện tại.
     */
    const rows = await this.prisma.$queryRaw<ClaimedEvent[]>`
        WITH candidate AS (
          SELECT id
          FROM public.outbox_events
          WHERE
            status =
              'PENDING'::public.outbox_status
            AND available_at <= now()
          ORDER BY
            available_at ASC,
            id ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        )
        UPDATE public.outbox_events
          AS event
        SET
          attempts =
            event.attempts + 1,
          available_at =
            now() + interval '90 seconds'
        FROM candidate
        WHERE
          event.id = candidate.id
        RETURNING
          event.id,
          event.event_id AS "eventId",
          event.event_type AS "eventType",
          event.attempts,
          event.payload
      `;
    return rows[0] ?? null;
  }
  /* =========================================
     PROCESS ONE EVENT
     ========================================= */
  private async processOne(event: ClaimedEvent): Promise<void> {
    try {
      const raw = this.parsePayload(event.payload);
      const ready = await this.prisma.$transaction(
        async (tx): Promise<ReadyEvent | null> => {
          const claimed = await tx.outboxEvent.updateMany({
            where: {
              id: event.id,
              status: OutboxStatus.PENDING,
              attempts: event.attempts,
            },
            data: {
              status: OutboxStatus.PUBLISHED,
              processedAt: new Date(),
              lastError: null,
            },
          });
          if (claimed.count !== 1) return null;
          const payload = await canonicalEventPayload(tx, raw);
          if (
            event.eventType.startsWith('support.') &&
            (typeof payload.supportMessageId !== 'string' ||
              typeof payload.supportConversationId !== 'string')
          )
            throw new Error('Event hỗ trợ thiếu tài nguyên hợp lệ');
          if (
            event.eventType.startsWith('booking.change_') &&
            typeof payload.changeRequestId !== 'string'
          )
            throw new Error('Event đổi lịch thiếu changeRequestId');
          // Retry chậm không phát lại "yêu cầu mới" đã được xử lý hoặc hết hạn.
          if (
            event.eventType === 'booking.change_requested' &&
            (payload.changeStatus !== 'PENDING' ||
              new Date(String(payload.changeExpiresAt)).getTime() <= Date.now())
          )
            return null;
          if (
            event.eventType === 'payment.success' &&
            typeof payload.paymentId !== 'string'
          ) {
            throw new Error('payment.success thiếu paymentId');
          }
          if (
            event.eventType === 'booking.room_transferred' &&
            typeof payload.transferId !== 'string'
          )
            throw new Error('booking.room_transferred thiếu lịch sử chuyển phòng');
          if (event.eventType === 'booking.checked_out')
            await awardLoyalty(tx, payload.bookingId);
          await queueBookingEmail(
            tx,
            event.eventType,
            payload.bookingId,
            event.eventType === 'payment.success'
              ? String(payload.paymentId)
              : event.eventType === 'booking.confirmed'
                ? payload.bookingId
                : event.eventId,
          );
          const baseData: Prisma.InputJsonObject = {
            eventId: event.eventId,
            eventType: event.eventType,
            ...(typeof payload.cancellationId === 'string'
              ? { cancellationId: payload.cancellationId }
              : {}),
            ...(typeof payload.serviceRequestId === 'string'
              ? { serviceRequestId: payload.serviceRequestId }
              : {}),
            ...(typeof payload.changeEventId === 'string'
              ? { changeEventId: payload.changeEventId }
              : {}),
            bookingId: payload.bookingId,
            ...(typeof payload.supportConversationId === 'string'
              ? {
                  supportConversationId: payload.supportConversationId,
                  supportMessageId: String(payload.supportMessageId),
                }
              : {}),
            hotelId: payload.hotelId,
            bookingCode:
              typeof payload.bookingCode === 'string' ? payload.bookingCode : '',
            ...(typeof payload.paymentId === 'string'
              ? { paymentId: payload.paymentId }
              : {}),
            ...(typeof payload.transferId === 'string'
              ? { transferId: payload.transferId }
              : {}),
            ...(typeof payload.changeRequestId === 'string'
              ? { changeRequestId: payload.changeRequestId }
              : {}),
          };
          // Booking owner must still be an active CUSTOMER; role may have changed.
          const customer = payload.userId
            ? await tx.user.findUnique({ where: { id: payload.userId }, select: { role: true, status: true } })
            : null;
          const customerNotification =
            payload.userId && customer?.role === UserRole.CUSTOMER &&
            customer.status === UserStatus.ACTIVE &&
            !(event.eventType.startsWith('support.') && payload.supportSender === 'USER')
              ? await this.resolveCustomerNotification(
                  tx,
                  event,
                  payload,
                  payload.userId,
                  baseData,
                )
              : null;
          const operationalMessages: ReadyEvent['operationalMessages'] = [];
          const descriptions = this.describeOperationalEvents(event.eventType, payload);
          const recipients = await operationalRecipientIds(tx, payload.hotelId);
          const operationalData: Prisma.InputJsonObject = {
            ...baseData,
            channel: 'OPERATIONS',
          };
          for (const userId of recipients) {
            if (userId === payload.userId) continue;
            // Do not send a bell notification back to the person who just updated the request.
            if ((event.eventType.startsWith('service.') || event.eventType.startsWith('cancellation.')) &&
              userId === payload.experienceActorId) continue;
            if (
              event.eventType.startsWith('support.') &&
              userId === payload.supportActorId
            )
              continue;
            for (const description of descriptions) {
              const isPayment =
                description.type === NotificationType.PAYMENT &&
                !event.eventType.startsWith('cancellation.');
              const kind = isPayment ? 'payment.success' : event.eventType;
              const resourceId = this.notificationResource(kind, payload);
              const stored = await this.storeNotification(
                tx,
                userId,
                'OPERATIONS',
                kind,
                resourceId,
                description,
                operationalData,
              );
              if (stored.created)
                operationalMessages.push({
                  userId,
                  notification: stored.notification,
                });
            }
          }
          return {
            payload,
            customerId: payload.userId,
            customerNotification,
            operationalMessages,
          };
        },
        { timeout: 20000 },
      );
      if (ready) await this.dispatchRealtime(event, ready.payload, ready);
    } catch (error: unknown) {
      await this.reschedule(event, error);
    }
  }

  private async resolveCustomerNotification(
    tx: Prisma.TransactionClient,
    event: ClaimedEvent,
    payload: EventPayload,
    customerId: string,
    baseData: Prisma.InputJsonObject,
  ): Promise<StoredNotification | null> {
    const source = this.getSourceNotificationInfo(event.eventType, payload);
    if (source) {
      const notification = await this.findSourceNotification(
        tx,
        customerId,
        source,
        payload,
      );
      if (!notification)
        this.logger.warn(
          `Không thấy thông báo gốc cho ${event.eventId}; không tạo thêm.`,
        );
      return notification;
    }
    const description = this.describeCustomerEvent(event.eventType, payload);
    if (!description) return null;
    const kind = event.eventType;
    const resourceId = this.notificationResource(kind, payload);
    const stored = await this.storeNotification(
      tx,
      customerId,
      'CUSTOMER',
      kind,
      resourceId,
      description,
      { ...baseData, channel: 'CUSTOMER' },
    );
    return stored.created ? stored.notification : null;
  }

  private notificationResource(kind: string, payload: EventPayload): string {
    if (kind.startsWith('cancellation.') || kind.startsWith('service.'))
      return String(payload.changeEventId);
    if (kind.startsWith('support.')) return String(payload.supportMessageId);
    if (kind === 'payment.success' && typeof payload.paymentId === 'string')
      return payload.paymentId;
    if (kind.startsWith('booking.change_')) return String(payload.changeRequestId);
    if (kind === 'booking.room_transferred') return String(payload.transferId);
    return String(payload.bookingId);
  }

  private async storeNotification(
    tx: Prisma.TransactionClient,
    userId: string,
    channel: string,
    kind: string,
    resourceId: string,
    description: EventDescription,
    data: Prisma.InputJsonObject,
  ): Promise<{ notification: StoredNotification; created: boolean }> {
    const field =
      kind.startsWith('cancellation.') || kind.startsWith('service.')
        ? 'changeEventId'
        : kind.startsWith('support.')
          ? 'supportMessageId'
          : kind.startsWith('booking.change_')
            ? 'changeRequestId'
            : kind === 'payment.success'
              ? 'paymentId'
              : kind === 'booking.room_transferred'
                ? 'transferId'
                : 'bookingId';
    // Reuse bản cũ có ID ngẫu nhiên và giữ readAt; không sửa/xóa dữ liệu cũ.
    const existing = await tx.notification.findFirst({
      where: {
        userId,
        type: description.type,
        title: description.title,
        AND: [
          { data: { path: [field], equals: resourceId } },
          ...(channel === 'OPERATIONS'
            ? [{ data: { path: ['channel'], equals: 'OPERATIONS' } }]
            : [
                {
                  OR: [
                    { data: { path: ['channel'], equals: Prisma.AnyNull } },
                    {
                      NOT: {
                        data: { path: ['channel'], equals: 'OPERATIONS' },
                      },
                    },
                  ],
                },
              ]),
        ],
      },
      select: notificationSelect,
    });
    if (existing) return { notification: existing, created: false };
    const id = notificationId(userId, channel, kind, resourceId);
    // Unique primary key chặn cả worker xử lý hai event khác nhau cùng lúc.
    const result = await tx.notification.createMany({
      data: [
        {
          id,
          userId,
          type: description.type,
          title: description.title,
          body: description.body,
          data,
        },
      ],
      skipDuplicates: true,
    });
    const notification = await tx.notification.findUniqueOrThrow({
      where: { id },
      select: notificationSelect,
    });
    return { notification, created: result.count === 1 };
  }

  private getSourceNotificationInfo(
    eventType: string,
    payload: EventPayload,
  ): SourceNotificationInfo | null {
    if (eventType === 'booking.checked_in') {
      return {
        type: NotificationType.BOOKING,
        title: 'Check-in thành công',
        idField: 'bookingId',
      };
    }
    if (eventType === 'booking.checked_out') {
      return {
        type: NotificationType.BOOKING,
        title: 'Check-out thành công',
        idField: 'bookingId',
      };
    }
    const method = payload.method ?? payload.paymentMethod;
    if (eventType === 'payment.success' && method === PaymentMethod.CASH) {
      return {
        type: NotificationType.PAYMENT,
        title: 'Thanh toán thành công',
        idField: 'paymentId',
      };
    }
    return null;
  }
  /* =========================================
     FIND EXISTING NOTIFICATION
     ========================================= */
  private async findSourceNotification(
    tx: Prisma.TransactionClient,
    userId: string,
    info: SourceNotificationInfo,
    payload: EventPayload,
  ): Promise<StoredNotification | null> {
    const targetId = payload[info.idField];
    if (typeof targetId !== 'string' || !targetId) {
      return null;
    }
    /*
     * Tìm theo metadata JSONB.
     *
     * payment:
     *   data.paymentId
     *
     * check-in / check-out:
     *   data.bookingId
     */
    return tx.notification.findFirst({
      where: {
        userId,
        type: info.type,
        title: info.title,
        OR: [
          { data: { path: ['channel'], equals: Prisma.AnyNull } },
          { NOT: { data: { path: ['channel'], equals: 'OPERATIONS' } } },
        ],
        data: {
          path: [info.idField],
          equals: targetId,
        },
      },
      orderBy: [
        {
          createdAt: 'desc',
        },
        {
          id: 'desc',
        },
      ],
      select: notificationSelect,
    });
  }
  /* =========================================
     OPERATIONAL CONTENT
     ========================================= */
  private describeOperationalEvents(
    type: string,
    payload: EventPayload,
  ): EventDescription[] {
    // The approval event already announces the cancellation. Keep the generic
    // booking.cancelled event for mail/domain refresh but do not create a second bell entry.
    if (type === 'booking.cancelled' && typeof payload.cancellationId === 'string') return [];
    const experience = this.describeExperience(type, payload);
    if (experience) return [experience];
    const support = this.describeSupport(type, payload);
    if (support) return [support];
    const change = this.describeChange(type, payload, false);
    if (change) return [change];
    const code = typeof payload.bookingCode === 'string' ? ` ${payload.bookingCode}` : '';
    /*
     * BookingManagementService
     * đã ghi roomNumbers vào
     * payload check-in/check-out.
     */
    const roomNumbers = Array.isArray(payload.roomNumbers)
      ? payload.roomNumbers.filter((value): value is string => typeof value === 'string')
      : [];
    const rooms = roomNumbers.length > 0 ? ` Phòng: ${roomNumbers.join(', ')}.` : '';
    const method = payload.method ?? payload.paymentMethod;
    switch (type) {
      /* ---------- CONFIRMED ---------- */
      case 'booking.confirmed': {
        const result: EventDescription[] = [
          {
            type: NotificationType.BOOKING,
            title: 'Có đơn đặt phòng mới',
            body: `Đơn đặt phòng${code} vừa được xác nhận.`,
          },
        ];
        /*
         * Hỗ trợ event booking.confirmed chứa kết quả VNPay.
         * ID ổn định dùng chung với payment.success để tránh trùng.
         */
        if (
          method === PaymentMethod.VNPAY &&
          payload.paymentStatus === PaymentStatus.SUCCESS
        ) {
          result.push({
            type: NotificationType.PAYMENT,
            title: 'Thanh toán VNPay thành công',
            body: `Khách đã thanh toán VNPay cho đơn đặt phòng${code}.`,
          });
        }
        return result;
      }
      /* ---------- CANCELLED ---------- */
      case 'booking.cancelled':
        return [
          {
            type: NotificationType.BOOKING,
            title: 'Đơn đặt phòng đã hủy',
            body: `Đơn đặt phòng${code} đã được hủy.`,
          },
        ];
      /* ---------- CHECK-IN ---------- */
      case 'booking.checked_in':
        return [
          {
            type: NotificationType.BOOKING,
            title: 'Khách đã check-in',
            body: `Khách đã nhận phòng cho đơn${code}.${rooms}`,
          },
        ];
      /* ---------- CHECK-OUT ---------- */
      case 'booking.checked_out':
        return [
          {
            type: NotificationType.BOOKING,
            title: 'Khách trả phòng - cần dọn phòng',
            body: `Khách đã trả phòng cho đơn${code}. Kiểm tra và dọn phòng.${rooms}`,
          },
        ];
      /* ---------- PAYMENT ---------- */
      case 'booking.room_transferred':
        return [
          {
            type: NotificationType.BOOKING,
            title: 'Khách đã chuyển phòng',
            body: `Đơn${code}: phòng ${payload.fromRoomNumber} → ${payload.toRoomNumber}. Phòng cũ chờ dọn.`,
          },
        ];
      case 'payment.success':
        return [
          {
            type: NotificationType.PAYMENT,
            title:
              method === PaymentMethod.CASH
                ? 'Đã thu tiền mặt'
                : method === PaymentMethod.VNPAY
                  ? 'Thanh toán VNPay thành công'
                  : 'Thanh toán thành công',
            body:
              method === PaymentMethod.CASH
                ? `Đã xác nhận thu tiền mặt (${payload.purpose === PaymentPurpose.PRODUCT_USAGE ? 'sản phẩm / dịch vụ' : payload.purpose === PaymentPurpose.STAY_CHARGE ? 'phụ thu' : 'tiền phòng'}) cho đơn${code}.`
                : `Thanh toán ${payload.purpose === PaymentPurpose.PRODUCT_USAGE ? 'tiền sản phẩm / dịch vụ' : payload.purpose === PaymentPurpose.STAY_CHARGE ? 'phụ thu' : 'tiền phòng'} cho đơn${code} đã thành công.`,
          },
        ];
      default:
        return [];
    }
  }
  /* =========================================
     CUSTOMER NOTIFICATION CONTENT
     ========================================= */
  private describeCustomerEvent(type: string, payload: EventPayload): EventDescription | null {
    if (type === 'booking.cancelled' && typeof payload.cancellationId === 'string') return null;
    if (['service.requested', 'cancellation.requested', 'cancellation.withdrawn',
      'booking.change_requested', 'booking.change_cancelled'].includes(type)) return null;
    if (type === 'service.updated') {
      // Do not notify customers about their own cancellation request.
      if (payload.serviceActorId && payload.serviceActorId === payload.userId) return null;
      const labels: Record<string, string> = {
        ACCEPTED: 'Yêu cầu dịch vụ đã được tiếp nhận',
        IN_PROGRESS: 'Khách sạn đang phục vụ dịch vụ',
        COMPLETED: 'Dịch vụ đã hoàn thành',
        REJECTED: 'Yêu cầu dịch vụ bị từ chối',
        CANCELLED: 'Yêu cầu dịch vụ đã được hủy',
      };
      const title = labels[String(payload.serviceState ?? '')];
      if (!title) return null;
      return { type: NotificationType.BOOKING, title,
        body: `${String(payload.serviceName ?? 'Dịch vụ')} · Đơn ${String(payload.bookingCode ?? '')}.` };
    }
    const experience = this.describeExperience(type, payload);
    if (experience) return experience;
    const support = this.describeSupport(type, payload);
    if (support) return support;
    const change = this.describeChange(type, payload, true);
    if (change) return change;
    const code = typeof payload.bookingCode === 'string' ? ` ${payload.bookingCode}` : '';
    switch (type) {
      case 'booking.confirmed':
        return {
          type: NotificationType.BOOKING,
          title: 'Đặt phòng đã được xác nhận',
          body: `Đơn đặt phòng${code} đã được xác nhận.`,
        };
      case 'booking.cancelled':
        return {
          type: NotificationType.BOOKING,
          title: 'Đơn đặt phòng đã hủy',
          body: `Đơn đặt phòng${code} đã được hủy.`,
        };
      case 'booking.room_transferred':
        return {
          type: NotificationType.BOOKING,
          title: 'Đã cập nhật phòng lưu trú',
          body: `Đơn${code}: chuyển từ phòng ${payload.fromRoomNumber} sang ${payload.toRoomNumber}.`,
        };
      case 'payment.success':
        return {
          type: NotificationType.PAYMENT,
          title: 'Thanh toán thành công',
          body: `Thanh toán ${payload.purpose === PaymentPurpose.PRODUCT_USAGE ? 'tiền sản phẩm / dịch vụ' : payload.purpose === PaymentPurpose.STAY_CHARGE ? 'phụ thu lưu trú' : 'tiền phòng'} cho đơn${code} đã thành công.`,
        };
      /*
       * Hai sự kiện sau sử dụng
       * notification được tạo sẵn
       * bởi BookingManagementService.
       */
      case 'booking.checked_in':
      case 'booking.checked_out':
        throw new Error(`Missing source notification for ${type}`);
      default:
        throw new Error(`Unsupported outbox event type: ${type}`);
    }
  }
  /* =========================================
     REALTIME AFTER COMMIT
     ========================================= */
  private describeExperience(
    type: string,
    payload: EventPayload,
  ): EventDescription | null {
    const code = String(payload.bookingCode ?? '');
    const descriptions: Record<string, [string, string]> = {
      'cancellation.requested': [
        'Có yêu cầu hủy đặt phòng',
        `Booking ${code} đang chờ khách sạn xem xét.`,
      ],
      'cancellation.approved': [
        'Yêu cầu hủy đã được duyệt',
        `Booking ${code} đã hủy. Xem tiến độ tiền hoàn trong yêu cầu.`,
      ],
      'cancellation.rejected': [
        'Kết quả yêu cầu hủy',
        `Khách sạn đã phản hồi yêu cầu hủy booking ${code}.`,
      ],
      'cancellation.withdrawn': [
        'Đã rút yêu cầu hủy',
        `Yêu cầu hủy booking ${code} đã được rút.`,
      ],
      'cancellation.refunded': [
        'Khoản hoàn tiền đã cập nhật',
        `Booking ${code} đã ghi nhận giao dịch hoàn thực tế.`,
      ],
      'service.requested': [
        'Có yêu cầu dịch vụ mới',
        `${String(payload.serviceName ?? 'Dịch vụ')} · booking ${code}.`,
      ],
      'service.updated': [
        'Dịch vụ lưu trú đã cập nhật',
        `${String(payload.serviceName ?? 'Dịch vụ')} · booking ${code}: ${({ REQUESTED: 'Chờ tiếp nhận', ACCEPTED: 'Đã tiếp nhận', IN_PROGRESS: 'Đang phục vụ', COMPLETED: 'Đã hoàn thành', REJECTED: 'Đã từ chối', CANCELLED: 'Đã hủy' } as Record<string, string>)[String(payload.serviceState)] ?? 'Đã cập nhật'}.`,
      ],
    };
    const entry = descriptions[type];
    return entry
      ? {
          type: type.startsWith('cancellation.')
            ? NotificationType.PAYMENT
            : NotificationType.BOOKING,
          title: entry[0],
          body: entry[1],
        }
      : null;
  }

  private describeSupport(type: string, payload: EventPayload): EventDescription | null {
    const subject = String(payload.supportSubject ?? 'Hỗ trợ booking');
    const code = String(payload.bookingCode ?? '');
    const states: Record<string, string> = {
      OPEN: 'Đang chờ tiếp nhận',
      IN_PROGRESS: 'Đang xử lý',
      RESOLVED: 'Đã xử lý',
      CLOSED: 'Đã đóng',
    };
    const entry: Record<string, [string, string]> = {
      'support.opened': ['Có yêu cầu hỗ trợ mới', `Booking ${code}: ${subject}.`],
      'support.message': [
        payload.supportSender === 'STAFF'
          ? 'Khách sạn đã phản hồi'
          : 'Khách hàng đã phản hồi',
        `${subject} · ${code}: ${String(payload.supportExcerpt ?? '')}`,
      ],
      'support.state_changed': [
        'Yêu cầu hỗ trợ được cập nhật',
        `${subject} · ${code}: ${states[String(payload.supportState)] ?? 'Đã cập nhật'}. ${String(payload.supportExcerpt ?? '')}`,
      ],
    };
    const content = entry[type];
    return content
      ? { type: NotificationType.BOOKING, title: content[0], body: content[1] }
      : null;
  }

  private describeChange(
    type: string,
    payload: EventPayload,
    customer: boolean,
  ): EventDescription | null {
    const code = String(payload.bookingCode ?? '');
    const displayDate = (value: unknown) => String(value).split('-').reverse().join('/');
    const period = `${displayDate(payload.changeCheckIn)} – ${displayDate(payload.changeCheckOut)}`;
    const content: Record<string, [string, string]> = {
      'booking.change_requested': [
        customer ? 'Đã gửi yêu cầu đổi lịch' : 'Có yêu cầu đổi lịch mới',
        `Booking ${code}: đề nghị lịch ${period}. Lịch cũ được giữ đến khi duyệt.`,
      ],
      'booking.change_approved': [
        'Yêu cầu đổi lịch đã được duyệt',
        `Booking ${code} đã đổi sang ${period}. ${String(payload.changeDecisionReason ?? '')}`,
      ],
      'booking.change_rejected': [
        'Yêu cầu đổi lịch bị từ chối',
        `Booking ${code}: ${String(payload.changeDecisionReason ?? '')}. Lịch hiện tại được giữ nguyên.`,
      ],
      'booking.change_cancelled': [
        'Đã rút yêu cầu đổi lịch',
        `Yêu cầu đổi lịch booking ${code} đã được khách rút lại.`,
      ],
    };
    const entry = content[type];
    return entry
      ? { type: NotificationType.BOOKING, title: entry[0], body: entry[1] }
      : null;
  }

  private async dispatchRealtime(
    event: ClaimedEvent,
    payload: EventPayload,
    ready: ReadyEvent,
  ): Promise<void> {
    /*
     * 1. Domain event cho CUSTOMER.
     */
    try {
      await this.emitRealtime(event.eventType, ready.customerId, payload);
    } catch (error: unknown) {
      this.logger.warn(`Domain realtime ${event.eventId}: ${this.errorMessage(error)}`);
    }
    /*
     * 2. Notification cho CUSTOMER.
     */
    if (ready.customerNotification && ready.customerId) {
      try {
        await this.realtime.emitNotification(
          ready.customerId,
          ready.customerNotification,
        );
      } catch (error: unknown) {
        this.logger.warn(
          `Customer notification ${event.eventId}: ${this.errorMessage(error)}`,
        );
      }
    }
    /*
     * 3. Notification cho ADMIN/STAFF.
     */
    for (const { userId, notification } of ready.operationalMessages) {
      try {
        await this.realtime.emitNotification(userId, notification);
      } catch (error: unknown) {
        this.logger.warn(
          `Operational notification ${event.eventId}/${userId}: ` +
            this.errorMessage(error),
        );
      }
    }
  }
  /* =========================================
     DOMAIN REALTIME EVENTS
     ========================================= */
  private async emitRealtime(
    type: string,
    userId: string | null,
    payload: EventPayload,
  ): Promise<void> {
    switch (type) {
      case 'service.requested':
        return;
      case 'booking.confirmed':
        await this.realtime.emitBookingConfirmed(userId, payload);
        break;
      case 'booking.cancelled':
        await this.realtime.emitBookingCancelled(userId, payload);
        break;
      case 'booking.checked_in':
        await this.realtime.emitBookingCheckedIn(userId, payload);
        break;
      case 'booking.checked_out':
        await this.realtime.emitBookingCheckedOut(userId, payload);
        break;
      case 'booking.room_transferred':
        await this.realtime.emitBookingRoomTransferred(userId, payload);
        break;
      case 'payment.success':
        await this.realtime.emitPaymentSuccess(userId, payload);
        break;
    }
  }
  /* =========================================
     RETRY / FAILURE
     ========================================= */
  private async reschedule(event: ClaimedEvent, error: unknown): Promise<void> {
    const failed = event.attempts >= this.maxAttempts;
    const backoffSeconds = Math.min(5 * 3 ** (event.attempts - 1), 300);
    const availableAt = new Date(Date.now() + backoffSeconds * 1000);
    try {
      const updated = await this.prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          status: OutboxStatus.PENDING,
          attempts: event.attempts,
        },
        data: {
          status: failed ? OutboxStatus.FAILED : OutboxStatus.PENDING,
          availableAt,
          lastError: this.errorMessage(error),
        },
      });
      if (updated.count === 1) {
        this.logger.warn(
          `Outbox ${event.eventId}: ${
            failed ? 'FAILED' : `retry in ${backoffSeconds}s`
          }; ${this.errorMessage(error)}`,
        );
      }
    } catch (retryError: unknown) {
      this.logger.error(`Reschedule ${event.eventId}: ${this.errorMessage(retryError)}`);
    }
  }
  /* =========================================
     PARSE PAYLOAD
     ========================================= */
  private parsePayload(payload: unknown): EventPayload {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Outbox payload must be an object');
    }
    return payload as EventPayload;
  }
  /* =========================================
     ERROR MESSAGE
     ========================================= */
  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }
}