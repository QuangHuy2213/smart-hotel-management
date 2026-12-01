import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { HotelAccessService } from './hotel-access.service.js';

type Client = Prisma.TransactionClient;

@Injectable()
export class RoomInventoryAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hotelAccess: HotelAccessService,
  ) {}

  async readableIds(actor: AuthenticatedUser, client: Client = this.prisma) {
    if (actor.role !== UserRole.ADMIN && actor.role !== UserRole.STAFF)
      throw new ForbiddenException(
        'Chỉ ADMIN hoặc STAFF được đọc quản lý phòng',
      );
    const user = await client.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (
      !user ||
      user.role !== actor.role ||
      user.status !== UserStatus.ACTIVE
    )
      throw new ForbiddenException('Tài khoản hoặc quyền không còn hiệu lực');
    return this.hotelAccess.getReadableHotelIds(actor, client);
  }

  async hotel(
    actor: AuthenticatedUser,
    id: string,
    client: Client = this.prisma,
  ) {
    const ids = await this.readableIds(actor, client);
    const hotel = await client.hotel.findFirst({
      where: { id, ...(ids !== null && { AND: [{ id: { in: ids } }] }) },
      select: {
        id: true,
        name: true,
        slug: true,
        status: true,
        partnerId: true,
      },
    });
    if (!hotel)
      throw new NotFoundException(
        'Không tìm thấy khách sạn trong phạm vi của bạn',
      );
    return hotel;
  }

  async roomType(
    actor: AuthenticatedUser,
    id: string,
    client: Client = this.prisma,
  ) {
    const ids = await this.readableIds(actor, client);
    const roomType = await client.roomType.findFirst({
      where: { id, ...(ids !== null && { hotelId: { in: ids } }) },
    });
    if (!roomType)
      throw new NotFoundException(
        'Không tìm thấy hạng phòng trong phạm vi của bạn',
      );
    return roomType;
  }

  async room(
    actor: AuthenticatedUser,
    id: string,
    client: Client = this.prisma,
  ) {
    const ids = await this.readableIds(actor, client);
    const room = await client.room.findFirst({
      where: { id, ...(ids !== null && { hotelId: { in: ids } }) },
    });
    if (!room)
      throw new NotFoundException(
        'Không tìm thấy phòng trong phạm vi của bạn',
      );
    return room;
  }

  assertStaff(actor: AuthenticatedUser) {
    this.hotelAccess.assertCanOperate(actor);
  }

  async assertOperate(
    actor: AuthenticatedUser,
    hotelId: string,
    client: Client = this.prisma,
  ) {
    await this.hotelAccess.assertCanOperateHotel(actor, hotelId, client);
  }

  async assertManage(
    actor: AuthenticatedUser,
    hotelId: string,
    client: Client = this.prisma,
  ) {
    await this.assertOperate(actor, hotelId, client);
    // Mọi STAFF cùng quyền; assertOperate đã kiểm tra tenant và DB.
  }
}