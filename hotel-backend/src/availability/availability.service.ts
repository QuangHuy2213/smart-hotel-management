import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  websiteAvailableRoomWhere,
  bookableHotelWhere,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { quoteRoomNights } from '../room-types/rate-calendar.service.js';
import { SearchAvailabilityDto } from './dto/search-availability.dto.js';

@Injectable()
export class AvailabilityService {
  constructor(private readonly prisma: PrismaService) { }

  async search(query: SearchAvailabilityDto) {
    const checkIn = this.parseDate(query.checkIn);
    const checkOut = this.parseDate(query.checkOut);
    this.validateDateRange(query.checkIn, query.checkOut, checkIn, checkOut);
    return this.prisma.$transaction(async (tx) => {
      const hotel = await tx.hotel.findFirst({
        where: { id: query.hotelId, ...bookableHotelWhere() },
        select: {
          id: true,
          name: true,
          slug: true,
          starRating: true,
          addressLine: true,
          checkInTime: true,
          checkOutTime: true,
        },
      });
      if (!hotel) {
        throw new NotFoundException('Không tìm thấy khách sạn đang nhận đặt phòng');
      }
      const availableRoomWhere = await websiteAvailableRoomWhere(
        tx, checkIn, checkOut, query.hotelId,
      );
      const roomTypes = await tx.roomType.findMany({
        where: {
          hotelId: query.hotelId,
          isActive: true,
          // Kiểm tra lại ở query đọc inventory nếu Partner vừa thay đổi.
          hotel: { is: bookableHotelWhere() },
          maxAdults: { gte: query.adults },
          maxChildren: { gte: query.children },
          rooms: { some: availableRoomWhere },
        },
        orderBy: { basePrice: 'asc' },
        select: {
          id: true,
          hotelId: true,
          name: true,
          slug: true,
          description: true,
          basePrice: true,
          maxAdults: true,
          maxChildren: true,
          bedType: true,
          bedCount: true,
          areaSqm: true,
          images: {
            take: 5,
            orderBy: { sortOrder: 'asc' },
            select: { id: true, url: true, altText: true, sortOrder: true },
          },
          amenities: {
            select: {
              amenity: {
                select: {
                  id: true,
                  code: true,
                  name: true,
                  icon: true,
                  category: true,
                },
              },
            },
          },
          rooms: { where: availableRoomWhere, select: { id: true } },
        },
      });
      const nights = this.calculateNights(checkIn, checkOut);
      const roomCount = query.roomCount ?? 1;
      const data = [];
      for (const { rooms, amenities, ...roomType } of roomTypes) {
        if (rooms.length < roomCount) continue;
        const quote = await quoteRoomNights(tx, roomType, checkIn, checkOut);
        data.push({
          ...roomType,
          amenities: amenities.map((item) => item.amenity),
          availableRoomCount: rooms.length,
          nights,
          nightlyPrices: quote.nightlyPrices,
          averageNightlyPrice: quote.average.toFixed(2),
          estimatedSubtotal: quote.subtotal.mul(roomCount).toFixed(2),
          currency: 'VND',
        });
      }
      data.sort((left, right) =>
        new Prisma.Decimal(left.estimatedSubtotal).cmp(right.estimatedSubtotal),
      );
      return {
        criteria: {
          hotelId: query.hotelId,
          checkIn: query.checkIn,
          checkOut: query.checkOut,
          adults: query.adults,
          children: query.children,
          roomCount,
          nights,
        },
        hotel,
        data,
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  private parseDate(value: string): Date {
    return new Date(`${value}T00:00:00.000Z`);
  }

  private validateDateRange(
    checkInValue: string,
    checkOutValue: string,
    checkIn: Date,
    checkOut: Date,
  ): void {
    if (
      Number.isNaN(checkIn.getTime()) ||
      checkIn.toISOString().slice(0, 10) !== checkInValue
    ) {
      throw new BadRequestException('Ngày nhận phòng không hợp lệ');
    }
    if (
      Number.isNaN(checkOut.getTime()) ||
      checkOut.toISOString().slice(0, 10) !== checkOutValue
    ) {
      throw new BadRequestException('Ngày trả phòng không hợp lệ');
    }
    const todayInVietnam = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (checkIn < this.parseDate(todayInVietnam)) {
      throw new BadRequestException('Ngày nhận phòng không được nằm trong quá khứ');
    }
    if (checkOut <= checkIn) {
      throw new BadRequestException('Ngày trả phòng phải sau ngày nhận phòng');
    }
    if (this.calculateNights(checkIn, checkOut) > 30) {
      throw new BadRequestException('Mỗi booking không được vượt quá 30 đêm');
    }
  }

  private calculateNights(checkIn: Date, checkOut: Date): number {
    const millisecondsPerDay = 24 * 60 * 60 * 1000;
    return Math.round((checkOut.getTime() - checkIn.getTime()) / millisecondsPerDay);
  }
}