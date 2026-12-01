import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  BookingOrigin,
  BookingStatus,
  PaymentStatus,
  Prisma,
  RefundStatus,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { bookingGuestData, bookingGuestSelect } from './booking-guest-data.js';
import { loadRoomTransfers, roomSegments } from './booking-room-history.js';
import { bookingStayFields, withBookingStay } from './booking-stay-data.js';
import { UpdateBookingRepresentativesDto } from './dto/booking-guest.dto.js';
export class CalendarQueryDto {
  @IsUUID('4')
  hotelId!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  from!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  to!: string;
}
export class StayGuestDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  fullName!: string;
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  dateOfBirth?: string;
  @IsOptional()
  @IsIn(['MALE', 'FEMALE', 'OTHER', 'UNSPECIFIED'])
  gender?: string;
  @IsOptional()
  @IsString()
  @MaxLength(80)
  nationality?: string;
  @IsOptional()
  @IsIn(['CCCD', 'PASSPORT', 'OTHER'])
  documentType?: string;
  @IsOptional()
  @IsString()
  @MaxLength(30)
  documentNumber?: string;
  @IsOptional()
  @IsString()
  @Matches(/^[+\d ().-]{0,20}$/)
  phone?: string;
  @IsOptional()
  @IsString()
  @MaxLength(255)
  address?: string;
}
export class BookingGuestProfilesDto {
  @IsOptional()
  @IsDateString({ strict: true })
  expectedUpdatedAt?: string;
  @IsOptional()
  @IsUUID('4')
  detailId?: string;
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => StayGuestDto)
  guests!: StayGuestDto[];
  @IsOptional()
  @IsString()
  @MaxLength(180)
  billingName?: string;
  @IsOptional()
  @IsString()
  @Matches(/^[\d-]{0,30}$/)
  billingTaxCode?: string;
  @IsOptional()
  @IsString()
  @MaxLength(255)
  billingAddress?: string;
}
@Injectable()
export class BookingDocumentsService {
  constructor(private readonly prisma: PrismaService, private readonly access: RoomInventoryAccessService) { }
  private async scope(actor: AuthenticatedUser, client: Prisma.TransactionClient) {
    if (actor.role === UserRole.CUSTOMER) {
      const user = await client.user.findUnique({
        where: { id: actor.id },
        select: { role: true, status: true },
      });
      if (!user || user.role !== UserRole.CUSTOMER || user.status !== UserStatus.ACTIVE)
        throw new ForbiddenException('Tài khoản không còn quyền truy cập');
      return { userId: actor.id } satisfies Prisma.BookingWhereInput;
    }
    const ids = await this.access.readableIds(actor, client);
    return (ids === null ? {} : { hotelId: { in: ids } }) satisfies Prisma.BookingWhereInput;
  }
  async invoice(actor: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const where = await this.scope(actor, tx);
      const booking = await tx.booking.findFirst({
        where: {
          ...where, id
        },
        include: {
          hotel: {
            select: {
              name: true,
              addressLine: true,
              phone: true,
              email: true,
              checkInTime: true,
              checkOutTime: true,
            },
          },
          details: {
            orderBy: { id: 'asc' },
            include: {
              room: {
                select: { roomNumber: true, roomType: { select: { name: true } } },
              },
            }
          },
          cancellationRequests: {
            where: { state: { in: ['APPROVED', 'COMPLETED'] } },
            orderBy: { decidedAt: 'desc' },
            take: 1,
          },
          productUsages: { where: { voidedAt: null }, orderBy: { createdAt: 'asc' } },
          charges: { where: { voidedAt: null }, orderBy: { createdAt: 'asc' } },
          payments: {
            orderBy: { createdAt: 'asc' },
            include: { refunds: { where: { status: RefundStatus.SUCCESS } } },
          }
        }
      }).then(row => withBookingStay(row));
      if (!booking)
        throw new NotFoundException('Không tìm thấy booking trong phạm vi của bạn');
      const histories = await loadRoomTransfers(tx, [booking.id]);
      const transfers = histories.get(booking.id) ?? [];
      const arrival = booking.arrivalAt ??
        new Date(`${booking.checkIn.toISOString().slice(0, 10)}T${booking.hotel.checkInTime.toISOString().slice(11, 19)}+07:00`);
      const departure = booking.departureAt ??
        new Date(`${booking.checkOut.toISOString().slice(0, 10)}T${booking.hotel.checkOutTime.toISOString().slice(11, 19)}+07:00`);
      const roomHistory = roomSegments(booking.details.map((row) => ({
        id: row.id,
        roomId: row.roomId,
        number: row.room.roomNumber,
        type: row.room.roomType.name,
      })), transfers, booking.checkedInAt ?? arrival, booking.checkedOutAt ?? departure);
      const zero = new Prisma.Decimal(0);
      const charges = booking.charges.reduce((sum, row) => sum.plus(row.amount), zero);
      const products = booking.productUsages.reduce((sum, row) => sum.plus(row.amount), zero);
      const grossPaid = booking.payments.reduce((sum, row) => ([
        PaymentStatus.SUCCESS,
        PaymentStatus.PARTIALLY_REFUNDED,
        PaymentStatus.REFUNDED,
      ] as PaymentStatus[]).includes(row.status)
        ? sum.plus(row.amount)
        : sum, zero);
      const refunded = booking.payments.reduce((sum, row) => row.refunds.reduce((current, refund) => current.plus(refund.amount), sum), zero);
      const netPaid = grossPaid.minus(refunded);
      const cancelled = booking.status === BookingStatus.CANCELLED ||
        booking.status === BookingStatus.EXPIRED;
      const cancelledDirect = cancelled && booking.origin === BookingOrigin.FRONT_DESK;
      const cancellation = booking.cancellationRequests[0];
      const roomBill = cancellation
        ? cancellation.quotedPaidAmount.minus(cancellation.approvedRefundAmount ?? 0)
        : cancelledDirect
          ? zero
          : booking.totalAmount;
      const total = roomBill.plus(products).plus(charges);
      // Cancelled reservations show a statement, not a demand for the full stay.
      const due = cancelled ? zero : Prisma.Decimal.max(total.minus(netPaid), zero);
      const credit = cancellation
        ? Prisma.Decimal.max((cancellation.approvedRefundAmount ?? zero).minus(refunded), zero)
        : cancelled && !cancelledDirect
          ? netPaid
          : Prisma.Decimal.max(netPaid.minus(total), zero);
      return {
        documentCode: `SH-${booking.code}`,
        documentType: cancelled
          ? 'CANCELLED_STATEMENT'
          : booking.status === BookingStatus.CHECKED_OUT && due.isZero()
            ? 'PAYMENT_INVOICE'
            : 'PROFORMA',
        generatedAt: new Date().toISOString(),
        bookingId: booking.id,
        bookingCode: booking.code,
        status: booking.status,
        cancelledAt: booking.cancelledAt,
        cancellationReason: booking.cancellationReason,
        cancelledDirect,
        currency: booking.currency,
        hotel: booking.hotel,
        customer: {
          name: bookingGuestData(booking).guestName,
          email: bookingGuestData(booking).guestEmail,
          phone: bookingGuestData(booking).guestPhone,
          billingName: booking.billingName,
          taxCode: booking.billingTaxCode,
          address: booking.billingAddress,
        },
        roomRepresentatives: booking.details.map((detail) => ({
          detailId: detail.id,
          roomNumber: detail.room.roomNumber,
          guestName: detail.guestName,
          guestPhone: detail.guestPhone,
          guestEmail: detail.guestEmail,
          isPrimaryContact: detail.isPrimaryContact,
        })),
        stay: {
          checkIn: booking.arrivalAt ??
            new Date(`${booking.checkIn.toISOString().slice(0, 10)}T${booking.hotel.checkInTime.toISOString().slice(11, 19)}+07:00`),
          checkOut: booking.departureAt ??
            new Date(`${booking.checkOut.toISOString().slice(0, 10)}T${booking.hotel.checkOutTime.toISOString().slice(11, 19)}+07:00`),
          nights: booking.nights,
          pricingUnit: booking.pricingUnit,
          billedUnits: booking.billedUnits ?? booking.nights,
        },
        lines: [
          ...(cancellation
            ? [
              {
                id: `cancellation:${cancellation.id}`,
                category: 'ROOM',
                name: 'Phí hủy theo điều kiện được duyệt',
                unit: 'lần',
                quantity: 1,
                unitPrice: roomBill.toFixed(2),
                amount: roomBill.toFixed(2),
              },
            ]
            : cancelledDirect
              ? []
              : booking.details.flatMap((row) => {
                const name = `${row.room.roomType.name} · Phòng ${[
                  ...transfers
                    .filter((move) => move.detailId === row.id)
                    .map((move) => move.fromNumber),
                  row.room.roomNumber,
                ].join(' → ')}`;
                const rates = Array.isArray(row.nightlyPrices)
                  ? row.nightlyPrices.flatMap((entry) => {
                    if (!entry ||
                      typeof entry !== 'object' ||
                      Array.isArray(entry) ||
                      typeof entry.date !== 'string' ||
                      typeof entry.price !== 'string' ||
                      !/^\d{4}-\d{2}-\d{2}$/.test(entry.date) ||
                      !/^\d+(\.\d{1,2})?$/.test(entry.price))
                      return [];
                    return [{ date: entry.date, price: entry.price }];
                  })
                  : [];
                if (booking.pricingUnit === 'NIGHT' &&
                  rates.length === booking.nights &&
                  rates
                    .reduce((sum, entry) => sum.plus(entry.price), zero)
                    .eq(row.subtotal)) {
                  const groups: {
                    dates: string[];
                    price: string;
                  }[] = [];
                  for (const entry of rates) {
                    const previous = groups[groups.length - 1];
                    if (previous?.price === entry.price)
                      previous.dates.push(entry.date);
                    else
                      groups.push({ dates: [entry.date], price: entry.price });
                  }
                  return groups.map((group, index) => ({
                    id: `${row.id}:${index}`,
                    category: 'ROOM',
                    name: `${name} · Đêm ${group.dates[0]}${group.dates.length > 1 ? ` đến ${group.dates[group.dates.length - 1]}` : ''}`,
                    unit: 'đêm',
                    quantity: group.dates.length,
                    unitPrice: group.price,
                    amount: new Prisma.Decimal(group.price)
                      .mul(group.dates.length)
                      .toFixed(2),
                  }));
                }
                return [
                  {
                    id: row.id,
                    category: 'ROOM',
                    name,
                    unit: {
                      HOUR: 'giờ',
                      NIGHT: 'đêm',
                      DAY: 'ngày',
                      MONTH: '30 ngày',
                    }[booking.pricingUnit],
                    quantity: booking.billedUnits ?? booking.nights,
                    unitPrice: row.pricePerNight.toFixed(2),
                    amount: row.subtotal.toFixed(2),
                  },
                ];
              })),
          ...booking.charges.map((row) => ({
            id: row.id,
            category: 'CHARGE',
            name: `${row.name}${row.roomNumber ? ` · Phòng ${row.roomNumber}` : ''}`,
            unit: row.unit,
            quantity: row.quantity,
            unitPrice: row.unitPrice.toFixed(2),
            amount: row.amount.toFixed(2),
          })),
          ...booking.productUsages.map((row) => ({
            id: row.id,
            category: 'PRODUCT',
            name: row.productName,
            unit: row.unit,
            quantity: row.quantity,
            unitPrice: row.unitPrice.toFixed(2),
            amount: row.amount.toFixed(2),
          })),
        ],
        roomHistory,
        totals: {
          reservedRoomTotal: booking.totalAmount.toFixed(2),
          roomSubtotal: (cancellation
            ? roomBill
            : cancelledDirect
              ? zero
              : booking.subtotal).toFixed(2),
          discount: (cancellation || cancelledDirect
            ? zero
            : booking.discountAmount).toFixed(2),
          tax: (cancellation || cancelledDirect ? zero : booking.taxAmount).toFixed(2),
          roomTotal: roomBill.toFixed(2),
          productTotal: products.toFixed(2),
          chargeTotal: charges.toFixed(2),
          total: total.toFixed(2),
          grossPaid: grossPaid.toFixed(2),
          refunded: refunded.toFixed(2),
          netPaid: netPaid.toFixed(2),
          due: due.toFixed(2),
          credit: credit.toFixed(2),
        },
        payments: booking.payments.map((row) => ({
          id: row.id,
          method: row.method,
          purpose: row.purpose,
          status: row.status,
          amount: row.amount.toFixed(2),
          paidAt: row.paidAt,
          refunds: row.refunds.map((refund) => ({
            id: refund.id,
            amount: refund.amount.toFixed(2),
            reason: refund.reason,
            completedAt: refund.completedAt,
          })),
        })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 });
  }
  async guests(actor: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.scope(actor, tx);
      const row = await tx.booking.findFirst({
        where: {
          ...scope, id
        },
        select: {
          details: {
            include: { room: { select: { roomNumber: true } } },
            orderBy: [{ isPrimaryContact: 'desc' }, { id: 'asc' }]
          },
          id: true,
          code: true,
          updatedAt: true,
          billingName: true,
          billingTaxCode: true,
          billingAddress: true,
          status: true
        }
      }).then(row => withBookingStay(row));
      if (!row)
        throw new NotFoundException('Không tìm thấy booking trong phạm vi của bạn');
      return { ...row, guests: bookingGuestData(row).guestProfiles };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async representatives(actor: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.scope(actor, tx);
      const booking = await tx.booking.findFirst({
        where: {
          ...scope, id
        },
        select: {
          id: true, code: true, status: true, updatedAt: true,
          details: {
            orderBy: [{ isPrimaryContact: 'desc' }, { id: 'asc' }],
            select: {
              ...bookingStayFields,
              id: true, guestName: true, guestEmail: true,
              guestPhone: true, specialRequest: true,
              isPrimaryContact: true, adults: true, children: true,
              room: {
                select: {
                  roomNumber: true, roomType: { select: { name: true } },
                }
              }
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (!booking)
        throw new NotFoundException('Không tìm thấy booking');
      return {
        id: booking.id, code: booking.code, status: booking.status,
        updatedAt: booking.updatedAt,
        primaryDetailId: booking.details.find((row) => row.isPrimaryContact)?.id
          ?? booking.details[0]?.id ?? null,
        rooms: booking.details.map(({ room, ...detail }) => ({
          ...detail, detailId: detail.id,
          roomNumber: room.roomNumber, roomTypeName: room.roomType.name,
        })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
  async updateRepresentatives(actor: AuthenticatedUser, id: string, dto: UpdateBookingRepresentativesDto) {
    if (actor.role !== UserRole.CUSTOMER && actor.role !== UserRole.STAFF)
      throw new ForbiddenException('Chỉ khách đặt phòng hoặc STAFF được cập nhật');
    if (new Set(dto.rooms.map((row) => row.detailId)).size !== dto.rooms.length)
      throw new BadRequestException('Không gửi trùng phòng');
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.scope(actor, tx);
      const visible = await tx.booking.findFirst({
        where: {
          ...scope, id
        }, select: {
          id: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (!visible)
        throw new NotFoundException('Không tìm thấy booking');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
      const booking = await tx.booking.findFirst({
        where: {
          ...scope, id
        }, include: {
          details: true
        }
      }).then(row => withBookingStay(row));
      if (!booking)
        throw new NotFoundException('Không tìm thấy booking');
      if (booking.updatedAt.toISOString() !== new Date(dto.expectedUpdatedAt).toISOString())
        throw new ConflictException('Booking vừa thay đổi. Hãy tải lại trước khi lưu.');
      const allowed: BookingStatus[] = actor.role === UserRole.CUSTOMER
        ? [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED]
        : [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN];
      if (!allowed.includes(booking.status) ||
        (booking.status === BookingStatus.PENDING_PAYMENT &&
          booking.holdExpiresAt && booking.holdExpiresAt <= new Date()))
        throw new ConflictException('Booking không còn cho phép đổi người đại diện');
      if (actor.role === UserRole.STAFF)
        await this.access.assertOperate(actor, booking.hotelId, tx);
      const ownIds = new Set(booking.details.map((row) => row.id));
      if (!ownIds.has(dto.primaryDetailId) ||
        dto.rooms.some((row) => !ownIds.has(row.detailId)))
        throw new NotFoundException('Phòng không thuộc booking này');
      for (const row of dto.rooms) {
        const name = row.guestName.trim();
        const email = row.guestEmail.trim().toLowerCase();
        const phone = row.guestPhone.trim();
        if (name.length < 2 || !/^\+?[0-9]{9,15}$/.test(phone) ||
          (actor.role === UserRole.CUSTOMER && !email))
          throw new BadRequestException('Thông tin đại diện phòng chưa hợp lệ');
        await tx.bookingDetail.update({
          where: { id: row.detailId },
          data: {
            guestName: name, guestEmail: email, guestPhone: phone,
            ...(row.specialRequest !== undefined && {
              specialRequest: row.specialRequest.trim() || null,
            }),
          },
        });
      }
      await tx.bookingDetail.updateMany({
        where: { bookingId: id, isPrimaryContact: true },
        data: { isPrimaryContact: false },
      });
      await tx.bookingDetail.update({
        where: { id: dto.primaryDetailId }, data: { isPrimaryContact: true },
      });
      // Touch the booking version without changing ownership or financial data.
      await tx.booking.update({
        where: {
          id
        }, data: { updatedAt: new Date() },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (actor.role === UserRole.STAFF)
        await this.access.assertOperate(actor, booking.hotelId, tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id, action: 'BOOKING_REPRESENTATIVES_UPDATED',
          entityType: 'Booking', entityId: id,
          beforeData: {
            primaryDetailId: booking.details.find((row) => row.isPrimaryContact)?.id ?? null,
          },
          afterData: {
            hotelId: booking.hotelId, primaryDetailId: dto.primaryDetailId,
            detailIds: dto.rooms.map((row) => row.detailId),
          },
        },
      });
      return { message: 'Đã cập nhật người đại diện các phòng' };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 15000, timeout: 30000,
    });
  }
  async updateGuests(actor: AuthenticatedUser, id: string, dto: BookingGuestProfilesDto) {
    this.access.assertStaff(actor);
    if (Object.values(dto).some((value) => value === null) ||
      dto.guests.some((guest) => Object.values(guest).some((value) => value === null)))
      throw new BadRequestException('Không nhận null trong thông tin khách hoặc hóa đơn');
    return this.prisma.$transaction(async (tx) => {
      const scope = await this.scope(actor, tx);
      const visible = await tx.booking.findFirst({
        where: {
          ...scope, id
        }, select: {
          id: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (!visible)
        throw new NotFoundException('Không tìm thấy booking');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
      const booking = await tx.booking.findFirst({
        where: {
          ...scope, id
        },
        include: {
          details: {
            orderBy: [{ isPrimaryContact: 'desc' }, { id: 'asc' }]
          }
        }
      }).then(row => withBookingStay(row));
      if (!booking)
        throw new NotFoundException('Không tìm thấy booking');
      if (dto.expectedUpdatedAt &&
        booking.updatedAt.toISOString() !== new Date(dto.expectedUpdatedAt).toISOString())
        throw new ConflictException('Thông tin vừa thay đổi. Hãy tải lại trước khi lưu.');
      await this.access.assertOperate(actor, booking.hotelId, tx);
      if (!([BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] as BookingStatus[])
        .includes(booking.status))
        throw new ConflictException('Chỉ sửa khách của booking đã xác nhận hoặc đang lưu trú');
      const targets = dto.detailId
        ? booking.details.filter((detail) => detail.id === dto.detailId)
        : booking.details;
      if (!targets.length)
        throw new NotFoundException('Phòng không thuộc booking');
      if (dto.guests.length > targets.reduce((sum, detail) => sum + detail.adults + detail.children, 0))
        throw new BadRequestException('Số khách khai báo vượt số khách của phòng đã chọn');
      const guests = dto.guests.map((guest) => {
        if (guest.fullName.trim().length < 2)
          throw new BadRequestException('Tên khách phải có ít nhất 2 ký tự');
        if (guest.dateOfBirth && new Date(guest.dateOfBirth) > new Date())
          throw new BadRequestException('Ngày sinh không được nằm trong tương lai');
        return Object.fromEntries(Object.entries(guest)
          .filter(([, value]) => value !== undefined)
          .map(([key, value]) => [key, typeof value === 'string' ? value.trim() : value]));
      }) as Prisma.InputJsonArray;
      const documents = [
        ...dto.guests.map((guest) => guest.documentNumber?.trim()),
        ...booking.details.filter((detail) => !targets.some((target) => target.id === detail.id))
          .flatMap((detail) => Array.isArray(detail.guestProfiles) ? detail.guestProfiles : [])
          .map((guest) => guest && typeof guest === 'object' && !Array.isArray(guest)
            && typeof guest.documentNumber === 'string' ? guest.documentNumber.trim() : ''),
      ].filter(Boolean);
      if (new Set(documents).size !== documents.length)
        throw new BadRequestException('Số giấy tờ của khách trong booking không được trùng');
      let offset = 0;
      for (const detail of targets) {
        const count = detail.adults + detail.children;
        await tx.bookingDetail.update({
          where: { id: detail.id },
          data: {
            guestProfiles: guests.slice(offset, offset + count),
            guestProfilesNeedReview: false,
          },
        });
        offset += count;
      }
      await tx.booking.update({
        where: {
          id
        },
        data: {
          updatedAt: new Date(),
          ...(dto.billingName !== undefined && { billingName: dto.billingName.trim() || null }),
          ...(dto.billingTaxCode !== undefined && { billingTaxCode: dto.billingTaxCode.trim() || null }),
          ...(dto.billingAddress !== undefined && { billingAddress: dto.billingAddress.trim() || null }),
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      await this.access.assertOperate(actor, booking.hotelId, tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id, action: 'BOOKING_GUESTS_UPDATED', entityType: 'Booking', entityId: id,
          beforeData: { guestCount: bookingGuestData(booking).guestProfiles.length },
          afterData: {
            guestCount: guests.length, hotelId: booking.hotelId,
            detailIds: targets.map((detail) => detail.id)
          },
        }
      });
      return { message: 'Đã lưu khách lưu trú và thông tin hóa đơn', guests };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30000 });
  }
  async calendar(actor: AuthenticatedUser, query: CalendarQueryDto) {
    const from = new Date(`${query.from}T00:00:00Z`);
    const to = new Date(`${query.to}T00:00:00Z`);
    const days = (to.getTime() - from.getTime()) / 86400000;
    if (!Number.isInteger(days) || days < 1 || days > 31)
      throw new BadRequestException('Lịch phòng phải chọn từ 1 đến 31 ngày');
    return this.prisma.$transaction(async (tx) => {
      const hotel = await this.access.hotel(actor, query.hotelId, tx);
      const rooms = await tx.room.findMany({
        where: { hotelId: hotel.id },
        orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }],
        select: {
          id: true,
          roomNumber: true,
          displayName: true,
          floor: true,
          status: true,
          isActive: true,
          roomType: { select: { name: true } },
        },
      });
      const where: Prisma.BookingDetailWhereInput = {
        checkIn: { lt: to },
        checkOut: { gte: from },
        booking: {
          hotelId: hotel.id,
          OR: [
            {
              status: {
                in: [
                  BookingStatus.CONFIRMED,
                  BookingStatus.CHECKED_IN,
                  BookingStatus.CHECKED_OUT,
                ],
              }
            },
            {
              status: BookingStatus.PENDING_PAYMENT,
              OR: [{
                holdExpiresAt: null
              }, {
                holdExpiresAt: { gt: new Date() }
              }]
            }
          ],

        },
      };
      const count = await tx.bookingDetail.count({ where });
      if (count > 2000)
        throw new BadRequestException('Quá nhiều booking; vui lòng thu hẹp khoảng ngày');
      const details = await tx.bookingDetail.findMany({
        where,
        select: {
          ...bookingStayFields,
          guestName: true,
          id: true,
          roomId: true,
          room: { select: { roomNumber: true, roomType: { select: { name: true } } } },
          booking: {
            select: {
              ...bookingGuestSelect,
              id: true,
              code: true,
              status: true,
              checkedInAt: true,
              checkedOutAt: true,
              hotel: { select: { checkInTime: true, checkOutTime: true } },
              details: {
                select: {
                  ...bookingStayFields
                }
              }
            }
          },
        },
        orderBy: { id: 'asc' },
      });
      const histories = await loadRoomTransfers(tx, details.map((row) => row.booking.id));
      const localDate = (value: Date) => new Date(value.getTime() + 7 * 3600000).toISOString().slice(0, 10);
      const nextDate = (value: string) => new Date(new Date(`${value}T00:00:00Z`).getTime() + 86400000)
        .toISOString()
        .slice(0, 10);
      const bookings = details.flatMap((row) => {
        const booking = row.booking;
        const arrival = row.arrivalAt ??
          new Date(`${row.checkIn.toISOString().slice(0, 10)}T${booking.hotel.checkInTime.toISOString().slice(11, 19)}+07:00`);
        const departure = row.departureAt ??
          new Date(`${row.checkOut.toISOString().slice(0, 10)}T${booking.hotel.checkOutTime.toISOString().slice(11, 19)}+07:00`);
        const segments = roomSegments([
          {
            id: row.id,
            roomId: row.roomId,
            number: row.room.roomNumber,
            type: row.room.roomType.name,
          },
        ], histories.get(booking.id) ?? [], booking.checkedInAt ?? arrival, booking.checkedOutAt ?? departure);
        return segments.map((segment) => ({
          detailId: segment.id,
          roomId: segment.roomId,
          id: booking.id,
          code: booking.code,
          guestName: row.guestName,
          status: booking.status,
          transferred: !segment.current,
          checkIn: localDate(new Date(segment.from)),
          checkOut: nextDate(localDate(new Date(new Date(segment.to).getTime() - 1))),
          arrivalAt: segment.from,
          departureAt: segment.to,
        }));
      });
      return { hotel, from: query.from, to: query.to, rooms, bookings };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 });
  }
}