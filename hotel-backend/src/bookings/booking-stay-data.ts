import { ConflictException } from '@nestjs/common';
import { Prisma, StayPricingUnit } from '../generated/prisma/client.js';

/** Các trường lưu duy nhất trên mỗi dòng phòng. */
export const bookingStayFields = {
  id: true,
  isPrimaryContact: true,
  guestName: true,
  guestEmail: true,
  guestPhone: true,
  specialRequest: true,
  guestProfiles: true,
  checkIn: true,
  checkOut: true,
  arrivalAt: true,
  departureAt: true,
  pricingUnit: true,
  billedUnits: true,
  nights: true,
  adults: true,
  children: true,
  subtotal: true,
} satisfies Prisma.BookingDetailSelect;

type StayLine = {
  id: string;
  isPrimaryContact: boolean;
  checkIn: Date;
  checkOut: Date;
  arrivalAt: Date | null;
  departureAt: Date | null;
  pricingUnit: StayPricingUnit;
  billedUnits: number | null;
  nights: number;
  adults: number;
  children: number;
  subtotal: Prisma.Decimal;
};

/** Tổng hợp để hiển thị API, không ghi lại các số này vào Booking. */
export function bookingStayData(booking: { details: readonly StayLine[] }) {
  const rows = [...booking.details].sort((a, b) =>
    Number(b.isPrimaryContact) - Number(a.isPrimaryContact) ||
    a.id.localeCompare(b.id),
  );
  const primary = rows[0];
  if (!primary) {
    throw new ConflictException('Đơn đặt phòng chưa có chi tiết phòng');
  }
  const first = (dates: Date[]) =>
    new Date(Math.min(...dates.map((date) => date.getTime())));
  const last = (dates: Date[]) =>
    new Date(Math.max(...dates.map((date) => date.getTime())));
  const arrivals = rows.flatMap((row) => row.arrivalAt ? [row.arrivalAt] : []);
  const departures = rows.flatMap((row) => row.departureAt ? [row.departureAt] : []);
  return {
    checkIn: first(rows.map((row) => row.checkIn)),
    checkOut: last(rows.map((row) => row.checkOut)),
    arrivalAt: arrivals.length ? first(arrivals) : null,
    departureAt: departures.length ? last(departures) : null,
    pricingUnit: primary.pricingUnit,
    billedUnits: primary.billedUnits,
    nights: primary.nights,
    adults: rows.reduce((sum, row) => sum + row.adults, 0),
    children: rows.reduce((sum, row) => sum + row.children, 0),
    subtotal: rows.reduce(
      (sum, row) => sum.plus(row.subtotal), new Prisma.Decimal(0),
    ),
  };
}

export type BookingWithStay<T> = T & ReturnType<typeof bookingStayData>;

export function withBookingStay<T extends { details: readonly StayLine[] }>(
  booking: T,
): BookingWithStay<T>;
export function withBookingStay<T extends { details: readonly StayLine[] }>(
  booking: T | null,
): BookingWithStay<T> | null;
export function withBookingStay<T extends { details: readonly StayLine[] }>(
  booking: T | null,
): BookingWithStay<T> | null {
  return booking === null ? null : { ...booking, ...bookingStayData(booking) };
}