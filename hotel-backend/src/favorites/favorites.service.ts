
import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HotelStatus,
  InteractionType,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryFavoritesDto } from './dto/query-favorites.dto.js';

@Injectable()
export class FavoritesService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Thêm khách sạn vào danh sách yêu thích.
   *
   * Nếu khách sạn đã được yêu thích:
   * - Không tạo thêm bản ghi Favorite.
   * - Không tạo thêm sự kiện FAVORITE.
   */
  async add(
    userId: string,
    hotelId: string,
  ) {
    const hotel = await this.prisma.hotel.findFirst({
      where: {
        id: hotelId,
        status: HotelStatus.ACTIVE,
      },
      select: {
        id: true,
        name: true,
        slug: true,
      },
    });

    if (!hotel) {
      throw new NotFoundException(
        'Không tìm thấy khách sạn đang hoạt động',
      );
    }

    const existingFavorite =
      await this.prisma.favorite.findUnique({
        where: {
          userId_hotelId: {
            userId,
            hotelId,
          },
        },
        select: {
          userId: true,
          hotelId: true,
          createdAt: true,
        },
      });

    if (existingFavorite) {
      return {
        message:
          'Khách sạn đã có trong danh sách yêu thích',
        favorite: {
          ...existingFavorite,
          hotel,
        },
      };
    }

    try {
      const favorite = await this.prisma.$transaction(
        async (tx) => {
          const createdFavorite =
            await tx.favorite.create({
              data: {
                userId,
                hotelId,
              },
              select: {
                userId: true,
                hotelId: true,
                createdAt: true,
              },
            });

          // Chỉ ghi nhận hành vi FAVORITE khi
          // bản ghi yêu thích được tạo thành công.
          await tx.userInteraction.create({
            data: {
              userId,
              sessionId: `user:${userId}`,
              hotelId,
              type: InteractionType.FAVORITE,
              weight: 3,
              metadata: {
                source: 'favorites_api',
              },
            },
          });

          return createdFavorite;
        },
      );

      return {
        message:
          'Đã thêm khách sạn vào danh sách yêu thích',
        favorite: {
          ...favorite,
          hotel,
        },
      };
    } catch (error: unknown) {
      // Hai yêu cầu thêm yêu thích đồng thời
      // có thể cùng vượt qua bước kiểm tra
      // existingFavorite.
      if (!this.isUniqueConstraintError(error)) {
        throw error;
      }

      const favorite =
        await this.prisma.favorite.findUnique({
          where: {
            userId_hotelId: {
              userId,
              hotelId,
            },
          },
          select: {
            userId: true,
            hotelId: true,
            createdAt: true,
          },
        });

      // Không báo thành công nếu thực tế
      // không tìm thấy bản ghi yêu thích.
      if (!favorite) {
        throw error;
      }

      return {
        message:
          'Khách sạn đã có trong danh sách yêu thích',
        favorite: {
          ...favorite,
          hotel,
        },
      };
    }
  }

  /**
   * Xóa khách sạn khỏi danh sách yêu thích.
   *
   * Nếu chưa yêu thích hoặc đã xóa:
   * - Vẫn trả về kết quả hợp lệ.
   * - Không ghi thêm sự kiện UNFAVORITE.
   */
  async remove(
    userId: string,
    hotelId: string,
  ) {
    const removed = await this.prisma.$transaction(
      async (tx) => {
        const result = await tx.favorite.deleteMany({
          where: {
            userId,
            hotelId,
          },
        });

        if (result.count === 0) {
          return false;
        }

        // Chỉ ghi nhận UNFAVORITE nếu
        // thực sự xóa được bản ghi.
        await tx.userInteraction.create({
          data: {
            userId,
            sessionId: `user:${userId}`,
            hotelId,
            type: InteractionType.UNFAVORITE,
            weight: -3,
            metadata: {
              source: 'favorites_api',
            },
          },
        });

        return true;
      },
    );

    return {
      message: removed
        ? 'Đã xóa khách sạn khỏi danh sách yêu thích'
        : 'Khách sạn không có trong danh sách yêu thích',
      isFavorite: false,
    };
  }

  /**
   * Lấy danh sách khách sạn yêu thích
   * của người dùng hiện tại.
   */
  async findMyFavorites(
    userId: string,
    query: QueryFavoritesDto,
  ) {
    const where: Prisma.FavoriteWhereInput = {
      userId,
      hotel: {
        status: HotelStatus.ACTIVE,
      },
    };

    const skip =
      (query.page - 1) * query.limit;

    const [favorites, total] =
      await Promise.all([
        this.prisma.favorite.findMany({
          where,
          skip,
          take: query.limit,
          orderBy: {
            createdAt: 'desc',
          },
          select: {
            createdAt: true,
            hotel: {
              select: {
                id: true,
                name: true,
                slug: true,
                description: true,
                starRating: true,
                addressLine: true,
                averageRating: true,
                reviewCount: true,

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

                roomTypes: {
                  where: {
                    isActive: true,
                  },
                  take: 1,
                  orderBy: {
                    basePrice: 'asc',
                  },
                  select: {
                    basePrice: true,
                  },
                },
              },
            },
          },
        }),

        this.prisma.favorite.count({
          where,
        }),
      ]);

    const data = favorites.map(
      ({
        createdAt,
        hotel: {
          images,
          roomTypes,
          ...hotel
        },
      }) => ({
        ...hotel,

        averageRating:
          hotel.averageRating.toString(),

        thumbnail:
          images[0] ?? null,

        startingPrice:
          roomTypes[0]?.basePrice.toString() ??
          null,

        isFavorite: true,

        favoritedAt: createdAt,
      }),
    );

    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(
          total / query.limit,
        ),
      },
    };
  }

  /**
   * Kiểm tra khách sạn đã nằm trong
   * danh sách yêu thích hay chưa.
   */
  async check(
    userId: string,
    hotelId: string,
  ) {
    const favorite =
      await this.prisma.favorite.findUnique({
        where: {
          userId_hotelId: {
            userId,
            hotelId,
          },
        },
        select: {
          createdAt: true,
        },
      });

    return {
      hotelId,
      isFavorite: Boolean(favorite),
      favoritedAt:
        favorite?.createdAt ?? null,
    };
  }

  /**
   * Kiểm tra lỗi vi phạm unique constraint
   * do Prisma trả về.
   */
  private isUniqueConstraintError(
    error: unknown,
  ): boolean {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error)
    ) {
      return false;
    }

    return (
      (error as { code?: unknown }).code ===
      'P2002'
    );
  }
}
