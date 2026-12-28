
import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  Prisma,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import {
  websiteAvailableRoomWhere,
  bookableHotelWhere,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CenterDto,
  DiscoveryQueryDto,
  NearbyDto,
  RouteDto,
} from './discovery.controller.js';
import { findOsmNearby } from './osm-nearby.js';

const DAY = 86400000;

const CATEGORIES: Record<string, string[]> = {
  CONVENIENCE: ['convenience_store'],
  MARKET: [
    'market',
    'supermarket',
    'grocery_store',
    'farmers_market',
    'shopping_mall',
  ],
  FOOD: ['restaurant', 'cafe', 'coffee_shop'],
  FUN: [
    'amusement_park',
    'amusement_center',
    'park',
    'movie_theater',
  ],
  SIGHTS: [
    'tourist_attraction',
    'museum',
    'historical_landmark',
  ],
  TRANSIT: [
    'airport',
    'bus_station',
    'train_station',
    'transit_station',
  ],
  HEALTH: ['hospital', 'pharmacy', 'atm'],
};

type Json = Record<string, unknown>;

const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {};

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : null;

function distance(
  a: number,
  b: number,
  c: number,
  d: number,
): number {
  const rad = Math.PI / 180;
  const lat = Math.sin((c - a) * rad / 2);
  const lng = Math.sin((d - b) * rad / 2);

  const h =
    lat * lat +
    Math.cos(a * rad) *
      Math.cos(c * rad) *
      lng *
      lng;

  return Math.round(
    6371000 *
      2 *
      Math.atan2(
        Math.sqrt(h),
        Math.sqrt(Math.max(0, 1 - h)),
      ),
  );
}

