import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  parseRoomTransfer,
  ROOM_TRANSFER_ACTION,
} from '../bookings/booking-room-history.js';
import {
  PartnerStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';

type Client = Prisma.TransactionClient;
export type EventPayload = Record<string, unknown>;

export function activeAssignmentWhere(userId: string): Prisma.HotelStaffWhereInput {
  return {
    userId,
    isActive: true,
    user: { is: { role: UserRole.STAFF, status: UserStatus.ACTIVE } },
    hotel: {
      is: {
        partner: {
          is: {
            status: PartnerStatus.APPROVED,
            members: { some: { userId, isActive: true } },
          },
        },
      },
    },
  };
}

export async function operationalRecipientIds(
  client: Client,
  hotelId: string,
): Promise<string[]> {
  const admins = await client.user.findMany({
    where: { role: UserRole.ADMIN, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  const hotel = await client.hotel.findUnique({
    where: { id: hotelId },
    select: {
      partnerId: true,
      partner: { select: { status: true } },
    },
  });
  const staff =
    hotel?.partnerId && hotel.partner?.status === PartnerStatus.APPROVED
      ? await client.hotelStaff.findMany({
          where: {
            hotelId,
            isActive: true,
            user: {
              is: {
                role: UserRole.STAFF,
                status: UserStatus.ACTIVE,
                partnerMemberships: {
                  some: { partnerId: hotel.partnerId, isActive: true },
                },
              },
            },
          },
          select: { userId: true },
        })
      : [];
  return [
    ...new Set([...admins.map((user) => user.id), ...staff.map((item) => item.userId)]),
  ];
}

export async function canReceiveOperation(
  client: Client,
  userId: string,
  hotelId: string,
): Promise<boolean> {
  const user = await client.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true },
  });
  if (!user || user.status !== UserStatus.ACTIVE) return false;
  if (user.role === UserRole.ADMIN) return true;
  if (user.role !== UserRole.STAFF) return false;
  return !!(await client.hotelStaff.findFirst({
    where: { ...activeAssignmentWhere(userId), hotelId },
    select: { id: true },
  }));
}

export async function notificationScope(
  client: Client,
  userId: string,
): Promise<Prisma.NotificationWhereInput> {
  const user = await client.user.findUnique({
    where: { id: userId },
    select: { role: true, status: true },
  });
  if (!user || user.status !== UserStatus.ACTIVE) {
    throw new UnauthorizedException('Tài khoản không còn hoạt động');
  }
  if (user.role === UserRole.ADMIN) return { userId };
  // Thiếu channel ở thông báo cá nhân cũ vẫn được đọc.
  // AnyNull dùng để kiểm tra null của JSON path.
  const personal: Prisma.NotificationWhereInput[] = [
    { data: { equals: Prisma.DbNull } },
    { data: { path: ['channel'], equals: Prisma.AnyNull } },
    { NOT: { data: { path: ['channel'], equals: 'OPERATIONS' } } },
  ];
  if (user.role === UserRole.STAFF) {
    const assignments = await client.hotelStaff.findMany({
      where: activeAssignmentWhere(userId),
      select: { hotelId: true },
    });
    const ids = [...new Set(assignments.map((item) => item.hotelId))];
    for (const hotelId of ids) {
      personal.push({
        AND: [
          { data: { path: ['channel'], equals: 'OPERATIONS' } },
          { data: { path: ['hotelId'], equals: hotelId } },
        ],
      });
    }
  }
  return {
    userId,
    OR: personal,
    // Hide historical operational notices mistakenly sent to customers.
    ...(user.role === UserRole.CUSTOMER
      ? { NOT: { title: 'Có yêu cầu dịch vụ mới' } }
      : {}),
  };
}

// ID ổn định theo người nhận + kênh + nghiệp vụ + tài nguyên.
// Dùng định dạng UUID version 4 để tương thích API nhận UUID v4.
// ID là khóa DB, không phải token bảo mật; không đổi schema.
export function notificationId(
  userId: string,
  channel: string,
  kind: string,
  resourceId: string,
): string {
  const bytes = createHash('sha256')
    .update(
      JSON.stringify(['smart-hotel-notification-v1', userId, channel, kind, resourceId]),
    )
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return (
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-` +
    `${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  );
}

export async function canonicalEventPayload(
  client: Client,
  input: EventPayload,
): Promise<
  EventPayload & {
    bookingId: string;
    hotelId: string;
    userId: string | null;
  }
> {
  let bookingId = typeof input.bookingId === 'string' ? input.bookingId : null;
  let paymentContext: EventPayload = {};
  if (typeof input.paymentId === 'string') {
    const payment = await client.payment.findUnique({
      where: { id: input.paymentId },
      select: { bookingId: true, purpose: true },
    });
    if (!payment || (bookingId && bookingId !== payment.bookingId)) {
      throw new Error('Payment không thuộc booking của event');
    }
    bookingId = payment.bookingId;
    paymentContext = { purpose: payment.purpose };
  }
  if (!bookingId) throw new Error('Event thiếu booking/payment hợp lệ');
  const booking = await client.booking.findUnique({
    where: { id: bookingId },
    select: {
      id: true,
      hotelId: true,
      userId: true,
      code: true,
      details: { select: { roomId: true } },
    },
  });
  if (!booking) throw new Error('Không tìm thấy booking của event');
  let transferContext: EventPayload = {};
  if (input.transferId !== undefined) {
    if (typeof input.transferId !== 'string' || !/^\d{1,20}$/.test(input.transferId))
      throw new Error('Event có transferId không hợp lệ');
    const audit = await client.auditLog.findFirst({
      where: {
        id: BigInt(input.transferId),
        entityType: 'Booking',
        entityId: booking.id,
        action: ROOM_TRANSFER_ACTION,
      },
      select: { id: true, entityId: true, afterData: true },
    });
    if (!audit) throw new Error('Chuyển phòng không thuộc booking của event');
    const transfer = parseRoomTransfer(audit);
    if (transfer.hotelId !== booking.hotelId)
      throw new Error('Khách sạn trong lịch sử chuyển phòng không khớp booking');
    transferContext = {
      transferId: transfer.id,
      fromRoomNumber: transfer.fromNumber,
      toRoomNumber: transfer.toNumber,
      transferredAt: transfer.transferredAt,
    };
  }
  let changeContext: EventPayload = {};
  if (input.changeRequestId !== undefined) {
    if (typeof input.changeRequestId !== 'string')
      throw new Error('Event thiếu mã yêu cầu đổi lịch hợp lệ');
    const request = await client.bookingChangeRequest.findFirst({
      where: {
        id: input.changeRequestId,
        bookingId: booking.id,
        hotelId: booking.hotelId,
      },
      select: {
        id: true,
        checkIn: true,
        checkOut: true,
        reason: true,
        decisionReason: true,
        status: true,
        expiresAt: true,
      },
    });
    if (!request) throw new Error('Yêu cầu đổi lịch không thuộc booking của event');
    changeContext = {
      changeRequestId: request.id,
      changeStatus: request.status,
      changeExpiresAt: request.expiresAt.toISOString(),
      changeCheckIn: request.checkIn.toISOString().slice(0, 10),
      changeCheckOut: request.checkOut.toISOString().slice(0, 10),
      changeReason: request.reason,
      changeDecisionReason: request.decisionReason ?? '',
    };
  }
  let supportContext: EventPayload = {};
  if (input.supportConversationId !== undefined || input.supportMessageId !== undefined) {
    if (
      typeof input.supportConversationId !== 'string' ||
      typeof input.supportMessageId !== 'string'
    )
      throw new Error('Event hỗ trợ thiếu mã hội thoại/tin nhắn');
    const conversation = await client.chatConversation.findFirst({
      where: {
        id: input.supportConversationId,
        bookingId: booking.id,
        hotelId: booking.hotelId,
        userId: booking.userId ?? '',
        supportState: { not: null },
      },
      select: { id: true, userId: true, subject: true },
    });
    const message = conversation
      ? await client.chatMessage.findFirst({
          where: {
            id: input.supportMessageId,
            conversationId: conversation.id,
            sequence: { not: null },
            sender: { in: ['USER', 'STAFF'] },
          },
          select: {
            id: true,
            sender: true,
            staffUserId: true,
            content: true,
            metadata: true,
          },
        })
      : null;
    if (!conversation || !message)
      throw new Error('Hội thoại/tin nhắn không thuộc booking của event');
    const metadata =
      message.metadata &&
      typeof message.metadata === 'object' &&
      !Array.isArray(message.metadata)
        ? message.metadata
        : {};
    supportContext = {
      supportConversationId: conversation.id,
      supportMessageId: message.id,
      supportSubject: conversation.subject ?? '',
      supportSender: message.sender,
      supportActorId:
        message.sender === 'STAFF' ? message.staffUserId : conversation.userId,
      supportExcerpt: Array.from(message.content).slice(0, 160).join(''),
      supportState: typeof metadata.toState === 'string' ? metadata.toState : '',
    };
  }
  let experienceContext: EventPayload = {};
  if (input.cancellationId !== undefined || input.serviceRequestId !== undefined) {
    const cancellation =
      typeof input.cancellationId === 'string'
        ? await client.bookingCancellation.findFirst({
            where: { id: input.cancellationId, bookingId: booking.id },
          })
        : null;
    const service =
      typeof input.serviceRequestId === 'string'
        ? await client.bookingServiceRequest.findFirst({
            where: { id: input.serviceRequestId, bookingId: booking.id },
          })
        : null;
    if (!cancellation && !service)
      throw new Error('Yêu cầu không thuộc booking của sự kiện');
    const entityId = cancellation?.id ?? service!.id;
    const entityType = cancellation ? 'BookingCancellation' : 'BookingServiceRequest';
    let auditId = '';
    let serviceEventState: string | undefined;
    let serviceActorId: string | null | undefined;
    let experienceActorId: string | null | undefined;
    if (input.changeEventId !== undefined) {
      if (
        typeof input.changeEventId !== 'string' ||
        !/^\d{1,20}$/.test(input.changeEventId)
      )
        throw new Error('Thiếu mốc lịch sử yêu cầu');
      const audit = await client.auditLog.findFirst({
        where: { id: BigInt(input.changeEventId), entityId, entityType },
        select: { id: true, afterData: true, actorId: true },
      });
      if (!audit) throw new Error('Lịch sử thay đổi không khớp yêu cầu');
      auditId = String(audit.id);
      experienceActorId = audit.actorId;
      if (service) {
        serviceActorId = audit.actorId;
        const snapshot = audit.afterData;
        if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot) && typeof snapshot.state === 'string') {
          serviceEventState = snapshot.state;
        }
      }
    }
    experienceContext = {
      ...(cancellation
        ? { cancellationId: cancellation.id, cancellationState: cancellation.state }
        : {}),
      ...(service
        ? {
            serviceRequestId: service.id,
            serviceState: serviceEventState ?? service.state,
            ...(serviceActorId !== undefined ? { serviceActorId } : {}),
            serviceName: service.productName,
          }
        : {}),
      ...(auditId ? { changeEventId: auditId } : {}),
      ...(experienceActorId !== undefined ? { experienceActorId } : {}),
    };
  }
  return {
    ...input,
    ...paymentContext,
    ...transferContext,
    ...changeContext,
    ...supportContext,
    ...experienceContext,
    bookingId: booking.id,
    bookingCode: booking.code,
    hotelId: booking.hotelId,
    userId: booking.userId,
    roomIds: booking.details.map((item) => item.roomId),
  };
}