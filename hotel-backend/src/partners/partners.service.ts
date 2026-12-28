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
  PartnerMemberRole,
  PartnerStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PartnerApplicationDto } from './dto/partner-application.dto.js';
import {
  ApprovePartnerDto,
  ChangePartnerCommissionDto,
  PartnerReasonDto,
} from './dto/partner-decision.dto.js';
import { QueryPartnersDto } from './dto/query-partners.dto.js';

type Client = Prisma.TransactionClient;
type SnapshotPartner = {
  id: string;
  code: string;
  status: PartnerStatus;
  commissionRate: Prisma.Decimal;
  approvedById: string | null;
  approvedAt: Date | null;
  rejectionReason: string | null;
};
const detailInclude = {
  approvedBy: { select: { id: true, fullName: true } },
  members: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      role: true,
      isActive: true,
      createdAt: true,
      user: {
        select: {
          id: true,
          fullName: true,
          email: true,
          role: true,
          status: true,
        },
      },
    },
  },
  hotels: {
    select: { id: true, name: true, slug: true, status: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.PartnerInclude;

@Injectable()
export class PartnersService {
  constructor(private readonly prisma: PrismaService) {}

  async apply(actor: AuthenticatedUser, dto: PartnerApplicationDto) {
    return this.write(async (tx) => {
      await this.assertApplicant(actor, tx);
      const pending = await tx.partnerMember.findFirst({
        where: {
          userId: actor.id,
          isActive: true,
          partner: { is: { status: PartnerStatus.PENDING } },
        },
        select: { id: true },
      });
      if (pending)
        throw new ConflictException(
          'Bạn đang có hồ sơ đối tác chờ duyệt. Hãy cập nhật hồ sơ đó.',
        );
      const partner = await tx.partner.create({
        data: {
          ...this.applicationData(dto),
          code: `PT-${randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase()}`,
          status: PartnerStatus.PENDING,
          commissionRate: new Prisma.Decimal(10),
          members: {
            create: {
              userId: actor.id,
              role: PartnerMemberRole.STAFF,
              isActive: true,
            },
          },
        },
      });
      await this.audit(
        tx,
        actor.id,
        'PARTNER_APPLICATION_CREATED',
        partner.id,
        undefined,
        {
          ...this.snapshot(partner),
          applicantId: actor.id,
        },
      );
      return {
        message: 'Đã gửi hồ sơ đối tác, chờ ADMIN duyệt',
        partner: this.serialize(partner),
      };
    });
  }

  async resubmit(
    actor: AuthenticatedUser,
    id: string,
    dto: PartnerApplicationDto,
  ) {
    return this.write(async (tx) => {
      await this.assertApplicant(actor, tx);
      const partner = await tx.partner.findFirst({
        where: {
          id,
          members: { some: { userId: actor.id, isActive: true } },
        },
      });
      if (!partner)
        throw new NotFoundException('Không tìm thấy hồ sơ đối tác của bạn');
      if (
        partner.status !== PartnerStatus.PENDING &&
        partner.status !== PartnerStatus.REJECTED
      ) {
        throw new ConflictException(
          'Chỉ cập nhật hồ sơ đang chờ duyệt hoặc đã bị từ chối',
        );
      }
      const otherPending = await tx.partnerMember.findFirst({
        where: {
          userId: actor.id,
          isActive: true,
          partnerId: { not: id },
          partner: { is: { status: PartnerStatus.PENDING } },
        },
        select: { id: true },
      });
      if (otherPending)
        throw new ConflictException('Bạn đang có một hồ sơ khác chờ duyệt');
      const changed = await tx.partner.updateMany({
        where: { id, status: partner.status },
        data: {
          ...this.applicationData(dto),
          status: PartnerStatus.PENDING,
          approvedById: null,
          approvedAt: null,
          rejectionReason: null,
        },
      });
      this.assertChanged(changed.count);
      const result = await tx.partner.findUniqueOrThrow({ where: { id } });
      await this.audit(
        tx,
        actor.id,
        'PARTNER_APPLICATION_RESUBMITTED',
        id,
        this.snapshot(partner),
        this.snapshot(result),
      );
      return {
        message: 'Đã cập nhật hồ sơ, chờ ADMIN duyệt',
        partner: this.serialize(result),
      };
    });
  }

  async findMine(actor: AuthenticatedUser) {
    await this.assertApplicant(actor, this.prisma);
    const memberships = await this.prisma.partnerMember.findMany({
      where: {
        userId: actor.id,
        isActive: true,
        user: { is: { status: UserStatus.ACTIVE } },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        role: true,
        partner: {
          select: {
            id: true,
            code: true,
            name: true,
            status: true,
            logoUrl: true,
            createdAt: true,
          },
        },
      },
    });
    return {
      data: memberships.map((member) => ({
        ...member.partner,
        membershipRole: PartnerMemberRole.STAFF,
      })),
    };
  }

  async findOneForMember(actor: AuthenticatedUser, id: string) {
    await this.assertApplicant(actor, this.prisma);
    const partner = await this.prisma.partner.findFirst({
      where: {
        id,
        members: {
          some: {
            userId: actor.id,
            isActive: true,
            user: {
              is: {
                status: UserStatus.ACTIVE,
                role: { in: [UserRole.CUSTOMER, UserRole.STAFF] },
              },
            },
          },
        },
      },
      include: detailInclude,
    });
    if (!partner)
      throw new NotFoundException(
        'Không tìm thấy đối tác hoặc bạn không có quyền xem hồ sơ',
      );
    return this.serialize(partner);
  }

  async findAll(actor: AuthenticatedUser, query: QueryPartnersDto) {
    await this.assertAdmin(actor, this.prisma);
    const { page, limit, status } = query;
    const search = query.search?.trim();
    const where: Prisma.PartnerWhereInput = {
      ...(status && { status }),
      ...(search && {
        OR: [
          { code: { contains: search, mode: 'insensitive' } },
          { name: { contains: search, mode: 'insensitive' } },
          { legalName: { contains: search, mode: 'insensitive' } },
          { taxCode: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const rows = await this.prisma.partner.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      include: { _count: { select: { hotels: true, members: true } } },
    });
    const total = await this.prisma.partner.count({ where });
    return {
      data: rows.map((row) => this.serialize(row)),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async findOneForAdmin(actor: AuthenticatedUser, id: string) {
    await this.assertAdmin(actor, this.prisma);
    const partner = await this.prisma.partner.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!partner) throw new NotFoundException('Không tìm thấy đối tác');
    return this.serialize(partner);
  }

  async approve(
    actor: AuthenticatedUser,
    id: string,
    dto: ApprovePartnerDto,
  ) {
    const requestedRate =
      dto.commissionRate === undefined
        ? undefined
        : this.rate(dto.commissionRate);
    return this.write(async (tx) => {
      await this.assertAdmin(actor, tx);
      const partner = await this.existing(tx, id);
      if (partner.status === PartnerStatus.APPROVED) {
        if (requestedRate && !requestedRate.equals(partner.commissionRate)) {
          throw new ConflictException(
            'Đối tác đã được duyệt. Dùng API cập nhật tỷ lệ hoa hồng để thay đổi.',
          );
        }
        return {
          message: 'Đối tác đã được duyệt trước đó',
          partner: this.serialize(partner),
        };
      }
      if (partner.status !== PartnerStatus.PENDING)
        throw new ConflictException('Chỉ duyệt hồ sơ đang PENDING');
      const members = await tx.partnerMember.findMany({
        where: {
          partnerId: id,
          isActive: true,
        },
        select: { user: { select: { id: true, role: true, status: true } } },
      });
      if (members.length === 0)
        throw new ConflictException(
          'Đối tác chưa có thành viên đang hoạt động',
        );
      for (const { user } of members) {
        if (
          user.status !== UserStatus.ACTIVE ||
          (user.role !== UserRole.CUSTOMER && user.role !== UserRole.STAFF)
        ) {
          throw new ConflictException(
            'Thành viên phải là tài khoản CUSTOMER hoặc STAFF đang ACTIVE',
          );
        }
      }
      const changed = await tx.partner.updateMany({
        where: { id, status: PartnerStatus.PENDING },
        data: {
          status: PartnerStatus.APPROVED,
          approvedById: actor.id,
          approvedAt: new Date(),
          rejectionReason: null,
          ...(requestedRate && { commissionRate: requestedRate }),
        },
      });
      this.assertChanged(changed.count);
      for (const { user } of members) {
        if (user.role !== UserRole.CUSTOMER) continue;
        const promoted = await tx.user.updateMany({
          where: {
            id: user.id,
            role: UserRole.CUSTOMER,
            status: UserStatus.ACTIVE,
          },
          // Thu hồi phiên CUSTOMER cũ khi cấp quyền quản lý.
          data: { role: UserRole.STAFF, tokenVersion: { increment: 1 } },
        });
        this.assertChanged(promoted.count);
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'PARTNER_MEMBER_ROLE_PROMOTED',
            entityType: 'User',
            entityId: user.id,
            beforeData: { role: UserRole.CUSTOMER },
            afterData: { role: UserRole.STAFF, partnerId: id, sessionsRevoked: true },
          },
        });
      }
      const result = await this.existing(tx, id);
      await this.audit(
        tx,
        actor.id,
        'PARTNER_APPROVED',
        id,
        this.snapshot(partner),
        this.snapshot(result),
      );
      return { message: 'Đã duyệt đối tác', partner: this.serialize(result) };
    });
  }

  async reject(actor: AuthenticatedUser, id: string, dto: PartnerReasonDto) {
    const reason = this.reason(dto.reason);
    return this.write(async (tx) => {
      await this.assertAdmin(actor, tx);
      const partner = await this.existing(tx, id);
      if (
        partner.status === PartnerStatus.REJECTED &&
        partner.rejectionReason === reason
      ) {
        return {
          message: 'Hồ sơ đã bị từ chối trước đó',
          partner: this.serialize(partner),
        };
      }
      if (partner.status !== PartnerStatus.PENDING)
        throw new ConflictException('Chỉ từ chối hồ sơ đang PENDING');
      this.assertChanged(
        (
          await tx.partner.updateMany({
            where: { id, status: PartnerStatus.PENDING },
            data: {
              status: PartnerStatus.REJECTED,
              rejectionReason: reason,
              approvedById: null,
              approvedAt: null,
            },
          })
        ).count,
      );
      const result = await this.existing(tx, id);
      await this.audit(
        tx,
        actor.id,
        'PARTNER_REJECTED',
        id,
        this.snapshot(partner),
        this.snapshot(result),
      );
      return {
        message: 'Đã từ chối hồ sơ đối tác',
        partner: this.serialize(result),
      };
    });
  }

  async suspend(actor: AuthenticatedUser, id: string, dto: PartnerReasonDto) {
    const reason = this.reason(dto.reason);
    return this.write(async (tx) => {
      await this.assertAdmin(actor, tx);
      const partner = await this.existing(tx, id);
      if (partner.status === PartnerStatus.SUSPENDED)
        return {
          message: 'Đối tác đã bị tạm ngưng',
          partner: this.serialize(partner),
        };
      if (partner.status !== PartnerStatus.APPROVED)
        throw new ConflictException('Chỉ tạm ngưng đối tác đang APPROVED');
      this.assertChanged(
        (
          await tx.partner.updateMany({
            where: { id, status: PartnerStatus.APPROVED },
            data: { status: PartnerStatus.SUSPENDED },
          })
        ).count,
      );
      const result = await this.existing(tx, id);
      await this.audit(
        tx,
        actor.id,
        'PARTNER_SUSPENDED',
        id,
        this.snapshot(partner),
        { ...this.snapshot(result), reason },
      );
      return {
        message: 'Đã tạm ngưng đối tác',
        partner: this.serialize(result),
      };
    });
  }

  async reactivate(actor: AuthenticatedUser, id: string) {
    return this.write(async (tx) => {
      await this.assertAdmin(actor, tx);
      const partner = await this.existing(tx, id);
      if (partner.status === PartnerStatus.APPROVED)
        return {
          message: 'Đối tác đang hoạt động',
          partner: this.serialize(partner),
        };
      if (partner.status !== PartnerStatus.SUSPENDED || !partner.approvedAt) {
        throw new ConflictException(
          'Chỉ khôi phục đối tác từng được duyệt và đang SUSPENDED',
        );
      }
      this.assertChanged(
        (
          await tx.partner.updateMany({
            where: { id, status: PartnerStatus.SUSPENDED },
            data: { status: PartnerStatus.APPROVED },
          })
        ).count,
      );
      const result = await this.existing(tx, id);
      await this.audit(
        tx,
        actor.id,
        'PARTNER_REACTIVATED',
        id,
        this.snapshot(partner),
        this.snapshot(result),
      );
      return {
        message: 'Đã khôi phục đối tác',
        partner: this.serialize(result),
      };
    });
  }

  async changeCommission(
    actor: AuthenticatedUser,
    id: string,
    dto: ChangePartnerCommissionDto,
  ) {
    const commissionRate = this.rate(dto.commissionRate);
    return this.write(async (tx) => {
      await this.assertAdmin(actor, tx);
      const partner = await this.existing(tx, id);
      if (commissionRate.equals(partner.commissionRate))
        return {
          message: 'Tỷ lệ hoa hồng không thay đổi',
          partner: this.serialize(partner),
        };
      this.assertChanged(
        (
          await tx.partner.updateMany({
            where: { id, commissionRate: partner.commissionRate },
            data: { commissionRate },
          })
        ).count,
      );
      const result = await this.existing(tx, id);
      await this.audit(
        tx,
        actor.id,
        'PARTNER_COMMISSION_RATE_CHANGED',
        id,
        this.snapshot(partner),
        this.snapshot(result),
      );
      return {
        message: 'Đã cập nhật tỷ lệ hoa hồng cho giao dịch tương lai',
        partner: this.serialize(result),
      };
    });
  }

  private async assertApplicant(actor: AuthenticatedUser, client: Client) {
    if (actor.role !== UserRole.CUSTOMER && actor.role !== UserRole.STAFF)
      throw new ForbiddenException(
        'Chỉ CUSTOMER hoặc STAFF được truy cập hồ sơ đối tác của mình',
      );
    await this.assertCurrentActor(actor, client);
  }
  private async assertAdmin(actor: AuthenticatedUser, client: Client) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException('Chỉ ADMIN được quản trị đối tác');
    await this.assertCurrentActor(actor, client);
  }
  private async assertCurrentActor(actor: AuthenticatedUser, client: Client) {
    const user = await client.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (
      !user ||
      user.status !== UserStatus.ACTIVE ||
      user.role !== actor.role
    ) {
      throw new ForbiddenException(
        'Tài khoản không hoạt động hoặc quyền đã thay đổi',
      );
    }
  }
  private async existing(client: Client, id: string) {
    const partner = await client.partner.findUnique({ where: { id } });
    if (!partner) throw new NotFoundException('Không tìm thấy đối tác');
    return partner;
  }
  private applicationData(dto: PartnerApplicationDto) {
    const optional = (value?: string) => value?.trim() || null;
    return {
      name: dto.name.trim(),
      email: dto.email.trim().toLowerCase(),
      phone: dto.phone.trim(),
      legalName: optional(dto.legalName),
      taxCode: optional(dto.taxCode),
      address: optional(dto.address),
      representativeName: optional(dto.representativeName),
      representativePhone: optional(dto.representativePhone),
      businessLicenseUrl: optional(dto.businessLicenseUrl),
      logoUrl: optional(dto.logoUrl),
      websiteUrl: optional(dto.websiteUrl),
    };
  }
  private reason(value: string): string {
    const reason = typeof value === 'string' ? value.trim() : '';
    if (reason.length < 5 || reason.length > 2000)
      throw new BadRequestException('Lý do phải có từ 5 đến 2000 ký tự');
    return reason;
  }
  private rate(value: number): Prisma.Decimal {
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > 100 ||
      Math.abs(value * 100 - Math.round(value * 100)) > 1e-7
    ) {
      throw new BadRequestException(
        'Tỷ lệ hoa hồng phải từ 0 đến 100 và tối đa 2 chữ số thập phân',
      );
    }
    return new Prisma.Decimal(value.toFixed(2));
  }
  private assertChanged(count: number) {
    if (count !== 1)
      throw new ConflictException(
        'Dữ liệu hoặc quyền vừa thay đổi. Vui lòng tải lại.',
      );
  }
  private serialize<T extends { commissionRate: Prisma.Decimal }>(
    partner: T,
  ) {
    return { ...partner, commissionRate: partner.commissionRate.toFixed(2) };
  }
  private snapshot(partner: SnapshotPartner): Prisma.InputJsonObject {
    return {
      id: partner.id,
      code: partner.code,
      status: partner.status,
      commissionRate: partner.commissionRate.toFixed(2),
      approvedById: partner.approvedById,
      approvedAt: partner.approvedAt?.toISOString() ?? null,
      rejectionReason: partner.rejectionReason,
    };
  }
  private async audit(
    client: Client,
    actorId: string,
    action: string,
    id: string,
    beforeData: Prisma.InputJsonObject | undefined,
    afterData: Prisma.InputJsonObject,
  ) {
    await client.auditLog.create({
      data: {
        actorId,
        action,
        entityType: 'Partner',
        entityId: id,
        ...(beforeData && { beforeData }),
        afterData,
      },
    });
  }
  private async write<T>(action: (tx: Client) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(action, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10000,
          timeout: 30000,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === 'P2034' && attempt < 3) continue;
          if (error.code === 'P2034')
            throw new ConflictException(
              'Có thay đổi đồng thời. Vui lòng thử lại.',
            );
          if (error.code === 'P2002')
            throw new ConflictException(
              'Mã đối tác hoặc mã số thuế đã tồn tại',
            );
        }
        throw error;
      }
    }
  }
}