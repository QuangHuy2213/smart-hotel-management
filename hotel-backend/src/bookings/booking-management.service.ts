import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { CommissionService } from '../finance/commission.service.js';
import {
  BookingOrigin,
  BookingStatus,
  NotificationType,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  RoomStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ensureCleaningTasks } from '../room-operations/room-operations.service.js';
import { bookingGuestData, bookingGuestFields } from './booking-guest-data.js';
import { bookingStayFields, withBookingStay } from './booking-stay-data.js';
import { ManagementQueryBookingsDto } from './dto/management-query-bookings.dto.js';
import { FrontDeskService } from './front-desk.service.js';
@Injectable()
export class BookingManagementService {
  constructor(private readonly prisma: PrismaService, private readonly hotelAccess: HotelAccessService, private readonly commissions: CommissionService, private readonly frontDesk: FrontDeskService) { }
  async findAll(user: AuthenticatedUser, query: ManagementQueryBookingsDto) {
    const { status, hotelId, search, page, limit } = query;
    const readableHotelIds = await this.hotelAccess.getReadableHotelIds(user);
    if (readableHotelIds !== null && hotelId && !readableHotelIds.includes(hotelId)) {
      throw new ForbiddenException('Bạn không có quyền quản lý khách sạn này');
    }
    await this.expireOldHolds(readableHotelIds);
    const normalizedSearch = search?.trim();
    const skip = (page - 1) * limit;
    const where: Prisma.BookingWhereInput = {
      ...(readableHotelIds !== null && {
        hotelId: {
          in: readableHotelIds,
        },
      }),
      ...(hotelId && {
        hotelId,
      }),
      ...(status && {
        status,
      }),
      ...(normalizedSearch && {
        OR: [
          {
            code: {
              contains: normalizedSearch,
              mode: 'insensitive',
            },
          },
          {
            details: {
              some: {
                guestName: {
                  contains: normalizedSearch,
                  mode: 'insensitive',
                },
              }
            }
          },
          {
            details: {
              some: {
                guestEmail: {
                  contains: normalizedSearch,
                  mode: 'insensitive',
                },
              }
            }
          },
          {
            details: {
              some: {
                guestPhone: {
                  contains: normalizedSearch,
                },
              }
            }
          },
          {
            user: {
              fullName: {
                contains: normalizedSearch,
                mode: 'insensitive',
              },
            },
          },
          {
            user: {
              email: {
                contains: normalizedSearch,
                mode: 'insensitive',
              },
            },
          },
        ],
      }),
    };
    const [bookings, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        skip,
        take: limit,
        orderBy: {
          createdAt: 'desc',
        },
        select: {
          id: true,
          code: true,
          origin: true,
          status: true,
          totalAmount: true,
          currency: true,
          holdExpiresAt: true,
          confirmedAt: true,
          checkedInAt: true,
          checkedOutAt: true,
          cancelledAt: true,
          createdAt: true,
          user: {
            select: {
              id: true,
              fullName: true,
              email: true,
              phone: true,
            },
          },
          hotel: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          details: {
            orderBy: {
              createdAt: 'asc',
            },
            select: {
              ...bookingStayFields,
              ...bookingGuestFields,
              id: true,
              adults: true,
              children: true,
              pricePerNight: true,
              subtotal: true,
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
              }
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
      return {
        id: booking.id,
        code: booking.code,
        origin: booking.origin,
        pricingUnit: booking.pricingUnit,
        billedUnits: booking.billedUnits,
        status: booking.status,
        checkIn: booking.arrivalAt ?? booking.checkIn,
        checkOut: booking.departureAt ?? booking.checkOut,
        adults: booking.adults,
        children: booking.children,
        nights: booking.nights,
        totalAmount: booking.totalAmount.toString(),
        currency: booking.currency,
        holdExpiresAt: booking.holdExpiresAt,
        confirmedAt: booking.confirmedAt,
        checkedInAt: booking.checkedInAt,
        checkedOutAt: booking.checkedOutAt,
        cancelledAt: booking.cancelledAt,
        createdAt: booking.createdAt,
        guest: {
          name: bookingGuestData(booking).guestName,
          email: bookingGuestData(booking).guestEmail,
          phone: bookingGuestData(booking).guestPhone,
        },
        customer: booking.user,
        hotel: booking.hotel,
        rooms: booking.details.map((detail) => ({
          detailId: detail.id,
          guestName: detail.guestName,
          guestEmail: detail.guestEmail,
          guestPhone: detail.guestPhone,
          specialRequest: detail.specialRequest,
          isPrimaryContact: detail.isPrimaryContact,
          id: detail.room.id,
          roomNumber: detail.room.roomNumber,
          floor: detail.room.floor,
          status: detail.room.status,
          adults: detail.adults,
          children: detail.children,
          pricePerNight: detail.pricePerNight.toString(),
          subtotal: detail.subtotal.toString(),
          roomType: detail.room.roomType,
        })),
        // Giữ hai trường đơn để frontend cũ vẫn hoạt động
        // API trả đầy đủ danh sách rooms cho đơn nhiều phòng.
        roomType: booking.details[0]?.room.roomType ?? null,
        room: booking.details[0]
          ? {
            id: booking.details[0].room.id,
            roomNumber: booking.details[0].room.roomNumber,
            floor: booking.details[0].room.floor,
            status: booking.details[0].room.status,
          }
          : null,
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
  async findOne(user: AuthenticatedUser, bookingId: string) {
    const readableHotelIds = await this.hotelAccess.getReadableHotelIds(user);
    await this.expireOldHolds(readableHotelIds);
    const booking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        ...(readableHotelIds !== null && {
          hotelId: {
            in: readableHotelIds,
          },
        })
      },
      select: {
        id: true,
        code: true,
        origin: true,
        status: true,
        discountAmount: true,
        taxAmount: true,
        totalAmount: true,
        currency: true,
        holdExpiresAt: true,
        confirmedAt: true,
        checkedInAt: true,
        checkedOutAt: true,
        cancelledAt: true,
        cancellationReason: true,
        createdAt: true,
        updatedAt: true,
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phone: true,
            avatarUrl: true,
          },
        },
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
          },
        },
        details: {
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            ...bookingStayFields,
            ...bookingGuestFields,
            id: true,
            adults: true,
            children: true,
            pricePerNight: true,
            subtotal: true,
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
                    bedType: true,
                    bedCount: true,
                    areaSqm: true,
                  },
                },
              },
            }
          }
        },
        payments: {
          where: { purpose: PaymentPurpose.ROOM_BOOKING },
          orderBy: {
            createdAt: 'desc',
          },
          select: {
            id: true,
            idempotencyKey: true,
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
      throw new NotFoundException('Không tìm thấy booking hoặc bạn không có quyền truy cập');
    }
    return {
      id: booking.id,
      code: booking.code,
      origin: booking.origin,
      pricingUnit: booking.pricingUnit,
      billedUnits: booking.billedUnits,
      status: booking.status,
      checkIn: booking.arrivalAt ?? booking.checkIn,
      checkOut: booking.departureAt ?? booking.checkOut,
      adults: booking.adults,
      children: booking.children,
      guest: {
        name: bookingGuestData(booking).guestName,
        email: bookingGuestData(booking).guestEmail,
        phone: bookingGuestData(booking).guestPhone,
        specialRequest: bookingGuestData(booking).specialRequest,
      },
      customer: booking.user,
      hotel: booking.hotel,
      rooms: booking.details.map((detail) => ({
        detailId: detail.id,
        guestName: detail.guestName,
        guestEmail: detail.guestEmail,
        guestPhone: detail.guestPhone,
        specialRequest: detail.specialRequest,
        isPrimaryContact: detail.isPrimaryContact,
        id: detail.room.id,
        roomNumber: detail.room.roomNumber,
        floor: detail.room.floor,
        status: detail.room.status,
        adults: detail.adults,
        children: detail.children,
        roomType: {
          ...detail.room.roomType,
          areaSqm: detail.room.roomType.areaSqm?.toString() ?? null,
        },
        pricePerNight: detail.pricePerNight.toString(),
        subtotal: detail.subtotal.toString(),
      })),
      // Tương thích tạm thời với giao diện đang đọc một phòng.
      roomType: booking.details[0]
        ? {
          ...booking.details[0].room.roomType,
          areaSqm: booking.details[0].room.roomType.areaSqm?.toString() ?? null,
        }
        : null,
      room: booking.details[0]
        ? {
          id: booking.details[0].room.id,
          roomNumber: booking.details[0].room.roomNumber,
          floor: booking.details[0].room.floor,
          status: booking.details[0].room.status,
        }
        : null,
      pricing: {
        nights: booking.nights,
        pricePerNight: booking.details[0]?.pricePerNight.toString() ?? null,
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
        holdExpiresAt: booking.holdExpiresAt,
        confirmedAt: booking.confirmedAt,
        checkedInAt: booking.checkedInAt,
        checkedOutAt: booking.checkedOutAt,
        cancelledAt: booking.cancelledAt,
        cancellationReason: booking.cancellationReason,
      },
    };
  }
  async completeCashPayment(user: AuthenticatedUser, bookingId: string) {
    this.hotelAccess.assertCanOperate(user);
    const readableHotelIds = await this.hotelAccess.getReadableHotelIds(user);
    const scopedBooking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        ...(readableHotelIds !== null && {
          hotelId: {
            in: readableHotelIds,
          },
        })
      },
      select: {
        id: true,
        hotelId: true,
        code: true,
        origin: true,
        userId: true,
        status: true,
        totalAmount: true,
        currency: true,
        payments: {
          where: {
            purpose: PaymentPurpose.ROOM_BOOKING,
            method: PaymentMethod.CASH,
          },
          orderBy: {
            createdAt: 'desc',
          },
          take: 1,
          select: {
            id: true,
            method: true,
            status: true,
            amount: true,
            currency: true,
            paidAt: true,
          },
        },
        details: {
          select: {
            ...bookingStayFields
          }
        }
      }
    }).then(row => withBookingStay(row));
    if (!scopedBooking) {
      throw new NotFoundException('Không tìm thấy booking hoặc bạn không có quyền truy cập');
    }
    if (scopedBooking.origin === BookingOrigin.FRONT_DESK) {
      throw new ConflictException('Booking tại quầy: dùng popup Tạm ứng / Thu còn lại ở Lễ tân');
    }
    const { hotelId: bookingHotelId, ...booking } = scopedBooking;
    await this.hotelAccess.assertCanOperateHotel(user, bookingHotelId);
    const payment = booking.payments[0];
    if (!payment) {
      throw new NotFoundException('Booking không có khoản thanh toán tiền mặt');
    }
    if (payment.status === PaymentStatus.SUCCESS) {
      return {
        message: 'Khoản thanh toán đã được xác nhận trước đó',
        payment: {
          ...payment,
          amount: payment.amount.toString(),
        },
      };
    }
    if (payment.status !== PaymentStatus.PENDING) {
      throw new ConflictException(`Không thể thu tiền cho payment ở trạng thái ${payment.status}`);
    }
    if (booking.status !== BookingStatus.CONFIRMED &&
      booking.status !== BookingStatus.CHECKED_IN) {
      throw new ConflictException(`Không thể thu tiền khi booking ở trạng thái ${booking.status}`);
    }
    const now = new Date();
    const result = await this.prisma.$transaction(async (transaction) => {
      await this.hotelAccess.assertCanOperateHotel(user, bookingHotelId, transaction);
      if (await transaction.bookingCancellation.count({
        where: { bookingId: booking.id, state: 'REQUESTED' },
      }))
        throw new ConflictException('Cần xử lý yêu cầu hủy đang chờ duyệt trước khi tiếp tục nghiệp vụ');
      const updated = await transaction.payment.updateMany({
        where: {
          id: payment.id,
          method: PaymentMethod.CASH,
          status: PaymentStatus.PENDING,
          booking: {
            is: {
              id: booking.id,
              hotelId: bookingHotelId,
              status: {
                in: [BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN],
              }
            }
          },
        },
        data: {
          status: PaymentStatus.SUCCESS,
          paidAt: now,
          providerTransactionId: `CASH-${booking.code}`,
          providerResponse: {
            source: 'HOTEL_MANAGEMENT',
            confirmedBy: user.id,
            confirmedAt: now.toISOString(),
          },
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Trạng thái thanh toán vừa thay đổi. Vui lòng tải lại.');
      }
      const completedPayment = await transaction.payment.findUniqueOrThrow({
        where: {
          id: payment.id,
        },
        select: {
          id: true,
          bookingId: true,
          method: true,
          status: true,
          amount: true,
          currency: true,
          providerTransactionId: true,
          paidAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      await this.commissions.recordSuccessfulPayment(transaction, completedPayment.id);
      if (booking.userId)
        await transaction.notification.create({
          data: {
            userId: booking.userId,
            type: NotificationType.PAYMENT,
            title: 'Thanh toán thành công',
            body: `Thanh toán cho booking ${booking.code} đã được xác nhận.`,
            data: {
              bookingId: booking.id,
              bookingCode: booking.code,
              paymentId: completedPayment.id,
              paymentMethod: completedPayment.method,
              paymentStatus: completedPayment.status,
            },
          },
        });
      await transaction.outboxEvent.create({
        data: {
          aggregateType: 'Payment',
          aggregateId: completedPayment.id,
          eventType: 'payment.success',
          payload: {
            paymentId: completedPayment.id,
            bookingId: booking.id,
            bookingCode: booking.code,
            userId: booking.userId,
            method: completedPayment.method,
            status: completedPayment.status,
            amount: completedPayment.amount.toString(),
            currency: completedPayment.currency,
            paidAt: completedPayment.paidAt?.toISOString() ?? null,
          },
        },
      });
      return completedPayment;
    });
    return {
      message: 'Xác nhận thanh toán tiền mặt thành công',
      payment: {
        ...result,
        amount: result.amount.toString(),
      },
    };
  }
  async checkIn(user: AuthenticatedUser, bookingId: string) {
    this.hotelAccess.assertCanOperate(user);
    const readableHotelIds = await this.hotelAccess.getReadableHotelIds(user);
    const scopedBooking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        ...(readableHotelIds !== null && {
          hotelId: {
            in: readableHotelIds,
          },
        })
      },
      select: {
        id: true,
        hotelId: true,
        code: true,
        origin: true,
        userId: true,
        status: true,
        checkedInAt: true,
        details: {
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            ...bookingStayFields,
            id: true,
            roomId: true,
            room: {
              select: {
                id: true,
                roomNumber: true,
                status: true,
                isActive: true,
              },
            }
          }
        },
        payments: {
          where: {
            purpose: PaymentPurpose.ROOM_BOOKING,
            status: PaymentStatus.SUCCESS,
          },
          take: 1,
          select: {
            id: true,
            status: true,
          },
        }
      }
    }).then(row => withBookingStay(row));
    if (!scopedBooking) {
      throw new NotFoundException('Không tìm thấy booking hoặc bạn không có quyền truy cập');
    }
    if (scopedBooking.origin === BookingOrigin.FRONT_DESK) {
      return this.frontDesk.checkIn(user, bookingId);
    }
    const { hotelId: bookingHotelId, ...booking } = scopedBooking;
    await this.hotelAccess.assertCanOperateHotel(user, bookingHotelId);
    if (booking.status === BookingStatus.CHECKED_IN) {
      const rooms = booking.details.map((detail) => detail.room);
      return {
        message: 'Booking đã check-in trước đó',
        booking: {
          ...booking,
          rooms,
          room: rooms[0] ?? null
        },
      };
    }
    if (booking.status !== BookingStatus.CONFIRMED) {
      throw new ConflictException(`Không thể check-in booking ở trạng thái ${booking.status}`);
    }
    if (booking.payments.length === 0) {
      throw new ConflictException('Booking chưa thanh toán thành công. Hãy xác nhận thanh toán trước.');
    }
    if (booking.details.length === 0) {
      throw new ConflictException('Booking chưa có phòng được phân bổ');
    }
    const unavailableRoom = booking.details.find((detail) => !detail.room.isActive || detail.room.status !== RoomStatus.AVAILABLE);
    if (unavailableRoom) {
      throw new ConflictException(`Phòng ${unavailableRoom.room.roomNumber} chưa sẵn sàng để check-in`);
    }
    const today = this.getTodayInVietnam();
    if (booking.checkIn > today) {
      throw new ConflictException('Chưa đến ngày nhận phòng');
    }
    if (booking.checkOut <= today) {
      throw new ConflictException('Booking đã quá ngày trả phòng');
    }
    const now = new Date();
    const roomIds = booking.details.map((detail) => detail.roomId);
    const result = await this.prisma.$transaction(async (transaction) => {
      await this.hotelAccess.assertCanOperateHotel(user, bookingHotelId, transaction);
      if (await transaction.bookingCancellation.count({
        where: { bookingId: booking.id, state: 'REQUESTED' },
      }))
        throw new ConflictException('Cần xử lý yêu cầu hủy đang chờ duyệt trước khi tiếp tục nghiệp vụ');
      const updated = await transaction.booking.updateMany({
        where: {
          id: booking.id,
          status: BookingStatus.CONFIRMED
        },
        data: {
          status: BookingStatus.CHECKED_IN,
          checkedInAt: now,
        }
      });
      if (updated.count !== 1) {
        throw new ConflictException('Trạng thái booking vừa thay đổi. Vui lòng tải lại.');
      }
      const updatedRooms = await transaction.room.updateMany({
        where: {
          id: {
            in: roomIds,
          },
          isActive: true,
          status: RoomStatus.AVAILABLE,
        },
        data: {
          status: RoomStatus.OCCUPIED,
        },
      });
      if (updatedRooms.count !== roomIds.length) {
        throw new ConflictException('Có phòng vừa thay đổi trạng thái và chưa sẵn sàng để check-in');
      }
      const checkedInBooking = await transaction.booking.findUniqueOrThrow({
        where: {
          id: booking.id
        },
        select: {
          id: true,
          code: true,
          origin: true,
          status: true,
          checkedInAt: true,
          details: {
            orderBy: {
              createdAt: 'asc',
            },
            select: {
              ...bookingStayFields,
              id: true,
              roomId: true,
              room: {
                select: {
                  id: true,
                  roomNumber: true,
                  floor: true,
                  status: true,
                },
              }
            }
          }
        }
      }).then(row => withBookingStay(row));
      const rooms = checkedInBooking.details.map((detail) => detail.room);
      if (booking.userId)
        await transaction.notification.create({
          data: {
            userId: booking.userId,
            type: NotificationType.BOOKING,
            title: 'Check-in thành công',
            body: `Booking ${booking.code} đã check-in thành công.`,
            data: {
              bookingId: booking.id,
              bookingCode: booking.code,
              roomIds,
              roomNumbers: rooms.map((room) => room.roomNumber),
              status: checkedInBooking.status,
            },
          },
        });
      await transaction.outboxEvent.create({
        data: {
          aggregateType: 'Booking',
          aggregateId: booking.id,
          eventType: 'booking.checked_in',
          payload: {
            bookingId: booking.id,
            bookingCode: booking.code,
            userId: booking.userId,
            roomIds,
            roomNumbers: rooms.map((room) => room.roomNumber),
            bookingStatus: checkedInBooking.status,
            roomStatus: RoomStatus.OCCUPIED,
            checkedInAt: checkedInBooking.checkedInAt?.toISOString() ?? null,
          },
        },
      });
      return checkedInBooking;
    });
    return {
      message: 'Check-in thành công',
      booking: {
        ...result,
        rooms: result.details.map((detail) => detail.room),
        room: result.details[0]?.room ?? null
      },
    };
  }
  async checkOut(user: AuthenticatedUser, bookingId: string) {
    this.hotelAccess.assertCanOperate(user);
    const readableHotelIds = await this.hotelAccess.getReadableHotelIds(user);
    const scopedBooking = await this.prisma.booking.findFirst({
      where: {
        id: bookingId,
        ...(readableHotelIds !== null && {
          hotelId: {
            in: readableHotelIds,
          },
        })
      },
      select: {
        id: true,
        hotelId: true,
        code: true,
        origin: true,
        userId: true,
        status: true,
        checkedOutAt: true,
        details: {
          orderBy: {
            createdAt: 'asc',
          },
          select: {
            ...bookingStayFields,
            id: true,
            roomId: true,
            room: {
              select: {
                id: true,
                roomNumber: true,
                floor: true,
                status: true,
              },
            }
          }
        }
      }
    }).then(row => withBookingStay(row));
    if (!scopedBooking) {
      throw new NotFoundException('Không tìm thấy booking hoặc bạn không có quyền truy cập');
    }
    if (scopedBooking.origin === BookingOrigin.FRONT_DESK) {
      return this.frontDesk.checkOut(user, bookingId);
    }
    const { hotelId: bookingHotelId, ...booking } = scopedBooking;
    await this.hotelAccess.assertCanOperateHotel(user, bookingHotelId);
    if (booking.status === BookingStatus.CHECKED_OUT) {
      const rooms = booking.details.map((detail) => detail.room);
      return {
        message: 'Booking đã check-out trước đó',
        booking: {
          ...booking,
          rooms,
          room: rooms[0] ?? null
        },
      };
    }
    if (booking.status !== BookingStatus.CHECKED_IN) {
      throw new ConflictException(`Không thể check-out booking ở trạng thái ${booking.status}`);
    }
    if (booking.details.length === 0) {
      throw new ConflictException('Booking chưa có phòng được phân bổ');
    }
    const now = new Date();
    const roomIds = booking.details.map((detail) => detail.roomId);
    const result = await this.prisma.$transaction(async (transaction) => {
      await this.hotelAccess.assertCanOperateHotel(user, bookingHotelId, transaction);
      if (await transaction.bookingCancellation.count({
        where: { bookingId: booking.id, state: 'REQUESTED' },
      }))
        throw new ConflictException('Cần xử lý yêu cầu hủy đang chờ duyệt trước khi tiếp tục nghiệp vụ');
      // Khóa booking cùng thứ tự với ghi nhận/thu tiền sản phẩm.
      await transaction.$queryRaw`
        SELECT id FROM bookings WHERE id = ${booking.id}::uuid FOR UPDATE
      `;
      const unfinishedServices = await transaction.bookingServiceRequest.count({
        where: {
          bookingId: booking.id,
          state: { in: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] },
        },
      });
      if (unfinishedServices)
        throw new ConflictException('Cần hoàn thành hoặc hủy các yêu cầu dịch vụ trước khi trả phòng');
      await this.frontDesk.assertChargesPaid(booking.id, transaction);
      const outstandingProducts = await transaction.bookingProductUsage.count({
        where: {
          bookingId: booking.id,
          voidedAt: null,
          OR: [
            { paymentId: null },
            { payment: { is: { status: { not: PaymentStatus.SUCCESS } } } },
          ],
        },
      });
      if (outstandingProducts > 0) {
        throw new ConflictException('Cần thanh toán hết tiền sản phẩm trước khi check-out');
      }
      const updated = await transaction.booking.updateMany({
        where: {
          id: booking.id,
          status: BookingStatus.CHECKED_IN
        },
        data: {
          status: BookingStatus.CHECKED_OUT,
          checkedOutAt: now,
        }
      });
      if (updated.count !== 1) {
        throw new ConflictException('Trạng thái booking vừa thay đổi. Vui lòng tải lại.');
      }
      await transaction.room.updateMany({
        where: {
          id: {
            in: roomIds,
          },
          status: RoomStatus.OCCUPIED,
        },
        data: {
          status: RoomStatus.CLEANING,
        },
      });
      await ensureCleaningTasks(transaction, user.id, bookingHotelId, roomIds, `checkout:${booking.id}`);
      const checkedOutBooking = await transaction.booking.findUniqueOrThrow({
        where: {
          id: booking.id
        },
        select: {
          id: true,
          code: true,
          origin: true,
          status: true,
          checkedInAt: true,
          checkedOutAt: true,
          details: {
            orderBy: {
              createdAt: 'asc',
            },
            select: {
              ...bookingStayFields,
              id: true,
              roomId: true,
              room: {
                select: {
                  id: true,
                  roomNumber: true,
                  floor: true,
                  status: true,
                },
              }
            }
          }
        }
      }).then(row => withBookingStay(row));
      const rooms = checkedOutBooking.details.map((detail) => detail.room);
      if (booking.userId)
        await transaction.notification.create({
          data: {
            userId: booking.userId,
            type: NotificationType.BOOKING,
            title: 'Check-out thành công',
            body: `Booking ${booking.code} đã check-out thành công.`,
            data: {
              bookingId: booking.id,
              bookingCode: booking.code,
              roomIds,
              roomNumbers: rooms.map((room) => room.roomNumber),
              status: checkedOutBooking.status,
            },
          },
        });
      await transaction.outboxEvent.create({
        data: {
          aggregateType: 'Booking',
          aggregateId: booking.id,
          eventType: 'booking.checked_out',
          payload: {
            bookingId: booking.id,
            bookingCode: booking.code,
            userId: booking.userId,
            roomIds,
            roomNumbers: rooms.map((room) => room.roomNumber),
            bookingStatus: checkedOutBooking.status,
            roomStatuses: rooms.map((room) => room.status),
            checkedOutAt: checkedOutBooking.checkedOutAt?.toISOString() ?? null,
          },
        },
      });
      return checkedOutBooking;
    });
    return {
      message: 'Check-out thành công',
      booking: {
        ...result,
        rooms: result.details.map((detail) => detail.room),
        room: result.details[0]?.room ?? null
      },
      nextAction: 'Phòng đang ở trạng thái CLEANING. Nhân viên cần chuyển về AVAILABLE sau khi dọn xong.',
    };
  }
  private async expireOldHolds(readableHotelIds: string[] | null) {
    await this.prisma.booking.updateMany({
      where: {
        status: BookingStatus.PENDING_PAYMENT,
        ...(readableHotelIds !== null && {
          hotelId: { in: readableHotelIds },
        }),
        holdExpiresAt: {
          lte: new Date(),
        }
      },
      data: {
        status: BookingStatus.EXPIRED,
      }
    });
  }
  private getTodayInVietnam(): Date {
    const todayInVietnam = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    return new Date(`${todayInVietnam}T00:00:00.000Z`);
  }
}