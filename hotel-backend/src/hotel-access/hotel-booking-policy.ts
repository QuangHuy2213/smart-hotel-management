import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  BookingStatus,
  HotelStatus,
  PartnerStatus,
  Prisma,
  RoomStatus,
} from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
// Giữ khách sạn legacy ACTIVE có partnerId = null.
// Khách sạn đã có Partner chỉ nhận booking khi APPROVED.
export function bookableHotelWhere(): Prisma.HotelWhereInput {
  return {
    status: HotelStatus.ACTIVE,
    OR: [
      { partnerId: null },
      { partner: { is: { status: PartnerStatus.APPROVED } } },
    ],
  };
}
export function blockingBookingDetailWhere(
  checkIn: Date,
  checkOut: Date,
  now: Date,
): Prisma.BookingDetailWhereInput {
  return {
    checkIn: { lt: checkOut },
    checkOut: { gt: checkIn },
    booking: {
      OR: [
        { status: { in: [BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] } },
        {
          status: BookingStatus.PENDING_PAYMENT,
          OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: now } }],
        },
      ],
    },
  };
}

export function blockingBookingWhere(
  checkIn: Date,
  checkOut: Date,
  now: Date,
): Prisma.BookingWhereInput {
  return { details: { some: blockingBookingDetailWhere(checkIn, checkOut, now) } };
}

export async function assertHotelAcceptsBooking(client: Pick<Prisma.TransactionClient, 'hotel'>, hotelId: string): Promise<void> {
  const hotel = await client.hotel.findFirst({
    where: { id: hotelId, ...bookableHotelWhere() },
    select: { id: true },
  });
  if (!hotel) {
    throw new NotFoundException('Khách sạn hiện không nhận đặt phòng mới');
  }
}
export async function assertHeldRoomsBookable(client: Pick<Prisma.TransactionClient, 'room'>, booking: {
  hotelId: string;
  details: ReadonlyArray<{
    roomId: string;
    roomTypeId: string;
  }>;
}): Promise<void> {
  const ids = [...new Set(booking.details.map((item) => item.roomId))];
  if (ids.length === 0 || ids.length !== booking.details.length) {
    throw new ConflictException('Dữ liệu phòng của booking không hợp lệ');
  }
  const rooms = await client.room.findMany({
    where: {
      hotelId: booking.hotelId,
      id: { in: ids },
      isActive: true,
      status: {
        notIn: [RoomStatus.MAINTENANCE, RoomStatus.OUT_OF_SERVICE],
      },
      roomType: { is: { isActive: true } },
    },
    select: { id: true, roomTypeId: true },
  });
  const byId = new Map(rooms.map((room) => [room.id, room.roomTypeId]));
  if (booking.details.some((item) => byId.get(item.roomId) !== item.roomTypeId)) {
    throw new ConflictException('Phòng hoặc hạng phòng hiện không còn nhận đặt chỗ');
  }
}
// Đọc điều kiện và ghi booking/payment trong cùng transaction.
// Retry toàn bộ transaction, không retry SQL trong transaction đã lỗi.
export async function writeBookingTransaction<T>(prisma: PrismaService, action: (client: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0;attempt < 3;attempt += 1) {
    try {
      return await prisma.$transaction(action, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10000,
        timeout: 30000,
      });
    }
    catch (error: unknown) {
      const code = (error as {
        code?: string;
      } | null)?.code;
      if (code === 'P2034') {
        if (attempt < 2)
          continue;
        throw new ConflictException('Dữ liệu vừa thay đổi. Vui lòng thử lại.');
      }
      throw error;
    }
  }
  throw new ConflictException('Không thể hoàn tất giao dịch');
}