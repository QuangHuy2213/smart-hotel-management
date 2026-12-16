import { bookingGuestSelect, bookingGuestData } from './booking-guest-data.js';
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
  ConversationStatus,
  MessageSender,
  PartnerStatus,
  Prisma,
  SupportPriority,
  SupportState,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { writeBookingTransaction } from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ChangeSupportStateDto,
  CreateBookingSupportDto,
  QueryBookingSupportDto,
  ReplyBookingSupportDto,
} from './booking-support.controller.js';

type Client = Prisma.TransactionClient;
const select = {
  id: true,
  bookingId: true,
  userId: true,
  hotelId: true,
  subject: true,
  supportCategory: true,
  supportPriority: true,
  supportState: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
  closedAt: true,
  resolvedAt: true,
  booking: {
    select: {
      ...bookingGuestSelect,
      id: true,
      code: true,
      status: true,
      hotel: { select: { name: true } }
    },
  },
} satisfies Prisma.ChatConversationSelect;
type Thread = Prisma.ChatConversationGetPayload<{ select: typeof select }>;
function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
function object(value: Prisma.JsonValue | null): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
function text(value: string, minimum: number, maximum: number) {
  if (
    typeof value !== 'string' ||
    value.trim().length < minimum ||
    value.trim().length > maximum
  )
    throw new BadRequestException(`Nội dung cần từ ${minimum} đến ${maximum} ký tự`);
  return value.trim();
}

