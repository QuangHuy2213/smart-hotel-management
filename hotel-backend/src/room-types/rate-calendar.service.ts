import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { Prisma } from '../generated/prisma/client.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { writeBookingTransaction } from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';

const DAY = 86400000;
type Client = Prisma.TransactionClient;
export function rateDate(value: string): Date {
  const date = new Date(`${value}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  )
    throw new BadRequestException('Ngày lịch giá không hợp lệ');
  return date;
}
function range(from: string, to: string, maximum: number): Date[] {
  const first = rateDate(from),
    last = rateDate(to);
  const count = (last.getTime() - first.getTime()) / DAY + 1;
  if (count < 1 || count > maximum)
    throw new BadRequestException(`Chọn khoảng từ 1 đến ${maximum} ngày`);
  return Array.from(
    { length: count },
    (_, index) => new Date(first.getTime() + index * DAY),
  );
}
export interface NightPrice {
  date: string;
  price: string;
  source: 'BASE' | 'CALENDAR';
}

/** Dùng chung cho search, preview voucher và transaction giữ phòng. */
export async function quoteRoomNights(
  client: Pick<Client, 'roomTypeNightRate'>,
  type: { id: string; hotelId: string; basePrice: Prisma.Decimal },
  checkIn: Date,
  checkOut: Date,
) {
  const dates = range(
    checkIn.toISOString().slice(0, 10),
    new Date(checkOut.getTime() - DAY).toISOString().slice(0, 10),
    30,
  );
  const rates = await client.roomTypeNightRate.findMany({
    where: {
      roomTypeId: type.id,
      hotelId: type.hotelId,
      stayDate: { gte: checkIn, lt: checkOut },
    },
    select: { stayDate: true, price: true },
  });
  const byDate = new Map(
    rates.map((row) => [row.stayDate.toISOString().slice(0, 10), row.price]),
  );
  let subtotal = new Prisma.Decimal(0);
  const nightlyPrices: NightPrice[] = dates.map((date) => {
    const key = date.toISOString().slice(0, 10),
      override = byDate.get(key);
    const price = override ?? type.basePrice;
    if (!price.isFinite() || price.lte(0))
      throw new ConflictException('Giá phòng tại ngày đã chọn chưa hợp lệ');
    subtotal = subtotal.plus(price);
    return { date: key, price: price.toFixed(2), source: override ? 'CALENDAR' : 'BASE' };
  });
  return {
    subtotal,
    nightlyPrices,
    average: subtotal.div(dates.length).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
  };
}

@Injectable()
export class RateCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
  ) {}

  async calendar(actor: AuthenticatedUser, id: string, from: string, to: string) {
    const dates = range(from, to, 93);
    return this.prisma.$transaction(
      async (tx) => {
        const type = await this.access.roomType(actor, id, tx);
        const rates = await tx.roomTypeNightRate.findMany({
          where: { roomTypeId: id, hotelId: type.hotelId, stayDate: { in: dates } },
        });
        const byDate = new Map(
          rates.map((row) => [row.stayDate.toISOString().slice(0, 10), row.price]),
        );
        return {
          roomType: {
            id: type.id,
            hotelId: type.hotelId,
            name: type.name,
            basePrice: type.basePrice.toFixed(2),
            calendarVersion: type.calendarVersion,
          },
          data: dates.map((date) => {
            const key = date.toISOString().slice(0, 10),
              override = byDate.get(key);
            return {
              date: key,
              price: (override ?? type.basePrice).toFixed(2),
              overridden: Boolean(override),
            };
          }),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 },
    );
  }

  async change(
    actor: AuthenticatedUser,
    id: string,
    input: {
      from: string;
      to: string;
      weekdays: number[];
      operation: 'SET' | 'RESET';
      price?: string;
      expectedVersion: number;
    },
  ) {
    this.access.assertStaff(actor);
    const dates = range(input.from, input.to, 366).filter((date) =>
      input.weekdays.includes(date.getUTCDay()),
    );
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    if (input.from < today)
      throw new BadRequestException('Chỉ đổi giá từ hôm nay trở đi theo giờ Việt Nam');
    if (!dates.length)
      throw new BadRequestException(
        'Khoảng đã chọn không có ngày khớp các thứ được chọn',
      );
    let price: Prisma.Decimal | null = null;
    if (input.operation === 'SET') {
      if (typeof input.price !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(input.price))
        throw new BadRequestException('Nhập giá dương, tối đa 2 số lẻ');
      price = new Prisma.Decimal(input.price);
      if (price.lte(0)) throw new BadRequestException('Giá phòng phải lớn hơn 0');
    } else if (input.price !== undefined)
      throw new BadRequestException('Khôi phục giá cơ bản không được gửi giá mới');
    return writeBookingTransaction(this.prisma, async (tx) => {
      await this.access.roomType(actor, id, tx);
      await tx.$queryRaw`SELECT id FROM room_types WHERE id = ${id}::uuid FOR UPDATE`;
      const type = await this.access.roomType(actor, id, tx);
      await this.access.assertManage(actor, type.hotelId, tx);
      if (!type.isActive)
        throw new ConflictException('Cần bật hạng phòng trước khi đổi lịch giá');
      if (type.calendarVersion !== input.expectedVersion)
        throw new ConflictException(
          'Lịch giá vừa thay đổi. Bấm Làm mới lịch rồi thử lại',
        );
      const before = await tx.roomTypeNightRate.findMany({
        where: { roomTypeId: id, hotelId: type.hotelId, stayDate: { in: dates } },
      });
      if (input.operation === 'RESET') {
        if (!before.length)
          return { message: 'Các ngày đã chọn đang dùng giá cơ bản', changedDays: 0 };
        await tx.roomTypeNightRate.deleteMany({
          where: { roomTypeId: id, hotelId: type.hotelId, stayDate: { in: dates } },
        });
      } else {
        if (before.length === dates.length && before.every((row) => row.price.eq(price!)))
          return { message: 'Các ngày đã chọn đã có mức giá này', changedDays: 0 };
        const values = Prisma.join(
          dates.map(
            (date) => Prisma.sql`(${id}::uuid,
          ${type.hotelId}::uuid, ${date.toISOString().slice(0, 10)}::date, ${price!.toFixed(2)}::numeric, CURRENT_TIMESTAMP)`,
          ),
        );
        await tx.$executeRaw(Prisma.sql`INSERT INTO room_type_night_rates
          (room_type_id, hotel_id, stay_date, price, updated_at) VALUES ${values}
          ON CONFLICT (room_type_id, stay_date) DO UPDATE
          SET price = EXCLUDED.price, updated_at = CURRENT_TIMESTAMP`);
      }
      await tx.roomType.update({
        where: { id, calendarVersion: input.expectedVersion },
        data: { calendarVersion: { increment: 1 } },
      });
      await this.access.assertManage(actor, type.hotelId, tx);
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: `ROOM_TYPE_NIGHT_RATES_${input.operation}`,
          entityType: 'RoomType',
          entityId: id,
          beforeData: JSON.parse(
            JSON.stringify({ dates: before }),
          ) as Prisma.InputJsonObject,
          afterData: {
            hotelId: type.hotelId,
            from: input.from,
            to: input.to,
            dates: dates.map((date) => date.toISOString().slice(0, 10)),
            price: price?.toFixed(2) ?? null,
            calendarVersion: input.expectedVersion + 1,
          },
        },
      });
      return {
        message:
          input.operation === 'RESET'
            ? 'Đã khôi phục giá cơ bản cho ngày được chọn'
            : 'Đã lưu lịch giá online',
        changedDays: input.operation === 'RESET' ? before.length : dates.length,
      };
    });
  }
}