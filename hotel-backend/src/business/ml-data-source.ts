import type { PrismaClient, Prisma } from '../generated/prisma/client.js';
import { bookableHotelWhere } from '../hotel-access/hotel-booking-policy.js';

// One source of truth for the V3 export and live quality dashboard.
export const ML_WINDOW_DAYS = 180;
export const ML_EVENT_LIMIT = 100000;
export const ML_CATALOG_LIMIT = 300;
export const ML_EVENT_TYPES = ['VIEW', 'CLICK', 'FAVORITE', 'UNFAVORITE', 'BOOKING', 'REVIEW'] as const;
export const ML_ROOM_WHERE = {
  isActive: true,
  rooms: { some: { isActive: true, status: { notIn: ['MAINTENANCE', 'OUT_OF_SERVICE'] } } },
} satisfies Prisma.RoomTypeWhereInput;
export const mlCustomerWhere = { role: 'CUSTOMER', status: 'ACTIVE', recommendationsEnabled: true } satisfies Prisma.UserWhereInput;
export const mlWindowStart = (now: Date) => new Date(now.getTime() - ML_WINDOW_DAYS * 86400000);
export function readMlEvents(prisma: PrismaClient, now: Date) {
  return prisma.userInteraction.findMany({
    where: { hotelId: { not: null }, user: { is: mlCustomerWhere },
      occurredAt: { gte: mlWindowStart(now), lte: now }, type: { in: [...ML_EVENT_TYPES] } },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: ML_EVENT_LIMIT + 1,
    select: { userId: true, hotelId: true, type: true, occurredAt: true },
  });
}
export function readMlCatalog(prisma: PrismaClient) {
  return prisma.hotel.findMany({
    where: { ...bookableHotelWhere(), roomTypes: { some: ML_ROOM_WHERE } },
    orderBy: [{ reviewCount: 'desc' }, { averageRating: 'desc' }, { id: 'asc' }], take: ML_CATALOG_LIMIT,
    select: { id: true, provinceCode: true, amenities: { select: { amenityId: true } },
      roomTypes: { where: ML_ROOM_WHERE, orderBy: [{ basePrice: 'asc' }, { id: 'asc' }], take: 1, select: { basePrice: true } } },
  });
}
