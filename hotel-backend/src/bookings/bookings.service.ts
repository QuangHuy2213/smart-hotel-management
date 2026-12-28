import {
  BadRequestException,
  ConflictException,
  GoneException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  BookingStatus,
  InteractionType,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
} from '../generated/prisma/client.js';
import {
  assertHeldRoomsBookable,
  assertHotelAcceptsBooking,
  websiteAvailableRoomWhere,
  bookableHotelWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { quoteRoomNights } from '../room-types/rate-calendar.service.js';
import { normalizeVoucherCode, resolveHotelVoucher, } from '../vouchers/vouchers.service.js';
import { bookingGuestData } from './booking-guest-data.js';
import {
  bookingStayFields,
  withBookingStay,
  type BookingWithStay,
} from './booking-stay-data.js';
import { cancellationPolicy, inputJson } from './cancellation-policy.js';
import { CancelBookingDto } from './dto/cancel-booking.dto.js';
import { ConfirmBookingDto } from './dto/confirm-booking.dto.js';
import { CreateBookingHoldDto, getBookingRoomSelections } from './dto/create-booking-hold.dto.js';
import { QueryMyBookingsDto } from './dto/query-my-bookings.dto.js';
const holdBookingInclude = {
  hotel: {
    select: {
      id: true,
      name: true,
      slug: true,
      addressLine: true,
    },
  },
  details: {
    orderBy: [
      { isPrimaryContact: 'desc' },
      { roomTypeId: 'asc' },
      { room: { roomNumber: 'asc' } },
      { id: 'asc' },
    ],
    include: {
      room: {
        select: {
          id: true,
          roomNumber: true,
          floor: true,
          status: true,
          roomType: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
        },
      },
    },
  },
} satisfies Prisma.BookingInclude;
type HoldBooking = BookingWithStay<Prisma.BookingGetPayload<{
  include: typeof holdBookingInclude;
}>>;
@Injectable()
export class BookingsService {
  constructor(private readonly prisma: PrismaService, private readonly configService: ConfigService) { }
  async createHold(userId: string, dto: CreateBookingHoldDto) {
    const checkIn = this.parseDate(dto.checkIn);
    const checkOut = this.parseDate(dto.checkOut);
    this.validateDateRange(dto.checkIn, dto.checkOut, checkIn, checkOut);
    const requestedVoucher = dto.voucherCode === undefined ? '' : normalizeVoucherCode(dto.voucherCode);
    const selections = getBookingRoomSelections(dto);
    const plans = selections.flatMap((selection) =>
      Array.from({ length: selection.roomCount }, () => ({
        roomTypeId: selection.roomTypeId,
        adults: selection.adults,
        children: selection.children,
      })),
    );
    const roomCount = plans.length;
    const guestCapacity = plans.reduce(
      (total, plan) => total + plan.adults + plan.children, 0,
    );
    if (dto.roomGuests && dto.roomGuests.length !== roomCount)
      throw new BadRequestException('Nhập người đại diện cho từng phòng đã chọn');
    const roomGuests = Array.from({ length: roomCount }, (_, index) => {
      const guest = dto.roomGuests?.[index] ?? dto;
      const result = {
        guestName: guest.guestName.trim(),
        guestEmail: guest.guestEmail.trim().toLowerCase(),
        guestPhone: guest.guestPhone.trim(),
        specialRequest: guest.specialRequest?.trim() || null,
      };
      if (result.guestName.length < 2 || !result.guestEmail ||
        !/^\+?[0-9]{9,15}$/.test(result.guestPhone))
        throw new BadRequestException('Tên, email và điện thoại đại diện phòng chưa hợp lệ');
      return result;
    });
    const travellerIds = [...(dto.savedTravellerIds ?? [])].sort();
    if (travellerIds.length > guestCapacity - (dto.roomGuests ? roomCount : 1))
      throw new BadRequestException('Số người đi cùng vượt số khách còn lại sau khách lưu trú chính');
    const holdTtlSeconds = this.getHoldTtlSeconds();
    for (let attempt = 0;attempt < 3;attempt += 1) {
      try {
        return await writeBookingTransaction(this.prisma, async (tx) => {
          const now = new Date();
          const roomTypes = await tx.roomType.findMany({
            where: {
              id: { in: selections.map((selection) => selection.roomTypeId) },
              isActive: true,
              hotel: { is: bookableHotelWhere() },
            },
            select: {
              id: true,
              hotelId: true,
              name: true,
              slug: true,
              basePrice: true,
              maxAdults: true,
              maxChildren: true,
            },
          });
          if (roomTypes.length !== selections.length) {
            throw new NotFoundException('Có hạng phòng không còn nhận đặt chỗ');
          }
          const roomType = roomTypes[0];
          const typesById = new Map(roomTypes.map((type) => [type.id, type]));
          if (roomTypes.some((type) => type.hotelId !== roomType.hotelId)) {
            throw new BadRequestException('Các phòng trong một đơn phải cùng khách sạn');
          }
          for (const selection of selections) {
            const type = typesById.get(selection.roomTypeId)!;
            if (selection.adults > type.maxAdults ||
                selection.children > type.maxChildren) {
              throw new BadRequestException(`Số khách vượt sức chứa ${type.name}`);
            }
          }
          // Dọn hold hết hạn trong đúng hotel đã kiểm tra điều kiện.
          await tx.booking.updateMany({
            where: {
              hotelId: roomType.hotelId,
              status: BookingStatus.PENDING_PAYMENT,
              holdExpiresAt: { lte: now }
            },
            data: { status: BookingStatus.EXPIRED }
          });
          const existingHold = await tx.booking.findFirst({
            where: {
              AND: [
                {
                  userId,
                  hotelId: roomType.hotelId,
                  status: BookingStatus.PENDING_PAYMENT,
                  holdExpiresAt: { gt: now },
                  details: { some: { checkIn, checkOut } }
                },
                {
                  details: {
                    some: {
                      checkIn,
                      checkOut
                    }
                  }
                }
              ]
            },
            include: holdBookingInclude
          }).then(row => withBookingStay(row));
          if (existingHold) {
            const saved = existingHold.voucherSnapshot;
            const savedCode = saved &&
              typeof saved === 'object' &&
              !Array.isArray(saved) &&
              typeof saved.code === 'string'
              ? saved.code
              : '';
            if (savedCode !== requestedVoucher)
              throw new ConflictException('Lượt giữ hiện tại đã chốt ưu đãi khác. Hủy lượt giữ cũ trước khi đổi mã.');
            const requestedRooms = plans.map((plan, index) => JSON.stringify({
              roomTypeId: plan.roomTypeId,
              adults: plan.adults,
              children: plan.children,
              ...roomGuests[index],
              isPrimaryContact: index === 0,
            })).sort();
            const heldRooms = existingHold.details.map((detail) => JSON.stringify({
              roomTypeId: detail.roomTypeId,
              adults: detail.adults,
              children: detail.children,
              guestName: detail.guestName,
              guestEmail: detail.guestEmail,
              guestPhone: detail.guestPhone,
              specialRequest: detail.specialRequest,
              isPrimaryContact: detail.isPrimaryContact,
            })).sort();
            if (JSON.stringify(requestedRooms) !== JSON.stringify(heldRooms) ||
              existingHold.details.some((detail) =>
                detail.checkIn.getTime() !== checkIn.getTime() ||
                detail.checkOut.getTime() !== checkOut.getTime()))
              throw new ConflictException('Bạn có lượt giữ cùng lịch với thông tin khác. Hủy lượt giữ cũ trước khi thay đổi.');
            const savedIds = Array.isArray(bookingGuestData(existingHold).guestProfiles)
              ? bookingGuestData(existingHold).guestProfiles
                .flatMap((p) => p &&
                  typeof p === 'object' &&
                  !Array.isArray(p) &&
                  typeof p.savedTravellerId === 'string'
                  ? [p.savedTravellerId]
                  : [])
                .sort()
              : [];
            if (JSON.stringify(savedIds) !== JSON.stringify(travellerIds))
              throw new ConflictException('Lượt giữ đã lưu người đi cùng khác. Hủy lượt giữ trước khi thay đổi.');
            await assertHeldRoomsBookable(tx, existingHold);
            return {
              message: 'Bạn đã có một lượt giữ phòng còn hiệu lực',
              hold: this.formatHold(existingHold),
            };
          }
          const availableRoomWhere = await websiteAvailableRoomWhere(tx, checkIn, checkOut, roomType.hotelId);
          const nights = this.calculateNights(checkIn, checkOut);
          const allocated = new Map<string, Array<{ id: string }>>();
          const quotes = new Map<string, Awaited<ReturnType<typeof quoteRoomNights>>>();
          let subtotal = new Prisma.Decimal(0);
          for (const type of [...roomTypes].sort((a, b) => a.id.localeCompare(b.id))) {
            const selection = selections.find((item) => item.roomTypeId === type.id)!;
            const rooms = await tx.room.findMany({
              where: {
                hotelId: type.hotelId,
                roomTypeId: type.id,
                ...availableRoomWhere,
              },
              orderBy: [{ roomNumber: 'asc' }, { id: 'asc' }],
              take: selection.roomCount,
              select: { id: true },
            });
            if (rooms.length < selection.roomCount) {
              throw new ConflictException(`Hạng ${type.name} không còn đủ phòng`);
            }
            const quote = await quoteRoomNights(tx, type, checkIn, checkOut);
            allocated.set(type.id, rooms);
            quotes.set(type.id, quote);
            subtotal = subtotal.plus(quote.subtotal.mul(selection.roomCount));
          }
          if (subtotal.gt('9999999999999.99'))
            throw new BadRequestException('Tổng tiền vượt giới hạn cho một booking');
          if (dto.expectedSubtotal !== undefined && !subtotal.eq(dto.expectedSubtotal))
            throw new ConflictException('Giá phòng vừa thay đổi. Vui lòng tìm lại phòng để xác nhận giá mới trước khi giữ');
          const appliedVoucher = requestedVoucher
            ? await resolveHotelVoucher(tx, {
              userId,
              hotelId: roomType.hotelId,
              code: requestedVoucher,
              subtotal,
              nights,
            }, true)
            : null;
          const discount = appliedVoucher?.discount ?? new Prisma.Decimal(0);
          const policyHotel = await tx.hotel.findUniqueOrThrow({
            where: { id: roomType.hotelId },
            select: {
              cancellationPolicy: true,
              cancellationPolicyVersion: true,
              checkInTime: true,
            },
          });
          if (dto.expectedCancellationPolicyVersion !== undefined &&
            dto.expectedCancellationPolicyVersion !==
            policyHotel.cancellationPolicyVersion)
            throw new ConflictException('Chính sách hủy vừa thay đổi. Vui lòng xem lại điều kiện trước khi đặt.');
          const travellers = travellerIds.length
            ? await tx.savedTraveller.findMany({
              where: { id: { in: travellerIds }, userId },
            })
            : [];
          if (travellers.length !== travellerIds.length)
            throw new BadRequestException('Người đi cùng không thuộc danh sách của bạn');
          const savedCancellationPolicy = cancellationPolicy(policyHotel.cancellationPolicy, policyHotel.cancellationPolicyVersion);
          const profilesByRoom: Prisma.InputJsonObject[][] = roomGuests.map((guest, index) => dto.roomGuests || index === 0
            ? [{ fullName: guest.guestName, phone: guest.guestPhone }]
            : []);
          for (const person of travellers) {
            const roomProfiles = profilesByRoom.find((profiles) => profiles.length < plans[profilesByRoom.indexOf(profiles)].adults + plans[profilesByRoom.indexOf(profiles)].children);
            if (!roomProfiles)
              throw new BadRequestException('Số người đi cùng vượt sức chứa các phòng');
            roomProfiles.push({
              savedTravellerId: person.id,
              fullName: person.fullName,
              ...(person.dateOfBirth ? {
                dateOfBirth: person.dateOfBirth.toISOString().slice(0, 10),
              } : {}),
              ...(person.gender ? { gender: person.gender } : {}),
              ...(person.nationality ? { nationality: person.nationality } : {}),
              ...(person.phone ? { phone: person.phone } : {}),
            });
          }
          const booking = await tx.booking.create({
            data: {
              cancellationPolicySnapshot: inputJson({
                ...savedCancellationPolicy,
                checkInTime: policyHotel.checkInTime.toISOString().slice(11, 19),
              }),
              code: this.createBookingCode(),
              userId,
              hotelId: roomType.hotelId,
              discountAmount: discount,
              taxAmount: 0,
              totalAmount: subtotal.minus(discount),
              ...(appliedVoucher && {
                voucherId: appliedVoucher.voucherId,
                voucherSnapshot: appliedVoucher.snapshot,
              }),
              currency: 'VND',
              status: BookingStatus.PENDING_PAYMENT,
              holdToken: randomUUID(),
              holdExpiresAt: new Date(Date.now() + holdTtlSeconds * 1000),
              details: {
                create: plans.map((plan, index) => {
                  const room = allocated.get(plan.roomTypeId)!.shift()!;
                  const quote = quotes.get(plan.roomTypeId)!;
                  return {
                    checkIn,
                    checkOut,
                    nights,
                    ...roomGuests[index],
                    guestProfiles: profilesByRoom[index],
                    isPrimaryContact: index === 0,
                    roomId: room.id,
                    roomTypeId: plan.roomTypeId,
                    adults: plan.adults,
                    children: plan.children,
                    pricePerNight: quote.average,
                    nightlyPrices: quote.nightlyPrices.map((row) => ({ ...row })),
                    subtotal: quote.subtotal,
                  };
                }).sort((a, b) => a.roomId.localeCompare(b.roomId))
              }
            },
            include: holdBookingInclude
          }).then(row => withBookingStay(row));
          return {
            message: `Giữ phòng thành công trong ${Math.floor(holdTtlSeconds / 60)} phút`,
            hold: this.formatHold(booking),
          };
        });
      }
      catch (error: unknown) {
        if (this.isBookingConflict(error)) {
          if (attempt < 2)
            continue;
          throw new ConflictException('Phòng vừa được khách hàng khác giữ. Vui lòng chọn lại.');
        }
        throw error;
      }
    }
    throw new ConflictException('Không thể giữ phòng. Vui lòng thử lại.');
  }
  async confirmBooking(userId: string, dto: ConfirmBookingDto) {
    if (dto.paymentMethod !== PaymentMethod.CASH) {
      throw new BadRequestException('Endpoint này chỉ xác nhận thanh toán CASH. VNPAY phải được xác nhận qua IPN của cổng thanh toán.');
    }
    const booking = await this.findHoldForUser(userId, dto.holdToken);
    if (booking.status === BookingStatus.EXPIRED) {
      throw new GoneException('Lượt giữ phòng đã hết hạn');
    }
    if (booking.status === BookingStatus.CANCELLED) {
      throw new GoneException('Lượt giữ phòng đã bị hủy');
    }
    if (booking.status !== BookingStatus.PENDING_PAYMENT) {
      throw new ConflictException(`Booking không thể xác nhận ở trạng thái ${booking.status}`);
    }
    await assertHotelAcceptsBooking(this.prisma, booking.hotelId);
    const now = new Date();
    if (!booking.holdExpiresAt || booking.holdExpiresAt <= now) {
      await this.prisma.booking.updateMany({
        where: {
          id: booking.id,
          status: BookingStatus.PENDING_PAYMENT
        },
        data: {
          status: BookingStatus.EXPIRED,
        }
      });
      throw new GoneException('Lượt giữ phòng đã hết hạn');
    }
    const result = await writeBookingTransaction(this.prisma, async (transaction) => {
      const current = await transaction.booking.findFirst({
        where: {
          id: booking.id, userId, holdToken: dto.holdToken
        },
        include: holdBookingInclude
      }).then(row => withBookingStay(row));
      if (!current) {
        throw new GoneException('Lượt giữ phòng không còn hiệu lực');
      }
      await assertHotelAcceptsBooking(transaction, current.hotelId);
      await assertHeldRoomsBookable(transaction, current);
      const now = new Date();
      if (current.status !== BookingStatus.PENDING_PAYMENT ||
        !current.holdExpiresAt ||
        current.holdExpiresAt <= now) {
        throw new GoneException('Lượt giữ phòng đã hết hạn hoặc không còn hiệu lực');
      }
      const updated = await transaction.booking.updateMany({
        where: {
          id: current.id,
          userId,
          status: BookingStatus.PENDING_PAYMENT,
          holdExpiresAt: {
            gt: now,
          }
        },
        data: {
          status: BookingStatus.CONFIRMED,
          confirmedAt: now,
          holdToken: null,
          holdExpiresAt: null,
        }
      });
      if (updated.count !== 1) {
        throw new GoneException('Lượt giữ phòng đã hết hạn hoặc không còn hiệu lực');
      }
      const payment = await transaction.payment.upsert({
        where: {
          idempotencyKey: `cash-booking-${current.id}`,
        },
        update: {},
        create: {
          bookingId: current.id,
          idempotencyKey: `cash-booking-${current.id}`,
          method: PaymentMethod.CASH,
          status: PaymentStatus.PENDING,
          amount: current.totalAmount,
          currency: current.currency,
          providerResponse: {
            note: 'Thanh toán tiền mặt tại khách sạn',
          },
        },
        select: {
          id: true,
          bookingId: true,
          method: true,
          status: true,
          amount: true,
          currency: true,
          paidAt: true,
          createdAt: true,
        },
      });
      const confirmedBooking = await transaction.booking.findUniqueOrThrow({
        where: {
          id: current.id
        },
        include: holdBookingInclude
      }).then(row => withBookingStay(row));
      // BOOKING được ghi nhận tại thời điểm xác nhận đặt phòng,
      // dù thanh toán CASH vẫn đang chờ thu tại khách sạn.
      // Điều kiện updateMany ở trên bảo đảm chỉ yêu cầu xác nhận
      // đầu tiên mới có thể tạo interaction và sự kiện outbox.
      const roomTypeIds = [
        ...new Set(confirmedBooking.details.map((detail) => detail.roomTypeId)),
      ];
      await transaction.userInteraction.create({
        data: {
          userId,
          sessionId: `user:${userId}`,
          hotelId: confirmedBooking.hotelId,
          roomTypeId: roomTypeIds.length === 1 ? roomTypeIds[0] : null,
          type: InteractionType.BOOKING,
          weight: 5,
          metadata: {
            source: 'bookings_cash',
            bookingId: confirmedBooking.id,
            paymentId: payment.id,
            paymentMethod: PaymentMethod.CASH,
            roomTypeIds,
          },
        },
      });
      await transaction.outboxEvent.create({
        data: {
          aggregateType: 'Booking',
          aggregateId: confirmedBooking.id,
          eventType: 'booking.confirmed',
          payload: {
            bookingId: confirmedBooking.id,
            bookingCode: confirmedBooking.code,
            userId,
            hotelId: confirmedBooking.hotelId,
            roomIds: confirmedBooking.details.map((detail) => detail.roomId),
            status: confirmedBooking.status,
            paymentId: payment.id,
            paymentMethod: payment.method,
            paymentStatus: payment.status,
            totalAmount: confirmedBooking.totalAmount.toString(),
            currency: confirmedBooking.currency,
            confirmedAt: confirmedBooking.confirmedAt?.toISOString() ?? null,
          },
        },
      });
      return {
        booking: confirmedBooking,
        payment,
      };
    });
    const rooms = result.booking.details.map((detail) => ({
      bookingDetailId: detail.id,
      guestName: detail.guestName,
      guestEmail: detail.guestEmail,
      guestPhone: detail.guestPhone,
      specialRequest: detail.specialRequest,
      isPrimaryContact: detail.isPrimaryContact,
      adults: detail.adults,
      children: detail.children,
      room: {
        id: detail.room.id,
        roomNumber: detail.room.roomNumber,
        floor: detail.room.floor,
      },
      roomType: detail.room.roomType,
      pricePerNight: detail.pricePerNight.toString(),
      nightlyPrices: detail.nightlyPrices,
      subtotal: detail.subtotal.toString(),
    }));
    const primaryRoom = rooms[0] ?? null;
    return {
      message: 'Xác nhận booking thành công. Khách hàng sẽ thanh toán tiền mặt tại khách sạn.',
      booking: {
        id: result.booking.id,
        code: result.booking.code,
        status: result.booking.status,
        guestName: bookingGuestData(result.booking).guestName,
        guestEmail: bookingGuestData(result.booking).guestEmail,
        guestPhone: bookingGuestData(result.booking).guestPhone,
        confirmedAt: result.booking.confirmedAt,
        hotel: result.booking.hotel,
        rooms,
        // Giữ tương thích với frontend cũ.
        room: primaryRoom?.room ?? null,
        roomType: primaryRoom?.roomType ?? null,
        pricing: {
          pricePerNight: primaryRoom?.pricePerNight ?? null,
          subtotal: result.booking.subtotal.toString(),
          discountAmount: result.booking.discountAmount.toString(),
          taxAmount: result.booking.taxAmount.toString(),
          totalAmount: result.booking.totalAmount.toString(),
          currency: result.booking.currency,
        },
        details: {
          some: {
            checkIn: result.booking.checkIn,
            checkOut: result.booking.checkOut,
            adults: result.booking.adults,
            children: result.booking.children,
            nights: result.booking.nights
          }
        }
      },
      payment: {
        id: result.payment.id,
        method: result.payment.method,
        status: result.payment.status,
        amount: result.payment.amount.toString(),
        currency: result.payment.currency,
        paidAt: result.payment.paidAt,
        createdAt: result.payment.createdAt,
        note: 'PENDING là đúng vì khách chưa trả tiền mặt tại khách sạn',
      },
    };
  }
  async findMyBookings(userId: string, query: QueryMyBookingsDto) {
    await this.expireOldHolds(userId);
    const { status, page, limit, group } = query;
    const skip = (page - 1) * limit;
    const where: Prisma.BookingWhereInput = {
      userId,
      ...(group === 'CURRENT' ? { status: { in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] } }
        : group === 'COMPLETED' ? { status: BookingStatus.CHECKED_OUT }
        : group === 'CLOSED' ? { status: { in: [BookingStatus.CANCELLED, BookingStatus.EXPIRED, BookingStatus.NO_SHOW] } }
        : status ? { status } : {}),
    };
    const [bookings, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          createdAt: 'desc',
        },
        include: {
          hotel: {
            select: {
              id: true,
              name: true,
              slug: true,
              addressLine: true,
            },
          },
          details: {
            orderBy: {
              createdAt: 'asc',
            },
            include: {
              room: {
                select: {
                  id: true,
                  roomNumber: true,
                  floor: true,
                  roomType: {
                    select: {
                      id: true,
                      name: true,
                      slug: true,
                      images: {
                        take: 1,
                        orderBy: {
                          sortOrder: 'asc',
                        },
                        select: {
                          id: true,
                          url: true,
                          altText: true,
                        },
                      },
                    },
                  },
                },
              },
            }
          },
          payments: {
            where: { purpose: PaymentPurpose.ROOM_BOOKING },
            take: 1,
            orderBy: {
              createdAt: 'desc',
            },
            select: {
              id: true,
              method: true,
              status: true,
              amount: true,
              currency: true,
              paidAt: true,
              createdAt: true,
            },
          }
        }
      }).then(rows => rows.map(row => withBookingStay(row))),
      this.prisma.booking.count({
        where
      }),
    ]);
    const data = bookings.map((booking) => {
      const latestPayment = booking.payments[0] ?? null;
      const remainingSeconds = booking.status === BookingStatus.PENDING_PAYMENT && booking.holdExpiresAt
        ? Math.max(0, Math.ceil((booking.holdExpiresAt.getTime() - Date.now()) / 1000))
        : 0;
      const rooms = booking.details.map((detail) => ({
        bookingDetailId: detail.id,
        guestName: detail.guestName,
        guestEmail: detail.guestEmail,
        guestPhone: detail.guestPhone,
        specialRequest: detail.specialRequest,
        isPrimaryContact: detail.isPrimaryContact,
        adults: detail.adults,
        children: detail.children,
        pricePerNight: detail.pricePerNight.toString(),
        nightlyPrices: detail.nightlyPrices,
        subtotal: detail.subtotal.toString(),
        room: {
          id: detail.room.id,
          roomNumber: detail.room.roomNumber,
          floor: detail.room.floor,
        },
        roomType: {
          id: detail.room.roomType.id,
          name: detail.room.roomType.name,
          slug: detail.room.roomType.slug,
          thumbnail: detail.room.roomType.images[0] ?? null,
        },
      }));
      const primaryRoom = rooms[0] ?? null;
      return {
        id: booking.id,
        code: booking.code,
        status: booking.status,
        checkIn: booking.checkIn,
        checkOut: booking.checkOut,
        adults: booking.adults,
        children: booking.children,
        nights: booking.nights,
        totalAmount: booking.totalAmount.toString(),
        currency: booking.currency,
        holdToken: booking.holdToken,
        holdExpiresAt: booking.holdExpiresAt,
        remainingSeconds,
        confirmedAt: booking.confirmedAt,
        cancelledAt: booking.cancelledAt,
        createdAt: booking.createdAt,
        hotel: booking.hotel,
        rooms,
        // Giữ tương thích với frontend cũ.
        room: primaryRoom?.room ?? null,
        roomType: primaryRoom?.roomType ?? null,
        latestPayment: latestPayment
          ? {
            ...latestPayment,
            amount: latestPayment.amount.toString(),
          }
          : null,
      };
    });
    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
  async findMyBooking(userId: string, bookingId: string) {
    await this.expireOldHolds(userId);
    const booking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        userId
      },
      include: {
        hotel: {
          select: {
            id: true,
            name: true,
            slug: true,
            addressLine: true,
            phone: true,
            email: true,
            checkInTime: true,
            checkOutTime: true,
            province: {
              select: {
                code: true,
                name: true,
              },
            },
            district: {
              select: {
                code: true,
                name: true,
              },
            },
          },
        },
        details: {
          orderBy: {
            createdAt: 'asc',
          },
          include: {
            room: {
              select: {
                id: true,
                roomNumber: true,
                floor: true,
                status: true,
                roomType: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    description: true,
                    bedType: true,
                    bedCount: true,
                    areaSqm: true,
                    maxAdults: true,
                    maxChildren: true,
                    images: {
                      orderBy: {
                        sortOrder: 'asc',
                      },
                      select: {
                        id: true,
                        url: true,
                        altText: true,
                        sortOrder: true,
                      },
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
                  },
                },
              },
            },
          }
        },
        payments: {
          where: { purpose: PaymentPurpose.ROOM_BOOKING },
          orderBy: {
            createdAt: 'desc',
          },
          select: {
            id: true,
            method: true,
            status: true,
            amount: true,
            currency: true,
            providerTransactionId: true,
            paidAt: true,
            failedAt: true,
            createdAt: true,
            updatedAt: true,
          },
        }
      }
    }).then(row => withBookingStay(row));
    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking');
    }
    const remainingSeconds = booking.status === BookingStatus.PENDING_PAYMENT && booking.holdExpiresAt
      ? Math.max(0, Math.ceil((booking.holdExpiresAt.getTime() - Date.now()) / 1000))
      : 0;
    const rooms = booking.details.map((detail) => ({
      bookingDetailId: detail.id,
      guestName: detail.guestName,
      guestEmail: detail.guestEmail,
      guestPhone: detail.guestPhone,
      specialRequest: detail.specialRequest,
      isPrimaryContact: detail.isPrimaryContact,
      adults: detail.adults,
      children: detail.children,
      room: {
        id: detail.room.id,
        roomNumber: detail.room.roomNumber,
        floor: detail.room.floor,
        status: detail.room.status,
      },
      roomType: {
        id: detail.room.roomType.id,
        name: detail.room.roomType.name,
        slug: detail.room.roomType.slug,
        description: detail.room.roomType.description,
        bedType: detail.room.roomType.bedType,
        bedCount: detail.room.roomType.bedCount,
        areaSqm: detail.room.roomType.areaSqm?.toString() ?? null,
        maxAdults: detail.room.roomType.maxAdults,
        maxChildren: detail.room.roomType.maxChildren,
        images: detail.room.roomType.images,
        amenities: detail.room.roomType.amenities.map((item) => item.amenity),
      },
      pricing: {
        pricePerNight: detail.pricePerNight.toString(),
        nightlyPrices: detail.nightlyPrices,
        subtotal: detail.subtotal.toString(),
      },
    }));
    const primaryRoom = rooms[0] ?? null;
    return {
      id: booking.id,
      code: booking.code,
      status: booking.status,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      adults: booking.adults,
      children: booking.children,
      guest: {
        name: bookingGuestData(booking).guestName,
        email: bookingGuestData(booking).guestEmail,
        phone: bookingGuestData(booking).guestPhone,
        specialRequest: bookingGuestData(booking).specialRequest,
      },
      hold: {
        token: booking.holdToken,
        expiresAt: booking.holdExpiresAt,
        remainingSeconds,
      },
      hotel: booking.hotel,
      rooms,
      // Giữ tương thích với frontend cũ.
      room: primaryRoom?.room ?? null,
      roomType: primaryRoom?.roomType ?? null,
      pricing: {
        nights: booking.nights,
        pricePerNight: primaryRoom?.pricing.pricePerNight ?? null,
        subtotal: booking.subtotal.toString(),
        discountAmount: booking.discountAmount.toString(),
        taxAmount: booking.taxAmount.toString(),
        totalAmount: booking.totalAmount.toString(),
        currency: booking.currency,
      },
      payments: booking.payments.map((payment) => ({
        ...payment,
        amount: payment.amount.toString(),
      })),
      timeline: {
        createdAt: booking.createdAt,
        updatedAt: booking.updatedAt,
        confirmedAt: booking.confirmedAt,
        checkedInAt: booking.checkedInAt,
        checkedOutAt: booking.checkedOutAt,
        cancelledAt: booking.cancelledAt,
        cancellationReason: booking.cancellationReason,
      },
    };
  }
  async cancelBooking(userId: string, bookingId: string, dto: CancelBookingDto) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const found = await tx.booking.findFirst({
        where: {
          id: bookingId, userId
        },
        select: {
          id: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (!found)
        throw new NotFoundException('Không tìm thấy booking');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const booking = await tx.booking.findFirstOrThrow({
        where: {
          id: bookingId, userId
        },
        include: {
          payments: { where: { purpose: PaymentPurpose.ROOM_BOOKING } },
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (booking.status === BookingStatus.CANCELLED)
        return { message: 'Booking đã được hủy trước đó', booking };
      if (booking.status === BookingStatus.EXPIRED)
        throw new GoneException('Lượt giữ đã hết hạn');
      if (![BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED].includes(booking.status as 'PENDING_PAYMENT' | 'CONFIRMED'))
        throw new ConflictException('Chỉ hủy đơn chưa nhận phòng');
      if (await tx.bookingCancellation.count({ where: { bookingId, state: 'REQUESTED' } }))
        throw new ConflictException('Đơn đang có yêu cầu hủy. Theo dõi hoặc rút yêu cầu hiện tại trước.');
      if (booking.payments.some((p) => [
        PaymentStatus.SUCCESS,
        PaymentStatus.PARTIALLY_REFUNDED,
        PaymentStatus.REFUNDED,
      ].includes(p.status as 'SUCCESS' | 'PARTIALLY_REFUNDED' | 'REFUNDED')))
        throw new ConflictException('Đơn đã thu tiền. Vui lòng gửi yêu cầu hủy và hoàn tiền.');
      if (booking.payments.some((p) => p.method === PaymentMethod.VNPAY && p.status === PaymentStatus.PENDING))
        throw new ConflictException('Giao dịch VNPay đang chờ kết quả. Kiểm tra thanh toán trước khi hủy.');
      const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
      if (booking.checkIn.toISOString().slice(0, 10) <= today)
        throw new ConflictException('Vui lòng gửi yêu cầu để khách sạn xử lý khi đã đến ngày nhận phòng');
      const now = new Date();
      const row = await tx.booking.update({
        where: {
          id: bookingId
        },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: now,
          cancellationReason: dto.reason?.trim() || 'Khách hàng chủ động hủy',
          holdToken: null,
          holdExpiresAt: null
        },
        select: {
          id: true,
          code: true,
          status: true,
          totalAmount: true,
          currency: true,
          cancelledAt: true,
          cancellationReason: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      const result = await tx.payment.updateMany({
        where: { bookingId, status: PaymentStatus.PENDING },
        data: { status: PaymentStatus.FAILED, failedAt: now },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'Booking',
          aggregateId: bookingId,
          eventType: 'booking.cancelled',
          payload: { bookingId },
        },
      });
      return {
        message: 'Hủy booking thành công',
        booking: {
          ...row, totalAmount: row.totalAmount.toString()
        },
        payment: {
          cancelledPaymentCount: result.count,
          message: 'Đã đóng các khoản thanh toán chờ xử lý',
        },
      };
    });
  }
  async getHold(userId: string, holdToken: string) {
    const booking = await this.findHoldForUser(userId, holdToken);
    if (booking.status !== BookingStatus.PENDING_PAYMENT) {
      throw new GoneException(`Lượt giữ phòng không còn hiệu lực. Trạng thái: ${booking.status}`);
    }
    if (!booking.holdExpiresAt || booking.holdExpiresAt <= new Date()) {
      await this.prisma.booking.updateMany({
        where: {
          id: booking.id,
          status: BookingStatus.PENDING_PAYMENT
        },
        data: {
          status: BookingStatus.EXPIRED,
        }
      });
      throw new GoneException('Lượt giữ phòng đã hết hạn');
    }
    return {
      message: 'Lượt giữ phòng còn hiệu lực',
      hold: this.formatHold(booking),
    };
  }
  async cancelHold(userId: string, holdToken: string) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const found = await tx.booking.findFirst({
        where: {
          userId, holdToken
        },
        select: {
          id: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (!found)
        throw new NotFoundException('Không tìm thấy lượt giữ phòng');
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${found.id}::uuid FOR UPDATE`;
      const booking = await tx.booking.findFirstOrThrow({
        where: {
          id: found.id, userId, holdToken
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      const pending = await tx.payment.count({
        where: {
          bookingId: booking.id,
          method: PaymentMethod.VNPAY,
          purpose: PaymentPurpose.ROOM_BOOKING,
          status: PaymentStatus.PENDING,
        },
      });
      if (pending > 0) {
        throw new ConflictException('Giao dịch VNPay đang chờ kết quả. Vui lòng kiểm tra thanh toán trước khi đổi lượt giữ phòng');
      }
      if (booking.status === BookingStatus.EXPIRED ||
        booking.status === BookingStatus.CANCELLED)
        return { message: 'Lượt giữ phòng đã kết thúc', status: booking.status };
      if (booking.status !== BookingStatus.PENDING_PAYMENT) {
        throw new ConflictException('Booking không còn ở trạng thái giữ phòng');
      }
      const now = new Date();
      const expired = !booking.holdExpiresAt || booking.holdExpiresAt <= now;
      const updated = await tx.booking.update({
        where: {
          id: booking.id, status: BookingStatus.PENDING_PAYMENT
        },
        data: expired
          ? { status: BookingStatus.EXPIRED }
          : {
            status: BookingStatus.CANCELLED,
            cancelledAt: now,
            cancellationReason: 'Khách hàng hủy giữ phòng',
          },
        select: {
          id: true, code: true, status: true, cancelledAt: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      return {
        message: expired ? 'Lượt giữ phòng đã hết hạn' : 'Đã hủy giữ phòng',
        booking: updated,
      };
    });
  }
  private async findHoldForUser(userId: string, holdToken: string) {
    const booking = await this.prisma.booking.findFirst({
      where: {
        holdToken,
        userId
      },
      include: holdBookingInclude
    }).then(row => withBookingStay(row));
    if (!booking) {
      throw new NotFoundException('Không tìm thấy lượt giữ phòng');
    }
    return booking;
  }
  private async expireOldHolds(userId: string) {
    await this.prisma.booking.updateMany({
      where: {
        userId,
        status: BookingStatus.PENDING_PAYMENT,
        holdExpiresAt: {
          lte: new Date(),
        }
      },
      data: {
        status: BookingStatus.EXPIRED,
      }
    });
  }
  private formatHold(booking: HoldBooking) {
    const remainingSeconds = booking.holdExpiresAt
      ? Math.max(0, Math.ceil((booking.holdExpiresAt.getTime() - Date.now()) / 1000))
      : 0;
    const rooms = booking.details.map((detail) => ({
      bookingDetailId: detail.id,
      guestName: detail.guestName,
      guestEmail: detail.guestEmail,
      guestPhone: detail.guestPhone,
      specialRequest: detail.specialRequest,
      isPrimaryContact: detail.isPrimaryContact,
      adults: detail.adults,
      children: detail.children,
      room: {
        id: detail.room.id,
        roomNumber: detail.room.roomNumber,
        floor: detail.room.floor,
      },
      roomType: detail.room.roomType,
      pricePerNight: detail.pricePerNight.toString(),
      nightlyPrices: detail.nightlyPrices,
      subtotal: detail.subtotal.toString(),
    }));
    const primaryRoom = rooms[0] ?? null;
    return {
      bookingId: booking.id,
      bookingCode: booking.code,
      id: booking.id,
      code: booking.code,
      roomCount: rooms.length,
      roomGuests: booking.details.map((detail) => ({
        roomTypeId: detail.roomTypeId,
        guestName: detail.guestName,
        guestEmail: detail.guestEmail,
        guestPhone: detail.guestPhone,
        specialRequest: detail.specialRequest ?? undefined,
        isPrimaryContact: detail.isPrimaryContact,
      })),
      subtotal: booking.subtotal.toFixed(2),
      discountAmount: booking.discountAmount.toFixed(2),
      voucher: booking.voucherSnapshot,
      cancellationPolicy: cancellationPolicy(booking.cancellationPolicySnapshot),
      nightlyPrices: booking.details[0]?.nightlyPrices ?? null,
      totalAmount: booking.totalAmount.toString(),
      currency: booking.currency,
      holdToken: booking.holdToken,
      status: booking.status,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      adults: booking.adults,
      children: booking.children,
      nights: booking.nights,
      holdExpiresAt: booking.holdExpiresAt,
      remainingSeconds,
      hotel: booking.hotel,
      rooms,
      roomType: primaryRoom?.roomType ?? null,
      pricing: {
        pricePerNight: primaryRoom?.pricePerNight ?? null,
        subtotal: booking.subtotal.toString(),
        discountAmount: booking.discountAmount.toString(),
        taxAmount: booking.taxAmount.toString(),
        totalAmount: booking.totalAmount.toString(),
        currency: booking.currency,
      },
    };
  }
  private parseDate(value: string) {
    return new Date(`${value}T00:00:00.000Z`);
  }
  private validateDateRange(checkInValue: string, checkOutValue: string, checkIn: Date, checkOut: Date) {
    if (Number.isNaN(checkIn.getTime()) ||
      checkIn.toISOString().slice(0, 10) !== checkInValue) {
      throw new BadRequestException('Ngày nhận phòng không hợp lệ');
    }
    if (Number.isNaN(checkOut.getTime()) ||
      checkOut.toISOString().slice(0, 10) !== checkOutValue) {
      throw new BadRequestException('Ngày trả phòng không hợp lệ');
    }
    const todayInVietnam = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const today = this.parseDate(todayInVietnam);
    if (checkIn < today) {
      throw new BadRequestException('Ngày nhận phòng không được nằm trong quá khứ');
    }
    if (checkOut <= checkIn) {
      throw new BadRequestException('Ngày trả phòng phải sau ngày nhận phòng');
    }
    if (this.calculateNights(checkIn, checkOut) > 30) {
      throw new BadRequestException('Mỗi booking không được vượt quá 30 đêm');
    }
  }
  private calculateNights(checkIn: Date, checkOut: Date) {
    return Math.round((checkOut.getTime() - checkIn.getTime()) / (24 * 60 * 60 * 1000));
  }
  private getHoldTtlSeconds() {
    const value = Number(this.configService.get<string>('ROOM_HOLD_TTL_SECONDS', '300'));
    if (!Number.isInteger(value) || value < 60 || value > 1800) {
      return 300;
    }
    return value;
  }
  private createBookingCode() {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const randomPart = randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase();
    return `BK${date}${randomPart}`;
  }
  private isBookingConflict(error: unknown) {
    if (typeof error !== 'object' || error === null) {
      return false;
    }
    const prismaError = error as {
      code?: string;
      message?: string;
    };
    const serializedError = JSON.stringify(error);
    return (prismaError.code === 'P2002' ||
      prismaError.message?.includes('23P01') === true ||
      serializedError.includes('23P01') ||
      serializedError.includes('already reserved') ||
      serializedError.includes('booking_details_prevent_overlap'));
  }
}