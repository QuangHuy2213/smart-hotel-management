import { DEMO_PRODUCTS, productNameKey } from './demo-products.js';
import { bookableHotelWhere } from '../hotel-access/hotel-booking-policy.js';
import {
  BadRequestException,
  Injectable,
  ForbiddenException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  HotelModuleCode,
  HotelStatus,
  PartnerStatus,
  UserRole,
  UserStatus,
  Prisma,
} from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AdminQueryHotelsDto } from './dto/admin-query-hotels.dto.js';
import { CreateHotelDto } from './dto/create-hotel.dto.js';
import { QueryHotelsDto } from './dto/query-hotels.dto.js';
import { UpdateHotelDto } from './dto/update-hotel.dto.js';

type Client = Prisma.TransactionClient;

export interface HotelProductInput {
  name: string;
  unit: string;
  price: number;
  stock: number;
  isActive: boolean;
  category?: string;
  barcode?: string;
  costPrice?: number;
  minimumStock?: number;
  description?: string;
  imageUrl?: string;
}

const detailInclude = {
  province: true,
  district: true,
  images: { orderBy: { sortOrder: 'asc' } },
  amenities: { include: { amenity: true } },
} satisfies Prisma.HotelInclude;

@Injectable()
export class HotelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hotelAccess: HotelAccessService,
  ) {}
  /**
   * Danh sách khách sạn công khai.
   * Chỉ trả về khách sạn ACTIVE.
   */

  async findAll(query: QueryHotelsDto) {
    const { search, provinceCode, districtCode, starRating, page, limit } =
      query;
    const normalizedSearch = search?.trim();
    const where: Prisma.HotelWhereInput = {
      AND: [bookableHotelWhere()],
      ...(provinceCode && {
        provinceCode,
      }),
      ...(districtCode && {
        districtCode,
      }),
      ...(starRating !== undefined && {
        starRating,
      }),
      ...(normalizedSearch && {
        OR: [
          {
            name: { contains: normalizedSearch, mode: 'insensitive' },
          },
          {
            description: { contains: normalizedSearch, mode: 'insensitive' },
          },
          {
            addressLine: { contains: normalizedSearch, mode: 'insensitive' },
          },
        ],
      }),
    };
    const skip = (page - 1) * limit;
    const [hotels, total] = await Promise.all([
      this.prisma.hotel.findMany({
        where,
        skip,
        take: limit,
        orderBy: [
          { averageRating: 'desc' },
          { createdAt: 'desc' },
        ],
        select: {
          id: true,
          name: true,
          slug: true,
          description: true,
          starRating: true,
          addressLine: true,
          latitude: true,
          longitude: true,
          averageRating: true,
          reviewCount: true,
          province: {
            select: { code: true, name: true },
          },
          district: {
            select: { code: true, name: true },
          },
          images: {
            take: 1,
            orderBy: { sortOrder: 'asc' },
            select: { id: true, url: true, altText: true },
          },
          roomTypes: {
            where: { isActive: true },
            take: 1,
            orderBy: { basePrice: 'asc' },
            select: { basePrice: true },
          },
        },
      }),
      this.prisma.hotel.count({
        where,
      }),
    ]);
    const data = hotels.map(({ roomTypes, ...hotel }) => ({
      ...hotel,
      thumbnail: hotel.images[0] ?? null,
      startingPrice: roomTypes[0]?.basePrice ?? null,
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
  /**
   * Danh sách khách sạn dành cho Admin.
   * Trả về cả DRAFT, ACTIVE và INACTIVE.
   */

  async findAllForAdmin(
    actor: AuthenticatedUser,
    query: AdminQueryHotelsDto,
  ) {
    if (actor.role !== UserRole.ADMIN)
      throw new ForbiddenException(
        'Chỉ ADMIN được đọc danh sách toàn nền tảng',
      );
    return this.findAllForManagement(actor, query);
  }

  async findAllForManagement(
    actor: AuthenticatedUser,
    query: AdminQueryHotelsDto,
  ) {
    await this.assertManagementActor(actor, this.prisma);
    const ids = await this.hotelAccess.getReadableHotelIds(actor);
    const {
      search,
      provinceCode,
      districtCode,
      starRating,
      status,
      page,
      limit,
    } = query;
    const normalizedSearch = search?.trim();
    const where: Prisma.HotelWhereInput = {
      ...(ids !== null && { id: { in: ids } }),
      ...(status && {
        status,
      }),
      ...(provinceCode && {
        provinceCode,
      }),
      ...(districtCode && {
        districtCode,
      }),
      ...(starRating !== undefined && {
        starRating,
      }),
      ...(normalizedSearch && {
        OR: [
          {
            name: { contains: normalizedSearch, mode: 'insensitive' },
          },
          {
            addressLine: { contains: normalizedSearch, mode: 'insensitive' },
          },
        ],
      }),
    };
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.hotel.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          partnerId: true,
          name: true,
          slug: true,
          description: true,
          starRating: true,
          addressLine: true,
          latitude: true,
          longitude: true,
          phone: true,
          email: true,
          checkInTime: true,
          checkOutTime: true,
          status: true,
          averageRating: true,
          reviewCount: true,
          createdAt: true,
          updatedAt: true,
          province: {
            select: { code: true, name: true },
          },
          district: {
            select: { code: true, name: true },
          },
          images: {
            take: 1,
            orderBy: { sortOrder: 'asc' },
            select: { id: true, url: true, altText: true },
          },
          _count: {
            select: { roomTypes: true, staff: true, reviews: true },
          },
        },
      }),
      this.prisma.hotel.count({
        where,
      }),
    ]);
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
  /**
   * Chi tiết khách sạn công khai.
   * Có thể tìm bằng UUID hoặc slug.
   */

  async findOne(identifier: string) {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        identifier,
      );
    const hotel = await this.prisma.hotel.findFirst({
      where: {
        AND: [bookableHotelWhere()],
        ...(isUuid
          ? { id: identifier }
          : { slug: identifier }),
      },
      select: {
        id: true,
        name: true,
        slug: true,
        description: true,
        starRating: true,
        addressLine: true,
        latitude: true,
        longitude: true,
        phone: true,
        email: true,
        checkInTime: true,
        checkOutTime: true,
        averageRating: true,
        reviewCount: true,
        province: {
          select: { code: true, name: true },
        },
        district: {
          select: { code: true, name: true },
        },
        images: {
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
        roomTypes: {
          where: { isActive: true },
          orderBy: { basePrice: 'asc' },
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
            images: {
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
            _count: {
              select: {
                rooms: {
                  where: { isActive: true },
                },
              },
            },
          },
        },
      },
    });
    if (!hotel) {
      throw new NotFoundException('Không tìm thấy khách sạn');
    }
    const roomTypes = hotel.roomTypes.map(
      ({ amenities, _count, ...roomType }) => ({
        ...roomType,
        amenities: amenities.map(
          (roomTypeAmenity) => roomTypeAmenity.amenity,
        ),
        roomCount: _count.rooms,
      }),
    );
    return {
      ...hotel,
      amenities: hotel.amenities.map(
        (hotelAmenity) => hotelAmenity.amenity,
      ),
      roomTypes,
    };
  }

  async findOneForManagement(
    actor: AuthenticatedUser,
    id: string,
  ) {
    await this.assertManagementActor(actor, this.prisma);
    const ids = await this.hotelAccess.getReadableHotelIds(actor);
    const hotel = await this.prisma.hotel.findFirst({
      where: { id, ...(ids !== null && { AND: [{ id: { in: ids } }] }) },
      include: detailInclude,
    });
    if (!hotel)
      throw new NotFoundException(
        'Không tìm thấy khách sạn trong phạm vi của bạn',
      );
    return this.serializeHotel(hotel);
  }

  async create(actor: AuthenticatedUser, dto: CreateHotelDto) {
    await this.assertPartnerMember(actor, dto.partnerId, this.prisma);
    return this.write(async (tx) => {
      await this.assertPartnerMember(actor, dto.partnerId, tx);
      await this.validateLocation(tx, dto.provinceCode, dto.districtCode);
      await this.validateAmenities(tx, dto.amenityIds);
      const slug = await this.createUniqueSlug(tx, dto.name);
      const hotel = await tx.hotel.create({
        data: {
          partnerId: dto.partnerId,
          provinceCode: dto.provinceCode,
          districtCode: dto.districtCode,
          name: dto.name.trim(),
          slug,
          description: dto.description?.trim() || null,
          starRating: dto.starRating ?? 0,
          addressLine: dto.addressLine.trim(),
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          phone: dto.phone?.trim() || null,
          email: dto.email?.trim().toLowerCase() || null,
          checkInTime: this.parseTime(dto.checkInTime),
          checkOutTime: this.parseTime(dto.checkOutTime),
          status: dto.status ?? HotelStatus.DRAFT,
          staff: {
            create: { userId: actor.id, position: 'Quản lý', isActive: true },
          },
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
        'HOTEL_CREATED',
        hotel.id,
        undefined,
        this.snapshot(hotel),
      );
      return {
        message: 'Tạo khách sạn thành công',
        hotel: this.serializeHotel(hotel),
      };
    });
  }

  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateHotelDto,
  ) {
    // Không cho đổi tenant bằng cách gọi service trực tiếp ngoài controller.
    if ('partnerId' in dto)
      throw new BadRequestException(
        'Không được thay đổi Partner của khách sạn',
      );
    if (Object.values(dto).every((value) => value === undefined))
      throw new BadRequestException('Cần ít nhất một trường cập nhật');
    await this.writableHotel(actor, id, this.prisma);
    return this.write(async (tx) => {
      const existing = await this.writableHotel(actor, id, tx, true);
      await this.validateLocation(
        tx,
        dto.provinceCode ?? existing.provinceCode,
        dto.districtCode ?? existing.districtCode,
      );
      await this.validateAmenities(tx, dto.amenityIds);
      const slug =
        dto.name !== undefined && dto.name.trim() !== existing.name
          ? await this.createUniqueSlug(tx, dto.name, id)
          : undefined;
      const hotel = await tx.hotel.update({
        where: { id, partnerId: existing.partnerId },
        data: {
          ...(dto.provinceCode !== undefined && {
            provinceCode: dto.provinceCode,
          }),
          ...(dto.districtCode !== undefined && {
            districtCode: dto.districtCode,
          }),
          ...(dto.name !== undefined && { name: dto.name.trim() }),
          ...(slug !== undefined && { slug }),
          ...(dto.description !== undefined && {
            description: dto.description.trim() || null,
          }),
          ...(dto.starRating !== undefined && { starRating: dto.starRating }),
          ...(dto.addressLine !== undefined && {
            addressLine: dto.addressLine.trim(),
          }),
          ...(dto.latitude !== undefined && { latitude: dto.latitude }),
          ...(dto.longitude !== undefined && { longitude: dto.longitude }),
          ...(dto.phone !== undefined && { phone: dto.phone.trim() || null }),
          ...(dto.email !== undefined && {
            email: dto.email.trim().toLowerCase(),
          }),
          ...(dto.checkInTime !== undefined && {
            checkInTime: this.parseTime(dto.checkInTime),
          }),
          ...(dto.checkOutTime !== undefined && {
            checkOutTime: this.parseTime(dto.checkOutTime),
          }),
          ...(dto.status !== undefined && { status: dto.status }),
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
        'HOTEL_UPDATED',
        id,
        this.snapshot(existing),
        this.snapshot(hotel),
      );
      return {
        message: 'Cập nhật khách sạn thành công',
        hotel: this.serializeHotel(hotel),
      };
    });
  }

  async softDelete(actor: AuthenticatedUser, id: string) {
    await this.writableHotel(actor, id, this.prisma);
    return this.write(async (tx) => {
      const existing = await this.writableHotel(actor, id, tx, true);
      if (existing.status === HotelStatus.INACTIVE)
        return {
          message: 'Khách sạn đã ở trạng thái INACTIVE',
          hotel: {
            id: existing.id,
            name: existing.name,
            slug: existing.slug,
            status: existing.status,
          },
        };
      const hotel = await tx.hotel.update({
        where: { id, partnerId: existing.partnerId },
        data: { status: HotelStatus.INACTIVE },
      });
      await this.audit(
        tx,
        actor.id,
        'HOTEL_DEACTIVATED',
        id,
        this.snapshot(existing),
        this.snapshot(hotel),
      );
      return {
        message: 'Đã ngừng hoạt động khách sạn',
        hotel: {
          id: hotel.id,
          name: hotel.name,
          slug: hotel.slug,
          status: hotel.status,
          updatedAt: hotel.updatedAt,
        },
      };
    });
  }

  async findProducts(
    actor: AuthenticatedUser,
    hotelId: string,
    query: { page: number; limit: number; search?: string },
  ) {
    return this.write(async (tx) => {
      await this.assertManagementActor(actor, tx);
      const ids = await this.hotelAccess.getReadableHotelIds(actor, tx);
      const hotel = await tx.hotel.findFirst({
        where: {
          id: { equals: hotelId, ...(ids !== null && { in: ids }) },
        },
        select: { id: true, name: true },
      });
      if (!hotel) {
        throw new NotFoundException('Không tìm thấy khách sạn trong phạm vi quyền');
      }
      const module = await tx.hotelModule.findUnique({
        where: {
          hotelId_code: { hotelId, code: HotelModuleCode.PRODUCTS },
        },
        select: { isEnabled: true },
      });
      return {
        hotel,
        isEnabled: module?.isEnabled ?? false,
        ...(await this.productList(tx, {
          hotelId,
          ...(query.search?.trim() && { OR: [
            { name: { contains: query.search.trim(), mode: 'insensitive' } },
            { barcode: { contains: query.search.trim(), mode: 'insensitive' } },
          ] }),
        }, query)),
      };
    });
  }

  async findPublicProducts(
    hotelId: string,
    query: { page: number; limit: number },
  ) {
    return this.write(async (tx) => {
      const hotel = await tx.hotel.findFirst({
        where: {
          id: hotelId,
          AND: [bookableHotelWhere()],
          modules: {
            some: { code: HotelModuleCode.PRODUCTS, isEnabled: true },
          },
        },
        select: { id: true, name: true },
      });
      if (!hotel) {
        throw new NotFoundException('Khách sạn chưa cung cấp dịch vụ sản phẩm');
      }
      const publicList = await this.productList(tx, { hotelId, isActive: true }, query);
      return {
        hotel,
        isEnabled: true,
        meta: publicList.meta,
        data: publicList.data.map((product) => ({
          id: product.id, hotelId: product.hotelId, name: product.name,
          unit: product.unit, price: product.price, stock: product.stock,
          isActive: product.isActive, category: product.category,
          description: product.description, imageUrl: product.imageUrl,
        })),
      };
    });
  }

  async demoProducts(actor: AuthenticatedUser, hotelId: string, apply: boolean) {
    await this.writableHotel(actor, hotelId, this.prisma);
    return this.write(async (tx) => {
      const hotel = await this.writableHotel(actor, hotelId, tx, true);
      const module = await tx.hotelModule.findUnique({
        where: { hotelId_code: { hotelId, code: HotelModuleCode.PRODUCTS } },
        select: { isEnabled: true },
      });
      if (!module?.isEnabled)
        throw new ConflictException('Khách sạn chưa bật dịch vụ sản phẩm');
      const existing = await tx.hotelProduct.findMany({ where: { hotelId }, select: { name: true } });
      const names = new Set(existing.map(row => productNameKey(row.name)));
      const items = DEMO_PRODUCTS.map(item => ({ ...item, exists: names.has(productNameKey(item.name)) }));
      let created = 0;
      if (apply) {
        for (const { exists, ...item } of items) {
          if (exists) continue;
          const product = await tx.hotelProduct.create({ data: {
            ...item, hotelId, isActive: true,
            description: 'Sản phẩm mẫu phục vụ demo. Giá và số lượng được cấu hình để thử nghiệm.',
          } });
          await tx.auditLog.create({ data: {
            actorId: actor.id, action: 'HOTEL_PRODUCT_CREATED', entityType: 'HotelProduct',
            entityId: product.id, afterData: this.productSnapshot(product),
          } });
          created++;
        }
      }
      return { hotel: { id: hotel.id, name: hotel.name }, items, created, skipped: items.filter(item => item.exists).length };
    });
  }

  async saveProduct(
    actor: AuthenticatedUser,
    hotelId: string,
    input: HotelProductInput,
    productId?: string,
  ) {
    await this.writableHotel(actor, hotelId, this.prisma);
    return this.write(async (tx) => {
      await this.writableHotel(actor, hotelId, tx, true);
      const previous = productId
        ? await tx.hotelProduct.findFirst({
            where: { id: productId, hotelId },
          })
        : null;
      if (productId && !previous) {
        throw new NotFoundException('Không tìm thấy sản phẩm của khách sạn');
      }
      const data = {
        name: input.name.trim(),
        unit: input.unit.trim(),
        price: new Prisma.Decimal(input.price),
        stock: input.stock,
        category: input.category?.trim() ?? previous?.category ?? null,
        barcode: input.barcode?.trim() ?? previous?.barcode ?? null,
        costPrice: input.costPrice !== undefined ? new Prisma.Decimal(input.costPrice) : previous?.costPrice ?? new Prisma.Decimal(0),
        minimumStock: input.minimumStock ?? previous?.minimumStock ?? 0,
        description: input.description?.trim() ?? previous?.description ?? null,
        imageUrl: input.imageUrl?.trim() ?? previous?.imageUrl ?? null,
        isActive: input.isActive,
      };
      if (
        previous &&
        previous.name === data.name &&
        previous.unit === data.unit &&
        previous.price.equals(data.price) &&
        previous.stock === data.stock &&
        previous.category === data.category && previous.barcode === data.barcode &&
        previous.costPrice.equals(data.costPrice) && previous.minimumStock === data.minimumStock &&
        previous.description === data.description && previous.imageUrl === data.imageUrl &&
        previous.isActive === data.isActive
      ) {
        return { message: 'Sản phẩm chưa có thay đổi', product: previous };
      }
      const product = previous
        ? await tx.hotelProduct.update({
            where: { id: previous.id, hotelId }, data,
          })
        : await tx.hotelProduct.create({
            data: { ...data, hotelId },
          });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: previous ? 'HOTEL_PRODUCT_UPDATED' : 'HOTEL_PRODUCT_CREATED',
          entityType: 'HotelProduct',
          entityId: product.id,
          ...(previous && { beforeData: this.productSnapshot(previous) }),
          afterData: this.productSnapshot(product),
        },
      });
      return { message: 'Đã lưu sản phẩm', product };
    });
  }

  async deactivateProduct(
    actor: AuthenticatedUser,
    hotelId: string,
    productId: string,
  ) {
    await this.writableHotel(actor, hotelId, this.prisma);
    return this.write(async (tx) => {
      await this.writableHotel(actor, hotelId, tx, true);
      const previous = await tx.hotelProduct.findFirst({
        where: { id: productId, hotelId },
      });
      if (!previous) {
        throw new NotFoundException('Không tìm thấy sản phẩm của khách sạn');
      }
      if (!previous.isActive) {
        return { message: 'Sản phẩm đã ngừng bán', product: previous };
      }
      const product = await tx.hotelProduct.update({
        where: { id: productId, hotelId },
        data: { isActive: false },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: 'HOTEL_PRODUCT_DEACTIVATED',
          entityType: 'HotelProduct',
          entityId: product.id,
          beforeData: this.productSnapshot(previous),
          afterData: this.productSnapshot(product),
        },
      });
      return { message: 'Đã ngừng bán sản phẩm', product };
    });
  }

  private async productList(
    tx: Client,
    where: Prisma.HotelProductWhereInput,
    query: { page: number; limit: number },
  ) {
    const { page, limit } = query;
    // Tuần tự để dùng được trên transaction facade của các test hiện có.
    const data = await tx.hotelProduct.findMany({
      where,
      skip: (page - 1) * limit,
      take: limit,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const total = await tx.hotelProduct.count({ where });
    return {
      data,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  private productSnapshot(
    product: Prisma.HotelProductGetPayload<Record<string, never>>,
  ): Prisma.InputJsonObject {
    return {
      id: product.id,
      hotelId: product.hotelId,
      name: product.name,
      unit: product.unit,
      price: product.price.toFixed(2),
      stock: product.stock,
      category: product.category,
      barcode: product.barcode,
      costPrice: product.costPrice.toFixed(2),
      minimumStock: product.minimumStock,
      description: product.description,
      imageUrl: product.imageUrl,
      isActive: product.isActive,
    };
  }

  async findHotelModules(
    actor: AuthenticatedUser,
    hotelId: string,
  ) {
    return this.write(async (tx) => {
      await this.assertManagementActor(actor, tx);
      const ids = await this.hotelAccess.getReadableHotelIds(actor, tx);
      const hotel = await tx.hotel.findFirst({
        where: {
          id: {
            equals: hotelId,
            ...(ids !== null && { in: ids }),
          },
        },
        select: { id: true, name: true },
      });
      if (!hotel) {
        throw new NotFoundException(
          'Không tìm thấy khách sạn trong phạm vi của bạn',
        );
      }
      return this.hotelModulesView(hotel, tx);
    });
  }

  async toggleHotelModule(
    actor: AuthenticatedUser,
    hotelId: string,
    code: HotelModuleCode,
    isEnabled: boolean,
  ) {
    this.hotelAccess.assertCanOperate(actor);
    if (!Object.values(HotelModuleCode).includes(code)) {
      throw new BadRequestException('Mã dịch vụ không hợp lệ');
    }
    if (typeof isEnabled !== 'boolean') {
      throw new BadRequestException('isEnabled phải là boolean');
    }
    await this.writableHotel(actor, hotelId, this.prisma);

    return this.write(async (tx) => {
      const existing = await this.writableHotel(
        actor, hotelId, tx, true,
      );
      const hotel = { id: existing.id, name: existing.name };
      const where = {
        hotelId_code: { hotelId: hotel.id, code },
      };
      const previous = await tx.hotelModule.findUnique({ where });

      if ((previous?.isEnabled ?? false) === isEnabled) {
        return {
          message: 'Dịch vụ đã ở trạng thái yêu cầu',
          ...(await this.hotelModulesView(hotel, tx)),
        };
      }

      await tx.hotelModule.upsert({
        where,
        create: { hotelId: hotel.id, code, isEnabled },
        update: {
          isEnabled,
          ...(isEnabled && { activatedAt: new Date() }),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: isEnabled
            ? 'HOTEL_MODULE_ENABLED'
            : 'HOTEL_MODULE_DISABLED',
          entityType: 'HotelModule',
          entityId: `${hotel.id}:${code}`,
          beforeData: {
            hotelId: hotel.id,
            code,
            isEnabled: previous?.isEnabled ?? false,
          },
          afterData: { hotelId: hotel.id, code, isEnabled },
        },
      });
      return {
        message: isEnabled ? 'Đã bật dịch vụ' : 'Đã tắt dịch vụ',
        ...(await this.hotelModulesView(hotel, tx)),
      };
    });
  }

  private async hotelModulesView(
    hotel: { id: string; name: string },
    client: Client,
  ) {
    const rows = await client.hotelModule.findMany({
      where: { hotelId: hotel.id },
      select: {
        code: true,
        isEnabled: true,
        activatedAt: true,
        updatedAt: true,
      },
    });
    return {
      hotel,
      data: Object.values(HotelModuleCode).map((code) => {
        const row = rows.find((item) => item.code === code);
        return {
          code,
          isEnabled: row?.isEnabled ?? false,
          activatedAt: row?.activatedAt ?? null,
          updatedAt: row?.updatedAt ?? null,
        };
      }),
    };
  }

  private async assertManagementActor(
    actor: AuthenticatedUser,
    client: Client,
  ) {
    if (actor.role !== UserRole.ADMIN && actor.role !== UserRole.STAFF)
      throw new ForbiddenException(
        'Chỉ ADMIN hoặc STAFF được đọc danh sách quản lý',
      );
    const current = await client.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (
      !current ||
      current.status !== UserStatus.ACTIVE ||
      current.role !== actor.role
    )
      throw new ForbiddenException('Tài khoản hoặc quyền không còn hiệu lực');
  }

  private async assertPartnerMember(
    actor: AuthenticatedUser,
    partnerId: string | null,
    client: Client,
  ) {
    this.hotelAccess.assertCanOperate(actor);
    const member = partnerId
      ? await client.partnerMember.findFirst({
          where: {
            partnerId,
            userId: actor.id,
            isActive: true,
            user: { is: { role: UserRole.STAFF, status: UserStatus.ACTIVE } },
            partner: { is: { status: PartnerStatus.APPROVED } },
          },
          select: { id: true },
        })
      : null;
    if (!member)
      throw new ForbiddenException(
        'Cần membership active của Partner đã được duyệt',
      );
  }

  private async writableHotel(
    actor: AuthenticatedUser,
    id: string,
    client: Client,
    recheck = false,
  ) {
    this.hotelAccess.assertCanOperate(actor);
    if (recheck)
      await this.hotelAccess.assertCanOperateHotel(actor, id, client);
    const ids = recheck
      ? null
      : await this.hotelAccess.getReadableHotelIds(actor, client);
    const hotel = await client.hotel.findFirst({
      where: { id, ...(ids !== null && { AND: [{ id: { in: ids } }] }) },
    });
    if (!hotel)
      throw new NotFoundException(
        'Không tìm thấy khách sạn trong phạm vi của bạn',
      );
    await this.hotelAccess.assertCanOperateHotel(actor, hotel.id, client);
    await this.assertPartnerMember(actor, hotel.partnerId, client);
    return hotel;
  }

  private async validateLocation(
    client: Client,
    provinceCode: string,
    districtCode: string,
  ) {
    const district = await client.district.findFirst({
      where: { code: districtCode, provinceCode },
      select: { code: true },
    });
    if (!district)
      throw new BadRequestException(
        'Quận/huyện không tồn tại hoặc không thuộc tỉnh/thành đã chọn',
      );
  }

  private async validateAmenities(client: Client, amenityIds?: string[]) {
    if (!amenityIds?.length) return;
    const unique = [...new Set(amenityIds)];
    const count = await client.amenity.count({
      where: { id: { in: unique } },
    });
    if (count !== unique.length)
      throw new BadRequestException(
        'Danh sách tiện nghi chứa ID không hợp lệ',
      );
  }

  private async createUniqueSlug(
    client: Client,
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
        .slice(0, 170) || 'hotel';
    let slug = base;
    let suffix = 1;
    while (
      await client.hotel.findFirst({
        where: { slug, ...(excludeId && { id: { not: excludeId } }) },
        select: { id: true },
      })
    ) {
      slug = `${base}-${suffix++}`;
    }
    return slug;
  }

  private parseTime(value: string) {
    if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
      throw new BadRequestException('Giờ phải có định dạng HH:mm');
    return new Date(`1970-01-01T${value}:00.000Z`);
  }

  private serializeHotel<T extends { amenities: { amenity: unknown }[] }>(
    hotel: T,
  ) {
    return {
      ...hotel,
      amenities: hotel.amenities.map((item) => item.amenity),
    };
  }

  private snapshot(
    hotel: Prisma.HotelGetPayload<Record<string, never>>,
  ): Prisma.InputJsonObject {
    return {
      id: hotel.id,
      partnerId: hotel.partnerId,
      name: hotel.name,
      slug: hotel.slug,
      status: hotel.status,
      provinceCode: hotel.provinceCode,
      districtCode: hotel.districtCode,
      addressLine: hotel.addressLine,
      description: hotel.description,
      starRating: hotel.starRating,
      phone: hotel.phone,
      email: hotel.email,
      latitude: hotel.latitude?.toString() ?? null,
      longitude: hotel.longitude?.toString() ?? null,
      checkInTime: hotel.checkInTime.toISOString(),
      checkOutTime: hotel.checkOutTime.toISOString(),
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
        entityType: 'Hotel',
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
          if (
            error.code === 'P2034' ||
            error.code === 'P2002' ||
            error.code === 'P2025'
          ) {
            throw new ConflictException(
              'Dữ liệu thay đổi đồng thời hoặc slug đã tồn tại. Vui lòng thử lại.',
            );
          }
        }
        throw error;
      }
    }
  }
}