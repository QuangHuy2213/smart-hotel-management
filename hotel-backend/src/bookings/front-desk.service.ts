import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import type { AuthenticatedUser } from "../auth/interfaces/auth-user.interface.js";
import { CommissionService } from "../finance/commission.service.js";
import {
  BookingChargeKind,
  BookingOrigin,
  BookingStatus,
  HotelStatus,
  PaymentMethod,
  PaymentPurpose,
  PaymentStatus,
  Prisma,
  RefundStatus,
  RoomStatus,
  StayPricingUnit,
} from "../generated/prisma/client.js";
import { RoomInventoryAccessService } from "../hotel-access/room-inventory-access.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { ensureCleaningTasks } from "../room-operations/room-operations.service.js";
import {
  bookingGuestData,
  bookingGuestFields,
  bookingGuestSelect,
} from './booking-guest-data.js';
import {
  loadRoomTransfers,
  parseRoomTransfer,
  ROOM_TRANSFER_ACTION,
  roomSegments,
  type RoomTransfer,
} from "./booking-room-history.js";
import {
  bookingStayFields,
  withBookingStay,
  type BookingWithStay,
} from './booking-stay-data.js';
import {
  BookingChargeDto,
  FrontDeskCancelDto,
  FrontDeskCreateDto,
  FrontDeskEditDto,
  FrontDeskEditPreviewDto,
  FrontDeskGuestQueryDto,
  FrontDeskLedgerDto,
  FrontDeskListDto,
  FrontDeskQuoteDto,
  FrontDeskReceiptDto,
  FrontDeskRefundDto,
  FrontDeskTransferDto,
  FrontDeskWindowDto,
  HotelChargePolicyDto,
} from "./dto/front-desk.dto.js";
type Client = Prisma.TransactionClient;
const DESK_ACTIONS = [
  "FRONT_DESK_BOOKING_EDITED",
  "FRONT_DESK_BOOKING_CANCELLED",
  "FRONT_DESK_REFUNDED",
];
const DAY = 86400000;
const CONFIGURED_CHARGES = [
  "EARLY_CHECK_IN",
  "LATE_CHECK_OUT",
  "EXTRA_ADULT",
  "EXTRA_CHILD",
  "EXTRA_BED",
] as const;
type ConfiguredCharge = (typeof CONFIGURED_CHARGES)[number];
type ChargePolicy = {
  revision: number;
  graceMinutes: number;
  rates: Record<ConfiguredCharge, string | null>;
};
const CHARGE_NAMES: Record<BookingChargeKind, string> = {
  EARLY_CHECK_IN: "Nhận phòng sớm",
  LATE_CHECK_OUT: "Trả phòng muộn",
  EXTRA_ADULT: "Người lớn bổ sung",
  EXTRA_CHILD: "Trẻ em bổ sung",
  EXTRA_BED: "Giường phụ",
  ROOM_UPGRADE: "Chênh lệch nâng hạng",
  OTHER: "Phụ thu khác",
};
const CHARGE_UNITS: Record<ConfiguredCharge, string> = {
  EARLY_CHECK_IN: "giờ/phòng",
  LATE_CHECK_OUT: "giờ/phòng",
  EXTRA_ADULT: "người/đêm",
  EXTRA_CHILD: "trẻ/đêm",
  EXTRA_BED: "giường/đêm",
};
const includeBooking = {
  hotel: { select: { checkInTime: true, checkOutTime: true } },
  details: {
    include: { room: { include: { roomType: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  payments: {
    include: {
      refunds: { where: { status: RefundStatus.SUCCESS } },
      commission: { select: { status: true, settlementId: true } },
      receivedBy: { select: { fullName: true } },
    },
    orderBy: { createdAt: "asc" as const },
  },
  productUsages: {
    where: { voidedAt: null },
    include: { payment: { select: { status: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  charges: {
    include: { createdBy: { select: { fullName: true } } },
    orderBy: { createdAt: "asc" as const },
  },
  createdBy: { select: { fullName: true } },
} satisfies Prisma.BookingInclude;
type Stay = BookingWithStay<Prisma.BookingGetPayload<{
  include: typeof includeBooking;
}>>;
type MoneyStay = Pick<Stay, "origin" | "status" | "totalAmount"> & {
  payments: {
    purpose: PaymentPurpose;
    status: PaymentStatus;
    amount: Prisma.Decimal;
    refunds: {
      amount: Prisma.Decimal;
    }[];
  }[];
  productUsages: {
    amount: Prisma.Decimal;
  }[];
  charges: {
    amount: Prisma.Decimal;
    voidedAt: Date | null;
  }[];
};
type CashbookEntry = {
  id: string;
  flow: "RECEIPT" | "REFUND";
  at: Date;
  bookingId: string;
  bookingCode: string;
  guestName: string;
  purpose: PaymentPurpose;
  method: PaymentMethod | "UNKNOWN";
  amount: Prisma.Decimal;
  reference: string;
  note: string;
  operatorId: string | null;
  operatorName: string;
};
@Injectable()
export class FrontDeskService {
  constructor(private readonly prisma: PrismaService, private readonly access: RoomInventoryAccessService, private readonly commissions: CommissionService) { }
  // Mỗi thao tác ghi chạy trong một transaction; retry khi PostgreSQL
  // phát hiện cạnh tranh với lượt giữ phòng/thu tiền khác.
  private async transaction<T>(work: (tx: Client) => Promise<T>): Promise<T> {
    for (let attempt = 0;;attempt++) {
      try {
        return await this.prisma.$transaction(work, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 30000,
        });
      }
      catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2034", "P2002"].includes(error.code) &&
          attempt < 2)
          continue;
        if (error instanceof Prisma.PrismaClientKnownRequestError &&
          ["P2034", "P2002"].includes(error.code))
          throw new ConflictException("Dữ liệu hoặc mã yêu cầu vừa thay đổi. Hãy tải lại và thử lại.");
        throw error;
      }
    }
  }
  private validateWindow(from: string, to: string) {
    const arrival = new Date(from);
    const departure = new Date(to);
    const span = departure.getTime() - arrival.getTime();
    if (!Number.isFinite(span) || span <= 0 || span > 366 * DAY)
      throw new BadRequestException("Khoảng lưu trú phải lớn hơn 0 và tối đa 366 ngày");
    return { arrival, departure, span };
  }
  private localDate(date: Date): string {
    return new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 10);
  }
  private coverDates(arrival: Date, departure: Date) {
    const checkIn = new Date(`${this.localDate(arrival)}T00:00:00Z`);
    const lastOccupied = new Date(departure.getTime() - 1);
    const checkOut = new Date(new Date(`${this.localDate(lastOccupied)}T00:00:00Z`).getTime() + DAY);
    return { checkIn, checkOut };
  }
  private blocking(arrival: Date, departure: Date): Prisma.BookingWhereInput {
    const dates = this.coverDates(arrival, departure);
    return {
      AND: [
        {
          OR: [
            { status: { in: [BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] } },
            {
              status: BookingStatus.PENDING_PAYMENT,
              OR: [{ holdExpiresAt: null }, { holdExpiresAt: { gt: new Date() } }],
            },
          ],
        },
        {
          OR: [
            {
              origin: BookingOrigin.FRONT_DESK,
              details: {
                some: {
                  arrivalAt: { lt: departure },
                  departureAt: { gt: arrival }
                }
              }
            },
            {
              origin: BookingOrigin.ONLINE,
              details: {
                some: {
                  checkIn: { lt: dates.checkOut },
                  checkOut: { gt: dates.checkIn }
                }
              }
            },
            // Khách lưu trú quá giờ vẫn chặn phòng cho tới khi checkout.
            {
              status: BookingStatus.CHECKED_IN,
              OR: [
                {
                  details: {
                    some: {
                      departureAt: { lte: new Date() }
                    }
                  }
                },
                {
                  origin: BookingOrigin.ONLINE,
                  details: {
                    some: {
                      checkOut: { lte: new Date() }
                    }
                  }
                },
              ],
            },
          ],
        },
      ],
    };
  }
  private units(unit: StayPricingUnit, arrival: Date, departure: Date): number {
    const duration = departure.getTime() - arrival.getTime();
    if (unit === StayPricingUnit.HOUR)
      return Math.ceil(duration / 3600000);
    if (unit === StayPricingUnit.DAY)
      return Math.ceil(duration / DAY);
    // Giá tháng trong phiên bản này tính theo mỗi 30 ngày.
    if (unit === StayPricingUnit.MONTH)
      return Math.ceil(duration / (30 * DAY));
    const a = new Date(`${this.localDate(arrival)}T00:00:00Z`);
    const b = new Date(`${this.localDate(departure)}T00:00:00Z`);
    return Math.max(1, Math.ceil((b.getTime() - a.getTime()) / DAY));
  }
  private money(value: string, allowZero = false) {
    if (!/^\d{1,12}(\.\d{1,2})?$/.test(value))
      throw new BadRequestException("Số tiền phải có tối đa 2 chữ số thập phân");
    const amount = new Prisma.Decimal(value);
    if (amount.lt(allowZero ? 0 : 1))
      throw new BadRequestException("Số tiền không hợp lệ");
    return amount;
  }
  private hash(value: unknown) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }
  private async hotel(actor: AuthenticatedUser, id: string, tx: Client) {
    this.access.assertStaff(actor);
    const hotel = await this.access.hotel(actor, id, tx);
    await this.access.assertOperate(actor, hotel.id, tx);
    return hotel;
  }
  private async lockRooms(ids: string[], tx: Client) {
    for (const id of [...ids].sort()) {
      await tx.$queryRaw`
        SELECT id FROM rooms WHERE id = ${id}::uuid FOR UPDATE
      `;
    }
  }
  private async stay(actor: AuthenticatedUser, id: string, tx: Client, lock = false) {
    const ids = await this.access.readableIds(actor, tx);
    const found = await tx.booking.findFirst({
      where: {
        id, ...(ids !== null && { hotelId: { in: ids } })
      },
      select: {
        hotelId: true,
        details: {
          select: {
            ...bookingStayFields
          }
        }
      }
    }).then(row => withBookingStay(row));
    if (!found)
      throw new NotFoundException("Không tìm thấy booking trong khách sạn của bạn");
    await this.access.assertOperate(actor, found.hotelId, tx);
    if (lock)
      await tx.$queryRaw`
      SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE
    `;
    return tx.booking.findUniqueOrThrow({
      where: {
        id
      }, include: includeBooking
    }).then(row => withBookingStay(row));
  }
  private balances(stay: MoneyStay) {
    const zero = new Prisma.Decimal(0);
    const net = (purpose: PaymentPurpose) => stay.payments
      .filter((payment) => payment.purpose === purpose)
      .reduce((sum, payment) => {
        if (!([
          PaymentStatus.SUCCESS,
          PaymentStatus.PARTIALLY_REFUNDED,
          PaymentStatus.REFUNDED,
        ] as PaymentStatus[]).includes(payment.status))
          return sum;
        const refunded = payment.refunds.reduce((a, b) => a.plus(b.amount), zero);
        return sum.plus(payment.amount).minus(refunded);
      }, zero);
    const productTotal = stay.productUsages.reduce((sum, row) => sum.plus(row.amount), zero);
    const chargeTotal = stay.charges
      .filter((row) => !row.voidedAt)
      .reduce((sum, row) => sum.plus(row.amount), zero);
    const chargePaid = net(PaymentPurpose.STAY_CHARGE);
    const chargeDue = Prisma.Decimal.max(chargeTotal.minus(chargePaid), zero);
    const roomPaid = net(PaymentPurpose.ROOM_BOOKING);
    const productPaid = net(PaymentPurpose.PRODUCT_USAGE);
    const cancelled = stay.origin === BookingOrigin.FRONT_DESK && stay.status === BookingStatus.CANCELLED;
    const roomDue = cancelled
      ? zero
      : Prisma.Decimal.max(stay.totalAmount.minus(roomPaid), zero);
    const productDue = Prisma.Decimal.max(productTotal.minus(productPaid), zero);
    return {
      productTotal,
      roomPaid,
      productPaid,
      roomDue,
      productDue,
      chargeTotal,
      chargePaid,
      chargeDue,
      total: (cancelled ? zero : stay.totalAmount).plus(productTotal).plus(chargeTotal),
      paid: roomPaid.plus(productPaid).plus(chargePaid),
      due: roomDue.plus(productDue).plus(chargeDue),
      credit: cancelled ? roomPaid : zero,
      refunded: stay.payments.reduce((sum, row) => row.refunds.reduce((current, refund) => current.plus(refund.amount), sum), zero),
    };
  }
  private stayWindow(stay: Pick<Stay, "arrivalAt" | "departureAt" | "checkIn" | "checkOut" | "hotel">) {
    const arrival = stay.arrivalAt ??
      new Date(`${stay.checkIn.toISOString().slice(0, 10)}T${stay.hotel.checkInTime.toISOString().slice(11, 19)}+07:00`);
    const departure = stay.departureAt ??
      new Date(`${stay.checkOut.toISOString().slice(0, 10)}T${stay.hotel.checkOutTime.toISOString().slice(11, 19)}+07:00`);
    return { arrival, departure };
  }
  private async formatted(stay: Stay, tx: Client) {
    const histories = await loadRoomTransfers(tx, [stay.id]);
    const logs = await tx.auditLog.findMany({
      where: {
        entityType: "Booking",
        entityId: stay.id,
        action: { in: DESK_ACTIONS },
      },
      include: { actor: { select: { fullName: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return {
      ...this.format(stay, histories.get(stay.id) ?? []),
      refundBlockedReason: stay.payments.some((row) => row.purpose === PaymentPurpose.ROOM_BOOKING &&
        row.status !== PaymentStatus.REFUNDED &&
        (row.commission?.settlementId || row.commission?.status === "SETTLED"))
        ? "Khoản thu đã nằm trong đối soát; cần ADMIN xử lý đối soát trước."
        : stay.payments.some((row) => row.purpose === PaymentPurpose.ROOM_BOOKING &&
          row.status !== PaymentStatus.REFUNDED &&
          row.method === PaymentMethod.VNPAY)
          ? "Khoản thu VNPay cần quy trình hoàn tiền của cổng."
          : (await tx.refund.count({
            where: {
              payment: { bookingId: stay.id, purpose: PaymentPurpose.ROOM_BOOKING },
              status: RefundStatus.PENDING,
            },
          }))
            ? "Có khoản hoàn đang xử lý; cần đối soát trước."
            : null,
      actionHistory: logs.map((row) => {
        const data = row.afterData &&
          typeof row.afterData === "object" &&
          !Array.isArray(row.afterData)
          ? row.afterData
          : {};
        return {
          id: row.id.toString(),
          action: row.action,
          at: row.createdAt,
          actorName: row.actor?.fullName ?? "Nhân viên",
          reason: typeof data.reason === "string" ? data.reason : "",
          mode: typeof data.mode === "string" ? data.mode : null,
          amount: typeof data.amount === "string" ? data.amount : null,
          method: typeof data.method === "string" ? data.method : null,
          reference: typeof data.reference === "string" ? data.reference : null,
          previousArrival: typeof data.previousArrival === "string" ? data.previousArrival : null,
          previousDeparture: typeof data.previousDeparture === "string" ? data.previousDeparture : null,
          arrivalAt: typeof data.arrivalAt === "string" ? data.arrivalAt : null,
          departureAt: typeof data.departureAt === "string" ? data.departureAt : null,
        };
      }),
    };
  }
  private format(stay: Stay, transfers: RoomTransfer[] = []) {
    const totals = this.balances(stay);
    const { arrival, departure } = this.stayWindow(stay);
    const roomHistory = roomSegments(stay.details.map((row) => ({
      id: row.id,
      roomId: row.roomId,
      number: row.room.roomNumber,
      type: row.room.roomType.name,
    })), transfers, stay.checkedInAt ?? arrival, stay.checkedOutAt ?? departure);
    return {
      id: stay.id,
      code: stay.code,
      hotelId: stay.hotelId,
      origin: stay.origin,
      status: stay.status,
      updatedAt: stay.updatedAt,
      cancelledAt: stay.cancelledAt,
      cancellationReason: stay.cancellationReason,
      actionHistory: [],
      arrivalAt: arrival,
      departureAt: departure,
      pricingUnit: stay.pricingUnit,
      billedUnits: stay.billedUnits ?? stay.nights,
      adults: stay.adults,
      children: stay.children,
      guest: { name: bookingGuestData(stay).guestName, email: bookingGuestData(stay).guestEmail, phone: bookingGuestData(stay).guestPhone },
      guests: bookingGuestData(stay).guestProfiles,
      notes: bookingGuestData(stay).specialRequest,
      sourceChannel: stay.sourceChannel ?? "Website",
      createdBy: stay.createdBy?.fullName ?? null,
      checkedInAt: stay.checkedInAt,
      checkedOutAt: stay.checkedOutAt,
      billingName: stay.billingName,
      billingTaxCode: stay.billingTaxCode,
      billingAddress: stay.billingAddress,
      rooms: stay.details.map((detail) => ({
        id: detail.roomId,
        detailId: detail.id,
        guestName: detail.guestName,
        guestPhone: detail.guestPhone,
        guestEmail: detail.guestEmail,
        isPrimaryContact: detail.isPrimaryContact,
        number: detail.room.roomNumber,
        name: detail.room.displayName,
        type: detail.room.roomType.name,
        floor: detail.room.floor,
        adults: detail.adults,
        children: detail.children,
        unitPrice: detail.pricePerNight.toFixed(2),
        amount: detail.subtotal.toFixed(2),
        effectiveUnitPrice: (detail.effectiveUnitPrice ?? detail.pricePerNight).toFixed(2),
      })),
      roomHistory,
      transfers: transfers.map(({ requestHash, ...row }) => {
        void requestHash;
        return row;
      }),
      products: stay.productUsages.map((row) => ({
        id: row.id,
        name: row.productName,
        quantity: row.quantity,
        unit: row.unit,
        unitPrice: row.unitPrice.toFixed(2),
        amount: row.amount.toFixed(2),
      })),
      charges: stay.charges.map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        roomNumber: row.roomNumber,
        quantity: row.quantity,
        unit: row.unit,
        unitPrice: row.unitPrice.toFixed(2),
        amount: row.amount.toFixed(2),
        reason: row.reason,
        createdAt: row.createdAt,
        createdBy: row.createdBy.fullName,
        voidedAt: row.voidedAt,
        voidReason: row.voidReason,
        paymentId: row.paymentId,
      })),
      payments: stay.payments.map((payment) => ({
        id: payment.id,
        groupId: payment.receiptGroupId,
        purpose: payment.purpose,
        method: payment.method,
        status: payment.status,
        amount: payment.amount.toFixed(2),
        refunded: payment.refunds
          .reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0))
          .toFixed(2),
        refunds: payment.refunds.map((row) => ({
          id: row.id,
          amount: row.amount.toFixed(2),
          reason: row.reason,
          completedAt: row.completedAt,
        })),
        paidAt: payment.paidAt,
        receivedBy: payment.receivedBy?.fullName ?? null,
        memo: payment.memo,
      })),
      totals: {
        subtotal: stay.subtotal.toFixed(2),
        discount: stay.discountAmount.toFixed(2),
        tax: stay.taxAmount.toFixed(2),
        roomTotal: stay.totalAmount.toFixed(2),
        ...Object.fromEntries(Object.entries(totals).map(([key, value]) => [key, value.toFixed(2)])),
      },
    };
  }
  private listDateWhere(query: FrontDeskListDto): Prisma.BookingWhereInput {
    if (query.dateMode === "ALL") {
      if (query.from !== undefined || query.to !== undefined)
        throw new BadRequestException("Bỏ ngày lọc khi chọn toàn bộ lịch");
      return {};
    }
    if (!query.from || !query.to)
      throw new BadRequestException("Chọn đủ ngày bắt đầu và kết thúc");
    const start = new Date(query.from + "T00:00:00+07:00");
    const last = new Date(query.to + "T00:00:00+07:00");
    if (!Number.isFinite(start.getTime()) ||
      !Number.isFinite(last.getTime()) ||
      this.localDate(start) !== query.from ||
      this.localDate(last) !== query.to ||
      last < start ||
      last.getTime() - start.getTime() > 366 * DAY)
      throw new BadRequestException("Khoảng ngày phải hợp lệ, tối đa 367 ngày gồm hai đầu");
    const end = new Date(last.getTime() + DAY);
    // Booking online lưu ngày lịch bằng @db.Date; booking quầy lưu giờ +07.
    const dateStart = new Date(query.from + "T00:00:00Z");
    const dateEnd = new Date(new Date(query.to + "T00:00:00Z").getTime() + DAY);
    if (query.dateMode === "CREATED")
      return { createdAt: { gte: start, lt: end } };
    if (query.dateMode === "ARRIVAL")
      return {
        OR: [
          {
            origin: BookingOrigin.FRONT_DESK,
            details: {
              some: {
                arrivalAt: { gte: start, lt: end }
              }
            }
          },
          {
            origin: BookingOrigin.ONLINE,
            details: {
              some: {
                checkIn: { gte: dateStart, lt: dateEnd }
              }
            }
          },
        ],
      };
    if (query.dateMode === "DEPARTURE")
      return {
        OR: [
          {
            origin: BookingOrigin.FRONT_DESK,
            details: {
              some: {
                departureAt: { gte: start, lt: end }
              }
            }
          },
          {
            origin: BookingOrigin.ONLINE,
            details: {
              some: {
                checkOut: { gte: dateStart, lt: dateEnd }
              }
            }
          },
        ],
      };
    return {
      OR: [
        {
          origin: BookingOrigin.FRONT_DESK,
          details: {
            some: {
              arrivalAt: { lt: end },
              departureAt: { gt: start }
            }
          }
        },
        {
          origin: BookingOrigin.ONLINE,
          details: {
            some: {
              checkIn: { lt: dateEnd },
              checkOut: { gt: dateStart }
            }
          }
        },
      ],
    };
  }
  async list(actor: AuthenticatedUser, query: FrontDeskListDto) {
    this.access.assertStaff(actor);
    if (!Number.isInteger(query.page) ||
      query.page < 1 ||
      query.page > 100000 ||
      !Number.isInteger(query.limit) ||
      query.limit < 1 ||
      query.limit > 100 ||
      !["ALL", "ARRIVAL", "DEPARTURE", "STAY", "CREATED"].includes(query.dateMode) ||
      !["ALL", ...Object.values(BookingOrigin)].includes(query.origin) ||
      (query.status !== undefined && !Object.values(BookingStatus).includes(query.status)))
      throw new BadRequestException("Bộ lọc hoặc phân trang không hợp lệ");
    const dates = this.listDateWhere(query);
    const search = query.search?.trim();
    if (search && search.length > 120)
      throw new BadRequestException("Từ khóa tối đa 120 ký tự");
    return this.prisma.$transaction(async (tx) => {
      const hotel = await this.hotel(actor, query.hotelId, tx);
      const where: Prisma.BookingWhereInput = {
        hotelId: hotel.id,
        ...(query.origin !== "ALL" && { origin: query.origin }),
        ...(query.status && { status: query.status }),
        AND: [
          dates,
          ...(search
            ? [
              {
                OR: [
                  { code: { contains: search, mode: "insensitive" as const } },
                  { details: { some: { guestName: { contains: search, mode: "insensitive" as const } } } },
                  { details: { some: { guestPhone: { contains: search } } } },
                  { details: { some: { guestEmail: { contains: search, mode: "insensitive" as const } } } },
                  {
                    details: {
                      some: {
                        room: {
                          roomNumber: {
                            contains: search,
                            mode: "insensitive" as const,
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ]
            : []),
        ],
      };
      // Các truy vấn dùng cùng snapshot; không sửa trạng thái/expire hold khi đọc.
      const total = await tx.booking.count({
        where
      });
      const rows = await tx.booking.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
        select: {
          id: true,
          code: true,
          origin: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          sourceChannel: true,
          totalAmount: true,
          hotel: { select: { checkInTime: true, checkOutTime: true } },
          details: {
            orderBy: { createdAt: "asc" },
            select: {
              ...bookingStayFields,
              ...bookingGuestFields,
              roomId: true,
              room: {
                select: {
                  roomNumber: true,
                  roomType: { select: { name: true } },
                },
              }
            }
          },
          payments: {
            select: {
              purpose: true,
              status: true,
              amount: true,
              refunds: {
                where: { status: RefundStatus.SUCCESS },
                select: { amount: true },
              },
            },
          },
          productUsages: { where: { voidedAt: null }, select: { amount: true } },
          charges: {
            where: { voidedAt: null },
            select: { amount: true, voidedAt: true },
          }
        }
      }).then(rows => rows.map(row => withBookingStay(row)));
      return {
        generatedAt: new Date(),
        data: rows.map((row) => {
          const balance = this.balances(row);
          const closed = ([BookingStatus.CANCELLED, BookingStatus.EXPIRED] as BookingStatus[]).includes(row.status);
          const { arrival, departure } = this.stayWindow(row);
          return {
            id: row.id,
            code: row.code,
            origin: row.origin,
            status: row.status,
            arrivalAt: arrival,
            departureAt: departure,
            pricingUnit: row.pricingUnit,
            billedUnits: row.billedUnits ?? row.nights,
            sourceChannel: row.sourceChannel ?? "Website",
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            guest: {
              name: bookingGuestData(row).guestName,
              phone: bookingGuestData(row).guestPhone,
              email: bookingGuestData(row).guestEmail,
            },
            rooms: row.details.map((detail) => ({
              id: detail.roomId,
              number: detail.room.roomNumber,
              type: detail.room.roomType.name,
            })),
            hasPendingPayment: row.payments.some((payment) => payment.status === PaymentStatus.PENDING),
            totals: {
              roomTotal: row.totalAmount.toFixed(2),
              total: balance.total.toFixed(2),
              paid: balance.paid.toFixed(2),
              due: (closed ? new Prisma.Decimal(0) : balance.due).toFixed(2),
              credit: (closed && row.origin === BookingOrigin.ONLINE
                ? Prisma.Decimal.max(balance.paid, 0)
                : balance.credit).toFixed(2),
              refunded: balance.refunded.toFixed(2),
            },
          };
        }),
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: Math.ceil(total / query.limit),
        },
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 });
  }
  async cashbook(actor: AuthenticatedUser, query: FrontDeskLedgerDto) {
    this.access.assertStaff(actor);
    const start = new Date(query.from + "T00:00:00+07:00");
    const last = new Date(query.to + "T00:00:00+07:00");
    if (!Number.isFinite(start.getTime()) ||
      !Number.isFinite(last.getTime()) ||
      this.localDate(start) !== query.from ||
      this.localDate(last) !== query.to ||
      last < start ||
      last.getTime() - start.getTime() > 30 * DAY)
      throw new BadRequestException("Chọn khoảng ngày hợp lệ, tối đa 31 ngày gồm hai đầu");
    if (!["ALL", "RECEIPT", "REFUND"].includes(query.flow) ||
      !["ALL", "UNKNOWN", ...Object.values(PaymentMethod)].includes(query.method) ||
      !["ALL", ...Object.values(PaymentPurpose)].includes(query.purpose) ||
      (query.search !== undefined &&
        (typeof query.search !== "string" || query.search.length > 120)))
      throw new BadRequestException("Bộ lọc sổ thu / hoàn không hợp lệ");
    const end = new Date(last.getTime() + DAY);
    return this.prisma.$transaction(async (tx) => {
      const hotel = await this.hotel(actor, query.hotelId, tx);
      const paymentWhere: Prisma.PaymentWhereInput = {
        booking: {
          hotelId: hotel.id
        },
        currency: "VND",
        status: {
          in: [
            PaymentStatus.SUCCESS,
            PaymentStatus.PARTIALLY_REFUNDED,
            PaymentStatus.REFUNDED,
          ],
        },
        paidAt: { gte: start, lt: end },
      };
      const refundWhere: Prisma.RefundWhereInput = {
        payment: {
          booking: {
            hotelId: hotel.id
          }, currency: "VND"
        },
        status: RefundStatus.SUCCESS,
        completedAt: { gte: start, lt: end },
      };
      const receiptCount = await tx.payment.count({ where: paymentWhere });
      const refundCount = await tx.refund.count({ where: refundWhere });
      // Không cắt ngầm báo cáo hoặc xuất thiếu dòng khi khoảng chọn quá lớn.
      if (receiptCount + refundCount > 10000)
        throw new ConflictException("Khoảng chọn có hơn 10.000 khoản thu / hoàn. Hãy thu hẹp ngày.");
      const payments = await tx.payment.findMany({
        where: paymentWhere,
        select: {
          id: true,
          bookingId: true,
          paidAt: true,
          purpose: true,
          method: true,
          amount: true,
          receiptGroupId: true,
          providerTransactionId: true,
          memo: true,
          receivedById: true,
          receivedBy: { select: { fullName: true } },
          booking: {
            select: {
              ...bookingGuestSelect,
              code: true,
              details: {
                select: {
                  ...bookingStayFields
                }
              }
            }
          },
        },
      });
      const refunds = await tx.refund.findMany({
        where: refundWhere,
        select: {
          id: true,
          amount: true,
          completedAt: true,
          reason: true,
          providerTransactionId: true,
          payment: {
            select: {
              bookingId: true,
              purpose: true,
              booking: {
                select: {
                  ...bookingGuestSelect,
                  code: true,
                  details: {
                    select: {
                      ...bookingStayFields
                    }
                  }
                }
              },
            },
          },
        },
      });
      const refundIds = new Set(refunds.map((row) => row.id));
      const bookingIds = [...new Set(refunds.map((row) => row.payment.bookingId))];
      const logs = bookingIds.length
        ? await tx.auditLog.findMany({
          where: {
            action: "FRONT_DESK_REFUNDED",
            entityType: "Booking",
            entityId: { in: bookingIds },
          },
          select: {
            entityId: true,
            afterData: true,
            actorId: true,
            actor: { select: { fullName: true } },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          take: 10001,
        })
        : [];
      if (logs.length > 10000)
        throw new ConflictException("Lịch sử hoàn tiền quá lớn cho báo cáo này. Hãy chọn khoảng nhỏ hơn.");
      const metadata = new Map<string, {
        bookingId: string;
        method: PaymentMethod | "UNKNOWN";
        reference: string;
        operatorId: string | null;
        operatorName: string;
      }>();
      for (const log of logs) {
        const data = log.afterData;
        if (!data ||
          typeof data !== "object" ||
          Array.isArray(data) ||
          !Array.isArray(data.refundIds))
          continue;
        const method = typeof data.method === "string" &&
          Object.values(PaymentMethod).includes(data.method as PaymentMethod)
          ? (data.method as PaymentMethod)
          : "UNKNOWN";
        for (const id of data.refundIds) {
          if (typeof id !== "string" || !refundIds.has(id) || metadata.has(id))
            continue;
          metadata.set(id, {
            bookingId: log.entityId,
            method,
            reference: typeof data.reference === "string" ? data.reference : "",
            operatorId: log.actorId,
            operatorName: log.actor?.fullName ?? "Chưa lưu người hoàn",
          });
        }
      }
      const entries: CashbookEntry[] = payments.map((row) => ({
        id: "P:" + row.id,
        flow: "RECEIPT",
        at: row.paidAt!,
        bookingId: row.bookingId,
        bookingCode: row.booking.code,
        guestName: bookingGuestData(row.booking).guestName,
        purpose: row.purpose,
        method: row.method,
        amount: row.amount,
        reference: row.providerTransactionId ?? row.receiptGroupId ?? row.id,
        note: row.memo ?? "",
        operatorId: row.receivedById,
        operatorName: row.receivedBy?.fullName ??
          (row.method === PaymentMethod.VNPAY ? "Cổng VNPay" : "Chưa lưu người thu"),
      }));
      for (const row of refunds) {
        const found = metadata.get(row.id);
        const info = found?.bookingId === row.payment.bookingId ? found : undefined;
        entries.push({
          id: "R:" + row.id,
          flow: "REFUND",
          at: row.completedAt!,
          bookingId: row.payment.bookingId,
          bookingCode: row.payment.booking.code,
          guestName: bookingGuestData(row.payment.booking).guestName,
          purpose: row.payment.purpose,
          // Hình thức THU không chứng minh hình thức thực tế đã HOÀN.
          method: info?.method ?? "UNKNOWN",
          amount: row.amount,
          reference: info?.reference || row.providerTransactionId || row.id,
          note: row.reason ?? "",
          operatorId: info?.operatorId ?? null,
          operatorName: info?.operatorName ?? "Chưa lưu người hoàn",
        });
      }
      const operators = [
        ...new Map(entries
          .filter((row) => row.operatorId)
          .map((row) => [
            row.operatorId!,
            { id: row.operatorId!, name: row.operatorName },
          ])).values(),
      ].sort((a, b) => a.name.localeCompare(b.name, "vi"));
      const search = query.search?.trim().toLocaleLowerCase("vi-VN") ?? "";
      const rows = entries
        .filter((row) => (query.flow === "ALL" || row.flow === query.flow) &&
          (query.method === "ALL" || row.method === query.method) &&
          (query.purpose === "ALL" || row.purpose === query.purpose) &&
          (!query.operatorId || row.operatorId === query.operatorId) &&
          (!search ||
            [row.bookingCode, row.guestName, row.reference].some((value) => value.toLocaleLowerCase("vi-VN").includes(search))))
        .sort((a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id));
      const summarize = (items: CashbookEntry[]) => {
        let received = new Prisma.Decimal(0);
        let refunded = new Prisma.Decimal(0);
        for (const row of items) {
          if (row.flow === "RECEIPT")
            received = received.plus(row.amount);
          else
            refunded = refunded.plus(row.amount);
        }
        return {
          received: received.toFixed(2),
          refunded: refunded.toFixed(2),
          net: received.minus(refunded).toFixed(2),
          count: items.length,
        };
      };
      return {
        generatedAt: new Date(),
        hotel: { id: hotel.id, name: hotel.name },
        range: { from: query.from, to: query.to, timeZone: "Asia/Ho_Chi_Minh" },
        filters: {
          flow: query.flow,
          method: query.method,
          purpose: query.purpose,
          operatorId: query.operatorId ?? null,
          search: query.search?.trim() ?? "",
        },
        summary: {
          ...summarize(rows),
          receiptCount: rows.filter((row) => row.flow === "RECEIPT").length,
          refundCount: rows.filter((row) => row.flow === "REFUND").length,
          unknownRefundCount: rows.filter((row) => row.flow === "REFUND" && row.method === "UNKNOWN").length,
        },
        byMethod: [...Object.values(PaymentMethod), "UNKNOWN"]
          .map((method) => ({
            method,
            ...summarize(rows.filter((row) => row.method === method)),
          }))
          .filter((row) => row.count > 0),
        byPurpose: Object.values(PaymentPurpose)
          .map((purpose) => ({
            purpose,
            ...summarize(rows.filter((row) => row.purpose === purpose)),
          }))
          .filter((row) => row.count > 0),
        operators,
        rows: rows.map((row) => ({ ...row, amount: row.amount.toFixed(2) })),
      };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30000 });
  }
  async rooms(actor: AuthenticatedUser, query: FrontDeskWindowDto) {
    const { arrival, departure } = this.validateWindow(query.from, query.to);
    return this.transaction(async (tx) => {
      const hotel = await this.hotel(actor, query.hotelId, tx);
      const rows = await tx.room.findMany({
        where: { hotelId: hotel.id },
        orderBy: [{ floor: "asc" }, { roomNumber: "asc" }],
        include: { roomType: true, operationsTasks: {
          where: { blocksRoom: true, status: { in: ["OPEN", "IN_PROGRESS", "REVIEW"] } },
          select: { id: true, kind: true },
        } },
      });
      if (rows.length > 1000)
        throw new BadRequestException("Sơ đồ hiện hỗ trợ tối đa 1.000 phòng mỗi khách sạn");
      const dates = this.coverDates(arrival, departure);
      const bookings = await tx.booking.findMany({
        where: {
          hotelId: hotel.id,
          OR: [
            this.blocking(arrival, departure),
            {
              status: BookingStatus.CHECKED_OUT,
              details: {
                some: {
                  checkIn: { lt: dates.checkOut },
                  checkOut: { gte: dates.checkIn }
                }
              }
            }
          ]
        },
        include: includeBooking,
        take: 1001,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }]
      }).then(rows => rows.map(row => withBookingStay(row)));
      if (bookings.length > 1000)
        throw new BadRequestException("Quá nhiều booking; hãy thu hẹp khoảng thời gian");
      const histories = await loadRoomTransfers(tx, bookings.map((stay) => stay.id));
      const staysByRoom = new Map<string, ReturnType<typeof this.format>[]>();
      const occupancyByRoom = new Map<string, {
        id: string;
        bookingId: string;
        code: string;
        guestName: string;
        status: BookingStatus;
        from: string;
        to: string;
        current: boolean;
      }[]>();
      for (const stay of bookings) {
        const formatted = this.format(stay, histories.get(stay.id) ?? []);
        for (const segment of formatted.roomHistory) {
          let end = new Date(segment.to);
          if (segment.current &&
            stay.status === BookingStatus.CHECKED_IN &&
            end < new Date())
            end = new Date(Math.max(Date.now(), departure.getTime()));
          if (new Date(segment.from) >= departure || end <= arrival)
            continue;
          const occupancy = occupancyByRoom.get(segment.roomId) ?? [];
          occupancy.push({
            id: `${stay.id}:${segment.id}`,
            bookingId: stay.id,
            code: stay.code,
            guestName: stay.details.find((detail) => detail.id === segment.id)?.guestName
              ?? bookingGuestData(stay).guestName,
            status: stay.status,
            from: segment.from,
            to: end.toISOString(),
            current: segment.current,
          });
          occupancyByRoom.set(segment.roomId, occupancy);
          if (segment.current && stay.status !== BookingStatus.CHECKED_OUT) {
            const items = staysByRoom.get(segment.roomId) ?? [];
            const roomContact = stay.details.find((detail) => detail.id === segment.id);
            items.push(roomContact ? {
              ...formatted,
              guest: {
                name: roomContact.guestName, email: roomContact.guestEmail,
                phone: roomContact.guestPhone,
              },
            } : formatted);
            staysByRoom.set(segment.roomId, items);
          }
        }
      }
      return {
        hotel,
        generatedAt: new Date(),
        from: arrival,
        to: departure,
        rooms: rows.map(({ roomType, ...room }) => {
          const stays = staysByRoom.get(room.id) ?? [];
          return {
            id: room.id,
            number: room.roomNumber,
            name: room.displayName,
            floor: room.floor,
            zone: room.zone,
            status: room.status,
            isActive: room.isActive,
            imageUrl: room.imageUrls[0] ?? null,
            roomType: {
              id: roomType.id,
              name: roomType.name,
              isActive: roomType.isActive,
              maxAdults: roomType.maxAdults,
              maxChildren: roomType.maxChildren,
              bedType: roomType.bedType,
              bedCount: roomType.bedCount,
              basePrice: roomType.basePrice.toFixed(2),
              hourlyPrice: roomType.hourlyPrice?.toFixed(2) ?? null,
              dailyPrice: roomType.dailyPrice?.toFixed(2) ?? null,
              monthlyPrice: roomType.monthlyPrice?.toFixed(2) ?? null,
            },
            blockingTasks: room.operationsTasks,
            available: room.isActive && room.status === RoomStatus.AVAILABLE &&
              room.operationsTasks.length === 0 &&
              roomType.isActive &&
              stays.length === 0,
            stays,
            occupancy: occupancyByRoom.get(room.id) ?? [],
          };
        }),
      };
    });
  }
  async guests(actor: AuthenticatedUser, query: FrontDeskGuestQueryDto) {
    if (query.search.trim().length < 2)
      return { data: [] };
    return this.transaction(async (tx) => {
      await this.hotel(actor, query.hotelId, tx);
      const rows = await tx.booking.findMany({
        where: {
          hotelId: query.hotelId,
          OR: [
            {
              details: { some: { guestName: { contains: query.search.trim(), mode: "insensitive" } } }
            },
            {
              details: { some: { guestPhone: { contains: query.search.trim() } } }
            }
          ]
        },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          ...bookingGuestSelect,
          billingName: true,
          billingTaxCode: true,
          billingAddress: true,
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(rows => rows.map(row => withBookingStay(row)));
      const seen = new Set<string>();
      return {
        data: rows.flatMap((row) => row.details
          .filter((detail) => detail.guestName.toLocaleLowerCase('vi').includes(query.search.trim().toLocaleLowerCase('vi')) ||
            detail.guestPhone.includes(query.search.trim()))
          .map((detail) => ({
            guestName: detail.guestName,
            guestEmail: detail.guestEmail,
            guestPhone: detail.guestPhone,
            guestProfiles: detail.guestProfiles,
            billingName: row.billingName,
            billingTaxCode: row.billingTaxCode,
            billingAddress: row.billingAddress,
          }))).filter((row) => {
            const key = `${row.guestPhone}:${row.guestName}`;
            if (seen.has(key))
              return false;
            seen.add(key);
            return true;
          }),
      };
    });
  }
  private async calculate(actor: AuthenticatedUser, dto: FrontDeskQuoteDto, tx: Client) {
    const hotel = await this.hotel(actor, dto.hotelId, tx);
    if (hotel.status !== HotelStatus.ACTIVE)
      throw new ConflictException("Khách sạn phải đang hoạt động để nhận đặt phòng");
    const { arrival, departure } = this.validateWindow(dto.arrivalAt, dto.departureAt);
    if (departure <= new Date())
      throw new BadRequestException("Giờ trả phòng phải nằm trong tương lai");
    const ids = dto.rooms.map((row) => row.roomId);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException("Không chọn trùng phòng");
    const rooms = await tx.room.findMany({
      where: { id: { in: ids }, hotelId: hotel.id },
      include: { roomType: true },
    });
    if (rooms.length !== ids.length)
      throw new NotFoundException("Phòng không thuộc khách sạn đã chọn");
    const conflict = await tx.bookingDetail.findFirst({
      where: { roomId: { in: ids }, booking: this.blocking(arrival, departure) },
      select: { id: true },
    });
    if (conflict)
      throw new ConflictException("Có phòng đã được đặt trong khoảng thời gian này");
    // Giờ nhận có thể được nhập lùi khi ghi nhận tại quầy. Không cho lùi
    // vào khoảng phòng đã được khách khác sử dụng trước khi chuyển đi.
    if (arrival < new Date()) {
      const releasedInWindow = await tx.auditLog.findFirst({
        where: {
          action: ROOM_TRANSFER_ACTION,
          entityType: "Booking",
          createdAt: { gt: arrival, lt: departure },
          AND: [
            { afterData: { path: ["hotelId"], equals: hotel.id } },
            {
              OR: ids.map((roomId) => ({
                afterData: { path: ["fromRoomId"], equals: roomId },
              })),
            },
          ],
        },
        select: { id: true },
      });
      if (releasedInWindow)
        throw new ConflictException("Giờ nhận nhập lùi trùng lịch sử sử dụng phòng. Hãy chọn giờ nhận hiện tại");
    }
    const billedUnits = this.units(dto.pricingUnit, arrival, departure);
    const lines = dto.rooms.map((selection) => {
      const room = rooms.find((item) => item.id === selection.roomId)!;
      if (!room.isActive ||
        !room.roomType.isActive ||
        ([RoomStatus.MAINTENANCE, RoomStatus.OUT_OF_SERVICE] as RoomStatus[]).includes(room.status))
        throw new ConflictException(`Phòng ${room.roomNumber} không nhận đặt chỗ`);
      if (selection.adults > room.roomType.maxAdults ||
        selection.children > room.roomType.maxChildren)
        throw new BadRequestException(`Số khách vượt sức chứa phòng ${room.roomNumber}`);
      const price = {
        HOUR: room.roomType.hourlyPrice,
        NIGHT: room.roomType.basePrice,
        DAY: room.roomType.dailyPrice,
        MONTH: room.roomType.monthlyPrice,
      }[dto.pricingUnit];
      if (!price || price.lte(0))
        throw new ConflictException(`Chưa cấu hình giá ${dto.pricingUnit} cho ${room.roomType.name}`);
      return { room, selection, price, amount: price.mul(billedUnits) };
    });
    const subtotal = lines.reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
    if (subtotal.gt("9999999999999.99"))
      throw new BadRequestException("Tổng tiền vượt giới hạn lưu trữ của hệ thống");
    const discount = this.money(dto.discountAmount ?? "0", true);
    if (discount.gte(subtotal))
      throw new BadRequestException("Giảm giá phải nhỏ hơn tổng tiền phòng");
    return {
      hotel,
      arrival,
      departure,
      billedUnits,
      lines,
      subtotal,
      discount,
      total: subtotal.minus(discount),
    };
  }
  async quote(actor: AuthenticatedUser, dto: FrontDeskQuoteDto) {
    return this.transaction(async (tx) => {
      const result = await this.calculate(actor, dto, tx);
      return {
        billedUnits: result.billedUnits,
        pricingUnit: dto.pricingUnit,
        subtotal: result.subtotal.toFixed(2),
        discount: result.discount.toFixed(2),
        total: result.total.toFixed(2),
        currency: "VND",
        lines: result.lines.map((row) => ({
          roomId: row.room.id,
          roomNumber: row.room.roomNumber,
          unitPrice: row.price.toFixed(2),
          amount: row.amount.toFixed(2),
        })),
      };
    });
  }
  async create(actor: AuthenticatedUser, dto: FrontDeskCreateDto) {
    this.access.assertStaff(actor);
    if (!dto.guest ||
      Object.values(dto).some((value) => value === null) ||
      Object.values(dto.guest).some((value) => value === null))
      throw new BadRequestException("Không nhận giá trị null trong hồ sơ đặt phòng");
    if (!dto.guest.fullName.trim())
      throw new BadRequestException("Hãy nhập tên khách");
    if (!dto.guest.phone?.trim())
      throw new BadRequestException("Hãy nhập số điện thoại khách");
    if (dto.guest.dateOfBirth && new Date(dto.guest.dateOfBirth) > new Date())
      throw new BadRequestException("Ngày sinh không được nằm trong tương lai");
    const fingerprint = this.hash(dto);
    return this.transaction(async (tx) => {
      await this.hotel(actor, dto.hotelId, tx);
      const previous = await tx.booking.findUnique({
        where: {
          frontDeskRequestId: dto.requestId
        },
        include: includeBooking
      }).then(row => withBookingStay(row));
      if (previous) {
        if (previous.createdById !== actor.id ||
          previous.frontDeskRequestHash !== fingerprint)
          throw new ConflictException("Mã yêu cầu đã dùng cho nội dung khác");
        return {
          message: "Đặt phòng đã được ghi nhận",
          booking: await this.formatted(previous, tx),
        };
      }
      await this.lockRooms(dto.rooms.map((row) => row.roomId), tx);
      const quote = await this.calculate(actor, dto, tx);
      const now = new Date();
      if (dto.action === "CHECK_IN" &&
        (quote.arrival.getTime() > now.getTime() + 5 * 60000 ||
          quote.arrival.getTime() < now.getTime() - 2 * 3600000))
        throw new BadRequestException("Nhận phòng ngay: giờ nhận phải trong khoảng 2 giờ qua đến 5 phút tới");
      if (dto.action === "RESERVE" && quote.arrival.getTime() < now.getTime() - 5 * 60000)
        throw new BadRequestException("Không đặt trước cho thời điểm đã qua");
      if (dto.action === "CHECK_IN" &&
        quote.lines.some((row) => row.room.status !== RoomStatus.AVAILABLE))
        throw new ConflictException("Nhận phòng ngay cần tất cả phòng ở trạng thái sẵn sàng");
      const deposit = this.money(dto.depositAmount ?? "0", true);
      if (deposit.gt(quote.total))
        throw new BadRequestException("Tạm ứng không được vượt tiền phòng");
      if (deposit.gt(0) && !dto.depositMethod)
        throw new BadRequestException("Hãy chọn hình thức thu tạm ứng");
      const dates = this.coverDates(quote.arrival, quote.departure);
      const guest = Object.fromEntries(Object.entries(dto.guest)
        .filter(([, value]) => value !== undefined)
        .map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
      const booking = await tx.booking.create({
        data: {
          code: `FD${Date.now().toString(36).toUpperCase()}${randomUUID().slice(0, 6).toUpperCase()}`,
          hotelId: dto.hotelId,
          userId: null,
          createdById: actor.id,
          origin: BookingOrigin.FRONT_DESK,
          frontDeskRequestId: dto.requestId,
          frontDeskRequestHash: fingerprint,
          billingName: dto.billingName?.trim() || null,
          billingTaxCode: dto.billingTaxCode?.trim() || null,
          billingAddress: dto.billingAddress?.trim() || null,
          sourceChannel: dto.sourceChannel?.trim() || "Khách đến trực tiếp",
          discountAmount: quote.discount,
          taxAmount: 0,
          totalAmount: quote.total,
          status: dto.action === "CHECK_IN"
            ? BookingStatus.CHECKED_IN
            : BookingStatus.CONFIRMED,
          confirmedAt: now,
          checkedInAt: dto.action === "CHECK_IN" ? now : null,
          details: {
            create: quote.lines.map((row, index) => ({
              arrivalAt: quote.arrival,
              departureAt: quote.departure,
              pricingUnit: dto.pricingUnit,
              billedUnits: quote.billedUnits,
              ...dates,
              nights: Math.max(1, Math.ceil((dates.checkOut.getTime() - dates.checkIn.getTime()) / DAY)),
              guestName: dto.guest.fullName.trim(),
              guestPhone: dto.guest.phone!.trim(),
              guestEmail: dto.guestEmail?.trim().toLowerCase() ?? "",
              guestProfiles: index === 0 ? [guest] as Prisma.InputJsonArray : [],
              specialRequest: dto.notes?.trim() || null,
              isPrimaryContact: index === 0,
              roomId: row.room.id,
              roomTypeId: row.room.roomTypeId,
              adults: row.selection.adults,
              children: row.selection.children,
              pricePerNight: row.price,
              subtotal: row.amount
            }))
          }
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (dto.action === "CHECK_IN") {
        const changed = await tx.room.updateMany({
          where: {
            id: { in: dto.rooms.map((row) => row.roomId) },
            status: RoomStatus.AVAILABLE,
          },
          data: { status: RoomStatus.OCCUPIED },
        });
        if (changed.count !== dto.rooms.length)
          throw new ConflictException("Phòng vừa thay đổi trạng thái");
      }
      if (deposit.gt(0))
        await this.takeReceipt(actor, booking.id, {
          requestId: dto.requestId,
          kind: "DEPOSIT",
          amount: deposit.toFixed(2),
          method: dto.depositMethod!,
          memo: "Tạm ứng khi đặt/nhận phòng tại quầy",
        }, tx);
      await this.event(booking.id, dto.action === "CHECK_IN" ? "booking.checked_in" : "booking.confirmed", tx);
      await this.audit(actor, booking.id, "FRONT_DESK_BOOKING_CREATED", {
        hotelId: dto.hotelId,
        action: dto.action,
        roomIds: dto.rooms.map((row) => row.roomId),
        total: quote.total.toFixed(2),
        origin: BookingOrigin.FRONT_DESK,
      }, tx);
      const saved = await tx.booking.findUniqueOrThrow({
        where: {
          id: booking.id
        },
        include: includeBooking
      }).then(row => withBookingStay(row));
      return {
        message: dto.action === "CHECK_IN" ? "Đã nhận phòng cho khách" : "Đã đặt phòng trước",
        booking: await this.formatted(saved, tx),
      };
    });
  }
  async detail(actor: AuthenticatedUser, id: string) {
    return this.transaction(async (tx) => await this.formatted(await this.stay(actor, id, tx), tx));
  }
  private assertDirect(stay: Stay) {
    if (stay.origin !== BookingOrigin.FRONT_DESK)
      throw new ConflictException("Booking website dùng quy trình thanh toán hiện có");
  }
  private assertRevision(stay: Stay, expected: string) {
    if (stay.updatedAt.toISOString() !== expected)
      throw new ConflictException("Booking vừa thay đổi. Đóng popup, cập nhật và thử lại.");
  }
  private assertReason(reason: string) {
    if (typeof reason !== "string" || reason.trim().length < 3)
      throw new BadRequestException("Lý do phải có ít nhất 3 ký tự");
  }
  private async replay(actor: AuthenticatedUser, id: string, action: string, requestId: string, fingerprint: string, tx: Client): Promise<boolean> {
    const row = await tx.auditLog.findFirst({
      where: {
        entityType: "Booking",
        entityId: id,
        action,
        afterData: { path: ["requestId"], equals: requestId },
      },
    });
    if (!row)
      return false;
    const data = row.afterData;
    if (row.actorId !== actor.id ||
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      data.requestHash !== fingerprint)
      throw new ConflictException("Mã yêu cầu đã được dùng cho nội dung khác");
    return true;
  }
  private async prepareEdit(actor: AuthenticatedUser, stay: Stay, dto: FrontDeskEditPreviewDto, tx: Client) {
    this.assertDirect(stay);
    this.assertRevision(stay, dto.expectedUpdatedAt);
    this.assertReason(dto.reason);
    if (Object.values(dto).some((value) => value === null) ||
      !dto.guestName?.trim() ||
      !dto.guestPhone?.trim())
      throw new BadRequestException("Tên, điện thoại và dữ liệu booking không hợp lệ");
    if (!([BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] as BookingStatus[]).includes(stay.status))
      throw new ConflictException("Chỉ sửa booking đã xác nhận hoặc đang lưu trú");
    if (dto.mode === "CONTACT") {
      if ([dto.arrivalAt, dto.departureAt, dto.rooms, dto.discountAmount].some((value) => value !== undefined))
        throw new BadRequestException("Chế độ thông tin khách không được gửi thay đổi lịch/giá");
      return null;
    }
    if (stay.status !== BookingStatus.CONFIRMED || stay.checkedInAt)
      throw new ConflictException("Đã nhận phòng: dùng Gia hạn hoặc Chuyển phòng để thay đổi lịch");
    if (stay.payments.some((row) => row.status === PaymentStatus.PENDING))
      throw new ConflictException("Cần đối soát giao dịch đang xử lý trước khi đổi lịch");
    if (stay.charges.some((row) => !row.voidedAt))
      throw new ConflictException("Booking có phụ thu đã chốt. Hãy xử lý phụ thu trước khi đổi lịch.");
    if (!dto.arrivalAt ||
      !dto.departureAt ||
      !dto.rooms ||
      dto.discountAmount === undefined)
      throw new BadRequestException("Thiếu ngày giờ, số khách hoặc giảm giá");
    const window = this.validateWindow(dto.arrivalAt, dto.departureAt);
    if (window.arrival.getTime() < Date.now() - 5 * 60000)
      throw new BadRequestException("Không đổi lịch đặt trước về thời điểm đã qua");
    await this.hotel(actor, stay.hotelId, tx);
    const ids = dto.rooms.map((row) => row.roomId);
    if (new Set(ids).size !== ids.length ||
      ids.length !== stay.details.length ||
      stay.details.some((row) => !ids.includes(row.roomId)))
      throw new BadRequestException("Sửa lịch giữ nguyên các phòng đã đặt");
    const rooms = await tx.room.findMany({
      where: { id: { in: ids }, hotelId: stay.hotelId },
      include: { roomType: true },
    });
    if (rooms.length !== ids.length)
      throw new ConflictException("Phòng vừa thay đổi. Hãy cập nhật lại booking.");
    const conflict = await tx.bookingDetail.findFirst({
      where: {
        roomId: { in: ids },
        booking: {
          id: { not: stay.id },
          ...this.blocking(window.arrival, window.departure)
        },
      },
      select: { id: true },
    });
    if (conflict)
      throw new ConflictException("Lịch mới trùng booking khác trong khách sạn");
    if (window.arrival < new Date()) {
      const released = await tx.auditLog.findFirst({
        where: {
          action: ROOM_TRANSFER_ACTION,
          entityType: "Booking",
          createdAt: { gt: window.arrival, lt: window.departure },
          AND: [
            { afterData: { path: ["hotelId"], equals: stay.hotelId } },
            {
              OR: ids.map((roomId) => ({
                afterData: { path: ["fromRoomId"], equals: roomId },
              })),
            },
          ],
        },
        select: { id: true },
      });
      if (released)
        throw new ConflictException("Giờ nhận nhập lùi trùng lịch sử phòng vừa chuyển khách.");
    }
    const billedUnits = this.units(stay.pricingUnit, window.arrival, window.departure);
    const lines = stay.details.map((detail) => {
      const room = rooms.find((row) => row.id === detail.roomId)!;
      const selection = dto.rooms!.find((row) => row.roomId === detail.roomId)!;
      if (!room.isActive ||
        !room.roomType.isActive ||
        ([RoomStatus.MAINTENANCE, RoomStatus.OUT_OF_SERVICE] as RoomStatus[]).includes(room.status))
        throw new ConflictException("Có phòng ngừng nhận đặt chỗ");
      if (!Number.isInteger(selection.adults) ||
        selection.adults < 1 ||
        !Number.isInteger(selection.children) ||
        selection.children < 0 ||
        selection.adults > room.roomType.maxAdults ||
        selection.children > room.roomType.maxChildren)
        throw new BadRequestException("Số khách vượt sức chứa phòng " + room.roomNumber);
      return {
        detailId: detail.id,
        roomId: detail.roomId,
        roomNumber: room.roomNumber,
        adults: selection.adults,
        children: selection.children,
        price: detail.pricePerNight,
        amount: detail.pricePerNight.mul(billedUnits),
      };
    });
    const subtotal = lines.reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
    const discount = this.money(dto.discountAmount, true);
    if (subtotal.gt("9999999999999.99") || discount.gte(subtotal))
      throw new BadRequestException("Tổng tiền hoặc giảm giá không hợp lệ");
    const total = subtotal.minus(discount).plus(stay.taxAmount);
    if (total.gt("9999999999999.99"))
      throw new BadRequestException("Tổng tiền vượt giới hạn lưu trữ");
    const paid = this.balances(stay).roomPaid;
    if (total.lt(paid))
      throw new ConflictException("Giá mới thấp hơn tạm ứng đã thu. Hãy hủy/hoàn booking cũ và tạo lượt đặt mới.");
    const guests = Array.isArray(bookingGuestData(stay).guestProfiles) ? bookingGuestData(stay).guestProfiles.length : 0;
    const count = lines.reduce((sum, row) => sum + row.adults + row.children, 0);
    if (guests > count)
      throw new ConflictException("Số khách mới thấp hơn hồ sơ lưu trú đã khai báo");
    return { ...window, billedUnits, lines, subtotal, discount, total, paid };
  }
  async editPreview(actor: AuthenticatedUser, id: string, dto: FrontDeskEditPreviewDto) {
    this.access.assertStaff(actor);
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx);
      const result = await this.prepareEdit(actor, stay, dto, tx);
      return {
        mode: dto.mode,
        updatedAt: stay.updatedAt,
        billedUnits: result?.billedUnits ?? stay.billedUnits ?? stay.nights,
        pricingUnit: stay.pricingUnit,
        previousTotal: stay.totalAmount.toFixed(2),
        total: (result?.total ?? stay.totalAmount).toFixed(2),
        subtotal: (result?.subtotal ?? stay.subtotal).toFixed(2),
        discount: (result?.discount ?? stay.discountAmount).toFixed(2),
        tax: stay.taxAmount.toFixed(2),
        roomPaid: this.balances(stay).roomPaid.toFixed(2),
        roomDue: Prisma.Decimal.max((result?.total ?? stay.totalAmount).minus(this.balances(stay).roomPaid), 0).toFixed(2),
        lines: (result?.lines ??
          stay.details.map((row) => ({
            roomId: row.roomId,
            roomNumber: row.room.roomNumber,
            price: row.pricePerNight,
            amount: row.subtotal,
          }))).map((row) => ({
            roomId: row.roomId,
            roomNumber: row.roomNumber,
            unitPrice: row.price.toFixed(2),
            amount: row.amount.toFixed(2),
          })),
      };
    });
  }
  async edit(actor: AuthenticatedUser, id: string, dto: FrontDeskEditDto) {
    this.access.assertStaff(actor);
    const fingerprint = this.hash(dto);
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      if (await this.replay(actor, id, DESK_ACTIONS[0], dto.requestId, fingerprint, tx))
        return {
          message: "Thay đổi đã được ghi nhận",
          booking: await this.formatted(stay, tx),
        };
      if (dto.mode === "RESERVATION")
        await this.lockRooms(stay.details.map((row) => row.roomId), tx);
      const result = await this.prepareEdit(actor, stay, dto, tx);
      if (result &&
        (dto.expectedTotal === undefined ||
          !new Prisma.Decimal(dto.expectedTotal).eq(result.total)))
        throw new ConflictException("Giá vừa thay đổi. Hãy kiểm tra lại lịch và giá trước khi lưu.");
      await this.access.assertOperate(actor, stay.hotelId, tx);
      const dates = result ? this.coverDates(result.arrival, result.departure) : null;
      const primary = stay.details.find((detail) => detail.isPrimaryContact)
        ?? stay.details[0];
      if (!primary)
        throw new ConflictException("Booking chưa có phòng");
      await tx.bookingDetail.update({
        where: { id: primary.id },
        data: {
          guestName: dto.guestName.trim(),
          guestPhone: dto.guestPhone.trim(),
          guestEmail: dto.guestEmail.trim().toLowerCase(),
          specialRequest: dto.notes.trim() || null,
        },
      });
      const updated = await tx.booking.update({
        where: {
          id
        },
        data: {
          sourceChannel: dto.sourceChannel.trim(),
          billingName: dto.billingName.trim() || null,
          billingTaxCode: dto.billingTaxCode.trim() || null,
          billingAddress: dto.billingAddress.trim() || null,
          ...(result && {
            discountAmount: result.discount,
            totalAmount: result.total,
            details: {
              updateMany: {
                where: {},
                data: {
                  arrivalAt: result.arrival,
                  departureAt: result.departure,
                  ...dates!,
                  nights: Math.max(1, Math.ceil((dates!.checkOut.getTime() - dates!.checkIn.getTime()) / DAY)),
                  billedUnits: result.billedUnits,
                },
              },
            },
          })
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (result)
        for (const line of result.lines) {
          const previous = stay.details.find((detail) => detail.id === line.detailId);
          if (previous && Array.isArray(previous.guestProfiles) &&
            previous.guestProfiles.length > line.adults + line.children)
            throw new ConflictException("Hãy điều chỉnh khách của phòng trước khi giảm số người");
          await tx.bookingDetail.update({
            where: { id: line.detailId },
            data: {
              subtotal: line.amount,
              adults: line.adults,
              children: line.children,
            },
          });
        }
      await this.audit(actor, id, DESK_ACTIONS[0], {
        requestId: dto.requestId,
        requestHash: fingerprint,
        hotelId: stay.hotelId,
        mode: dto.mode,
        reason: dto.reason.trim(),
        previousArrival: stay.arrivalAt?.toISOString() ?? null,
        previousDeparture: stay.departureAt?.toISOString() ?? null,
        arrivalAt: updated.arrivalAt?.toISOString() ?? null,
        departureAt: updated.departureAt?.toISOString() ?? null,
        previousTotal: stay.totalAmount.toFixed(2),
        amount: updated.totalAmount.toFixed(2),
      }, tx);
      const saved = await tx.booking.findUniqueOrThrow({
        where: {
          id
        },
        include: includeBooking
      }).then(row => withBookingStay(row));
      return {
        message: "Đã lưu thông tin booking",
        booking: await this.formatted(saved, tx),
      };
    });
  }
  private async refundRoomDeposits(actor: AuthenticatedUser, stay: Stay, input: {
    requestId: string;
    expectedAmount: string;
    method: string;
    reason: string;
    reference?: string;
  }, fingerprint: string, tx: Client) {
    if (stay.status !== BookingStatus.CANCELLED)
      throw new ConflictException("Chỉ hoàn tạm ứng qua thao tác này cho booking tại quầy đã hủy");
    const roomPayments = stay.payments.filter((row) => row.purpose === PaymentPurpose.ROOM_BOOKING &&
      ([PaymentStatus.SUCCESS, PaymentStatus.PARTIALLY_REFUNDED] as PaymentStatus[]).includes(row.status));
    const amount = this.balances(stay).roomPaid;
    if (amount.lte(0) || !new Prisma.Decimal(input.expectedAmount).eq(amount))
      throw new ConflictException("Tiền cần hoàn vừa thay đổi. Hãy cập nhật booking trước khi xác nhận.");
    if (!["CASH", "BANK_TRANSFER", "CARD"].includes(input.method))
      throw new BadRequestException("Chọn hình thức thực tế đã hoàn tiền");
    if (input.method !== "CASH" && !input.reference?.trim())
      throw new BadRequestException("Nhập mã giao dịch chuyển khoản hoặc chứng từ hoàn qua POS");
    if (roomPayments.some((row) => row.method === PaymentMethod.VNPAY || row.currency !== "VND"))
      throw new ConflictException("Khoản thu cổng thanh toán cần quy trình hoàn tiền của cổng");
    if (await tx.refund.count({
      where: {
        paymentId: { in: roomPayments.map((row) => row.id) },
        status: RefundStatus.PENDING,
      },
    }))
      throw new ConflictException("Có khoản hoàn đang xử lý. Hãy đối soát trước khi ghi nhận.");
    const refundIds: string[] = [];
    for (const payment of roomPayments) {
      const already = payment.refunds.reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
      const remainder = payment.amount.minus(already);
      if (remainder.lte(0))
        continue;
      const refund = await tx.refund.create({
        data: {
          paymentId: payment.id,
          amount: remainder,
          status: RefundStatus.SUCCESS,
          reason: input.reason.trim(),
          completedAt: new Date(),
        },
      });
      refundIds.push(refund.id);
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: PaymentStatus.REFUNDED },
      });
      await this.commissions.reverseFullyRefundedPayment(tx, payment.id, input.reason.trim());
    }
    await tx.booking.update({
      where: {
        id: stay.id
      }, data: {
        updatedAt: new Date()
      },
      include: {
        details: {
          select: {
            ...bookingStayFields
          }
        }
      }
    }).then(row => withBookingStay(row));
    await this.audit(actor, stay.id, DESK_ACTIONS[2], {
      requestId: input.requestId,
      requestHash: fingerprint,
      hotelId: stay.hotelId,
      amount: amount.toFixed(2),
      method: input.method,
      reason: input.reason.trim(),
      reference: input.reference?.trim() ?? null,
      refundIds,
      paymentIds: roomPayments.map((row) => row.id),
    }, tx);
    return amount;
  }
  async cancel(actor: AuthenticatedUser, id: string, dto: FrontDeskCancelDto) {
    this.access.assertStaff(actor);
    this.assertReason(dto.reason);
    if (Object.values(dto).some((value) => value === null))
      throw new BadRequestException("Không nhận null trong yêu cầu hủy");
    const fingerprint = this.hash(dto);
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      this.assertDirect(stay);
      if (await this.replay(actor, id, DESK_ACTIONS[1], dto.requestId, fingerprint, tx))
        return {
          message: "Yêu cầu hủy đã được ghi nhận",
          booking: await this.formatted(stay, tx),
        };
      this.assertRevision(stay, dto.expectedUpdatedAt);
      if (stay.status !== BookingStatus.CONFIRMED || stay.checkedInAt)
        throw new ConflictException("Chỉ hủy trước khi nhận phòng. Khách đang lưu trú cần làm thủ tục trả phòng.");
      const totals = this.balances(stay);
      if (stay.payments.some((row) => row.status === PaymentStatus.PENDING))
        throw new ConflictException("Có thanh toán đang xử lý. Cần đối soát trước khi hủy.");
      if (totals.productDue.gt(0) || totals.chargeDue.gt(0))
        throw new ConflictException("Thu hoặc hủy sản phẩm/phụ thu chưa thanh toán trước khi hủy booking.");
      await this.access.assertOperate(actor, stay.hotelId, tx);
      const cancelled = await tx.booking.update({
        where: {
          id
        },
        data: {
          status: BookingStatus.CANCELLED,
          cancelledAt: new Date(),
          cancellationReason: dto.reason.trim(),
          holdToken: null,
          holdExpiresAt: null
        },
        include: includeBooking
      }).then(row => withBookingStay(row));
      if (dto.refundNow) {
        if (!dto.expectedAmount || !dto.method)
          throw new BadRequestException("Thiếu số tiền hoặc hình thức đã hoàn");
        await this.refundRoomDeposits(actor, cancelled, {
          requestId: dto.requestId,
          expectedAmount: dto.expectedAmount,
          method: dto.method,
          reason: dto.reason,
          reference: dto.reference,
        }, fingerprint, tx);
      }
      await this.audit(actor, id, DESK_ACTIONS[1], {
        requestId: dto.requestId,
        requestHash: fingerprint,
        hotelId: stay.hotelId,
        reason: dto.reason.trim(),
        amount: totals.roomPaid.toFixed(2),
        refundNow: dto.refundNow,
      }, tx);
      await this.event(id, "booking.cancelled", tx);
      const saved = await tx.booking.findUniqueOrThrow({
        where: {
          id
        },
        include: includeBooking
      }).then(row => withBookingStay(row));
      return {
        message: dto.refundNow
          ? "Đã hủy booking và ghi nhận hoàn tạm ứng"
          : totals.roomPaid.gt(0)
            ? "Đã hủy booking; tạm ứng còn chờ hoàn"
            : "Đã hủy booking và giải phóng lịch phòng",
        booking: await this.formatted(saved, tx),
      };
    });
  }
  async refund(actor: AuthenticatedUser, id: string, dto: FrontDeskRefundDto) {
    this.access.assertStaff(actor);
    this.assertReason(dto.reason);
    if (Object.values(dto).some((value) => value === null))
      throw new BadRequestException("Không nhận null trong phiếu hoàn tiền");
    const fingerprint = this.hash(dto);
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      this.assertDirect(stay);
      if (await this.replay(actor, id, DESK_ACTIONS[2], dto.requestId, fingerprint, tx))
        return {
          message: "Phiếu hoàn đã được ghi nhận",
          booking: await this.formatted(stay, tx),
        };
      this.assertRevision(stay, dto.expectedUpdatedAt);
      await this.access.assertOperate(actor, stay.hotelId, tx);
      await this.refundRoomDeposits(actor, stay, dto, fingerprint, tx);
      const saved = await tx.booking.findUniqueOrThrow({
        where: {
          id
        },
        include: includeBooking
      }).then(row => withBookingStay(row));
      return {
        message: "Đã ghi nhận hoàn đủ tạm ứng",
        booking: await this.formatted(saved, tx),
      };
    });
  }
  private async takeReceipt(actor: AuthenticatedUser, id: string, dto: FrontDeskReceiptDto, tx: Client) {
    const stay = await this.stay(actor, id, tx, true);
    if (dto.kind !== "CHARGES")
      this.assertDirect(stay);
    const fingerprint = this.hash(dto);
    const previous = await tx.payment.findMany({
      where: { bookingId: id, receiptGroupId: dto.requestId },
    });
    if (previous.length) {
      if (previous.some((payment) => payment.receivedById !== actor.id ||
        !payment.providerResponse ||
        typeof payment.providerResponse !== "object" ||
        Array.isArray(payment.providerResponse) ||
        payment.providerResponse.requestHash !== fingerprint))
        throw new ConflictException("Mã phiếu thu đã được dùng cho dữ liệu khác");
      return;
    }
    if (!([BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] as BookingStatus[]).includes(stay.status))
      throw new ConflictException("Chỉ thu tiền booking đã xác nhận hoặc đang lưu trú");
    const balances = this.balances(stay);
    const amount = this.money(dto.amount);
    if (dto.kind === "DEPOSIT" && amount.gt(balances.roomDue))
      throw new ConflictException(`Tạm ứng tối đa ${balances.roomDue.toFixed(0)} VND tiền phòng`);
    if (dto.kind === "CHARGES" && !amount.eq(balances.chargeDue))
      throw new ConflictException(`Phụ thu còn lại vừa thay đổi: ${balances.chargeDue.toFixed(0)} VND`);
    if (dto.kind === "BALANCE" && !amount.eq(balances.due))
      throw new ConflictException(`Số tiền còn lại vừa thay đổi: ${balances.due.toFixed(0)} VND`);
    if (stay.payments.some((payment) => payment.status === PaymentStatus.PENDING &&
      (dto.kind !== "CHARGES" || payment.purpose === PaymentPurpose.STAY_CHARGE)))
      throw new ConflictException("Có thanh toán đang xử lý. Hãy đối soát trước khi lập phiếu thu");
    const portions = dto.kind === "DEPOSIT"
      ? [{ purpose: PaymentPurpose.ROOM_BOOKING, amount }]
      : dto.kind === "CHARGES"
        ? [{ purpose: PaymentPurpose.STAY_CHARGE, amount }]
        : [
          { purpose: PaymentPurpose.ROOM_BOOKING, amount: balances.roomDue },
          { purpose: PaymentPurpose.PRODUCT_USAGE, amount: balances.productDue },
          { purpose: PaymentPurpose.STAY_CHARGE, amount: balances.chargeDue },
        ].filter((portion) => portion.amount.gt(0));
    for (const portion of portions) {
      const payment = await tx.payment.create({
        data: {
          bookingId: id,
          receiptGroupId: dto.requestId,
          receivedById: actor.id,
          idempotencyKey: `FD:${id}:${dto.requestId}:${portion.purpose === PaymentPurpose.ROOM_BOOKING
            ? "R"
            : portion.purpose === PaymentPurpose.PRODUCT_USAGE
              ? "P"
              : "C"}`,
          purpose: portion.purpose,
          amount: portion.amount,
          method: dto.method as PaymentMethod,
          status: PaymentStatus.SUCCESS,
          currency: "VND",
          paidAt: new Date(),
          memo: dto.memo?.trim() || null,
          providerResponse: {
            source: "FRONT_DESK_RECEIPT",
            requestHash: fingerprint,
            kind: dto.kind,
            totalReceived: amount.toFixed(2),
          },
        },
      });
      if (portion.purpose === PaymentPurpose.PRODUCT_USAGE) {
        await tx.bookingProductUsage.updateMany({
          where: {
            bookingId: id,
            voidedAt: null,
            OR: [
              { paymentId: null },
              { payment: { is: { status: { not: PaymentStatus.SUCCESS } } } },
            ],
          },
          data: { paymentId: payment.id },
        });
      }
      if (portion.purpose === PaymentPurpose.STAY_CHARGE) {
        await tx.bookingCharge.updateMany({
          where: { bookingId: id, voidedAt: null, paymentId: null },
          data: { paymentId: payment.id },
        });
      }
      // Giữ chính sách hoa hồng tiền phòng; phụ thu không tính hoa hồng.
      await this.commissions.recordSuccessfulPayment(tx, payment.id);
      await tx.outboxEvent.create({
        data: {
          aggregateType: "Payment",
          aggregateId: payment.id,
          eventType: "payment.success",
          payload: {
            bookingId: id,
            paymentId: payment.id,
            amount: portion.amount.toFixed(2),
            method: payment.method,
            purpose: payment.purpose,
            status: PaymentStatus.SUCCESS,
            currency: "VND",
            paidAt: payment.paidAt!.toISOString(),
          },
        },
      });
    }
    await this.audit(actor, id, "FRONT_DESK_RECEIPT_CREATED", {
      hotelId: stay.hotelId,
      receiptGroupId: dto.requestId,
      kind: dto.kind,
      method: dto.method,
      amount: amount.toFixed(2),
    }, tx);
  }
  async receipt(actor: AuthenticatedUser, id: string, dto: FrontDeskReceiptDto) {
    return this.transaction(async (tx) => {
      await this.takeReceipt(actor, id, dto, tx);
      return {
        message: "Đã ghi nhận phiếu thu",
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  private transferDeparture(stay: Stay, now: Date) {
    if (stay.status !== BookingStatus.CHECKED_IN)
      throw new ConflictException("Chỉ chuyển phòng khi khách đang lưu trú");
    const { departure } = this.stayWindow(stay);
    if (departure <= now)
      throw new ConflictException("Đã quá giờ trả dự kiến. Hãy xử lý gia hạn trước khi chuyển phòng");
    return departure;
  }
  private transferConflicts(id: string, now: Date, end: Date): Prisma.BookingWhereInput {
    return {
      id: { not: id },
      OR: [this.blocking(now, end), { status: BookingStatus.CHECKED_IN }],
    };
  }
  async transferOptions(actor: AuthenticatedUser, id: string, sourceRoomId: string) {
    this.access.assertStaff(actor);
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx);
      const now = new Date();
      const departure = this.transferDeparture(stay, now);
      const source = stay.details.find((row) => row.roomId === sourceRoomId);
      if (!source)
        throw new NotFoundException("Phòng nguồn không thuộc booking hiện tại");
      const targets = await tx.room.findMany({
        where: {
          hotelId: stay.hotelId,
          isActive: true,
          status: RoomStatus.AVAILABLE,
          id: { notIn: stay.details.map((row) => row.roomId) },
          roomType: {
            is: {
              isActive: true,
              maxAdults: { gte: source.adults },
              maxChildren: { gte: source.children },
            },
          },
          bookingDetails: {
            none: {
              booking: this.transferConflicts(id, now, departure),
            },
          },
        },
        include: { roomType: true },
        orderBy: [{ floor: "asc" }, { roomNumber: "asc" }],
        take: 1001,
      });
      if (targets.length > 1000)
        throw new BadRequestException("Quá nhiều phòng đích; hãy thu hẹp danh mục phòng");
      const effectivePrice = source.effectiveUnitPrice ?? source.pricePerNight;
      const remainingUnits = this.units(stay.pricingUnit, now, departure);
      return {
        sourceRoomId,
        departureAt: departure,
        unitPrice: effectivePrice.toFixed(2),
        pricingUnit: stay.pricingUnit,
        remainingUnits,
        generatedAt: now,
        rooms: targets.map((room) => ({
          id: room.id,
          number: room.roomNumber,
          name: room.displayName,
          floor: room.floor,
          zone: room.zone,
          roomTypeId: room.roomTypeId,
          type: room.roomType.name,
          maxAdults: room.roomType.maxAdults,
          maxChildren: room.roomType.maxChildren,
          sameType: room.roomTypeId === source.roomTypeId,
          targetUnitPrice: this.targetRate(room.roomType, stay.pricingUnit)?.toFixed(2) ?? null,
          upgradeAmount: this.targetRate(room.roomType, stay.pricingUnit)
            ? Prisma.Decimal.max(this.targetRate(room.roomType, stay.pricingUnit)!.minus(effectivePrice), 0)
              .mul(remainingUnits)
              .toFixed(2)
            : null,
        })),
      };
    });
  }
  async transfer(actor: AuthenticatedUser, id: string, dto: FrontDeskTransferDto) {
    this.access.assertStaff(actor);
    if (Object.values(dto).some((value) => value === null) ||
      typeof dto.reason !== "string" ||
      dto.reason.trim().length < 3)
      throw new BadRequestException("Lý do chuyển phòng phải có ít nhất 3 ký tự");
    const pricePolicy = dto.pricePolicy ?? "KEEP_AGREED_PRICE";
    const fingerprint = this.hash({
      requestId: dto.requestId,
      sourceRoomId: dto.sourceRoomId,
      targetRoomId: dto.targetRoomId,
      reason: dto.reason.trim(),
      ...(pricePolicy === "CHARGE_DIFFERENCE" && {
        pricePolicy,
        expectedTargetPrice: dto.expectedTargetPrice,
        expectedUnits: dto.expectedUnits,
      }),
    });
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      const previous = await tx.auditLog.findFirst({
        where: {
          entityType: "Booking",
          entityId: id,
          action: ROOM_TRANSFER_ACTION,
          afterData: { path: ["requestId"], equals: dto.requestId },
        },
        select: { id: true, entityId: true, afterData: true },
      });
      if (previous) {
        const move = parseRoomTransfer(previous);
        if (move.actorId !== actor.id || move.requestHash !== fingerprint)
          throw new ConflictException("Mã yêu cầu chuyển phòng đã được dùng cho nội dung khác");
        return {
          message: "Yêu cầu chuyển phòng này đã được ghi nhận",
          booking: await this.formatted(stay, tx),
        };
      }
      if (dto.sourceRoomId === dto.targetRoomId)
        throw new BadRequestException("Phòng đích phải khác phòng hiện tại");
      const line = stay.details.find((row) => row.roomId === dto.sourceRoomId);
      if (!line)
        throw new NotFoundException("Phòng nguồn không thuộc booking hiện tại");
      if (stay.details.some((row) => row.roomId === dto.targetRoomId))
        throw new ConflictException("Phòng đích đã nằm trong cùng booking");
      await this.lockRooms([dto.sourceRoomId, dto.targetRoomId], tx);
      const now = new Date();
      const departure = this.transferDeparture(stay, now);
      const target = await tx.room.findFirst({
        where: { id: dto.targetRoomId, hotelId: stay.hotelId },
        include: { roomType: true },
      });
      if (!target)
        throw new NotFoundException("Không tìm thấy phòng đích trong khách sạn này");
      if (!target.isActive ||
        !target.roomType.isActive ||
        target.status !== RoomStatus.AVAILABLE)
        throw new ConflictException("Phòng đích chưa sẵn sàng nhận khách");
      if (target.roomType.maxAdults < line.adults ||
        target.roomType.maxChildren < line.children)
        throw new ConflictException("Phòng đích không đủ sức chứa cho nhóm khách");
      const conflict = await tx.bookingDetail.findFirst({
        where: {
          roomId: target.id,
          booking: this.transferConflicts(id, now, departure),
        },
        select: { id: true },
      });
      if (conflict)
        throw new ConflictException("Phòng đích có khách hoặc trùng lịch đặt trong thời gian còn lại");
      const effectivePrice = line.effectiveUnitPrice ?? line.pricePerNight;
      const targetPrice = this.targetRate(target.roomType, stay.pricingUnit);
      const remainingUnits = this.units(stay.pricingUnit, now, departure);
      let upgradeAmount = new Prisma.Decimal(0);
      if (pricePolicy === "CHARGE_DIFFERENCE") {
        if (!targetPrice || targetPrice.lte(0))
          throw new ConflictException("Phòng đích chưa có đơn giá cho kỳ lưu trú này");
        if (dto.expectedTargetPrice === undefined ||
          dto.expectedUnits === undefined ||
          !this.money(dto.expectedTargetPrice).eq(targetPrice) ||
          dto.expectedUnits !== remainingUnits)
          throw new ConflictException("Giá hoặc số kỳ còn lại vừa thay đổi. Hãy làm mới phòng đích");
        upgradeAmount = Prisma.Decimal.max(targetPrice.minus(effectivePrice), 0).mul(remainingUnits);
        this.checkChargeLimit(stay, upgradeAmount);
      }
      await this.access.assertOperate(actor, stay.hotelId, tx);
      const actorRow = await tx.user.findUniqueOrThrow({
        where: { id: actor.id },
        select: { fullName: true, email: true },
      });
      const released = await tx.room.updateMany({
        where: {
          id: dto.sourceRoomId,
          hotelId: stay.hotelId,
          status: RoomStatus.OCCUPIED,
        },
        data: { status: RoomStatus.CLEANING },
      });
      const occupied = await tx.room.updateMany({
        where: {
          id: target.id,
          hotelId: stay.hotelId,
          isActive: true,
          status: RoomStatus.AVAILABLE,
        },
        data: { status: RoomStatus.OCCUPIED },
      });
      if (released.count !== 1 || occupied.count !== 1)
        throw new ConflictException("Trạng thái phòng vừa thay đổi. Hãy cập nhật lại");
      await ensureCleaningTasks(tx, actor.id, stay.hotelId, [dto.sourceRoomId], `transfer:${id}:${new Date().getTime()}`);
      await tx.bookingDetail.update({
        where: { id: line.id },
        data: {
          roomId: target.id,
          roomTypeId: target.roomTypeId,
          ...(upgradeAmount.gt(0) && { effectiveUnitPrice: targetPrice! }),
        },
      });
      if (upgradeAmount.gt(0))
        await this.upgradeCharge(actor, stay, line.id, {
          requestId: dto.requestId,
          requestHash: fingerprint,
          number: target.roomNumber,
          quantity: remainingUnits,
          unitPrice: targetPrice!.minus(effectivePrice),
          reason: dto.reason.trim(),
          basis: {
            from: now.toISOString(),
            to: departure.toISOString(),
            fromUnitPrice: effectivePrice.toFixed(2),
            toUnitPrice: targetPrice!.toFixed(2),
            pricingUnit: stay.pricingUnit,
            source: "ROOM_TRANSFER",
          },
        }, tx);
      // Tiền phòng gốc và giao dịch VNPay cũ giữ nguyên; chênh lệch là khoản riêng.
      await tx.booking.update({
        where: {
          id
        }, data: {
          updatedAt: now
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      const audit = await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: ROOM_TRANSFER_ACTION,
          entityType: "Booking",
          entityId: id,
          createdAt: now,
          beforeData: { roomId: line.roomId, roomTypeId: line.roomTypeId },
          afterData: {
            version: 1,
            hotelId: stay.hotelId,
            detailId: line.id,
            requestId: dto.requestId,
            requestHash: fingerprint,
            fromRoomId: line.roomId,
            fromNumber: line.room.roomNumber,
            fromType: line.room.roomType.name,
            toRoomId: target.id,
            toNumber: target.roomNumber,
            toType: target.roomType.name,
            transferredAt: now.toISOString(),
            reason: dto.reason.trim(),
            actorId: actor.id,
            actorName: actorRow.fullName || actorRow.email,
            unitPrice: effectivePrice.toFixed(2),
            pricePolicy,
            upgradeAmount: upgradeAmount.toFixed(2),
            remainingUnits,
          },
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: "Booking",
          aggregateId: id,
          eventType: "booking.room_transferred",
          payload: { bookingId: id, transferId: audit.id.toString() },
        },
      });
      return {
        message: `Đã chuyển phòng ${line.room.roomNumber} sang ${target.roomNumber}` +
          (upgradeAmount.gt(0)
            ? `; phụ thu nâng hạng ${upgradeAmount.toFixed(0)} VND`
            : "; giữ giá đã chốt"),
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  async extend(actor: AuthenticatedUser, id: string, departureAt: string) {
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      this.assertDirect(stay);
      if (!([BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] as BookingStatus[]).includes(stay.status))
        throw new ConflictException("Chỉ gia hạn booking đã xác nhận hoặc đang lưu trú");
      if (!stay.arrivalAt || !stay.departureAt)
        throw new ConflictException("Booking chưa có thời gian lưu trú");
      const end = new Date(departureAt);
      if (end.getTime() === stay.departureAt.getTime())
        return {
          message: "Thời gian gia hạn đã được ghi nhận",
          booking: await this.formatted(stay, tx),
        };
      if (!Number.isFinite(end.getTime()) || end <= stay.departureAt || end <= new Date())
        throw new BadRequestException("Giờ trả mới phải sau giờ trả cũ và nằm trong tương lai");
      const { arrival, departure } = this.validateWindow(stay.arrivalAt.toISOString(), end.toISOString());
      const ids = stay.details.map((row) => row.roomId);
      await this.lockRooms(ids, tx);
      const overlap = await tx.bookingDetail.findFirst({
        where: {
          roomId: { in: ids },
          bookingId: { not: id },
          booking: this.blocking(arrival, departure),
        },
      });
      if (overlap)
        throw new ConflictException("Gia hạn trùng một booking khác. Hãy chọn thời gian khác.");
      const billedUnits = this.units(stay.pricingUnit, arrival, departure);
      let subtotal = new Prisma.Decimal(0);
      const additionalUnits = billedUnits - (stay.billedUnits ?? stay.nights);
      let additionalCharges = new Prisma.Decimal(0);
      for (const line of stay.details) {
        const difference = (line.effectiveUnitPrice ?? line.pricePerNight).minus(line.pricePerNight);
        if (additionalUnits > 0 && difference.gt(0)) {
          additionalCharges = additionalCharges.plus(difference.mul(additionalUnits));
          await this.upgradeCharge(actor, stay, line.id, {
            requestId: randomUUID(),
            requestHash: this.hash({ id, departureAt, detailId: line.id }),
            number: line.room.roomNumber,
            quantity: additionalUnits,
            unitPrice: difference,
            reason: "Chênh lệch hạng phòng cho kỳ gia hạn",
            basis: {
              from: stay.departureAt.toISOString(),
              to: end.toISOString(),
              pricingUnit: stay.pricingUnit,
              source: "STAY_EXTENSION",
            },
          }, tx);
        }
        const amount = line.pricePerNight.mul(billedUnits);
        subtotal = subtotal.plus(amount);
        await tx.bookingDetail.update({
          where: { id: line.id },
          data: { subtotal: amount },
        });
      }
      if (subtotal
        .plus(stay.taxAmount)
        .minus(stay.discountAmount)
        .plus(this.balances(stay).productTotal)
        .plus(this.balances(stay).chargeTotal)
        .plus(additionalCharges)
        .gt("9999999999999.99"))
        throw new BadRequestException("Tổng tiền vượt giới hạn lưu trữ");
      const dates = this.coverDates(arrival, departure);
      await tx.booking.update({
        where: {
          id
        },
        data: {
          totalAmount: subtotal.minus(stay.discountAmount).plus(stay.taxAmount),
          details: {
            updateMany: {
              where: {},
              data: {
                departureAt: departure,
                checkOut: dates.checkOut,
                billedUnits,
                nights: Math.ceil((dates.checkOut.getTime() - dates.checkIn.getTime()) / DAY)
              }
            }
          }
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      await this.audit(actor, id, "FRONT_DESK_STAY_EXTENDED", {
        hotelId: stay.hotelId,
        previousDepartureAt: stay.departureAt.toISOString(),
        departureAt: end.toISOString(),
        previousUnits: stay.billedUnits,
        billedUnits,
        subtotal: subtotal.toFixed(2),
      }, tx);
      return {
        message: "Đã gia hạn và cập nhật tiền phòng theo đơn giá đã chốt",
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  async checkIn(actor: AuthenticatedUser, id: string) {
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      this.assertDirect(stay);
      if (stay.status === BookingStatus.CHECKED_IN)
        return {
          message: "Booking đã nhận phòng",
          booking: await this.formatted(stay, tx),
        };
      if (stay.status !== BookingStatus.CONFIRMED)
        throw new ConflictException("Booking phải được xác nhận trước khi nhận phòng");
      const hotel = await this.hotel(actor, stay.hotelId, tx);
      if (hotel.status !== HotelStatus.ACTIVE)
        throw new ConflictException("Khách sạn đã ngừng nhận khách mới");
      const now = new Date();
      if (!stay.arrivalAt ||
        !stay.departureAt ||
        stay.arrivalAt > new Date(now.getTime() + 5 * 60000) ||
        stay.departureAt <= now)
        throw new ConflictException("Chưa tới giờ nhận hoặc đã quá giờ trả phòng");
      const ids = stay.details.map((row) => row.roomId);
      if (!ids.length)
        throw new ConflictException("Booking chưa có phòng");
      await this.lockRooms(ids, tx);
      const conflict = await tx.bookingDetail.findFirst({
        where: {
          roomId: { in: ids },
          bookingId: { not: id },
          booking: {
            status: BookingStatus.CHECKED_IN
          },
        },
      });
      if (conflict)
        throw new ConflictException("Có khách chưa trả phòng");
      const updated = await tx.room.updateMany({
        where: {
          id: { in: ids },
          isActive: true,
          status: RoomStatus.AVAILABLE,
          roomType: { is: { isActive: true } },
        },
        data: { status: RoomStatus.OCCUPIED },
      });
      if (updated.count !== ids.length)
        throw new ConflictException("Phòng chưa sẵn sàng nhận khách");
      await tx.booking.update({
        where: {
          id
        },
        data: {
          status: BookingStatus.CHECKED_IN, checkedInAt: now
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      await this.event(id, "booking.checked_in", tx);
      await this.audit(actor, id, "FRONT_DESK_CHECKED_IN", { hotelId: stay.hotelId }, tx);
      return {
        message: "Đã nhận phòng",
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  async checkOut(actor: AuthenticatedUser, id: string) {
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      this.assertDirect(stay);
      if (stay.status === BookingStatus.CHECKED_OUT)
        return {
          message: "Booking đã trả phòng",
          booking: await this.formatted(stay, tx),
        };
      if (stay.status !== BookingStatus.CHECKED_IN)
        throw new ConflictException("Booking chưa nhận phòng");
      if (stay.arrivalAt &&
        stay.departureAt &&
        new Date() > stay.departureAt &&
        this.units(stay.pricingUnit, stay.arrivalAt, new Date()) > (stay.billedUnits ?? 0))
        throw new ConflictException("Khách đã ở thêm kỳ tính giá. Hãy gia hạn và thu phần còn lại trước khi trả phòng");
      if (this.balances(stay).due.gt(0))
        throw new ConflictException("Hãy thu đủ tiền phòng, dịch vụ và phụ thu trước khi trả phòng");
      if (stay.payments.some((row) => row.status === PaymentStatus.PENDING))
        throw new ConflictException("Còn thanh toán đang xử lý");
      const ids = stay.details.map((row) => row.roomId);
      await this.lockRooms(ids, tx);
      const changed = await tx.room.updateMany({
        where: { id: { in: ids }, status: RoomStatus.OCCUPIED },
        data: { status: RoomStatus.CLEANING },
      });
      if (changed.count !== ids.length)
        throw new ConflictException("Trạng thái phòng không khớp booking");
      await ensureCleaningTasks(tx, actor.id, stay.hotelId, ids, `checkout:${id}`);
      await tx.booking.update({
        where: {
          id
        },
        data: {
          status: BookingStatus.CHECKED_OUT,
          checkedOutAt: new Date()
        },
        include: {
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      await this.event(id, "booking.checked_out", tx);
      await this.audit(actor, id, "FRONT_DESK_CHECKED_OUT", { hotelId: stay.hotelId }, tx);
      return {
        message: "Đã trả phòng; phòng chuyển sang chờ dọn",
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  private targetRate(type: {
    basePrice: Prisma.Decimal;
    hourlyPrice: Prisma.Decimal | null;
    dailyPrice: Prisma.Decimal | null;
    monthlyPrice: Prisma.Decimal | null;
  }, unit: StayPricingUnit) {
    return {
      NIGHT: type.basePrice,
      HOUR: type.hourlyPrice,
      DAY: type.dailyPrice,
      MONTH: type.monthlyPrice,
    }[unit];
  }
  private readChargePolicy(value: Prisma.JsonValue): ChargePolicy {
    const raw = value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const rawRates = raw.rates && typeof raw.rates === "object" && !Array.isArray(raw.rates)
      ? raw.rates
      : {};
    const rates = Object.fromEntries(CONFIGURED_CHARGES.map((kind) => {
      const rate = rawRates[kind];
      return [kind, typeof rate === "string" ? this.money(rate).toFixed(2) : null];
    })) as ChargePolicy["rates"];
    return {
      revision: typeof raw.revision === "number" ? raw.revision : 0,
      graceMinutes: typeof raw.graceMinutes === "number" ? raw.graceMinutes : 30,
      rates,
    };
  }
  async chargePolicy(actor: AuthenticatedUser, hotelId: string) {
    return this.transaction(async (tx) => {
      await this.hotel(actor, hotelId, tx);
      const hotel = await tx.hotel.findUniqueOrThrow({
        where: { id: hotelId },
        select: { chargePolicy: true },
      });
      return this.readChargePolicy(hotel.chargePolicy);
    });
  }
  async updateChargePolicy(actor: AuthenticatedUser, hotelId: string, dto: HotelChargePolicyDto) {
    if (!dto.rates || typeof dto.rates !== "object")
      throw new BadRequestException("Thiếu cấu hình mức phụ thu");
    return this.transaction(async (tx) => {
      await this.hotel(actor, hotelId, tx);
      await tx.$queryRaw`SELECT id FROM hotels WHERE id = ${hotelId}::uuid FOR UPDATE`;
      const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: hotelId } });
      const old = this.readChargePolicy(hotel.chargePolicy);
      if (old.revision !== dto.revision)
        throw new ConflictException("Cấu hình vừa được người khác sửa. Hãy tải lại trước khi lưu");
      const policy = {
        revision: old.revision + 1,
        graceMinutes: dto.graceMinutes,
        rates: Object.fromEntries(CONFIGURED_CHARGES.map((kind) => [
          kind,
          dto.rates[kind] === null ? null : this.money(dto.rates[kind]).toFixed(2),
        ])),
      };
      await this.access.assertOperate(actor, hotelId, tx);
      await tx.hotel.update({ where: { id: hotelId }, data: { chargePolicy: policy } });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "HOTEL_CHARGE_POLICY_UPDATED",
          entityType: "Hotel",
          entityId: hotelId,
          beforeData: old,
          afterData: policy,
        },
      });
      return { message: "Đã lưu mức phụ thu", policy };
    });
  }
  async chargeOptions(actor: AuthenticatedUser, id: string) {
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx);
      const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: stay.hotelId } });
      const policy = this.readChargePolicy(hotel.chargePolicy);
      const { arrival, departure } = this.stayWindow(stay);
      const now = new Date();
      const early = Math.max(0, arrival.getTime() - (stay.checkedInAt ?? now).getTime());
      const late = Math.max(0, now.getTime() - departure.getTime());
      const hours = (ms: number) => Math.max(0, Math.ceil((ms - policy.graceMinutes * 60000) / 3600000));
      return {
        policy,
        generatedAt: now,
        suggestions: {
          EARLY_CHECK_IN: hours(early),
          LATE_CHECK_OUT: hours(late),
        },
        configuredArrivalAt: arrival,
        configuredDepartureAt: departure,
      };
    });
  }
  private checkChargeLimit(stay: Stay, extra: Prisma.Decimal) {
    if (this.balances(stay).total.plus(extra).gt("9999999999999.99"))
      throw new BadRequestException("Tổng giá trị booking vượt giới hạn lưu trữ");
  }
  private assertChargeable(stay: Stay) {
    if (!([BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN] as BookingStatus[]).includes(stay.status))
      throw new ConflictException("Chỉ ghi phụ thu khi booking đã xác nhận hoặc đang lưu trú");
  }
  async addCharge(actor: AuthenticatedUser, id: string, dto: BookingChargeDto) {
    if (Object.values(dto).some((value) => value === null) ||
      dto.reason.trim().length < 3)
      throw new BadRequestException("Hãy nhập lý do có ít nhất 3 ký tự");
    const fingerprint = this.hash(dto);
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      const previous = await tx.bookingCharge.findUnique({
        where: { bookingId_requestId: { bookingId: id, requestId: dto.requestId } },
      });
      if (previous) {
        if (previous.createdById !== actor.id || previous.requestHash !== fingerprint)
          throw new ConflictException("Mã yêu cầu phụ thu đã dùng cho nội dung khác");
        return {
          message: "Khoản phụ thu đã được ghi nhận",
          booking: await this.formatted(stay, tx),
        };
      }
      this.assertChargeable(stay);
      const line = dto.roomId
        ? stay.details.find((row) => row.roomId === dto.roomId)
        : null;
      if (dto.roomId && !line)
        throw new NotFoundException("Phòng không thuộc booking");
      if (["EARLY_CHECK_IN", "LATE_CHECK_OUT"].includes(dto.kind) && !line)
        throw new BadRequestException("Phụ thu theo giờ cần chọn phòng áp dụng");
      const hotel = await tx.hotel.findUniqueOrThrow({ where: { id: stay.hotelId } });
      const policy = this.readChargePolicy(hotel.chargePolicy);
      const configured = dto.kind === "OTHER" ? null : policy.rates[dto.kind];
      const unitPrice = this.money(dto.unitPrice);
      if (dto.kind !== "OTHER" && (!configured || !unitPrice.eq(configured)))
        throw new ConflictException("Mức phụ thu chưa được cấu hình hoặc vừa thay đổi. Hãy tải lại");
      const name = dto.kind === "OTHER" ? dto.name?.trim() : CHARGE_NAMES[dto.kind];
      const unit = dto.kind === "OTHER" ? dto.unit?.trim() : CHARGE_UNITS[dto.kind];
      if (!name || name.length < 2 || !unit)
        throw new BadRequestException("Phụ thu khác cần tên và đơn vị tính");
      const amount = unitPrice.mul(dto.quantity);
      this.checkChargeLimit(stay, amount);
      await this.access.assertOperate(actor, stay.hotelId, tx);
      const charge = await tx.bookingCharge.create({
        data: {
          bookingId: id,
          hotelId: stay.hotelId,
          detailId: line?.id,
          requestId: dto.requestId,
          requestHash: fingerprint,
          kind: dto.kind,
          name,
          unit,
          quantity: dto.quantity,
          unitPrice,
          amount,
          roomNumber: line?.room.roomNumber,
          reason: dto.reason.trim(),
          createdById: actor.id,
          basis: { policyRevision: policy.revision, source: "MANUAL" },
        },
      });
      await this.audit(actor, id, "BOOKING_CHARGE_ADDED", {
        hotelId: stay.hotelId,
        chargeId: charge.id,
        kind: charge.kind,
        amount: amount.toFixed(2),
        reason: charge.reason,
      }, tx);
      return {
        message: "Đã thêm phụ thu vào booking",
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  async voidCharge(actor: AuthenticatedUser, id: string, chargeId: string, reason: string) {
    if (typeof reason !== "string" || reason.trim().length < 3)
      throw new BadRequestException("Hãy nhập lý do hủy có ít nhất 3 ký tự");
    return this.transaction(async (tx) => {
      const stay = await this.stay(actor, id, tx, true);
      const charge = stay.charges.find((row) => row.id === chargeId);
      if (!charge)
        throw new NotFoundException("Không tìm thấy phụ thu trong booking này");
      if (charge.voidedAt)
        return {
          message: "Khoản phụ thu đã hủy trước đó",
          booking: await this.formatted(stay, tx),
        };
      this.assertChargeable(stay);
      if (charge.paymentId ||
        stay.payments.some((payment) => payment.purpose === PaymentPurpose.STAY_CHARGE &&
          payment.status === PaymentStatus.PENDING))
        throw new ConflictException("Khoản đã thu hoặc đang thanh toán không thể hủy trực tiếp");
      await this.access.assertOperate(actor, stay.hotelId, tx);
      await tx.bookingCharge.update({
        where: { id: chargeId },
        data: {
          voidedAt: new Date(),
          voidedById: actor.id,
          voidReason: reason.trim(),
        },
      });
      await this.audit(actor, id, "BOOKING_CHARGE_VOIDED", {
        hotelId: stay.hotelId,
        chargeId,
        amount: charge.amount.toFixed(2),
        reason: reason.trim(),
      }, tx);
      return {
        message: "Đã hủy khoản phụ thu chưa thu tiền",
        booking: await this.formatted(await this.stay(actor, id, tx), tx),
      };
    });
  }
  private async upgradeCharge(actor: AuthenticatedUser, stay: Stay, detailId: string, input: {
    requestId: string;
    requestHash: string;
    number: string;
    quantity: number;
    unitPrice: Prisma.Decimal;
    reason: string;
    basis: Prisma.InputJsonObject;
  }, tx: Client) {
    return tx.bookingCharge.create({
      data: {
        bookingId: stay.id,
        hotelId: stay.hotelId,
        detailId,
        requestId: input.requestId,
        requestHash: input.requestHash,
        kind: BookingChargeKind.ROOM_UPGRADE,
        name: `Chênh lệch nâng hạng phòng ${input.number}`,
        roomNumber: input.number,
        unit: { HOUR: "giờ", NIGHT: "đêm", DAY: "ngày", MONTH: "30 ngày" }[stay.pricingUnit],
        quantity: input.quantity,
        unitPrice: input.unitPrice,
        amount: input.unitPrice.mul(input.quantity),
        reason: input.reason,
        basis: input.basis,
        createdById: actor.id,
      },
    });
  }
  // Dùng cùng transaction đã khóa booking khi checkout qua API quản lý.
  async assertChargesPaid(id: string, tx: Client) {
    const total = await tx.bookingCharge.aggregate({
      where: { bookingId: id, voidedAt: null },
      _sum: { amount: true },
    });
    const payments = await tx.payment.findMany({
      where: { bookingId: id, purpose: PaymentPurpose.STAY_CHARGE },
      include: { refunds: { where: { status: RefundStatus.SUCCESS } } },
    });
    const paid = payments.reduce((sum, row) => ([
      PaymentStatus.SUCCESS,
      PaymentStatus.PARTIALLY_REFUNDED,
      PaymentStatus.REFUNDED,
    ] as PaymentStatus[]).includes(row.status)
      ? sum
        .plus(row.amount)
        .minus(row.refunds.reduce((a, b) => a.plus(b.amount), new Prisma.Decimal(0)))
      : sum, new Prisma.Decimal(0));
    if ((total._sum.amount ?? new Prisma.Decimal(0)).gt(paid) ||
      payments.some((row) => row.status === PaymentStatus.PENDING))
      throw new ConflictException("Cần thu đủ phụ thu và chênh lệch nâng hạng trước khi trả phòng");
  }
  private event(id: string, eventType: string, tx: Client) {
    return tx.outboxEvent.create({
      data: {
        aggregateType: "Booking",
        aggregateId: id,
        eventType,
        payload: { bookingId: id },
      },
    });
  }
  private audit(actor: AuthenticatedUser, id: string, action: string, data: Prisma.InputJsonObject, tx: Client) {
    return tx.auditLog.create({
      data: {
        actorId: actor.id,
        action,
        entityType: "Booking",
        entityId: id,
        afterData: data,
      },
    });
  }
}