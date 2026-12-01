import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { writeBookingTransaction } from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SecurityService } from '../auth/security.service.js';
import {
  assertBusinessActor,
  businessAudit,
  businessDateRange,
} from './business-access.js';

function sanitized(value: unknown, depth = 0): Prisma.InputJsonValue {
  if (depth > 5) return '[Rút gọn]';
  if (value === null) return '[Trống]';
  if (typeof value === 'string')
    return value.length > 1200 ? `${value.slice(0, 1200)}…` : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) return value.slice(0, 20).map((x) => sanitized(x, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 50)
        .map(([key, item]) => [
          key,
          /(password|token|secret|signature|cookie|providerresponse|guestprofiles|bank|accountnumber)/i.test(
            key,
          )
            ? '[Đã ẩn]'
            : sanitized(item, depth + 1),
        ]),
    );
  return String(value ?? '');
}
@Injectable()
export class ManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
    private readonly hotelAccess: HotelAccessService,
    private readonly security: SecurityService,
  ) {}
  async users(
    actor: AuthenticatedUser,
    query: { page: number; search?: string; role?: UserRole; status?: UserStatus },
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await assertBusinessActor(tx, actor, [UserRole.ADMIN]);
        const where: Prisma.UserWhereInput = {
          ...(query.role ? { role: query.role } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.search?.trim()
            ? {
                OR: [
                  { email: { contains: query.search.trim(), mode: 'insensitive' } },
                  { fullName: { contains: query.search.trim(), mode: 'insensitive' } },
                  { phone: { contains: query.search.trim() } },
                ],
              }
            : {}),
        };
        const data = await tx.user.findMany({
          where,
          select: {
            id: true,
            email: true,
            fullName: true,
            phone: true,
            role: true,
            status: true,
            emailVerifiedAt: true,
            createdAt: true,
            lastLoginAt: true,
            _count: { select: { bookings: true, partnerMemberships: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 15,
          skip: (query.page - 1) * 15,
        });
        const total = await tx.user.count({ where });
        return {
          data,
          meta: { page: query.page, limit: 15, total, totalPages: Math.ceil(total / 15) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }
  async userStatus(
    actor: AuthenticatedUser,
    id: string,
    status: UserStatus,
    reason: string,
  ) {
    if (id === actor.id)
      throw new BadRequestException('Không đổi trạng thái tài khoản đang thao tác');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('smart-hotel-account-status'))`;
      await assertBusinessActor(tx, actor, [UserRole.ADMIN]);
      const user = await tx.user.findUnique({ where: { id } });
      if (!user) throw new NotFoundException('Không tìm thấy tài khoản');
      if (user.status === status) return { message: 'Tài khoản đã ở trạng thái này' };
      if (
        user.role === UserRole.ADMIN &&
        user.status === UserStatus.ACTIVE &&
        status !== UserStatus.ACTIVE &&
        (await tx.user.count({
          where: { role: UserRole.ADMIN, status: UserStatus.ACTIVE },
        })) <= 1
      )
        throw new ConflictException('Cần giữ ít nhất một ADMIN đang hoạt động');
      await tx.user.update({
        where: { id },
        data: { status, tokenVersion: { increment: 1 } },
      });
      await tx.accountAction.updateMany({
        where: {
          userId: id,
          usedAt: null,
          purpose: { in: ['RESET_PASSWORD', 'VERIFY_EMAIL'] },
        },
        data: { usedAt: new Date(), tokenCiphertext: null, deliveryState: 'CANCELLED' },
      });
      await businessAudit(
        tx,
        actor.id,
        'USER_STATUS_CHANGED',
        'User',
        id,
        null,
        { status: user.status },
        { status, reason: reason.trim(), sessionsRevoked: true },
      );
      return { message: 'Đã cập nhật trạng thái và thu hồi các phiên cũ' };
    });
  }
  async team(actor: AuthenticatedUser, hotelId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const hotel = await this.access.hotel(actor, hotelId, tx);
        const assignments = await tx.hotelStaff.findMany({
          where: { hotelId },
          orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }],
          select: {
            id: true,
            userId: true,
            position: true,
            isActive: true,
            createdAt: true,
            user: {
              select: { id: true, email: true, fullName: true, status: true, role: true },
            },
          },
        });
        const invitations = hotel.partnerId
          ? await tx.teamInvitation.findMany({
              where: { partnerId: hotel.partnerId, hotelIds: { has: hotelId } },
              orderBy: { createdAt: 'desc' },
              take: 50,
            })
          : [];
        const memberships = hotel.partnerId
          ? await tx.partnerMember.findMany({
              where: {
                partnerId: hotel.partnerId,
                userId: { in: assignments.map((x) => x.userId) },
              },
              select: { userId: true, isActive: true },
            })
          : [];
        return {
          hotel,
          data: assignments.map((x) => ({
            ...x,
            membershipActive:
              memberships.find((m) => m.userId === x.userId)?.isActive ?? false,
          })),
          invitations: invitations.map(({ invitedById: _id, ...x }) => ({
            ...x,
            state:
              x.state === 'PENDING' && x.expiresAt <= new Date() ? 'EXPIRED' : x.state,
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }
  async invite(
    actor: AuthenticatedUser,
    input: { hotelId: string; email: string; position: string },
  ) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.hotelAccess.assertCanOperateHotel(actor, input.hotelId, tx);
      const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: input.hotelId } });
      if (!hotel.partnerId) throw new ConflictException('Khách sạn chưa thuộc Partner');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${hotel.partnerId}))`;
      const email = input.email.trim().toLowerCase();
      const recipient = await tx.user.findUnique({ where: { email } });
      if (
        !recipient ||
        recipient.status !== UserStatus.ACTIVE ||
        recipient.role === UserRole.ADMIN
      )
        throw new BadRequestException(
          'Nhập email tài khoản CUSTOMER/STAFF đã đăng ký và đang hoạt động',
        );
      if (recipient.id === actor.id)
        throw new BadRequestException('Bạn đã có quyền tại khách sạn này');
      const assignment = await tx.hotelStaff.findUnique({
        where: { hotelId_userId: { hotelId: hotel.id, userId: recipient.id } },
      });
      const member = await tx.partnerMember.findUnique({
        where: { partnerId_userId: { partnerId: hotel.partnerId, userId: recipient.id } },
      });
      if (assignment?.isActive && member?.isActive)
        throw new ConflictException('Người này đã có phân công đang hoạt động');
      const pending = await tx.teamInvitation.findFirst({
        where: {
          partnerId: hotel.partnerId,
          recipientId: recipient.id,
          state: 'PENDING',
          hotelIds: { has: hotel.id },
          expiresAt: { gt: new Date() },
        },
      });
      if (pending) return { message: 'Lời mời cho khách sạn này đang chờ phản hồi' };
      const count = await tx.teamInvitation.count({
        where: {
          invitedById: actor.id,
          createdAt: { gte: new Date(Date.now() - 3600000) },
        },
      });
      if (count >= 20) throw new ConflictException('Tối đa 20 lời mời mỗi giờ');
      const invitation = await tx.teamInvitation.create({
        data: {
          partnerId: hotel.partnerId,
          recipientId: recipient.id,
          email,
          invitedById: actor.id,
          hotelIds: [hotel.id],
          position: input.position.trim(),
          expiresAt: new Date(Date.now() + 7 * 86400000),
        },
      });
      await this.security.createAction(tx, recipient, 'TEAM_INVITE', invitation.id);
      await businessAudit(
        tx,
        actor.id,
        'TEAM_INVITED',
        'TeamInvitation',
        invitation.id,
        hotel.id,
        null,
        { recipientId: recipient.id, position: input.position.trim() },
      );
      return {
        message:
          'Đã tạo lời mời và xếp hàng email thông báo. Người nhận cần xác thực email trước khi chấp nhận.',
      };
    });
  }
  async invitations(actor: AuthenticatedUser) {
    return this.prisma.$transaction(
      async (tx) => {
        const user = await assertBusinessActor(tx, actor, [
          UserRole.CUSTOMER,
          UserRole.STAFF,
        ]);
        const rows = await tx.teamInvitation.findMany({
          where: {
            recipientId: user.id,
            email: user.email,
            state: 'PENDING',
            expiresAt: { gt: new Date() },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        });
        const hotels = await tx.hotel.findMany({
          where: { id: { in: rows.flatMap((x) => x.hotelIds) } },
          select: { id: true, name: true, partnerId: true },
        });
        return {
          emailVerified: !!user.emailVerifiedAt,
          data: rows.map((x) => ({
            ...x,
            hotels: hotels
              .filter((h) => x.hotelIds.includes(h.id))
              .map(({ id, name }) => ({ id, name })),
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }
  async decideInvitation(
    actor: AuthenticatedUser,
    id: string,
    action: 'ACCEPT' | 'REJECT' | 'REVOKE',
  ) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const user = await assertBusinessActor(tx, actor, [
        UserRole.CUSTOMER,
        UserRole.STAFF,
      ]);
      const row = await tx.teamInvitation.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Không tìm thấy lời mời');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${row.partnerId}))`;
      await tx.$queryRaw`SELECT id FROM team_invitations WHERE id=${id}::uuid FOR UPDATE`;
      const invitation = await tx.teamInvitation.findUniqueOrThrow({ where: { id } });
      if (action === 'REVOKE')
        for (const hotelId of row.hotelIds)
          await this.hotelAccess.assertCanOperateHotel(actor, hotelId, tx);
      else if (row.recipientId !== user.id || row.email !== user.email)
        throw new NotFoundException('Không tìm thấy lời mời');
      if (invitation.state !== 'PENDING')
        return { message: 'Lời mời đã được xử lý', requiresLogin: false };
      if (action === 'ACCEPT') {
        if (!user.emailVerifiedAt)
          throw new ConflictException('Xác thực email tài khoản trước khi nhận lời mời');
        if (invitation.expiresAt <= new Date())
          throw new ConflictException('Lời mời đã hết hạn');
        const issuer = await tx.user.findUnique({
          where: { id: invitation.invitedById },
          select: { id: true, email: true, fullName: true, role: true },
        });
        if (!issuer) throw new ConflictException('Người mời không còn hiệu lực');
        for (const hotelId of invitation.hotelIds) {
          await this.hotelAccess.assertCanOperateHotel(issuer, hotelId, tx);
          const hotel = await tx.hotel.findUnique({ where: { id: hotelId } });
          if (hotel?.partnerId !== invitation.partnerId)
            throw new ConflictException('Khách sạn đã thay đổi Partner');
        }
        await tx.$queryRaw`SELECT id FROM users WHERE id=${user.id}::uuid FOR UPDATE`;
        await tx.partnerMember.upsert({
          where: { partnerId_userId: { partnerId: row.partnerId, userId: user.id } },
          create: {
            partnerId: row.partnerId,
            userId: user.id,
            role: 'STAFF',
            isActive: true,
          },
          update: { role: 'STAFF', isActive: true },
        });
        for (const hotelId of row.hotelIds)
          await tx.hotelStaff.upsert({
            where: { hotelId_userId: { hotelId, userId: user.id } },
            create: { hotelId, userId: user.id, position: row.position, isActive: true },
            update: { isActive: true, position: row.position },
          });
        if (user.role === UserRole.CUSTOMER)
          await tx.user.update({
            where: { id: user.id },
            data: { role: UserRole.STAFF, tokenVersion: { increment: 1 } },
          });
      }
      const state =
        action === 'ACCEPT' ? 'ACCEPTED' : action === 'REJECT' ? 'REJECTED' : 'REVOKED';
      await tx.teamInvitation.update({
        where: { id },
        data: { state, revision: { increment: 1 }, decidedAt: new Date() },
      });
      for (const hotelId of row.hotelIds)
        await businessAudit(
          tx,
          actor.id,
          `TEAM_INVITATION_${state}`,
          'TeamInvitation',
          id,
          hotelId,
          { state: 'PENDING' },
          { state, recipientId: row.recipientId },
        );
      return {
        message:
          action === 'ACCEPT'
            ? 'Đã nhận lời mời và cấp quyền STAFF cho khách sạn'
            : 'Đã cập nhật lời mời',
        requiresLogin: action === 'ACCEPT' && user.role === UserRole.CUSTOMER,
      };
    });
  }
  async revokeAssignment(
    actor: AuthenticatedUser,
    hotelId: string,
    userId: string,
    reason: string,
  ) {
    if (userId === actor.id)
      throw new BadRequestException(
        'Không thu hồi phân công của chính tài khoản đang thao tác',
      );
    return writeBookingTransaction(this.prisma, async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${hotelId}))`;
      await this.hotelAccess.assertCanOperateHotel(actor, hotelId, tx);
      const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: hotelId } });
      const assignment = await tx.hotelStaff.findUnique({
        where: { hotelId_userId: { hotelId, userId } },
      });
      if (!assignment) throw new NotFoundException('Không tìm thấy phân công');
      if (!assignment.isActive) return { message: 'Phân công đã được thu hồi trước đó' };
      const count = await tx.hotelStaff.count({
        where: {
          hotelId,
          userId: { not: userId },
          isActive: true,
          user: {
            is: {
              role: 'STAFF',
              status: 'ACTIVE',
              partnerMemberships: {
                some: { partnerId: hotel.partnerId!, isActive: true },
              },
            },
          },
        },
      });
      if (count < 1)
        throw new ConflictException('Cần giữ ít nhất một STAFF hợp lệ cho khách sạn');
      await tx.hotelStaff.update({
        where: { id: assignment.id },
        data: { isActive: false },
      });
      await businessAudit(
        tx,
        actor.id,
        'HOTEL_ASSIGNMENT_REVOKED',
        'HotelStaff',
        assignment.id,
        hotelId,
        { isActive: true },
        { isActive: false, userId, reason: reason.trim() },
      );
      return {
        message:
          'Đã thu hồi phân công khách sạn. Các quyền tại khách sạn khác được giữ theo phân công tương ứng.',
      };
    });
  }
  async revokeMember(
    actor: AuthenticatedUser,
    hotelId: string,
    userId: string,
    reason: string,
  ) {
    if (userId === actor.id)
      throw new BadRequestException('Không thu hồi thành viên của chính mình');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.hotelAccess.assertCanOperateHotel(actor, hotelId, tx);
      const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: hotelId } });
      if (!hotel.partnerId) throw new ConflictException('Khách sạn chưa thuộc Partner');
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${hotel.partnerId}))`;
      const hotels = await tx.hotel.findMany({
        where: { partnerId: hotel.partnerId },
        select: { id: true },
      });
      const own = await this.hotelAccess.getReadableHotelIds(actor, tx);
      const ids = hotels.map((x) => x.id);
      const assigned = await tx.hotelStaff.findMany({
        where: { userId, isActive: true, hotelId: { in: ids } },
        select: { hotelId: true },
      });
      if (assigned.some((x) => !own?.includes(x.hotelId)))
        throw new ForbiddenException(
          'Bạn phải có quyền ở tất cả khách sạn đang phân công cho thành viên này',
        );
      const member = await tx.partnerMember.findUnique({
        where: { partnerId_userId: { partnerId: hotel.partnerId, userId } },
      });
      if (!member?.isActive) return { message: 'Membership đã được thu hồi' };
      const peers = await tx.partnerMember.count({
        where: {
          partnerId: hotel.partnerId,
          isActive: true,
          userId: { not: userId },
          user: { is: { role: 'STAFF', status: 'ACTIVE' } },
        },
      });
      if (!peers)
        throw new ConflictException('Partner cần ít nhất một thành viên STAFF hợp lệ');
      await tx.partnerMember.update({
        where: { id: member.id },
        data: { isActive: false },
      });
      await tx.hotelStaff.updateMany({
        where: { userId, hotelId: { in: ids } },
        data: { isActive: false },
      });
      for (const id of assigned.map((x) => x.hotelId))
        await businessAudit(
          tx,
          actor.id,
          'PARTNER_MEMBER_REVOKED',
          'PartnerMember',
          member.id,
          id,
          { isActive: true },
          { isActive: false, userId, reason: reason.trim() },
        );
      return {
        message:
          'Đã thu hồi membership và các phân công của thành viên trong Partner này',
      };
    });
  }
  async audits(
    actor: AuthenticatedUser,
    query: {
      from: string;
      to: string;
      page: number;
      hotelId?: string;
      action?: string;
      actorId?: string;
    },
  ) {
    const range = businessDateRange(query.from, query.to);
    return this.prisma.$transaction(
      async (tx) => {
        const allowed = await this.access.readableIds(actor, tx);
        if (query.hotelId && allowed !== null && !allowed.includes(query.hotelId))
          throw new ForbiddenException('Khách sạn ngoài phạm vi nhật ký');
        const ids = query.hotelId ? [query.hotelId] : allowed;
        const permitted = (column: string) =>
          ids === null
            ? Prisma.sql`TRUE`
            : ids.length
              ? Prisma.sql`${Prisma.raw(column)} IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
              : Prisma.sql`FALSE`;
        const scoped =
          ids === null
            ? Prisma.sql`TRUE`
            : Prisma.sql`(
        (${permitted('a.hotel_id')}) OR (a.hotel_id IS NULL AND (
          (a.entity_type='Hotel' AND EXISTS(SELECT 1 FROM hotels h WHERE h.id::text=a.entity_id AND ${permitted('h.id')}))
          OR (a.entity_type='Booking' AND EXISTS(SELECT 1 FROM bookings b WHERE b.id::text=a.entity_id AND ${permitted('b.hotel_id')}))
          OR (a.entity_type='Room' AND EXISTS(SELECT 1 FROM rooms r WHERE r.id::text=a.entity_id AND ${permitted('r.hotel_id')}))
          OR (a.entity_type='RoomType' AND EXISTS(SELECT 1 FROM room_types r WHERE r.id::text=a.entity_id AND ${permitted('r.hotel_id')}))
          OR (a.entity_type='HotelProduct' AND EXISTS(SELECT 1 FROM hotel_products p WHERE p.id::text=a.entity_id AND ${permitted('p.hotel_id')}))
          OR (a.entity_type='HotelVoucher' AND EXISTS(SELECT 1 FROM hotel_vouchers v WHERE v.id::text=a.entity_id AND ${permitted('v.hotel_id')}))
          OR (a.entity_type='Review' AND EXISTS(SELECT 1 FROM reviews r WHERE r.id::text=a.entity_id AND ${permitted('r.hotel_id')}))
          OR (a.entity_type='Payment' AND EXISTS(SELECT 1 FROM payments p JOIN bookings b ON b.id=p.booking_id WHERE p.id::text=a.entity_id AND ${permitted('b.hotel_id')}))
          OR (a.entity_type='BookingProductUsage' AND EXISTS(SELECT 1 FROM booking_product_usages u WHERE u.id::text=a.entity_id AND ${permitted('u.hotel_id')}))
          OR (a.entity_type='BookingCharge' AND EXISTS(SELECT 1 FROM booking_charges c WHERE c.id::text=a.entity_id AND ${permitted('c.hotel_id')}))
          OR (a.entity_type='RoomTask' AND EXISTS(SELECT 1 FROM room_tasks r WHERE r.id::text=a.entity_id AND ${permitted('r.hotel_id')}))
          OR (a.entity_type='HotelSettlement' AND EXISTS(SELECT 1 FROM hotel_settlements s WHERE s.id::text=a.entity_id AND ${permitted('s.hotel_id')}))
        )))`;
        const where = Prisma.sql`${scoped} AND a.created_at>=${range.start} AND a.created_at<${range.end}
        ${query.action ? Prisma.sql`AND a.action ILIKE ${'%' + query.action.trim() + '%'}` : Prisma.empty}
        ${query.actorId ? Prisma.sql`AND a.actor_id=${query.actorId}::uuid` : Prisma.empty}`;
        const rows = await tx.$queryRaw<
          {
            id: bigint;
            actorId: string | null;
            action: string;
            entityType: string;
            entityId: string;
            hotelId: string | null;
            beforeData: Prisma.JsonValue;
            afterData: Prisma.JsonValue;
            createdAt: Date;
            actorName: string | null;
          }[]
        >(Prisma.sql`
        SELECT a.id,a.actor_id AS "actorId",a.action,a.entity_type AS "entityType",a.entity_id AS "entityId",a.hotel_id AS "hotelId",
          a.before_data AS "beforeData",a.after_data AS "afterData",a.created_at AS "createdAt",u.full_name AS "actorName"
        FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_id WHERE ${where}
        ORDER BY a.created_at DESC,a.id DESC LIMIT 20 OFFSET ${(query.page - 1) * 20}`);
        const count = await tx.$queryRaw<{ total: bigint }[]>(
          Prisma.sql`SELECT count(*) AS total FROM audit_logs a WHERE ${where}`,
        );
        const total = Number(count[0]?.total ?? 0);
        return {
          data: rows.map((row) => ({
            ...row,
            id: String(row.id),
            beforeData: sanitized(row.beforeData),
            afterData: sanitized(row.afterData),
          })),
          meta: { page: query.page, limit: 20, total, totalPages: Math.ceil(total / 20) },
          note: 'Nhật ký cũ chỉ hiển thị cho STAFF khi xác định được khách sạn từ tài nguyên; dữ liệu bảo mật được ẩn.',
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 },
    );
  }
}