@Injectable()
export class DiscoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private readonly limits = new Map<
    string,
    { at: number; calls: number }
  >();

  private day = '';
  private dailyCalls = 0;

  private window(query: DiscoveryQueryDto) {
    const arrival = new Date(
      query.checkIn + 'T00:00:00Z',
    );

    const departure = new Date(
      query.checkOut + 'T00:00:00Z',
    );

    const today = new Date(
      Date.now() + 7 * 3600000,
    )
      .toISOString()
      .slice(0, 10);

    if (
      !Number.isFinite(arrival.getTime()) ||
      !Number.isFinite(departure.getTime()) ||
      arrival.toISOString().slice(0, 10) !== query.checkIn ||
      departure.toISOString().slice(0, 10) !== query.checkOut ||
      query.checkIn < today ||
      departure <= arrival ||
      departure.getTime() - arrival.getTime() > 30 * DAY
    ) {
      throw new BadRequestException(
        'Chọn lịch từ hôm nay, ngày trả sau ngày nhận và tối đa 30 đêm',
      );
    }

    return {
      arrival,
      departure,
      nights:
        (departure.getTime() - arrival.getTime()) / DAY,
    };
  }

  async search(query: DiscoveryQueryDto) {
    const { arrival, departure, nights } =
      this.window(query);

    if (
      (query.lat === undefined) !==
        (query.lng === undefined) ||
      (query.radiusKm !== undefined &&
        query.lat === undefined) ||
      (query.sort === 'DISTANCE' &&
        query.lat === undefined)
    ) {
      throw new BadRequestException(
        'Chọn địa điểm trước khi tìm hoặc sắp xếp theo khoảng cách',
      );
    }

    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    ) {
      throw new BadRequestException(
        'Giá tối thiểu phải nhỏ hơn hoặc bằng giá tối đa',
      );
    }

    const bounds = [
      query.north,
      query.south,
      query.east,
      query.west,
    ];

    if (
      bounds.some((v) => v !== undefined) &&
      (bounds.some((v) => v === undefined) ||
        query.north! <= query.south!)
    ) {
      throw new BadRequestException(
        'Vùng bản đồ không hợp lệ',
      );
    }

    const amenities = [
      ...new Set(
        (query.amenities ?? '')
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean),
      ),
    ];

    if (
      amenities.length > 20 ||
      amenities.some(
        (v) => !/^[A-Za-z0-9_-]{1,80}$/.test(v),
      )
    ) {
      throw new BadRequestException(
        'Bộ lọc tiện nghi không hợp lệ',
      );
    }

    return this.prisma.$transaction(
      async (tx) => {
        const available = await websiteAvailableRoomWhere(tx, arrival, departure, undefined, query.provinceCode);

        const types: Prisma.RoomTypeWhereInput = {
          isActive: true,
          maxAdults: { gte: query.adults },
          maxChildren: { gte: query.children },
          rooms: {
            some: available,
          },
          ...(query.minPrice !== undefined ||
          query.maxPrice !== undefined
            ? {
                basePrice: {
                  gte: query.minPrice,
                  lte: query.maxPrice,
                },
              }
            : {}),
        };

        const search = query.search?.trim();

        const where: Prisma.HotelWhereInput = {
          AND: [
            bookableHotelWhere(),
            ...amenities.map((code) => ({
              amenities: {
                some: {
                  amenity: { code },
                },
              },
            })),
          ],
          ...(query.provinceCode && {
            provinceCode: query.provinceCode,
          }),
          ...(query.starRating !== undefined && {
            starRating: query.starRating,
          }),
          ...(query.minRating !== undefined && {
            averageRating: {
              gte: query.minRating,
            },
          }),
          ...(search && {
            OR: [
              {
                name: {
                  contains: search,
                  mode: 'insensitive' as const,
                },
              },
              {
                addressLine: {
                  contains: search,
                  mode: 'insensitive' as const,
                },
              },
              {
                province: {
                  name: {
                    contains: search,
                    mode: 'insensitive' as const,
                  },
                },
              },
              {
                district: {
                  name: {
                    contains: search,
                    mode: 'insensitive' as const,
                  },
                },
              },
            ],
          }),
          roomTypes: {
            some: types,
          },
        };

        if (await tx.hotel.count({ where }) > 2000) {
          throw new BadRequestException(
            'Có quá nhiều khách sạn. Hãy chọn tỉnh/thành hoặc bổ sung bộ lọc.',
          );
        }

        const hotels = await tx.hotel.findMany({
          where,
          orderBy: { id: 'asc' },
          select: {
            id: true,
            name: true,
            slug: true,
            starRating: true,
            addressLine: true,
            averageRating: true,
            reviewCount: true,
            latitude: true,
            longitude: true,
            province: {
              select: {
                code: true,
                name: true,
                centerName: true,
                centerLatitude: true,
                centerLongitude: true,
              },
            },
            images: {
              take: 1,
              orderBy: [
                { sortOrder: 'asc' },
                { id: 'asc' },
              ],
              select: {
                url: true,
                altText: true,
              },
            },
            amenities: {
              select: {
                amenity: {
                  select: {
                    code: true,
                    name: true,
                  },
                },
              },
            },
            roomTypes: {
              where: types,
              orderBy: [
                { basePrice: 'asc' },
                { id: 'asc' },
              ],
              select: {
                id: true,
                name: true,
                basePrice: true,
                maxAdults: true,
                maxChildren: true,
                bedType: true,
                areaSqm: true,
                _count: {
                  select: {
                    rooms: {
                      where: available,
                    },
                  },
                },
              },
            },
          },
        });

        const items = hotels.flatMap((hotel) => {
          const offers = hotel.roomTypes.filter(
            (row) =>
              row._count.rooms >= query.roomCount,
          );

          if (!offers.length) {
            return [];
          }

          const offer = offers[0];

          const lat =
            hotel.latitude === null
              ? null
              : Number(hotel.latitude);

          const lng =
            hotel.longitude === null
              ? null
              : Number(hotel.longitude);

          const hasPoint =
            lat !== null && lng !== null;

          const distanceMeters =
            hasPoint && query.lat !== undefined
              ? distance(
                  query.lat,
                  query.lng!,
                  lat!,
                  lng!,
                )
              : null;

          if (
            query.radiusKm !== undefined &&
            (distanceMeters === null ||
              distanceMeters >
                query.radiusKm * 1000)
          ) {
            return [];
          }

          if (
            query.north !== undefined &&
            (!hasPoint ||
              lat! > query.north ||
              lat! < query.south! ||
              (query.west! <= query.east!
                ? lng! < query.west! ||
                  lng! > query.east!
                : lng! < query.west! &&
                  lng! > query.east!))
          ) {
            return [];
          }

          const province = hotel.province;

          const center =
            hasPoint &&
            province.centerName &&
            province.centerLatitude !== null &&
            province.centerLongitude !== null
              ? {
                  name: province.centerName,
                  lat: Number(
                    province.centerLatitude,
                  ),
                  lng: Number(
                    province.centerLongitude,
                  ),
                  distanceMeters: distance(
                    lat!,
                    lng!,
                    Number(province.centerLatitude),
                    Number(province.centerLongitude),
                  ),
                }
              : null;

          if (
            query.maxCenterKm !== undefined &&
            (!center ||
              center.distanceMeters >
                query.maxCenterKm * 1000)
          ) {
            return [];
          }

          const availableRoomCount =
            offers.reduce(
              (sum, row) =>
                sum + row._count.rooms,
              0,
            );

          return [
            {
              id: hotel.id,
              name: hotel.name,
              slug: hotel.slug,
              starRating: hotel.starRating,
              address: hotel.addressLine,
              province: {
                code: province.code,
                name: province.name,
              },
              lat,
              lng,
              distanceMeters,
              center,
              thumbnail:
                hotel.images[0] ?? null,
              rating:
                hotel.averageRating.toString(),
              reviewCount: hotel.reviewCount,
              amenities:
                hotel.amenities.map(
                  (row) => row.amenity,
                ),
              availableRoomCount,
              offer: {
                roomTypeId: offer.id,
                name: offer.name,
                maxAdults: offer.maxAdults,
                maxChildren: offer.maxChildren,
                bedType: offer.bedType,
                areaSqm:
                  offer.areaSqm?.toString() ??
                  null,
                availableRoomCount:
                  offer._count.rooms,
                unitPrice:
                  offer.basePrice.toFixed(2),
                subtotal:
                  offer.basePrice
                    .mul(nights)
                    .mul(query.roomCount)
                    .toFixed(2),
              },
              score:
                Number(hotel.averageRating) *
                  10 +
                hotel.starRating +
                Math.min(
                  hotel.reviewCount,
                  20,
                ) /
                  10 -
                (distanceMeters === null
                  ? 0
                  : distanceMeters / 10000),
            },
          ];
        });

        items.sort((a, b) => {
          const price = new Prisma.Decimal(
            a.offer.unitPrice,
          ).comparedTo(b.offer.unitPrice);

          const result =
            query.sort === 'PRICE_ASC'
              ? price
              : query.sort === 'PRICE_DESC'
                ? -price
                : query.sort === 'RATING'
                  ? Number(b.rating) -
                    Number(a.rating)
                  : query.sort === 'DISTANCE'
                    ? (a.distanceMeters ??
                        Infinity) -
                      (b.distanceMeters ??
                        Infinity)
                    : b.score - a.score;

          return (
            result ||
            a.id.localeCompare(b.id)
          );
        });

        const total = items.length;

        return {
          generatedAt: new Date(),
          criteria: {
            ...query,
            nights,
          },
          data: items
            .slice(
              (query.page - 1) * query.limit,
              query.page * query.limit,
            )
            .map(
              ({ score: _score, ...row }) =>
                row,
            ),
          meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(
              total / query.limit,
            ),
          },
        };
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel
            .RepeatableRead,
        timeout: 30000,
      },
    );
  }

  async options() {
    const provinces =
      await this.prisma.province.findMany({
        orderBy: { name: 'asc' },
        select: {
          code: true,
          name: true,
        },
      });

    const amenities =
      await this.prisma.amenity.findMany({
        orderBy: { name: 'asc' },
        select: {
          code: true,
          name: true,
        },
      });

    return {
      provinces,
      amenities,
    };
  }

  private async publicHotel(id: string) {
    const hotel =
      await this.prisma.hotel.findFirst({
        where: {
          id,
          ...bookableHotelWhere(),
        },
        select: {
          id: true,
          name: true,
          latitude: true,
          longitude: true,
          province: {
            select: {
              centerName: true,
              centerLatitude: true,
              centerLongitude: true,
            },
          },
        },
      });

    if (!hotel) {
      throw new NotFoundException(
        'Không tìm thấy khách sạn đang nhận đặt phòng',
      );
    }

    if (
      hotel.latitude === null ||
      hotel.longitude === null
    ) {
      throw new ConflictException(
        'Khách sạn đang cập nhật vị trí bản đồ',
      );
    }

    return {
      ...hotel,
      lat: Number(hotel.latitude),
      lng: Number(hotel.longitude),
    };
  }

  async location(id: string) {
    const hotel =
      await this.publicHotel(id);

    const province = hotel.province;

    const center =
      province.centerName &&
      province.centerLatitude !== null &&
      province.centerLongitude !== null
        ? {
            name: province.centerName,
            lat: Number(
              province.centerLatitude,
            ),
            lng: Number(
              province.centerLongitude,
            ),
            distanceMeters: distance(
              hotel.lat,
              hotel.lng,
              Number(
                province.centerLatitude,
              ),
              Number(
                province.centerLongitude,
              ),
            ),
          }
        : null;

    return {
      hotel: {
        id: hotel.id,
        name: hotel.name,
        lat: hotel.lat,
        lng: hotel.lng,
      },
      center,
    };
  }

  private gate(ip: string) {
    const key =
      this.config.get<string>(
        'GOOGLE_MAPS_SERVER_KEY',
      );

    if (!key) {
      throw new ServiceUnavailableException(
        'Tìm địa điểm và chỉ đường hiện chưa sẵn sàng',
      );
    }

    const now = Date.now();

    for (const [id, row] of this.limits) {
      if (now - row.at >= 60000) {
        this.limits.delete(id);
      }
    }

    const current =
      this.limits.get(ip) ?? {
        at: now,
        calls: 0,
      };

    if (
      current.calls >= 30 ||
      this.limits.size > 10000
    ) {
      throw new ServiceUnavailableException(
        'Bạn thao tác hơi nhanh. Vui lòng thử lại sau một phút.',
      );
    }

    current.calls++;
    this.limits.set(ip, current);

    const day = new Date()
      .toISOString()
      .slice(0, 10);

    if (this.day !== day) {
      this.day = day;
      this.dailyCalls = 0;
    }

    const configured = Number(
      this.config.get<string>(
        'GOOGLE_MAPS_DAILY_REQUEST_LIMIT',
      ) ?? 1000,
    );

    const limit =
      Number.isInteger(configured) &&
      configured > 0
        ? configured
        : 1000;

    if (this.dailyCalls >= limit) {
      throw new ServiceUnavailableException(
        'Dịch vụ địa điểm đang tạm giới hạn lượt sử dụng',
      );
    }

    this.dailyCalls++;

    return key;
  }

  private async google(
    url: string,
    body: unknown,
    fields: string,
    ip: string,
  ): Promise<Json> {
    const key = this.gate(ip);

    try {
      const response = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': fields,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        throw new Error('provider');
      }

      return object(
        await response.json(),
      );
    } catch {
      throw new BadGatewayException(
        'Chưa tải được dữ liệu Google Maps. Vui lòng thử lại.',
      );
    }
  }

  private parsePlace(raw: unknown) {
    const place = object(raw);
    const location = object(
      place.location,
    );

    const lat = number(
      location.latitude,
    );

    const lng = number(
      location.longitude,
    );

    if (lat === null || lng === null) {
      return null;
    }

    const id = text(place.id);
    const hours = object(
      place.currentOpeningHours,
    );

    return {
      id,
      name: text(
        object(place.displayName).text,
      ),
      address: text(
        place.formattedAddress,
      ),
      lat,
      lng,
      url:
        'https://www.google.com/maps/search/?api=1' +
        `&query=${lat},${lng}` +
        `&query_place_id=${encodeURIComponent(id)}`,
      rating: number(place.rating),
      ratingCount: number(
        place.userRatingCount,
      ),
      openNow:
        typeof hours.openNow === 'boolean'
          ? hours.openNow
          : null,
      attributions: (
        Array.isArray(place.attributions)
          ? place.attributions
          : []
      ).map((value) => {
        const item = object(value);
        const uri = text(
          item.providerUri,
        );

        return {
          name: text(item.provider),
          url: /^https?:\/\//i.test(uri)
            ? uri
            : '',
        };
      }),
    };
  }

  async places(query: string, ip: string) {
    if (query.trim().length < 2) {
      throw new BadRequestException(
        'Nhập tên địa danh có ít nhất 2 ký tự',
      );
    }

    const data = await this.google(
      'https://places.googleapis.com/v1/places:searchText',
      {
        textQuery: query.trim(),
        languageCode: 'vi',
        regionCode: 'VN',
        pageSize: 6,
      },
      'places.id,places.displayName,places.formattedAddress,places.location,places.attributions',
      ip,
    );

    return {
      data: (
        Array.isArray(data.places)
          ? data.places
          : []
      )
        .map((row) =>
          this.parsePlace(row),
        )
        .filter(
          (row) => row !== null,
        ),
      source: 'Google Maps',
    };
  }

  // Tìm địa điểm xung quanh khách sạn bằng OpenStreetMap.
  // Không gọi Google Places và không cần API Key.
  async nearby(
    id: string,
    query: NearbyDto,
    _ip: string,
  ) {
    const hotel = await this.publicHotel(id);

    if (!CATEGORIES[query.category]) {
      throw new BadRequestException(
        'Nhóm địa điểm không hợp lệ',
      );
    }

    return findOsmNearby(
      hotel.lat,
      hotel.lng,
      query.category,
      query.radius,
    );
  }

  async route(
    id: string,
    query: RouteDto,
    ip: string,
  ) {
    const hotel =
      await this.publicHotel(id);

    const data = await this.google(
      'https://routes.googleapis.com/directions/v2:computeRoutes',
      {
        origin: {
          location: {
            latLng: {
              latitude: hotel.lat,
              longitude: hotel.lng,
            },
          },
        },
        destination: {
          location: {
            latLng: {
              latitude: query.lat,
              longitude: query.lng,
            },
          },
        },
        travelMode: query.mode,
        languageCode: 'vi',
        units: 'METRIC',
      },
      'routes.distanceMeters,routes.duration',
      ip,
    );

    const row = object(
      Array.isArray(data.routes)
        ? data.routes[0]
        : null,
    );

    const meters = number(
      row.distanceMeters,
    );

    const duration = text(
      row.duration,
    );

    if (
      meters === null ||
      !/^\d+(\.\d+)?s$/.test(duration)
    ) {
      throw new NotFoundException(
        'Chưa tìm được tuyến đường phù hợp',
      );
    }

    return {
      distanceMeters: meters,
      durationSeconds: Math.ceil(
        Number(
          duration.slice(0, -1),
        ),
      ),
      mode: query.mode,
      source: 'Google Maps',
      url:
        'https://www.google.com/maps/dir/?api=1' +
        `&origin=${hotel.lat},${hotel.lng}` +
        `&destination=${query.lat},${query.lng}` +
        `&travelmode=${
          query.mode === 'WALK'
            ? 'walking'
            : 'driving'
        }`,
    };
  }

  private async admin(
    actor: AuthenticatedUser,
    tx: Prisma.TransactionClient,
  ) {
    const user = await tx.user.findFirst({
      where: {
        id: actor.id,
        role: UserRole.ADMIN,
        status: UserStatus.ACTIVE,
      },
      select: {
        id: true,
      },
    });

    if (
      actor.role !== UserRole.ADMIN ||
      !user
    ) {
      throw new ForbiddenException(
        'Chỉ ADMIN quản lý mốc trung tâm',
      );
    }
  }

  async centers(
    actor: AuthenticatedUser,
  ) {
    return this.prisma.$transaction(
      async (tx) => {
        await this.admin(actor, tx);

        return {
          data: await tx.province.findMany({
            orderBy: {
              name: 'asc',
            },
            select: {
              code: true,
              name: true,
              centerName: true,
              centerLatitude: true,
              centerLongitude: true,
              centerRevision: true,
            },
          }),
        };
      },
    );
  }

  async saveCenter(
    actor: AuthenticatedUser,
    code: string,
    dto: CenterDto,
  ) {
    if (
      !/^[A-Za-z0-9_-]{1,20}$/.test(code)
    ) {
      throw new BadRequestException(
        'Mã tỉnh/thành không hợp lệ',
      );
    }

    return this.prisma.$transaction(
      async (tx) => {
        await this.admin(actor, tx);

        const province =
          await tx.province.findUnique({
            where: {
              code,
            },
          });

        if (!province) {
          throw new NotFoundException(
            'Không tìm thấy tỉnh/thành',
          );
        }

        if (
          province.centerRevision !==
          dto.expectedRevision
        ) {
          throw new ConflictException(
            'Mốc trung tâm vừa thay đổi. Hãy tải lại trước khi lưu.',
          );
        }

        const clear =
          dto.action === 'CLEAR';

        const saved =
          await tx.province.updateMany({
            where: {
              code,
              centerRevision:
                dto.expectedRevision,
            },
            data: {
              centerName: clear
                ? null
                : dto.name!.trim(),
              centerLatitude: clear
                ? null
                : dto.lat,
              centerLongitude: clear
                ? null
                : dto.lng,
              centerRevision: {
                increment: 1,
              },
            },
          });

        if (saved.count !== 1) {
          throw new ConflictException(
            'Dữ liệu vừa thay đổi. Hãy tải lại.',
          );
        }

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action:
              'DESTINATION_CENTER_UPDATED',
            entityType: 'Province',
            entityId: code,
            beforeData: {
              name: province.centerName,
              lat:
                province.centerLatitude?.toString() ??
                null,
              lng:
                province.centerLongitude?.toString() ??
                null,
              revision:
                province.centerRevision,
            },
            afterData: {
              name: clear
                ? null
                : dto.name!,
              lat: clear
                ? null
                : dto.lat!,
              lng: clear
                ? null
                : dto.lng!,
              revision:
                province.centerRevision + 1,
            },
          },
        });

        return {
          message: clear
            ? 'Đã gỡ mốc trung tâm'
            : 'Đã cập nhật mốc trung tâm',
        };
      },
    );
  }
}
