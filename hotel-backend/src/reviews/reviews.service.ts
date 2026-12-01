import { analyzeReview } from '../business/review-analysis.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  BookingStatus,
  HotelStatus,
  InteractionType,
  Prisma,
  ReviewStatus,
} from '../generated/prisma/client.js';

import { PrismaService } from '../prisma/prisma.service.js';

import { CreateReviewDto } from './dto/create-review.dto.js';

import { QueryAdminReviewsDto } from './dto/query-admin-reviews.dto.js';

import { QueryReviewsDto } from './dto/query-reviews.dto.js';

import { UpdateReviewDto } from './dto/update-review.dto.js';

/* =========================================
   SHARED REVIEW SELECT
   ========================================= */

const reviewSelect = {
  replyContent: true,
  repliedAt: true,
  replyRevision: true,
  id: true,
  bookingId: true,
  userId: true,
  hotelId: true,
  roomTypeId: true,
  rating: true,
  title: true,
  content: true,
  status: true,
  sentimentLabel: true,
  sentimentScore: true,
  sentimentModelVersion: true,
  sentimentProcessedAt: true,
  createdAt: true,
  updatedAt: true,

  user: {
    select: {
      id: true,
      fullName: true,
      avatarUrl: true,
    },
  },

  hotel: {
    select: {
      id: true,
      name: true,
      slug: true,
    },
  },

  roomType: {
    select: {
      id: true,
      name: true,
      slug: true,
    },
  },
} satisfies Prisma.ReviewSelect;

