import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { writeBookingTransaction } from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  ChangePasswordDto,
  SavedTravellerDto,
  UpdateAccountDto,
} from './account.controller.js';
import type { AuthenticatedUser } from './interfaces/auth-user.interface.js';

const select = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  dateOfBirth: true,
  avatarUrl: true,
  emailNotifications: true,
  emailVerifiedAt: true,
  recommendationsEnabled: true,
  role: true,
  status: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

@Injectable()
export class AccountService {
  constructor(private readonly prisma: PrismaService) {}
  private async actor(
    actor: AuthenticatedUser,
    tx: Prisma.TransactionClient = this.prisma,
  ) {
    const user = await tx.user.findUnique({ where: { id: actor.id } });
    if (!user || user.status !== UserStatus.ACTIVE || user.role !== actor.role)
      throw new ForbiddenException('Tài khoản không còn quyền truy cập');
    return user;
  }
  private dob(value: string | null | undefined) {
    if (!value) return null;
    const date = new Date(`${value}T00:00:00Z`);
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value ||
      value < '1900-01-01' ||
      value > today
    )
      throw new BadRequestException('Ngày sinh không hợp lệ');
    return date;
  }
  async me(actor: AuthenticatedUser) {
    await this.actor(actor);
    return this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select });
  }
  async update(actor: AuthenticatedUser, dto: UpdateAccountDto) {
    if (!Object.keys(dto).length || dto.fullName === null)
      throw new BadRequestException('Nhập thông tin cần cập nhật');
    const data: Prisma.UserUpdateInput = {
      ...(dto.fullName !== undefined ? { fullName: dto.fullName.trim() } : {}),
      ...(dto.phone !== undefined ? { phone: dto.phone?.trim() || null } : {}),
      ...(dto.dateOfBirth !== undefined
        ? { dateOfBirth: this.dob(dto.dateOfBirth) }
        : {}),
      ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl || null } : {}),
      ...(dto.emailNotifications !== undefined
        ? { emailNotifications: dto.emailNotifications }
        : {}),
    };
    try {
      return await writeBookingTransaction(this.prisma, async (tx) => {
        await this.actor(actor, tx);
        const user = await tx.user.update({ where: { id: actor.id }, data, select });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: 'ACCOUNT_PROFILE_UPDATED',
            entityType: 'User',
            entityId: actor.id,
            afterData: { fields: Object.keys(dto) },
          },
        });
        return { message: 'Đã cập nhật hồ sơ', user };
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw new ConflictException('Số điện thoại đã được tài khoản khác sử dụng');
      throw error;
    }
  }
  async password(actor: AuthenticatedUser, dto: ChangePasswordDto) {
    const user = await this.actor(actor);
    if (
      Buffer.byteLength(dto.newPassword, 'utf8') > 72 ||
      !/\p{L}/u.test(dto.newPassword) ||
      !/\d/.test(dto.newPassword)
    )
      throw new BadRequestException(
        'Mật khẩu cần từ 10 ký tự, có chữ và số, tối đa 72 byte',
      );
    if (!(await bcrypt.compare(dto.currentPassword, user.passwordHash)))
      throw new BadRequestException('Mật khẩu hiện tại không chính xác');
    if (await bcrypt.compare(dto.newPassword, user.passwordHash))
      throw new BadRequestException('Mật khẩu mới phải khác mật khẩu hiện tại');
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    await writeBookingTransaction(this.prisma, async (tx) => {
      await this.actor(actor, tx);
      const changed = await tx.user.updateMany({
        where: {
          id: actor.id,
          passwordHash: user.passwordHash,
          tokenVersion: user.tokenVersion,
        },
        data: { passwordHash, tokenVersion: { increment: 1 } },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          'Mật khẩu vừa được thay đổi. Vui lòng đăng nhập lại.',
        );
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'ACCOUNT_PASSWORD_CHANGED',
          entityType: 'User',
          entityId: actor.id,
          afterData: { sessionsRevoked: true },
        },
      });
    });
    return {
      message: 'Đã đổi mật khẩu và kết thúc các phiên cũ. Vui lòng đăng nhập lại.',
      requiresLogin: true,
    };
  }
  async travellers(actor: AuthenticatedUser) {
    await this.actor(actor);
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Danh sách người đi cùng dành cho khách hàng');
    return {
      data: await this.prisma.savedTraveller.findMany({
        where: { userId: actor.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    };
  }
  async saveTraveller(
    actor: AuthenticatedUser,
    id: string | null,
    dto: SavedTravellerDto,
  ) {
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Chỉ khách hàng quản lý người đi cùng');
    const data = {
      fullName: dto.fullName.trim(),
      dateOfBirth: this.dob(dto.dateOfBirth),
      gender: dto.gender || null,
      nationality: dto.nationality?.trim() || null,
      phone: dto.phone?.trim() || null,
    };
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.actor(actor, tx);
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id}::uuid FOR UPDATE`;
      if (id && !(await tx.savedTraveller.findFirst({ where: { id, userId: actor.id } })))
        throw new NotFoundException('Không tìm thấy người đi cùng');
      if (!id && (await tx.savedTraveller.count({ where: { userId: actor.id } })) >= 20)
        throw new ConflictException('Lưu tối đa 20 người đi cùng');
      const traveller = id
        ? await tx.savedTraveller.update({ where: { id }, data })
        : await tx.savedTraveller.create({ data: { ...data, userId: actor.id } });
      return { message: 'Đã lưu người đi cùng', traveller };
    });
  }
  async removeTraveller(actor: AuthenticatedUser, id: string) {
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Chỉ khách hàng quản lý người đi cùng');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.actor(actor, tx);
      const result = await tx.savedTraveller.deleteMany({
        where: { id, userId: actor.id },
      });
      if (!result.count) throw new NotFoundException('Không tìm thấy người đi cùng');
      return {
        message: 'Đã xóa khỏi danh sách lưu; thông tin trong booking cũ được giữ nguyên.',
      };
    });
  }
}