import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { AuthenticatedUser } from "../auth/interfaces/auth-user.interface.js";
import { bookingGuestFields, bookingGuestSelect } from '../bookings/booking-guest-data.js';
import { bookingStayFields } from '../bookings/booking-stay-data.js';
import {
  BookingStatus,
  HotelStatus,
  Prisma,
  RoomStatus,
} from "../generated/prisma/client.js";
import { RoomInventoryAccessService } from "../hotel-access/room-inventory-access.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { CreateRoomDto } from "./dto/create-room.dto.js";
import { QueryRoomsDto } from "./dto/query-rooms.dto.js";
import { UpdateRoomStatusDto } from "./dto/update-room-status.dto.js";
import { UpdateRoomDto } from "./dto/update-room.dto.js";
type Client = Prisma.TransactionClient;
const roomInclude = {
  roomType: { select: { id: true, name: true, slug: true, basePrice: true } },
} satisfies Prisma.RoomInclude;
const manualStatuses: RoomStatus[] = [
  RoomStatus.AVAILABLE,
  RoomStatus.CLEANING,
  RoomStatus.MAINTENANCE,
  RoomStatus.OUT_OF_SERVICE,
];
@Injectable()
export class RoomsService {
  constructor(private readonly prisma: PrismaService, private readonly access: RoomInventoryAccessService) { }
  async findAllByHotel(actor: AuthenticatedUser, hotelId: string, query: QueryRoomsDto) {
    await this.access.hotel(actor, hotelId);
    const { search, roomTypeId, status, floor, isActive, page, limit } = query;
    const normalizedSearch = search?.trim();
    const where: Prisma.RoomWhereInput = {
      hotelId,
      ...(roomTypeId && {
        roomTypeId,
      }),
      ...(status && {
        status,
      }),
      ...(floor !== undefined && {
        floor,
      }),
      ...(isActive !== undefined && {
        isActive,
      }),
      ...(normalizedSearch && {
        roomNumber: {
          contains: normalizedSearch,
          mode: "insensitive",
        },
      }),
    };
    const [rooms, total] = await Promise.all([
      this.prisma.room.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [
          {
            floor: "asc",
          },
          {
            roomNumber: "asc",
          },
        ],
        select: {
          id: true,
          hotelId: true,
          roomTypeId: true,
          roomNumber: true,
          floor: true,
          displayName: true,
          zone: true,
          notes: true,
          inServiceDate: true,
          imageUrls: true,
          status: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          roomType: {
            select: {
              id: true,
              name: true,
              slug: true,
              basePrice: true,
              maxAdults: true,
              maxChildren: true,
              bedType: true,
              isActive: true,
            },
          },
          _count: {
            select: {
              bookingDetails: true,
            },
          },
        },
      }),
      this.prisma.room.count({
        where,
      }),
    ]);
    const data = rooms.map(({ _count, ...room }) => ({
      ...room,
      bookingCount: _count.bookingDetails,
      // Giữ định dạng cũ để frontend hiện tại chưa bị hỏng.
      _count: {
        bookings: _count.bookingDetails,
      },
    }));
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
  async findOne(actor: AuthenticatedUser, id: string) {
    const allowed = await this.access.room(actor, id);
    const room = await this.prisma.room.findFirst({
      where: {
        id,
        hotelId: allowed.hotelId,
      },
      select: {
        id: true,
        hotelId: true,
        roomTypeId: true,
        roomNumber: true,
        floor: true,
        displayName: true,
        zone: true,
        notes: true,
        inServiceDate: true,
        imageUrls: true,
        status: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        roomType: {
          select: {
            id: true,
            name: true,
            slug: true,
            description: true,
            basePrice: true,
            maxAdults: true,
            maxChildren: true,
            bedType: true,
            bedCount: true,
            areaSqm: true,
            isActive: true,
            hotel: {
              select: {
                id: true,
                name: true,
                slug: true,
                status: true,
              },
            },
          },
        },
        bookingDetails: {
          take: 10,
          orderBy: {
            createdAt: "desc",
          },
          select: {
            ...bookingGuestFields,
            id: true,
            adults: true,
            children: true,
            pricePerNight: true,
            subtotal: true,
            booking: {
              select: {
                ...bookingGuestSelect,
                id: true,
                code: true,
                status: true,
                createdAt: true,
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
    if (!room) {
      throw new NotFoundException("Không tìm thấy phòng");
    }
    const { bookingDetails, ...roomData } = room;
    return {
      ...roomData,
      bookings: bookingDetails.map((detail) => ({
        ...detail.booking,
        guestName: detail.guestName,
        guestEmail: detail.guestEmail,
        guestPhone: detail.guestPhone,
        bookingDetailId: detail.id,
        adults: detail.adults,
        children: detail.children,
        pricePerNight: detail.pricePerNight.toString(),
        subtotal: detail.subtotal.toString(),
      })),
    };
  }
  async create(actor: AuthenticatedUser, dto: CreateRoomDto) {
    this.access.assertStaff(actor);
    this.validateInput(dto);
    if (dto.status !== undefined && !manualStatuses.includes(dto.status))
      throw new BadRequestException("OCCUPIED chỉ được đặt bằng nghiệp vụ check-in");
    await this.access.hotel(actor, dto.hotelId);
    await this.access.assertManage(actor, dto.hotelId);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, dto.hotelId, tx);
      const hotel = await this.access.hotel(actor, dto.hotelId, tx);
      if (hotel.status === HotelStatus.INACTIVE)
        throw new ConflictException("Không thể tạo phòng cho hotel INACTIVE");
      await this.validateRoomType(tx, dto.hotelId, dto.roomTypeId);
      await this.ensureRoomNumberAvailable(tx, dto.hotelId, dto.roomNumber);
      const room = await tx.room.create({
        data: {
          hotelId: dto.hotelId,
          roomTypeId: dto.roomTypeId,
          roomNumber: dto.roomNumber.trim(),
          floor: dto.floor ?? null,
          displayName: dto.displayName?.trim() || null,
          zone: dto.zone?.trim() || null,
          notes: dto.notes?.trim() || null,
          inServiceDate: dto.inServiceDate
            ? new Date(`${dto.inServiceDate}T00:00:00Z`)
            : null,
          imageUrls: dto.imageUrls ?? [],
          status: dto.isActive === false
            ? RoomStatus.OUT_OF_SERVICE
            : (dto.status ?? RoomStatus.AVAILABLE),
          isActive: dto.isActive ?? true,
        },
        include: roomInclude,
      });
      await this.audit(tx, actor.id, "ROOM_CREATED", room.id, undefined, this.snapshot(room));
      return { message: "Tạo phòng vật lý thành công", room };
    });
  }
  async update(actor: AuthenticatedUser, id: string, dto: UpdateRoomDto) {
    this.access.assertStaff(actor);
    if ("hotelId" in dto || "partnerId" in dto)
      throw new BadRequestException("Không được đổi hotel/Partner của phòng");
    this.validateInput(dto, true);
    const allowed = await this.access.room(actor, id);
    await this.access.assertManage(actor, allowed.hotelId);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, allowed.hotelId, tx);
      const existing = await this.access.room(actor, id, tx);
      if (existing.hotelId !== allowed.hotelId)
        throw new ConflictException("Hotel của phòng vừa thay đổi");
      if (dto.roomTypeId !== undefined && dto.roomTypeId !== existing.roomTypeId) {
        if ((await tx.bookingDetail.count({ where: { roomId: id } })) > 0)
          throw new ConflictException("Không thể đổi hạng phòng vì phòng đã phát sinh booking");
        await this.validateRoomType(tx, existing.hotelId, dto.roomTypeId);
      }
      if (dto.roomNumber !== undefined && dto.roomNumber.trim() !== existing.roomNumber)
        await this.ensureRoomNumberAvailable(tx, existing.hotelId, dto.roomNumber, id);
      if (dto.status !== undefined)
        await this.assertManualStatus(tx, existing, dto.status);
      if (dto.isActive === false)
        await this.assertCanDeactivate(tx, existing);
      const room = await tx.room.update({
        where: {
          id,
          hotelId: existing.hotelId,
          status: existing.status,
          isActive: existing.isActive,
        },
        data: {
          ...(dto.roomTypeId !== undefined && { roomTypeId: dto.roomTypeId }),
          ...(dto.roomNumber !== undefined && {
            roomNumber: dto.roomNumber.trim(),
          }),
          ...(dto.floor !== undefined && { floor: dto.floor }),
          ...(dto.displayName !== undefined && {
            displayName: dto.displayName.trim() || null,
          }),
          ...(dto.zone !== undefined && { zone: dto.zone.trim() || null }),
          ...(dto.notes !== undefined && { notes: dto.notes.trim() || null }),
          ...(dto.inServiceDate !== undefined && {
            inServiceDate: dto.inServiceDate
              ? new Date(`${dto.inServiceDate}T00:00:00Z`)
              : null,
          }),
          ...(dto.imageUrls !== undefined && { imageUrls: dto.imageUrls }),
          ...(dto.status !== undefined && { status: dto.status }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
          ...(dto.isActive === false && {
            status: RoomStatus.OUT_OF_SERVICE,
          }),
        },
        include: roomInclude,
      });
      await this.audit(tx, actor.id, "ROOM_UPDATED", id, this.snapshot(existing), this.snapshot(room));
      return { message: "Cập nhật phòng thành công", room };
    });
  }
  async updateStatus(actor: AuthenticatedUser, id: string, dto: UpdateRoomStatusDto) {
    this.access.assertStaff(actor);
    const allowed = await this.access.room(actor, id);
    await this.access.assertOperate(actor, allowed.hotelId);
    return this.write(async (tx) => {
      await this.access.assertOperate(actor, allowed.hotelId, tx);
      const existing = await this.access.room(actor, id, tx);
      if (existing.hotelId !== allowed.hotelId)
        throw new ConflictException("Hotel của phòng vừa thay đổi");
      if (!existing.isActive)
        throw new ConflictException("Không thể cập nhật trạng thái phòng đã ngừng hoạt động");
      await this.assertManualStatus(tx, existing, dto.status);
      if (existing.status === dto.status)
        return {
          message: "Trạng thái phòng không thay đổi",
          room: this.statusResponse(existing),
        };
      const room = await tx.room.update({
        where: {
          id,
          hotelId: existing.hotelId,
          status: existing.status,
          isActive: true,
        },
        data: { status: dto.status },
      });
      await this.audit(tx, actor.id, "ROOM_STATUS_CHANGED", id, this.snapshot(existing), this.snapshot(room));
      return {
        message: "Cập nhật trạng thái phòng thành công",
        room: this.statusResponse(room),
      };
    });
  }
  async softDelete(actor: AuthenticatedUser, id: string) {
    this.access.assertStaff(actor);
    const allowed = await this.access.room(actor, id);
    await this.access.assertManage(actor, allowed.hotelId);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, allowed.hotelId, tx);
      const existing = await this.access.room(actor, id, tx);
      if (existing.hotelId !== allowed.hotelId)
        throw new ConflictException("Hotel của phòng vừa thay đổi");
      if (!existing.isActive)
        return {
          message: "Phòng đã ngừng hoạt động",
          room: this.statusResponse(existing),
        };
      await this.assertCanDeactivate(tx, existing);
      const room = await tx.room.update({
        where: {
          id,
          hotelId: existing.hotelId,
          status: existing.status,
          isActive: true,
        },
        data: { isActive: false, status: RoomStatus.OUT_OF_SERVICE },
      });
      await this.audit(tx, actor.id, "ROOM_DEACTIVATED", id, this.snapshot(existing), this.snapshot(room));
      return {
        message: "Đã ngừng hoạt động phòng",
        room: this.statusResponse(room),
      };
    });
  }
  private validateInput(dto: CreateRoomDto | UpdateRoomDto, patch = false) {
    if (Object.entries(dto).some(([key, value]) => value === null && !["floor", "inServiceDate"].includes(key)))
      throw new BadRequestException("Chỉ floor và inServiceDate được phép nhận null");
    if (patch && Object.values(dto).every((value) => value === undefined))
      throw new BadRequestException("Cần ít nhất một trường cập nhật");
    if (dto.inServiceDate != null) {
      const date = new Date(`${dto.inServiceDate}T00:00:00Z`);
      if (Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== dto.inServiceDate)
        throw new BadRequestException("Ngày đưa vào sử dụng không hợp lệ");
    }
    if (dto.roomNumber !== undefined && !dto.roomNumber.trim())
      throw new BadRequestException("Số phòng không được để trống");
  }
  private async validateRoomType(client: Client, hotelId: string, roomTypeId: string) {
    if (!(await client.roomType.findFirst({
      where: { id: roomTypeId, hotelId, isActive: true },
      select: { id: true },
    }))) {
      throw new NotFoundException("Hạng phòng không tồn tại, không hoạt động hoặc không thuộc khách sạn");
    }
  }
  private async ensureRoomNumberAvailable(client: Client, hotelId: string, roomNumber: string, excludeId?: string) {
    if (await client.room.findFirst({
      where: {
        hotelId,
        roomNumber: roomNumber.trim(),
        ...(excludeId && { id: { not: excludeId } }),
      },
      select: { id: true },
    })) {
      throw new ConflictException(`Số phòng ${roomNumber.trim()} đã tồn tại trong khách sạn`);
    }
  }
  private async assertManualStatus(client: Client, room: Prisma.RoomGetPayload<Record<string, never>>, status: RoomStatus) {
    if (!manualStatuses.includes(status))
      throw new BadRequestException("OCCUPIED chỉ được đặt bằng nghiệp vụ check-in");
    const unfinished = await client.roomTask.findMany({
      where: {
        roomId: room.id,
        blocksRoom: true,
        status: { in: ["OPEN", "IN_PROGRESS", "REVIEW"] },
      },
      select: { kind: true },
    });
    if (unfinished.length && status === RoomStatus.AVAILABLE)
      throw new ConflictException("Hãy hoàn tất và kiểm tra công việc buồng phòng/bảo trì trước khi mở phòng");
    if (unfinished.some((task) => task.kind === "MAINTENANCE") &&
      status !== RoomStatus.MAINTENANCE &&
      status !== RoomStatus.OUT_OF_SERVICE)
      throw new ConflictException("Phòng còn công việc bảo trì đang khóa; không thể đổi sang trạng thái khác");
    if (room.status === status)
      return;
    if (room.status === RoomStatus.OCCUPIED ||
      (await client.bookingDetail.count({
        where: {
          roomId: room.id,
          booking: {
            status: BookingStatus.CHECKED_IN
          },
        },
      })) > 0) {
      throw new ConflictException("Phòng đang có khách; thay đổi qua nghiệp vụ check-out");
    }
  }
  private async assertCanDeactivate(client: Client, room: Prisma.RoomGetPayload<Record<string, never>>) {
    if (room.status === RoomStatus.OCCUPIED)
      throw new ConflictException("Không thể ngừng hoạt động phòng đang OCCUPIED");
    const count = await client.bookingDetail.count({
      where: {
        roomId: room.id,
        booking: {
          OR: [
            {
              status: {
                in: [BookingStatus.CONFIRMED, BookingStatus.CHECKED_IN],
              }
            },
            {
              status: BookingStatus.PENDING_PAYMENT,
              OR: [{
                holdExpiresAt: null
              }, {
                holdExpiresAt: { gt: new Date() }
              }]
            }
          ]
        },
      },
    });
    if (count > 0)
      throw new ConflictException("Không thể ngừng hoạt động phòng đang có booking hiệu lực");
  }
  private statusResponse(room: Prisma.RoomGetPayload<Record<string, never>>) {
    return {
      id: room.id,
      hotelId: room.hotelId,
      roomTypeId: room.roomTypeId,
      roomNumber: room.roomNumber,
      floor: room.floor,
      displayName: room.displayName,
      zone: room.zone,
      notes: room.notes,
      inServiceDate: room.inServiceDate?.toISOString().slice(0, 10) ?? null,
      imageUrls: room.imageUrls,
      status: room.status,
      isActive: room.isActive,
      updatedAt: room.updatedAt,
    };
  }
  private snapshot(room: Prisma.RoomGetPayload<Record<string, never>>): Prisma.InputJsonObject {
    return {
      id: room.id,
      hotelId: room.hotelId,
      roomTypeId: room.roomTypeId,
      roomNumber: room.roomNumber,
      floor: room.floor,
      displayName: room.displayName,
      zone: room.zone,
      notes: room.notes,
      inServiceDate: room.inServiceDate?.toISOString().slice(0, 10) ?? null,
      imageUrls: room.imageUrls,
      status: room.status,
      isActive: room.isActive,
    };
  }
  private async audit(client: Client, actorId: string, action: string, entityId: string, beforeData: Prisma.InputJsonObject | undefined, afterData: Prisma.InputJsonObject) {
    await client.auditLog.create({
      data: {
        actorId,
        action,
        entityType: "Room",
        entityId,
        ...(beforeData && { beforeData }),
        afterData,
      },
    });
  }
  private async write<T>(action: (client: Client) => Promise<T>): Promise<T> {
    for (let attempt = 1;;attempt++) {
      try {
        return await this.prisma.$transaction(action, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10000,
          timeout: 30000,
        });
      }
      catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === "P2034" && attempt < 3)
            continue;
          if (["P2034", "P2002", "P2025"].includes(error.code))
            throw new ConflictException("Số phòng đã tồn tại hoặc dữ liệu thay đổi đồng thời. Vui lòng thử lại.");
        }
        throw error;
      }
    }
  }
}