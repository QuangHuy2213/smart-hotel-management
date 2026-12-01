import { bookableHotelWhere } from '../hotel-access/hotel-booking-policy.js';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { HotelStatus, Prisma, UserRole } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateRoomTypeDto } from './dto/create-room-type.dto.js';
import { UpdateRoomTypeDto } from './dto/update-room-type.dto.js';
type Client = Prisma.TransactionClient;
const detailInclude = {
  hotel: { select: { id: true, name: true, slug: true } },
  images: { orderBy: { sortOrder: 'asc' } },
  amenities: { include: { amenity: true } },
} satisfies Prisma.RoomTypeInclude;

@Injectable()
export class RoomTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
  ) {}
  async findAllByHotel(hotelId: string) {
    const hotel = await this.prisma.hotel.findFirst({
      where: {
        id: hotelId,
        ...bookableHotelWhere(),
      },
      select: {
        id: true,
        name: true,
        slug: true,
      },
    });
    if (!hotel) {
      throw new NotFoundException('Không tìm thấy khách sạn đang hoạt động');
    }
    const roomTypes = await this.prisma.roomType.findMany({
      where: {
        hotelId,
        isActive: true,
        hotel: { is: bookableHotelWhere() },
      },
      orderBy: {
        basePrice: 'asc',
      },
      select: {
        id: true,
        hotelId: true,
        name: true,
        slug: true,
        description: true,
        basePrice: true,
        hourlyPrice: true,
        dailyPrice: true,
        monthlyPrice: true,
        maxAdults: true,
        maxChildren: true,
        bedType: true,
        bedCount: true,
        areaSqm: true,
        isActive: true,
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
        _count: {
          select: {
            rooms: {
              where: {
                isActive: true,
              },
            },
          },
        },
      },
    });
    return {
      hotel,
      data: roomTypes.map(({ amenities, _count, ...roomType }) => ({
        ...roomType,
        amenities: amenities.map((item) => item.amenity),
        roomCount: _count.rooms,
      })),
    };
  }
  async findAllForAdmin(actor: AuthenticatedUser, hotelId: string) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException(
        'Chỉ ADMIN được đọc danh sách toàn nền tảng',
      );
    return this.findAllForManagement(actor, hotelId);
  }

  async findAllForManagement(actor: AuthenticatedUser, hotelId: string) {
    const hotel = await this.access.hotel(actor, hotelId);
    const roomTypes = await this.prisma.roomType.findMany({
      where: {
        hotelId,
      },
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        images: {
          orderBy: {
            sortOrder: 'asc',
          },
        },
        amenities: {
          include: {
            amenity: true,
          },
        },
        _count: {
          select: {
            rooms: true,
            reviews: true,
          },
        },
      },
    });
    return {
      hotel,
      data: roomTypes.map(({ amenities, ...roomType }) => ({
        ...roomType,
        amenities: amenities.map((item) => item.amenity),
      })),
    };
  }
  async findOne(id: string) {
    const roomType = await this.prisma.roomType.findFirst({
      where: {
        id,
        isActive: true,
        hotel: { is: bookableHotelWhere() },
      },
      select: {
        id: true,
        hotelId: true,
        name: true,
        slug: true,
        description: true,
        basePrice: true,
        hourlyPrice: true,
        dailyPrice: true,
        monthlyPrice: true,
        maxAdults: true,
        maxChildren: true,
        bedType: true,
        bedCount: true,
        areaSqm: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
        hotel: {
          select: {
            id: true,
            name: true,
            slug: true,
            starRating: true,
            addressLine: true,
          },
        },
        images: {
          orderBy: {
            sortOrder: 'asc',
          },
        },
        amenities: {
          select: {
            amenity: true,
          },
        },
        _count: {
          select: {
            rooms: {
              where: {
                isActive: true,
              },
            },
          },
        },
      },
    });
    if (!roomType) {
      throw new NotFoundException('Không tìm thấy hạng phòng');
    }
    const { amenities, _count, ...data } = roomType;
    return {
      ...data,
      amenities: amenities.map((item) => item.amenity),
      roomCount: _count.rooms,
    };
  }

  async findOneForManagement(actor: AuthenticatedUser, id: string) {
    const allowed = await this.access.roomType(actor, id);
    const roomType = await this.prisma.roomType.findFirst({
      where: { id, hotelId: allowed.hotelId },
      include: detailInclude,
    });
    if (!roomType) throw new NotFoundException('Không tìm thấy hạng phòng');
    return this.serialize(roomType);
  }

  async create(actor: AuthenticatedUser, dto: CreateRoomTypeDto) {
    this.access.assertStaff(actor);
    this.validateInput(dto);
    await this.access.hotel(actor, dto.hotelId);
    await this.access.assertManage(actor, dto.hotelId);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, dto.hotelId, tx);
      const hotel = await this.access.hotel(actor, dto.hotelId, tx);
      if (hotel.status === HotelStatus.INACTIVE)
        throw new BadRequestException(
          'Không thể tạo hạng phòng cho khách sạn INACTIVE',
        );
      await this.validateAmenities(tx, dto.amenityIds);
      const slug = await this.createUniqueSlug(tx, dto.hotelId, dto.name);
      const roomType = await tx.roomType.create({
        data: {
          hotelId: dto.hotelId,
          name: dto.name.trim(),
          slug,
          description: dto.description?.trim() || null,
          basePrice: dto.basePrice,
          hourlyPrice: dto.hourlyPrice,
          dailyPrice: dto.dailyPrice,
          monthlyPrice: dto.monthlyPrice,
          maxAdults: dto.maxAdults,
          maxChildren: dto.maxChildren ?? 0,
          bedType: dto.bedType,
          bedCount: dto.bedCount ?? 1,
          areaSqm: dto.areaSqm ?? null,
          isActive: dto.isActive ?? true,
          ...(dto.amenityIds?.length
            ? {
                amenities: {
                  create: dto.amenityIds.map((amenityId) => ({
                    amenity: { connect: { id: amenityId } },
                  })),
                },
              }
            : {}),
          ...(dto.images?.length
            ? {
                images: {
                  create: dto.images.map((image) => ({
                    url: image.url,
                    altText: image.altText?.trim() || null,
                    sortOrder: image.sortOrder ?? 0,
                  })),
                },
              }
            : {}),
        },
        include: detailInclude,
      });
      await this.audit(
        tx,
        actor.id,
        'ROOM_TYPE_CREATED',
        roomType.id,
        undefined,
        this.snapshot(roomType),
      );
      return {
        message: 'Tạo hạng phòng thành công',
        roomType: this.serialize(roomType),
      };
    });
  }

  async update(actor: AuthenticatedUser, id: string, dto: UpdateRoomTypeDto) {
    this.access.assertStaff(actor);
    if ('hotelId' in dto || 'partnerId' in dto)
      throw new BadRequestException(
        'Không được đổi hotel/Partner của hạng phòng',
      );
    this.validateInput(dto, true);
    const allowed = await this.access.roomType(actor, id);
    await this.access.assertManage(actor, allowed.hotelId);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, allowed.hotelId, tx);
      const existing = await this.access.roomType(actor, id, tx);
      if (existing.hotelId !== allowed.hotelId)
        throw new ConflictException('Hotel của hạng phòng vừa thay đổi');
      await this.validateAmenities(tx, dto.amenityIds);
      const slug =
        dto.name !== undefined && dto.name.trim() !== existing.name
          ? await this.createUniqueSlug(tx, existing.hotelId, dto.name, id)
          : undefined;
      const roomType = await tx.roomType.update({
        where: { id, hotelId: existing.hotelId },
        data: {
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(slug !== undefined && { slug }),
          ...(dto.description !== undefined && {
            description: dto.description.trim() || null,
          }),
          ...(dto.basePrice !== undefined && { basePrice: dto.basePrice }),
          ...(dto.hourlyPrice !== undefined && { hourlyPrice: dto.hourlyPrice }),
          ...(dto.dailyPrice !== undefined && { dailyPrice: dto.dailyPrice }),
          ...(dto.monthlyPrice !== undefined && { monthlyPrice: dto.monthlyPrice }),
          ...(dto.maxAdults !== undefined && { maxAdults: dto.maxAdults }),
          ...(dto.maxChildren !== undefined && {
            maxChildren: dto.maxChildren,
          }),
          ...(dto.bedType !== undefined && { bedType: dto.bedType }),
          ...(dto.bedCount !== undefined && { bedCount: dto.bedCount }),
          ...(dto.areaSqm !== undefined && { areaSqm: dto.areaSqm }),
          ...(dto.isActive !== undefined && { isActive: dto.isActive }),
          ...(dto.amenityIds !== undefined
            ? {
                amenities: {
                  deleteMany: {},
                  ...(dto.amenityIds.length
                    ? {
                        create: dto.amenityIds.map((amenityId) => ({
                          amenity: { connect: { id: amenityId } },
                        })),
                      }
                    : {}),
                },
              }
            : {}),
          ...(dto.images !== undefined
            ? {
                images: {
                  deleteMany: {},
                  ...(dto.images.length
                    ? {
                        create: dto.images.map((image) => ({
                          url: image.url,
                          altText: image.altText?.trim() || null,
                          sortOrder: image.sortOrder ?? 0,
                        })),
                      }
                    : {}),
                },
              }
            : {}),
        },
        include: detailInclude,
      });
      await this.audit(
        tx,
        actor.id,
        'ROOM_TYPE_UPDATED',
        id,
        this.snapshot(existing),
        this.snapshot(roomType),
      );
      return {
        message: 'Cập nhật hạng phòng thành công',
        roomType: this.serialize(roomType),
      };
    });
  }

  async softDelete(actor: AuthenticatedUser, id: string) {
    this.access.assertStaff(actor);
    const allowed = await this.access.roomType(actor, id);
    await this.access.assertManage(actor, allowed.hotelId);
    return this.write(async (tx) => {
      await this.access.assertManage(actor, allowed.hotelId, tx);
      const existing = await this.access.roomType(actor, id, tx);
      if (existing.hotelId !== allowed.hotelId)
        throw new ConflictException('Hotel của hạng phòng vừa thay đổi');
      if (!existing.isActive)
        return {
          message: 'Hạng phòng đã ngừng hoạt động',
          roomType: this.deactivatedResponse(existing),
        };
      const result = await tx.roomType.update({
        where: { id, hotelId: existing.hotelId },
        data: { isActive: false },
      });
      await this.audit(
        tx,
        actor.id,
        'ROOM_TYPE_DEACTIVATED',
        id,
        this.snapshot(existing),
        this.snapshot(result),
      );
      return {
        message: 'Đã ngừng hoạt động hạng phòng',
        roomType: this.deactivatedResponse(result),
      };
    });
  }

  private validateInput(
    dto: CreateRoomTypeDto | UpdateRoomTypeDto,
    patch = false,
  ) {
    if (Object.entries(dto).some(([key, value]) => value === null &&
      !['hourlyPrice', 'dailyPrice', 'monthlyPrice'].includes(key)))
      throw new BadRequestException(
        'Không nhận null; bỏ qua trường hoặc dùng chuỗi rỗng/[]',
      );
    if (patch && Object.values(dto).every((value) => value === undefined))
      throw new BadRequestException('Cần ít nhất một trường cập nhật');
    if (dto.name !== undefined && dto.name.trim().length < 2)
      throw new BadRequestException(
        'Tên hạng phòng phải có ít nhất 2 ký tự sau khi trim',
      );
  }

  private async validateAmenities(client: Client, amenityIds?: string[]) {
    if (!amenityIds?.length) return;
    const unique = [...new Set(amenityIds)];
    if (
      (await client.amenity.count({ where: { id: { in: unique } } })) !==
      unique.length
    )
      throw new BadRequestException(
        'Danh sách tiện nghi chứa ID không hợp lệ',
      );
  }

  private async createUniqueSlug(
    client: Client,
    hotelId: string,
    name: string,
    excludeId?: string,
  ) {
    const base =
      name
        .trim()
        .toLowerCase()
        .replace(/đ/g, 'd')
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 150) || 'room-type';
    let slug = base,
      suffix = 1;
    while (
      await client.roomType.findFirst({
        where: {
          hotelId,
          slug,
          ...(excludeId && { id: { not: excludeId } }),
        },
        select: { id: true },
      })
    )
      slug = `${base}-${suffix++}`;
    return slug;
  }

  private serialize<T extends { amenities: { amenity: unknown }[] }>(
    roomType: T,
  ) {
    return {
      ...roomType,
      amenities: roomType.amenities.map((item) => item.amenity),
    };
  }
  private deactivatedResponse(
    roomType: Prisma.RoomTypeGetPayload<Record<string, never>>,
  ) {
    return {
      id: roomType.id,
      hotelId: roomType.hotelId,
      name: roomType.name,
      slug: roomType.slug,
      isActive: roomType.isActive,
      updatedAt: roomType.updatedAt,
    };
  }
  private snapshot(
    roomType: Prisma.RoomTypeGetPayload<Record<string, never>>,
  ): Prisma.InputJsonObject {
    return {
      id: roomType.id,
      hotelId: roomType.hotelId,
      name: roomType.name,
      slug: roomType.slug,
      description: roomType.description,
      basePrice: roomType.basePrice.toString(),
      hourlyPrice: roomType.hourlyPrice?.toString() ?? null,
      dailyPrice: roomType.dailyPrice?.toString() ?? null,
      monthlyPrice: roomType.monthlyPrice?.toString() ?? null,
      maxAdults: roomType.maxAdults,
      maxChildren: roomType.maxChildren,
      bedType: roomType.bedType,
      bedCount: roomType.bedCount,
      areaSqm: roomType.areaSqm?.toString() ?? null,
      isActive: roomType.isActive,
    };
  }
  private async audit(
    client: Client,
    actorId: string,
    action: string,
    entityId: string,
    beforeData: Prisma.InputJsonObject | undefined,
    afterData: Prisma.InputJsonObject,
  ) {
    await client.auditLog.create({
      data: {
        actorId,
        action,
        entityType: 'RoomType',
        entityId,
        ...(beforeData && { beforeData }),
        afterData,
      },
    });
  }
  private async write<T>(action: (client: Client) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.prisma.$transaction(action, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 10000,
          timeout: 30000,
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (
            (error.code === 'P2034' || error.code === 'P2002') &&
            attempt < 3
          )
            continue;
          if (['P2034', 'P2002', 'P2025'].includes(error.code))
            throw new ConflictException(
              'Dữ liệu hoặc slug thay đổi đồng thời. Vui lòng thử lại.',
            );
        }
        throw error;
      }
    }
  }
}