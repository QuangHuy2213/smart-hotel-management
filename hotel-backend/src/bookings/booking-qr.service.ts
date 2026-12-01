import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHmac } from 'node:crypto';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { BookingStatus, Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class BookingQrService {
  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService,
    private readonly config: ConfigService, private readonly access: RoomInventoryAccessService) {}

  private secret() {
    // Chữ ký QR tách biệt với chữ ký JWT đăng nhập, kể cả khi dùng chung khóa gốc.
    return createHmac('sha256', this.config.getOrThrow<string>('JWT_ACCESS_SECRET'))
      .update('SMART_HOTEL_BOOKING_QR_V1').digest('hex');
  }

  async issue(actor: AuthenticatedUser, id: string) {
    const booking = await this.prisma.booking.findFirst({
      where: { id, userId: actor.id,
        user: { is: { role: UserRole.CUSTOMER, status: UserStatus.ACTIVE } } },
      select: { id: true, hotelId: true, code: true, status: true,
        hotel: { select: { name: true } } },
    });
    if (actor.role !== UserRole.CUSTOMER || !booking)
      throw new NotFoundException('Không tìm thấy booking của bạn');
    if (!([BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] as BookingStatus[]).includes(booking.status))
      throw new BadRequestException('Mã QR được cấp cho booking đã xác nhận hoặc đang lưu trú');
    const issued = Math.floor(Date.now() / 1000);
    const expires = issued + 7 * 86400;
    const token = await this.jwt.signAsync({
      purpose: 'BOOKING_LOOKUP', version: 1, bookingId: booking.id,
      hotelId: booking.hotelId, iat: issued,
    }, { secret: this.secret(), algorithm: 'HS256', audience: 'booking-lookup',
      issuer: 'smart-hotel', expiresIn: 7 * 86400 });
    return { code: booking.code, hotelName: booking.hotel.name, status: booking.status,
      value: 'SHQR1:' + token, expiresAt: new Date(expires * 1000) };
  }

  async lookup(actor: AuthenticatedUser, value: string) {
    this.access.assertStaff(actor);
    const input = value.trim();
    let bookingId: string | undefined, hotelId: string | undefined, code: string | undefined;
    if (input.startsWith('SHQR1:')) {
      try {
        const payload = await this.jwt.verifyAsync<Record<string, unknown>>(input.slice(6), {
          secret: this.secret(), algorithms: ['HS256'], audience: 'booking-lookup', issuer: 'smart-hotel',
        });
        if (payload.purpose !== 'BOOKING_LOOKUP' || payload.version !== 1 ||
          typeof payload.exp !== 'number' || typeof payload.bookingId !== 'string' ||
          typeof payload.hotelId !== 'string' || !UUID.test(payload.bookingId) || !UUID.test(payload.hotelId))
          throw new Error('invalid');
        bookingId = payload.bookingId; hotelId = payload.hotelId;
      } catch { throw new BadRequestException('QR không hợp lệ hoặc đã hết hạn. Hãy tạo lại QR hoặc nhập mã booking.'); }
    } else {
      if (!/^[A-Za-z0-9_-]{4,30}$/.test(input))
        throw new BadRequestException('Nhập mã booking hoặc chọn ảnh QR của VOYNESTA');
      code = input;
    }
    return this.prisma.$transaction(async (tx) => {
      const ids = await this.access.readableIds(actor, tx);
      const booking = await tx.booking.findFirst({
        where: { ...(bookingId ? { id: bookingId, hotelId } : { code: { equals: code!, mode: 'insensitive' } }),
          ...(ids !== null && { hotelId: bookingId ? { in: ids, equals: hotelId } : { in: ids } }) },
        select: { id: true, hotelId: true, code: true },
      });
      if (!booking) throw new NotFoundException('Không tìm thấy booking trong khách sạn bạn được cấp quyền');
      await this.access.assertOperate(actor, booking.hotelId, tx);
      return { id: booking.id, code: booking.code };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}