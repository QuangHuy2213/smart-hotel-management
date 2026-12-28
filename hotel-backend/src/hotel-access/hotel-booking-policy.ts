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
/**
 * Website inventory uses exactly the time interval of the database overlap trigger.
 * A checked-in guest past their departure still owns the room until checkout.
 * Read-only: no booking/room/task is changed by a search.
 */
export async function websiteAvailableRoomWhere(
  client: Pick<Prisma.TransactionClient, '$queryRaw'>,
  checkIn: Date,
  checkOut: Date,
  hotelId?: string,
  provinceCode?: string,
): Promise<Prisma.RoomWhereInput> {
  const from = checkIn.toISOString().slice(0, 10);
  const to = checkOut.toISOString().slice(0, 10);
  const ids = await client.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r.id::text AS id
    FROM public.rooms r
    JOIN public.hotels h ON h.id = r.hotel_id
    JOIN public.room_types rt ON rt.id = r.room_type_id AND rt.hotel_id = r.hotel_id
    WHERE r.is_active AND rt.is_active
      AND h.status = 'ACTIVE'
      ${hotelId ? Prisma.sql`AND r.hotel_id = ${hotelId}::uuid` : Prisma.empty}
      ${provinceCode ? Prisma.sql`AND h.province_code = ${provinceCode}` : Prisma.empty}
      AND r.status NOT IN ('MAINTENANCE','OUT_OF_SERVICE','CLEANING')
      AND NOT EXISTS (
        SELECT 1 FROM public.room_tasks t
        WHERE t.room_id = r.id AND t.blocks_room
          AND t.status IN ('OPEN','IN_PROGRESS','REVIEW')
      )
      AND (r.status <> 'OCCUPIED' OR EXISTS (
        SELECT 1 FROM public.booking_details d
        JOIN public.bookings b ON b.id = d.booking_id
        WHERE d.room_id = r.id AND b.status = 'CHECKED_IN'
      ))
      AND NOT EXISTS (
        SELECT 1 FROM public.booking_details d
        JOIN public.bookings b ON b.id = d.booking_id
        JOIN public.hotels bh ON bh.id = b.hotel_id
        CROSS JOIN LATERAL (
          SELECT COALESCE(d.arrival_at, (d.check_in + bh.check_in_time)
            AT TIME ZONE 'Asia/Ho_Chi_Minh') AS starts_at,
            COALESCE(d.departure_at, (d.check_out + bh.check_out_time)
            AT TIME ZONE 'Asia/Ho_Chi_Minh') AS ends_at
        ) span
        WHERE d.room_id = r.id
          AND (b.status IN ('CONFIRMED','CHECKED_IN') OR
              (b.status = 'PENDING_PAYMENT' AND
                (b.hold_expires_at IS NULL OR b.hold_expires_at > CURRENT_TIMESTAMP)))
          AND span.starts_at < ((${to}::date + h.check_out_time) AT TIME ZONE 'Asia/Ho_Chi_Minh')
          AND (span.ends_at > ((${from}::date + h.check_in_time) AT TIME ZONE 'Asia/Ho_Chi_Minh')
               OR (b.status = 'CHECKED_IN' AND span.ends_at <= CURRENT_TIMESTAMP))
      )
  `);
  return { id: { in: ids.map(row => row.id) }, isActive: true };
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