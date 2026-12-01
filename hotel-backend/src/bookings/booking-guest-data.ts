import { Prisma } from '../generated/prisma/client.js';

export const bookingGuestFields = {
  id: true,
  guestName: true,
  guestEmail: true,
  guestPhone: true,
  specialRequest: true,
  guestProfiles: true,
  isPrimaryContact: true,
} satisfies Prisma.BookingDetailSelect;

export const bookingGuestSelect = {
  details: { select: bookingGuestFields },
} satisfies Prisma.BookingSelect;

type GuestDetail = {
  id: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  specialRequest: string | null;
  guestProfiles: Prisma.JsonValue;
  isPrimaryContact: boolean;
};

/** Thông tin tổng hợp cho các response cũ; không lưu lại ở Booking. */
export function bookingGuestData(
  booking: { details: readonly GuestDetail[] },
) {
  const details = [...booking.details].sort((a, b) =>
    Number(b.isPrimaryContact) - Number(a.isPrimaryContact) ||
    a.id.localeCompare(b.id),
  );
  const primary = details[0];
  return {
    guestName: primary?.guestName ?? '',
    guestEmail: primary?.guestEmail ?? '',
    guestPhone: primary?.guestPhone ?? '',
    specialRequest: primary?.specialRequest ?? null,
    primaryDetailId: primary?.id ?? null,
    guestProfiles: details.flatMap((detail) =>
      Array.isArray(detail.guestProfiles) ? detail.guestProfiles : [],
    ),
  };
}