/* =========================================
   SERVICE
   ========================================= */

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  /* =======================================
     CUSTOMER: CREATE REVIEW
     ======================================= */

  async create(userId: string, dto: CreateReviewDto) {
    const title = dto.title?.trim();

    const content = dto.content.trim();

    this.validateReviewContent(title, content);

    const booking = await this.prisma.booking.findFirst({
      where: {
        id: dto.bookingId,
        userId,
      },

      select: {
        id: true,
        userId: true,
        hotelId: true,
        status: true,

        details: {
          select: {
            roomTypeId: true,
          },
        },

        review: {
          select: {
            id: true,
          },
        },
      },
    });

    if (!booking) {
      throw new NotFoundException('Không tìm thấy booking của bạn');
    }

    if (booking.status !== BookingStatus.CHECKED_OUT) {
      throw new ConflictException('Chỉ có thể đánh giá sau khi đã trả phòng');
    }

    if (booking.review) {
      throw new ConflictException('Booking này đã được đánh giá');
    }

    const roomTypeIds = [...new Set(booking.details.map((item) => item.roomTypeId))];

    const roomTypeId = roomTypeIds.length === 1 ? roomTypeIds[0] : null;

    try {
      const review = await this.prisma.$transaction(async (tx) => {
        await this.lockHotelForRating(tx, booking.hotelId);

        const currentBooking = await tx.booking.findUnique({
          where: {
            id: booking.id,
          },

          select: {
            status: true,
          },
        });

        if (currentBooking?.status !== BookingStatus.CHECKED_OUT) {
          throw new ConflictException('Chỉ có thể đánh giá sau khi đã trả phòng');
        }

        const createdReview = await tx.review.create({
          data: {
            bookingId: booking.id,
            userId,
            hotelId: booking.hotelId,
            roomTypeId,
            rating: dto.rating,
            title: title || null,
            content,
            ...(({ topics: _topics, ...fields }) => fields)(
              analyzeReview(dto.rating, content),
            ),
            status: ReviewStatus.PUBLISHED,
          },

          select: reviewSelect,
        });

        await tx.userInteraction.create({
          data: {
            userId,
            sessionId: `user:${userId}`,
            hotelId: booking.hotelId,
            roomTypeId,
            type: InteractionType.REVIEW,
            weight: 4,

            metadata: {
              source: 'reviews_api',
              bookingId: booking.id,
              reviewId: createdReview.id,
            },
          },
        });

        await this.recalculateHotelRating(tx, booking.hotelId);

        return createdReview;
      });

      return {
        message: 'Đánh giá thành công',
        review,
      };
    } catch (error: unknown) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Booking này đã được đánh giá');
      }

      throw error;
    }
  }

  /* =======================================
     PUBLIC: REVIEWS BY HOTEL
     ======================================= */

  async findByHotel(hotelId: string, query: QueryReviewsDto) {
    const hotel = await this.prisma.hotel.findFirst({
      where: {
        id: hotelId,
        status: HotelStatus.ACTIVE,
      },

      select: {
        id: true,
        name: true,
        slug: true,
        averageRating: true,
        reviewCount: true,
      },
    });

    if (!hotel) {
      throw new NotFoundException('Không tìm thấy khách sạn đang hoạt động');
    }

    const where: Prisma.ReviewWhereInput = {
      hotelId,

      status: ReviewStatus.PUBLISHED,

      ...(query.rating !== undefined && {
        rating: query.rating,
      }),
    };

    const [reviews, total] = await Promise.all([
      this.prisma.review.findMany({
        where,

        skip: (query.page - 1) * query.limit,

        take: query.limit,

        orderBy: this.getOrderBy(query.sort),

        select: reviewSelect,
      }),

      this.prisma.review.count({
        where,
      }),
    ]);

    return {
      hotel: {
        ...hotel,

        averageRating: hotel.averageRating.toString(),
      },

      data: reviews,

      meta: {
        page: query.page,
        limit: query.limit,
        total,

        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /* =======================================
     ADMIN: ALL REVIEWS
     ======================================= */

  async findForAdmin(query: QueryAdminReviewsDto) {
    const search = query.search?.trim();

    const where: Prisma.ReviewWhereInput = {
      ...(query.hotelId && {
        hotelId: query.hotelId,
      }),

      ...(query.rating !== undefined && {
        rating: query.rating,
      }),

      ...(query.status && {
        status: query.status,
      }),

      ...(search && {
        OR: [
          {
            title: {
              contains: search,
              mode: 'insensitive',
            },
          },

          {
            content: {
              contains: search,
              mode: 'insensitive',
            },
          },

          {
            user: {
              is: {
                fullName: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
            },
          },

          {
            hotel: {
              is: {
                name: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
            },
          },
        ],
      }),
    };

    const [reviews, total] = await Promise.all([
      this.prisma.review.findMany({
        where,

        skip: (query.page - 1) * query.limit,

        take: query.limit,

        orderBy: this.getOrderBy(query.sort),

        select: reviewSelect,
      }),

      this.prisma.review.count({
        where,
      }),
    ]);

    return {
      data: reviews,

      meta: {
        page: query.page,
        limit: query.limit,
        total,

        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /* =======================================
     CUSTOMER: MY REVIEWS
     ======================================= */

  async findMyReviews(userId: string, query: QueryReviewsDto) {
    const where: Prisma.ReviewWhereInput = {
      userId,

      ...(query.rating !== undefined && {
        rating: query.rating,
      }),
    };

    const [reviews, total] = await Promise.all([
      this.prisma.review.findMany({
        where,

        skip: (query.page - 1) * query.limit,

        take: query.limit,

        orderBy: this.getOrderBy(query.sort),

        select: reviewSelect,
      }),

      this.prisma.review.count({
        where,
      }),
    ]);

    return {
      data: reviews,

      meta: {
        page: query.page,
        limit: query.limit,
        total,

        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  /* =======================================
     PUBLIC: REVIEW DETAILS
     ======================================= */

  async findOne(id: string) {
    const review = await this.prisma.review.findFirst({
      where: {
        id,

        status: ReviewStatus.PUBLISHED,

        hotel: {
          status: HotelStatus.ACTIVE,
        },
      },

      select: reviewSelect,
    });

    if (!review) {
      throw new NotFoundException('Không tìm thấy đánh giá');
    }

    return review;
  }

  /* =======================================
     CUSTOMER: UPDATE REVIEW
     ======================================= */

  async update(userId: string, id: string, dto: UpdateReviewDto) {
    if (
      dto.rating === undefined &&
      dto.title === undefined &&
      dto.content === undefined
    ) {
      throw new BadRequestException('Cần cung cấp ít nhất một nội dung để cập nhật');
    }

    const title = dto.title !== undefined ? dto.title.trim() : undefined;

    const content = dto.content !== undefined ? dto.content.trim() : undefined;

    if (title !== undefined || content !== undefined) {
      this.validateReviewContent(title, content);
    }

    const review = await this.prisma.review.findFirst({
      where: {
        id,
        userId,
      },

      select: {
        hotelId: true,
      },
    });

    if (!review) {
      throw new NotFoundException('Không tìm thấy đánh giá của bạn');
    }

    const updatedReview = await this.prisma.$transaction(async (tx) => {
      await this.lockHotelForRating(tx, review.hotelId);

      const current = await tx.review.findFirst({
        where: {
          id,
          userId,
        },

        select: {
          id: true,
          hotelId: true,
          status: true,
          rating: true,
          content: true,
        },
      });

      if (!current) {
        throw new NotFoundException('Không tìm thấy đánh giá của bạn');
      }

      const analysis = analyzeReview(
        dto.rating ?? current.rating,
        dto.content ?? current.content,
      );
      const { topics: _topics, ...sentiment } = analysis;

      const result = await tx.review.update({
        where: {
          id: current.id,
        },

        data: {
          ...(dto.rating !== undefined && {
            rating: dto.rating,
          }),

          ...(dto.title !== undefined && {
            title: title || null,
          }),

          ...(dto.content !== undefined && {
            content,
          }),

          ...sentiment,
          replyContent: null,
          replyById: null,
          repliedAt: null,
          replyRevision: { increment: 1 },
        },

        select: reviewSelect,
      });

      if (dto.rating !== undefined && current.status === ReviewStatus.PUBLISHED) {
        await this.recalculateHotelRating(tx, current.hotelId);
      }

      return result;
    });

    return {
      message: 'Cập nhật đánh giá thành công',

      review: updatedReview,
    };
  }

  /* =======================================
     CUSTOMER: REMOVE REVIEW
     ======================================= */

  async remove(userId: string, id: string) {
    const review = await this.prisma.review.findFirst({
      where: {
        id,
        userId,
      },

      select: {
        hotelId: true,
      },
    });

    if (!review) {
      throw new NotFoundException('Không tìm thấy đánh giá của bạn');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.lockHotelForRating(tx, review.hotelId);

      const current = await tx.review.findFirst({
        where: {
          id,
          userId,
        },

        select: {
          id: true,
          hotelId: true,
          status: true,
        },
      });

      if (!current) {
        throw new NotFoundException('Không tìm thấy đánh giá của bạn');
      }

      await tx.review.delete({
        where: {
          id: current.id,
        },
      });

      if (current.status === ReviewStatus.PUBLISHED) {
        await this.recalculateHotelRating(tx, current.hotelId);
      }
    });

    return {
      message: 'Xóa đánh giá thành công',
    };
  }

  /* =======================================
     ADMIN: HIDE / PUBLISH
     ======================================= */

  async hide(id: string) {
    return this.changeStatus(id, ReviewStatus.HIDDEN, 'Đã ẩn đánh giá');
  }

  async publish(id: string) {
    return this.changeStatus(id, ReviewStatus.PUBLISHED, 'Đã hiển thị lại đánh giá');
  }

  private async changeStatus(id: string, status: ReviewStatus, message: string) {
    const review = await this.prisma.review.findUnique({
      where: {
        id,
      },

      select: {
        hotelId: true,
      },
    });

    if (!review) {
      throw new NotFoundException('Không tìm thấy đánh giá');
    }

    const updatedReview = await this.prisma.$transaction(async (tx) => {
      await this.lockHotelForRating(tx, review.hotelId);

      const current = await tx.review.findUnique({
        where: {
          id,
        },

        select: reviewSelect,
      });

      if (!current) {
        throw new NotFoundException('Không tìm thấy đánh giá');
      }

      if (current.status === status) {
        return current;
      }

      const result = await tx.review.update({
        where: {
          id,
        },

        data: {
          status,
        },

        select: reviewSelect,
      });

      await this.recalculateHotelRating(tx, current.hotelId);

      return result;
    });

    return {
      message,
      review: updatedReview,
    };
  }

  /* =======================================
     LOCK HOTEL BEFORE RATING CHANGES
     ======================================= */

  private async lockHotelForRating(tx: Prisma.TransactionClient, hotelId: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id
        FROM "public"."hotels"
        WHERE id = CAST(${hotelId} AS uuid)
        FOR UPDATE
      `;

    if (rows.length === 0) {
      throw new NotFoundException('Không tìm thấy khách sạn');
    }
  }

  /* =======================================
     RECALCULATE HOTEL RATING
     ======================================= */

  private async recalculateHotelRating(tx: Prisma.TransactionClient, hotelId: string) {
    const stats = await tx.review.aggregate({
      where: {
        hotelId,

        status: ReviewStatus.PUBLISHED,
      },

      _avg: {
        rating: true,
      },

      _count: {
        _all: true,
      },
    });

    await tx.hotel.update({
      where: {
        id: hotelId,
      },

      data: {
        averageRating: new Prisma.Decimal(stats._avg.rating ?? 0).toDecimalPlaces(2),

        reviewCount: stats._count._all,
      },
    });
  }

  /* =======================================
     SORTING
     ======================================= */

  private getOrderBy(
    sort: QueryReviewsDto['sort'],
  ): Prisma.ReviewOrderByWithRelationInput[] {
    switch (sort) {
      case 'oldest':
        return [{ createdAt: 'asc' }, { id: 'asc' }];

      case 'highest':
        return [{ rating: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }];

      case 'lowest':
        return [{ rating: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }];

      case 'newest':
      default:
        return [{ createdAt: 'desc' }, { id: 'desc' }];
    }
  }

  /* =======================================
     VALIDATION
     ======================================= */

  private validateReviewContent(title?: string, content?: string) {
    if (title !== undefined && title.length > 0 && title.length < 2) {
      throw new BadRequestException('Tiêu đề phải có ít nhất 2 ký tự');
    }

    if (title !== undefined && title.length > 160) {
      throw new BadRequestException('Tiêu đề tối đa 160 ký tự');
    }

    if (content !== undefined && content.length < 10) {
      throw new BadRequestException('Nội dung đánh giá phải có ít nhất 10 ký tự');
    }
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (
        error as {
          code?: unknown;
        }
      ).code === 'P2002'
    );
  }
}