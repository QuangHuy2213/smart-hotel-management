
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HotelStatus,
  InteractionType,
  Prisma,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CreateInteractionDto } from './dto/create-interaction.dto.js';

@Injectable()
export class InteractionsService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Ghi nhận các hành vi do client gửi.
   *
   * Client chỉ được phép gửi:
   * - VIEW
   * - CLICK
   * - SEARCH
   *
   * Các hành vi có giá trị cao phải do backend
   * tự ghi nhận.
   */
  async create(
    userId: string | null,
    dto: CreateInteractionDto,
  ) {
    if (
      dto.type !== InteractionType.VIEW &&
      dto.type !== InteractionType.CLICK &&
      dto.type !== InteractionType.SEARCH
    ) {
      throw new BadRequestException(
        'Client chỉ được ghi nhận VIEW, CLICK hoặc SEARCH',
      );
    }

    // Tôn trọng lựa chọn tắt gợi ý cá nhân hóa đã có trong User.
    // Hành vi từ frontend không được ghi vào hồ sơ khi người dùng tắt.
    if (userId) {
      const account = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { recommendationsEnabled: true },
      });
      if (account && !account.recommendationsEnabled) {
        return {
          message: 'Đã tắt cá nhân hóa; không lưu hành vi gợi ý',
          recorded: false,
          interaction: null,
        };
      }
    }

    const sessionId = dto.sessionId.trim();

    if (sessionId.length < 8) {
      throw new BadRequestException(
        'sessionId phải có ít nhất 8 ký tự',
      );
    }

    if (
      dto.type !== InteractionType.SEARCH &&
      !dto.hotelId &&
      !dto.roomTypeId
    ) {
      throw new BadRequestException(
        'VIEW hoặc CLICK phải có hotelId hoặc roomTypeId',
      );
    }

    const {
      hotelId,
      roomTypeId,
    } = await this.validateTargets(dto);

    /*
     * Hạn chế lưu hành vi trùng trong 5 giây.
     *
     * VIEW và CLICK:
     * So sánh người dùng, session, mục tiêu và loại.
     *
     * SEARCH:
     * So sánh thêm metadata để phân biệt
     * các nội dung tìm kiếm khác nhau.
     */
    const duplicateFrom = new Date(
      Date.now() - 5000,
    );

    const candidates =
      await this.prisma.userInteraction.findMany({
        where: {
          userId,
          sessionId,
          hotelId,
          roomTypeId,
          type: dto.type,
          occurredAt: {
            gte: duplicateFrom,
          },
        },
        orderBy: {
          occurredAt: 'desc',
        },
        take:
          dto.type === InteractionType.SEARCH
            ? 100
            : 1,
        select: {
          id: true,
          occurredAt: true,
          metadata: true,
        },
      });

    const duplicate =
      dto.type === InteractionType.SEARCH
        ? candidates.find(
            (candidate) =>
              this.canonicalizeJson(
                candidate.metadata,
              ) ===
              this.canonicalizeJson(
                dto.metadata ?? null,
              ),
          )
        : candidates[0];

    if (duplicate) {
      return {
        message:
          'Hành vi đã được ghi nhận trước đó',
        recorded: false,
        interaction: {
          id: duplicate.id.toString(),
          occurredAt: duplicate.occurredAt,
        },
      };
    }

    const interaction =
      await this.prisma.userInteraction.create({
        data: {
          userId,
          sessionId,
          hotelId,
          roomTypeId,
          type: dto.type,
          weight: this.getWeight(dto.type),

          ...(dto.metadata !== undefined && {
            metadata:
              dto.metadata as Prisma.InputJsonObject,
          }),
        },
        select: {
          id: true,
          userId: true,
          sessionId: true,
          hotelId: true,
          roomTypeId: true,
          type: true,
          weight: true,
          metadata: true,
          occurredAt: true,
        },
      });

    /*
     * BigInt không thể chuyển trực tiếp
     * sang JSON nên cần chuyển id thành string.
     */
    return {
      message: 'Đã ghi nhận hành vi',
      recorded: true,
      interaction: {
        ...interaction,
        id: interaction.id.toString(),
      },
    };
  }

  /**
   * Phương thức nội bộ dành cho backend.
   *
   * BOOKING, REVIEW, FAVORITE, UNFAVORITE
   * không được gửi qua API công khai.
   *
   * Lưu ý:
   * Việc chống ghi trùng các sự kiện hệ thống
   * phải được xử lý tại nghiệp vụ phát sinh
   * sự kiện và trong transaction phù hợp.
   */
  async recordSystemInteraction(
    params: {
      userId: string;
      type: InteractionType;
      hotelId?: string;
      roomTypeId?: string;
      metadata?: Prisma.InputJsonObject;
    },
  ) {
    if (
      params.type !== InteractionType.BOOKING &&
      params.type !== InteractionType.REVIEW &&
      params.type !== InteractionType.FAVORITE &&
      params.type !== InteractionType.UNFAVORITE
    ) {
      throw new BadRequestException(
        'Loại interaction không hợp lệ cho nghiệp vụ hệ thống',
      );
    }

    const interaction =
      await this.prisma.userInteraction.create({
        data: {
          userId: params.userId,
          sessionId: `user:${params.userId}`,
          type: params.type,
          hotelId: params.hotelId,
          roomTypeId: params.roomTypeId,
          weight: this.getWeight(params.type),

          ...(params.metadata !== undefined && {
            metadata: params.metadata,
          }),
        },
        select: {
          id: true,
          occurredAt: true,
        },
      });

    return {
      id: interaction.id.toString(),
      occurredAt: interaction.occurredAt,
    };
  }

  /**
   * Kiểm tra khách sạn và hạng phòng.
   *
   * Nếu chỉ truyền roomTypeId,
   * tự động xác định hotelId tương ứng.
   */
  private async validateTargets(
    dto: CreateInteractionDto,
  ): Promise<{
    hotelId: string | null;
    roomTypeId: string | null;
  }> {
    let resolvedHotelId =
      dto.hotelId ?? null;

    const resolvedRoomTypeId =
      dto.roomTypeId ?? null;

    if (resolvedRoomTypeId) {
      const roomType =
        await this.prisma.roomType.findFirst({
          where: {
            id: resolvedRoomTypeId,
            isActive: true,
            hotel: {
              status: HotelStatus.ACTIVE,
            },
          },
          select: {
            id: true,
            hotelId: true,
          },
        });

      if (!roomType) {
        throw new NotFoundException(
          'Không tìm thấy hạng phòng đang hoạt động',
        );
      }

      if (
        resolvedHotelId &&
        resolvedHotelId !== roomType.hotelId
      ) {
        throw new BadRequestException(
          'Hạng phòng không thuộc khách sạn đã chọn',
        );
      }

      resolvedHotelId = roomType.hotelId;
    }

    if (
      resolvedHotelId &&
      !resolvedRoomTypeId
    ) {
      const hotel =
        await this.prisma.hotel.findFirst({
          where: {
            id: resolvedHotelId,
            status: HotelStatus.ACTIVE,
          },
          select: {
            id: true,
          },
        });

      if (!hotel) {
        throw new NotFoundException(
          'Không tìm thấy khách sạn đang hoạt động',
        );
      }
    }

    return {
      hotelId: resolvedHotelId,
      roomTypeId: resolvedRoomTypeId,
    };
  }

  /**
   * Chuẩn hóa metadata để so sánh.
   *
   * Hai object có cùng dữ liệu nhưng
   * khác thứ tự thuộc tính được xem là giống nhau.
   *
   * Ví dụ:
   * { search: 'hotel', page: 1 }
   * { page: 1, search: 'hotel' }
   */
  private canonicalizeJson(
    value: unknown,
  ): string {
    if (Array.isArray(value)) {
      return `[${value
        .map((item) =>
          this.canonicalizeJson(item),
        )
        .join(',')}]`;
    }

    if (
      value !== null &&
      typeof value === 'object'
    ) {
      const object =
        value as Record<string, unknown>;

      const properties = Object.keys(
        object,
      )
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${this.canonicalizeJson(
              object[key],
            )}`,
        );

      return `{${properties.join(',')}}`;
    }

    return JSON.stringify(value) ?? 'null';
  }

  /**
   * Trọng số phục vụ hệ thống gợi ý.
   */
  private getWeight(
    type: InteractionType,
  ): number {
    switch (type) {
      case InteractionType.SEARCH:
        return 0.5;

      case InteractionType.VIEW:
        return 1;

      case InteractionType.CLICK:
        return 1.5;

      case InteractionType.FAVORITE:
        return 3;

      case InteractionType.UNFAVORITE:
        return -3;

      case InteractionType.BOOKING:
        return 5;

      case InteractionType.REVIEW:
        return 4;

      default:
        return 1;
    }
  }
}