@Injectable()
export class BookingSupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
  ) { }

  private async actor(tx: Client, actor: AuthenticatedUser, write = false) {
    const user = await tx.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (
      !user ||
      user.role !== actor.role ||
      user.status !== UserStatus.ACTIVE ||
      (write && user.role === UserRole.ADMIN)
    )
      throw new ForbiddenException('Tài khoản không còn quyền thực hiện thao tác này');
  }

  private async scope(
    tx: Client,
    actor: AuthenticatedUser,
  ): Promise<Prisma.ChatConversationWhereInput> {
    await this.actor(tx, actor);
    const support = { supportState: { not: null } };
    if (actor.role === UserRole.CUSTOMER) return { ...support, userId: actor.id };
    const ids = await this.access.getReadableHotelIds(actor, tx);
    return { ...support, ...(ids === null ? {} : { hotelId: { in: ids } }) };
  }

  private async thread(tx: Client, actor: AuthenticatedUser, id: string, lock = false) {
    const where = { ...(await this.scope(tx, actor)), id };
    const visible = await tx.chatConversation.findFirst({ where, select });
    if (!visible) throw new NotFoundException('Không tìm thấy yêu cầu hỗ trợ');
    if (!lock) return visible;
    await tx.$queryRaw`SELECT id FROM chat_conversations WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.chatConversation.findFirst({ where, select });
    if (!row) throw new NotFoundException('Không tìm thấy yêu cầu hỗ trợ');
    return row;
  }

  private view(row: Thread) {
    return {
      id: row.id,
      bookingId: row.bookingId,
      bookingCode: row.booking!.code,
      guestName: bookingGuestData(row.booking!).guestName,
      bookingStatus: row.booking!.status,
      hotelId: row.hotelId,
      hotelName: row.booking!.hotel.name,
      subject: row.subject,
      category: row.supportCategory,
      priority: row.supportPriority,
      state: row.supportState,
      revision: row.revision,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      closedAt: row.closedAt,
      resolvedAt: row.resolvedAt,
    };
  }

  async list(actor: AuthenticatedUser, query: QueryBookingSupportDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const base: Prisma.ChatConversationWhereInput = {
          ...(await this.scope(tx, actor)),
          ...(query.bookingId ? { bookingId: query.bookingId } : {}),
          ...(query.category ? { supportCategory: query.category } : {}),
          ...(query.priority ? { supportPriority: query.priority } : {}),
          ...(query.search
            ? {
              OR: [
                { subject: { contains: query.search, mode: 'insensitive' } },
                {
                  booking: {
                    is: { code: { contains: query.search, mode: 'insensitive' } },
                  },
                },
                {
                  booking: {
                    is: { details: { some: { guestName: { contains: query.search, mode: 'insensitive' } } } },
                  },
                },
              ],
            }
            : {}),
        };
        const where: Prisma.ChatConversationWhereInput = { ...base, ...(query.state
          ? { supportState: query.state }
          : query.view === 'ACTIVE'
            ? { supportState: { in: [SupportState.OPEN, SupportState.IN_PROGRESS, SupportState.RESOLVED] } }
            : query.view === 'HISTORY' ? { supportState: SupportState.CLOSED } : {}) };
        const total = await tx.chatConversation.count({ where });
        const rows = await tx.chatConversation.findMany({
          where,
          select,
          orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
          take: query.limit,
          skip: (query.page - 1) * query.limit,
        });
        const groups = await tx.chatConversation.groupBy({
          by: ['supportState'],
          where: base,
          _count: { _all: true },
        });
        const summary = { OPEN: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0 };
        for (const group of groups)
          if (group.supportState) summary[group.supportState] = group._count._all;
        return {
          data: rows.map((row) => this.view(row)),
          summary,
          meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }

  async detail(actor: AuthenticatedUser, id: string, afterSequence: number) {
    return this.prisma.$transaction(
      async (tx) => {
        const row = await this.thread(tx, actor, id);
        const messages = await tx.chatMessage.findMany({
          where: { conversationId: id, sequence: { gt: afterSequence } },
          orderBy: { sequence: 'asc' },
          take: 51,
          select: {
            id: true,
            sequence: true,
            sender: true,
            content: true,
            metadata: true,
            createdAt: true,
            staffUser: { select: { fullName: true } },
          },
        });
        const data = messages.slice(0, 50).map((message) => {
          const meta = object(message.metadata);
          return {
            id: message.id,
            sequence: message.sequence,
            sender: message.sender,
            senderName:
              message.sender === MessageSender.STAFF
                ? (message.staffUser?.fullName ?? 'Khách sạn')
                : bookingGuestData(row.booking!).guestName,
            content: message.content,
            createdAt: message.createdAt,
            kind: meta.kind === 'STATUS' ? 'STATUS' : 'REPLY',
            fromState: typeof meta.fromState === 'string' ? meta.fromState : null,
            toState: typeof meta.toState === 'string' ? meta.toState : null,
          };
        });
        return {
          conversation: this.view(row),
          messages: data,
          hasMore: messages.length > 50,
          nextSequence: data[data.length - 1]?.sequence ?? afterSequence,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }

  async create(actor: AuthenticatedUser, input: CreateBookingSupportDto) {
    const subject = text(input.subject, 5, 180),
      content = text(input.content, 10, 4000);
    const requestHash = hash({
      actorId: actor.id,
      bookingId: input.bookingId,
      subject,
      content,
      category: input.category,
      priority: input.priority,
    });
    const firstMessageId = randomUUID();
    try {
      return await writeBookingTransaction(this.prisma, async (tx) => {
        await this.actor(tx, actor, true);
        if (actor.role !== UserRole.CUSTOMER)
          throw new ForbiddenException(
            'Chỉ khách hàng tạo yêu cầu theo booking của mình',
          );
        const prior = await tx.chatConversation.findUnique({
          where: { id: input.requestId },
          select: { id: true, userId: true, context: true },
        });
        if (prior) {
          if (
            prior.userId === actor.id &&
            object(prior.context).supportCreateHash === requestHash
          )
            return { id: prior.id, message: 'Yêu cầu đã được tiếp nhận trước đó' };
          throw new ConflictException('Mã yêu cầu đã được dùng với nội dung khác');
        }
        const booking = await tx.booking.findFirst({
          where: { id: input.bookingId, userId: actor.id },
          select: {
            id: true,
            hotelId: true,
            hotel: { select: { partnerId: true, partner: { select: { status: true } } } },
          },
        });
        if (!booking) throw new NotFoundException('Không tìm thấy booking của bạn');
        if (
          !booking.hotel.partnerId ||
          booking.hotel.partner?.status !== PartnerStatus.APPROVED
        )
          throw new ConflictException(
            'Khách sạn hiện chưa mở kênh hỗ trợ trực tuyến; vui lòng liên hệ trực tiếp',
          );
        await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${booking.id}::uuid FOR UPDATE`;
        const active = await tx.chatConversation.count({
          where: {
            bookingId: booking.id,
            supportState: { in: [SupportState.OPEN, SupportState.IN_PROGRESS] },
          },
        });
        if (active >= 3)
          throw new ConflictException(
            'Booking đã có 3 yêu cầu đang xử lý. Hãy trao đổi trong yêu cầu hiện có',
          );
        const row = await tx.chatConversation.create({
          data: {
            id: input.requestId,
            bookingId: booking.id,
            userId: actor.id,
            hotelId: booking.hotelId,
            subject,
            supportCategory: input.category,
            supportPriority: input.priority,
            supportState: SupportState.OPEN,
            revision: 1,
            context: { supportCreateHash: requestHash },
            messages: {
              create: {
                id: firstMessageId,
                sender: MessageSender.USER,
                content,
                sequence: 1,
                metadata: { kind: 'REPLY', requestHash },
              },
            },
          },
          select,
        });
        await this.record(tx, actor, row, firstMessageId, 'OPENED');
        return { id: row.id, message: 'Đã gửi yêu cầu hỗ trợ đến khách sạn' };
      });
    } catch (error: unknown) {
      if ((error as { code?: string } | null)?.code !== 'P2002') throw error;
      const prior = await this.prisma.chatConversation.findFirst({
        where: {
          id: input.requestId,
          userId: actor.id,
          user: { is: { role: UserRole.CUSTOMER, status: UserStatus.ACTIVE } },
        },
        select: { id: true, context: true },
      });
      if (prior && object(prior.context).supportCreateHash === requestHash)
        return { id: prior.id, message: 'Yêu cầu đã được tiếp nhận trước đó' };
      throw new ConflictException(
        'Đã có yêu cầu cùng loại đang xử lý cho booking này. Hãy mở yêu cầu hiện có',
      );
    }
  }

  private async duplicate(tx: Client, id: string, threadId: string, requestHash: string) {
    const prior = await tx.chatMessage.findUnique({
      where: { id },
      select: { conversationId: true, metadata: true },
    });
    if (!prior) return false;
    if (
      prior.conversationId !== threadId ||
      object(prior.metadata).requestHash !== requestHash
    )
      throw new ConflictException('Mã thao tác đã được dùng với nội dung khác');
    return true;
  }

  private async assertOpenCapacity(tx: Client, row: Thread, next: SupportState) {
    if (
      row.supportState === SupportState.OPEN ||
      row.supportState === SupportState.IN_PROGRESS ||
      (next !== SupportState.OPEN && next !== SupportState.IN_PROGRESS)
    )
      return;
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${row.bookingId}::uuid FOR UPDATE`;
    const count = await tx.chatConversation.count({
      where: {
        bookingId: row.bookingId,
        id: { not: row.id },
        supportState: { in: [SupportState.OPEN, SupportState.IN_PROGRESS] },
      },
    });
    if (count >= 3) throw new ConflictException('Booking đã có 3 yêu cầu đang xử lý');
  }

  async reply(actor: AuthenticatedUser, id: string, input: ReplyBookingSupportDto) {
    const content = text(input.content, 1, 4000);
    const requestHash = hash({ actorId: actor.id, threadId: id, content });
    try {
      return await writeBookingTransaction(this.prisma, async (tx) => {
        await this.actor(tx, actor, true);
        const row = await this.thread(tx, actor, id, true);
        if (await this.duplicate(tx, input.messageId, id, requestHash))
          return { message: 'Tin nhắn đã được gửi trước đó' };
        if (row.supportState === SupportState.CLOSED)
          throw new ConflictException(
            'Yêu cầu đã đóng. Hãy mở lại trước khi gửi tin nhắn',
          );
        if (actor.role === UserRole.STAFF)
          await this.access.assertCanOperateHotel(actor, row.hotelId!, tx);
        // Khách phản hồi sau khi đã xử lý thì đưa trở lại hàng chờ, không tự đóng.
        const next =
          actor.role === UserRole.CUSTOMER && row.supportState === SupportState.RESOLVED
            ? SupportState.OPEN
            : actor.role === UserRole.STAFF && row.supportState === SupportState.OPEN
              ? SupportState.IN_PROGRESS
              : row.supportState!;
        if (next === SupportState.OPEN && row.supportState === SupportState.RESOLVED)
          this.assertCustomerReopen(row);
        await this.assertOpenCapacity(tx, row, next);
        const changed = await tx.chatConversation.update({
          where: { id },
          data: {
            revision: { increment: 1 },
            supportState: next,
            resolvedAt: next === SupportState.RESOLVED ? row.resolvedAt : null,
          },
          select,
        });
        await tx.chatMessage.create({
          data: {
            id: input.messageId,
            conversationId: id,
            content,
            sequence: changed.revision,
            sender:
              actor.role === UserRole.STAFF ? MessageSender.STAFF : MessageSender.USER,
            staffUserId: actor.role === UserRole.STAFF ? actor.id : null,
            metadata: {
              kind: 'REPLY',
              requestHash,
              fromState: row.supportState,
              toState: next,
            },
          },
        });
        if (actor.role === UserRole.STAFF)
          await this.access.assertCanOperateHotel(actor, row.hotelId!, tx);
        await this.record(tx, actor, changed, input.messageId, 'MESSAGE');
        return { message: 'Đã gửi phản hồi' };
      });
    } catch (error: unknown) {
      if ((error as { code?: string } | null)?.code === 'P2002')
        throw new ConflictException(
          'Đã có yêu cầu cùng loại đang mở hoặc mã tin nhắn bị trùng. Vui lòng tải lại',
        );
      throw error;
    }
  }

  private assertCustomerReopen(row: Thread) {
    const since = row.closedAt ?? row.resolvedAt ?? row.updatedAt;
    if (Date.now() - since.getTime() > 7 * 86400000)
      throw new ConflictException(
        'Yêu cầu đã kết thúc quá 7 ngày. Vui lòng tạo yêu cầu mới',
      );
  }

  async changeState(actor: AuthenticatedUser, id: string, input: ChangeSupportStateDto) {
    const reason = text(input.reason, 5, 1000);
    const requestHash = hash({
      actorId: actor.id,
      threadId: id,
      state: input.state,
      priority: input.priority ?? null,
      reason,
    });
    try {
      return await writeBookingTransaction(this.prisma, async (tx) => {
        await this.actor(tx, actor, true);
        const row = await this.thread(tx, actor, id, true);
        if (await this.duplicate(tx, input.actionId, id, requestHash))
          return { message: 'Thao tác đã được ghi nhận trước đó' };
        if (row.revision !== input.expectedRevision)
          throw new ConflictException(
            'Yêu cầu vừa có cập nhật. Hãy tải lại trước khi đổi trạng thái',
          );
        const current = row.supportState!,
          next = input.state;
        if (actor.role === UserRole.CUSTOMER) {
          if (input.priority !== undefined)
            throw new ForbiddenException('Khách chỉ chọn mức ưu tiên khi tạo yêu cầu');
          if (
            !(
              (next === SupportState.CLOSED && current !== SupportState.CLOSED) ||
              (next === SupportState.OPEN &&
                (current === SupportState.RESOLVED || current === SupportState.CLOSED))
            )
          )
            throw new ForbiddenException(
              'Khách chỉ được đóng hoặc mở lại yêu cầu của mình',
            );
          if (next === SupportState.OPEN) this.assertCustomerReopen(row);
        } else {
          await this.access.assertCanOperateHotel(actor, row.hotelId!, tx);
          const transitions: Record<SupportState, SupportState[]> = {
            OPEN: [SupportState.IN_PROGRESS, SupportState.RESOLVED],
            IN_PROGRESS: [SupportState.RESOLVED],
            RESOLVED: [SupportState.IN_PROGRESS, SupportState.CLOSED],
            CLOSED: [SupportState.IN_PROGRESS],
          };
          const priorityOnly =
            next === current &&
            input.priority !== undefined &&
            input.priority !== row.supportPriority;
          if (!transitions[current].includes(next) && !priorityOnly)
            throw new ConflictException(
              'Chuyển trạng thái này không phù hợp với yêu cầu hiện tại',
            );
        }
        await this.assertOpenCapacity(tx, row, next);
        const changed = await tx.chatConversation.update({
          where: { id },
          data: {
            supportState: next,
            supportPriority: input.priority ?? row.supportPriority,
            status:
              next === SupportState.CLOSED
                ? ConversationStatus.CLOSED
                : ConversationStatus.ACTIVE,
            closedAt: next === SupportState.CLOSED ? (row.closedAt ?? new Date()) : null,
            resolvedAt:
              next === SupportState.RESOLVED
                ? current === SupportState.RESOLVED
                  ? row.resolvedAt
                  : new Date()
                : next === SupportState.CLOSED
                  ? row.resolvedAt
                  : null,
            revision: { increment: 1 },
          },
          select,
        });
        await tx.chatMessage.create({
          data: {
            id: input.actionId,
            conversationId: id,
            sequence: changed.revision,
            sender:
              actor.role === UserRole.STAFF ? MessageSender.STAFF : MessageSender.USER,
            staffUserId: actor.role === UserRole.STAFF ? actor.id : null,
            content: reason,
            metadata: {
              kind: 'STATUS',
              requestHash,
              fromState: current,
              toState: next,
              priority: changed.supportPriority,
            },
          },
        });
        if (actor.role === UserRole.STAFF)
          await this.access.assertCanOperateHotel(actor, row.hotelId!, tx);
        await this.record(tx, actor, changed, input.actionId, 'STATE_CHANGED');
        return { message: 'Đã cập nhật yêu cầu hỗ trợ' };
      });
    } catch (error: unknown) {
      if ((error as { code?: string } | null)?.code === 'P2002')
        throw new ConflictException(
          'Đã có yêu cầu cùng loại đang mở. Hãy trao đổi trong yêu cầu đó',
        );
      throw error;
    }
  }

  private async record(
    tx: Client,
    actor: AuthenticatedUser,
    row: Thread,
    messageId: string,
    kind: string,
  ) {
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `BOOKING_SUPPORT_${kind}`,
        entityType: 'ChatConversation',
        entityId: row.id,
        afterData: {
          bookingId: row.bookingId,
          hotelId: row.hotelId,
          state: row.supportState,
          priority: row.supportPriority,
          revision: row.revision,
          messageId,
        },
      },
    });
    await tx.outboxEvent.create({
      data: {
        eventId: randomUUID(),
        aggregateType: 'Booking',
        aggregateId: row.bookingId!,
        eventType: `support.${kind.toLowerCase()}`,
        payload: {
          bookingId: row.bookingId,
          supportConversationId: row.id,
          supportMessageId: messageId,
        },
      },
    });
  }
}