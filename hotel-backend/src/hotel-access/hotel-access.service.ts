import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  PartnerStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

type HotelAccessClient = Pick<Prisma.TransactionClient, 'hotelStaff'>;

@Injectable()
export class HotelAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * ADMIN đọc toàn nền tảng: null nghĩa là không giới hạn hotel.
   * STAFF đọc các hotel được gán, thuộc Partner APPROVED và có membership active.
   * [] nghĩa là không có hotel hợp lệ. JwtStrategy xác thực actor trước controller.
   */
  async getReadableHotelIds(
    user: AuthenticatedUser,
    client: HotelAccessClient = this.prisma,
  ): Promise<string[] | null> {
    if (user.role === UserRole.ADMIN) {
      return null;
    }

    this.assertCanOperate(user);

    const assignments = await client.hotelStaff.findMany({
      where: this.activePartnerAssignmentWhere(user.id),
      select: { hotelId: true },
    });

    return assignments.map((assignment) => assignment.hotelId);
  }

  /** Quyền vận hành độc lập với quyền ADMIN đọc giám sát. */
  assertCanOperate(user: AuthenticatedUser): void {
    if (user.role !== UserRole.STAFF) {
      throw new ForbiddenException(
        'Chỉ HOTEL PARTNER được thực hiện nghiệp vụ vận hành khách sạn',
      );
    }
  }

  /**
   * hotelId được lấy từ tài nguyên trong DB, không tin tenant từ client.
   * Caller có transaction phải truyền chính transaction client vào đây,
   * kể cả khi đã kiểm tra quyền ở ngoài transaction.
   */
  async assertCanOperateHotel(
    user: AuthenticatedUser,
    hotelId: string,
    client: HotelAccessClient = this.prisma,
  ): Promise<void> {
    this.assertCanOperate(user);

    const assignment = await client.hotelStaff.findFirst({
      where: {
        ...this.activePartnerAssignmentWhere(user.id),
        hotelId,
      },
      select: { id: true },
    });

    if (!assignment) {
      throw new ForbiddenException(
        'Bạn không có quyền vận hành khách sạn này hoặc quyền đối tác không còn hiệu lực',
      );
    }
  }

  private activePartnerAssignmentWhere(userId: string): Prisma.HotelStaffWhereInput {
    return {
      userId,
      isActive: true,
      user: {
        is: {
          role: UserRole.STAFF,
          status: UserStatus.ACTIVE,
        },
      },
      hotel: {
        is: {
          partner: {
            is: {
              status: PartnerStatus.APPROVED,
              members: {
                some: {
                  userId,
                  isActive: true,
                },
              },
            },
          },
        },
      },
    };
  }
}
