import { bookingGuestData, bookingGuestSelect } from './booking-guest-data.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  BookingStatus,
  HotelModuleCode,
  Prisma,
  ServiceRequestState,
  UserRole,
  UserStatus,
} from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import {
  bookableHotelWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  CreateServiceRequestDto,
  ServiceRequestDecisionDto,
  ServiceRequestQueryDto,
} from './dto/customer-experience.dto.js';

type Tx = Prisma.TransactionClient;
const include = {
  usage: { select: { voidedAt: true } },
  booking: {
    select: {
      ...bookingGuestSelect,
      id: true,
      code: true,
      hotelId: true,
      status: true,
      hotel: { select: { name: true } }
    },
  },
} satisfies Prisma.BookingServiceRequestInclude;

@Injectable()
export class BookingServiceRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HotelAccessService,
  ) { }
  private async scope(
    actor: AuthenticatedUser,
    tx: Tx,
  ): Promise<Prisma.BookingWhereInput> {
    const user = await tx.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE || user.role !== actor.role)
      throw new ForbiddenException('Quyền tài khoản đã thay đổi');
    if (actor.role === UserRole.CUSTOMER) return { userId: actor.id };
    if (actor.role !== UserRole.ADMIN && actor.role !== UserRole.STAFF)
      throw new ForbiddenException('Không có quyền truy cập');
    const ids = await this.access.getReadableHotelIds(actor, tx);
    return ids === null ? {} : { hotelId: { in: ids } };
  }
  private async booking(actor: AuthenticatedUser, id: string, tx: Tx, lock = false) {
    const scope = await this.scope(actor, tx);
    const found = await tx.booking.findFirst({ where: { ...scope, id } });
    if (!found) throw new NotFoundException('Không tìm thấy đơn đặt phòng');
    if (lock)
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${id}::uuid FOR UPDATE`;
    return tx.booking.findFirstOrThrow({ where: { ...scope, id } });
  }
  private async enabled(hotelId: string, tx: Tx) {
    const hotel = await tx.hotel.findFirst({
      where: { id: hotelId, ...bookableHotelWhere() },
      select: { id: true },
    });
    const module = await tx.hotelModule.findUnique({
      where: { hotelId_code: { hotelId, code: HotelModuleCode.PRODUCTS } },
      select: { isEnabled: true },
    });
    if (!hotel || !module?.isEnabled)
      throw new ConflictException('Khách sạn hiện chưa nhận đặt dịch vụ trực tuyến');
  }
  async catalog(actor: AuthenticatedUser, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const booking = await this.booking(actor, id, tx);
      if (actor.role !== UserRole.CUSTOMER)
        throw new ForbiddenException('Danh mục này dành cho khách lưu trú');
      await this.enabled(booking.hotelId, tx);
      const products = await tx.hotelProduct.findMany({
        where: { hotelId: booking.hotelId, isActive: true },
        select: {
          id: true,
          name: true,
          unit: true,
          price: true,
          stock: true,
          category: true,
          description: true,
          imageUrl: true,
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: 200,
      });
      return {
        booking: { id, code: booking.code, status: booking.status },
        canOrder: booking.status === BookingStatus.CHECKED_IN,
        data: products,
      };
    });
  }
  async list(actor: AuthenticatedUser, query: ServiceRequestQueryDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const scope = await this.scope(actor, tx);
        const where: Prisma.BookingServiceRequestWhereInput = {
          booking: {
            is: {
              ...scope,
              ...(query.bookingId ? { id: query.bookingId } : {}),
              ...(query.hotelId ? { hotelId: query.hotelId } : {}),
            },
          },
          ...(query.state ? { state: query.state } : query.view === 'ACTIVE'
            ? { state: { in: [ServiceRequestState.REQUESTED, ServiceRequestState.ACCEPTED, ServiceRequestState.IN_PROGRESS] } }
            : query.view === 'HISTORY'
              ? { state: { in: [ServiceRequestState.COMPLETED, ServiceRequestState.REJECTED, ServiceRequestState.CANCELLED] } }
              : {}),
        };
        const data = await tx.bookingServiceRequest.findMany({
          where,
          include,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * query.limit,
          take: query.limit,
        });
        const total = await tx.bookingServiceRequest.count({ where });
        return {
          data: data.map((row) => ({
            ...row, booking: { ...row.booking, ...bookingGuestData(row.booking) },
          })),
          meta: {
            page: query.page,
            limit: query.limit,
            total,
            totalPages: Math.ceil(total / query.limit),
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }
  async create(actor: AuthenticatedUser, dto: CreateServiceRequestDto) {
    if (actor.role !== UserRole.CUSTOMER)
      throw new ForbiddenException('Chỉ khách hàng đặt dịch vụ trực tuyến');
    return writeBookingTransaction(this.prisma, async (tx) => {
      const booking = await this.booking(actor, dto.bookingId, tx, true);
      const old = await tx.bookingServiceRequest.findUnique({
        where: { requestId: dto.requestId },
        include,
      });
      if (old) {
        if (
          old.bookingId !== booking.id ||
          old.productId !== dto.productId ||
          old.quantity !== dto.quantity ||
          (old.note ?? '') !== (dto.note?.trim() ?? '') ||
          !old.unitPrice.eq(dto.expectedUnitPrice)
        )
          throw new ConflictException('Mã yêu cầu đã được dùng cho nội dung khác');
        return { message: 'Dịch vụ đã được yêu cầu trước đó', request: old };
      }
      if (booking.status !== BookingStatus.CHECKED_IN)
        throw new ConflictException('Chỉ đặt dịch vụ khi đã nhận phòng');
      await this.enabled(booking.hotelId, tx);
      const product = await tx.hotelProduct.findFirst({
        where: { id: dto.productId, hotelId: booking.hotelId, isActive: true },
      });
      if (!product)
        throw new NotFoundException(
          'Dịch vụ không thuộc khách sạn này hoặc đã ngừng bán',
        );
      if (!product.price.eq(dto.expectedUnitPrice) || product.price.lte(0))
        throw new ConflictException('Giá dịch vụ vừa thay đổi. Vui lòng xem lại giá.');
      if (product.stock < dto.quantity)
        throw new ConflictException('Số lượng hiện có không đủ');
      const pending = await tx.bookingServiceRequest.count({
        where: {
          bookingId: booking.id,
          state: { in: ['REQUESTED', 'ACCEPTED', 'IN_PROGRESS'] },
        },
      });
      if (pending >= 20)
        throw new ConflictException(
          'Bạn đang có nhiều yêu cầu chờ xử lý. Vui lòng chờ khách sạn phản hồi.',
        );
      const row = await tx.bookingServiceRequest.create({
        data: {
          requestId: dto.requestId,
          bookingId: booking.id,
          hotelId: booking.hotelId,
          productId: product.id,
          productName: product.name,
          unit: product.unit,
          unitPrice: product.price,
          quantity: dto.quantity,
          amount: product.price.mul(dto.quantity),
          note: dto.note?.trim() || null,
        },
        include,
      });
      await this.event(tx, actor.id, row, 'service.requested');
      return {
        message:
          'Đã gửi yêu cầu. Giá đã được lưu; dịch vụ sẽ tính vào hóa đơn khi hoàn thành.',
        request: row,
      };
    });
  }
  async decide(actor: AuthenticatedUser, id: string, dto: ServiceRequestDecisionDto) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const scope = await this.scope(actor, tx);
      const initial = await tx.bookingServiceRequest.findFirst({
        where: { id, booking: { is: scope } },
      });
      if (!initial) throw new NotFoundException('Không tìm thấy yêu cầu dịch vụ');
      const booking = await this.booking(actor, initial.bookingId, tx, true);
      await tx.$queryRaw`SELECT id FROM booking_service_requests WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.bookingServiceRequest.findUniqueOrThrow({ where: { id } });
      if (row.state === dto.state && row.revision === dto.expectedRevision + 1)
        return { message: 'Yêu cầu đã được cập nhật trước đó' };
      if (row.revision !== dto.expectedRevision)
        throw new ConflictException('Yêu cầu vừa được người khác cập nhật');
      const customer = actor.role === UserRole.CUSTOMER;
      if (customer) {
        if (
          row.state !== ServiceRequestState.REQUESTED ||
          dto.state !== ServiceRequestState.CANCELLED
        )
          throw new ForbiddenException('Chỉ rút yêu cầu chưa được khách sạn tiếp nhận');
      } else {
        this.access.assertCanOperate(actor);
        await this.access.assertCanOperateHotel(actor, booking.hotelId, tx);
        const transitions: Record<ServiceRequestState, ServiceRequestState[]> = {
          REQUESTED: [ServiceRequestState.ACCEPTED, ServiceRequestState.REJECTED],
          ACCEPTED: [ServiceRequestState.IN_PROGRESS, ServiceRequestState.CANCELLED],
          IN_PROGRESS: [ServiceRequestState.COMPLETED, ServiceRequestState.CANCELLED],
          COMPLETED: [],
          REJECTED: [],
          CANCELLED: [],
        };
        if (!transitions[row.state].includes(dto.state))
          throw new BadRequestException('Không thể chuyển sang trạng thái này');
        if (booking.status !== BookingStatus.CHECKED_IN)
          throw new ConflictException(
            'Khách không còn lưu trú; cần xử lý trước khi trả phòng',
          );
      }
      let reserved = row.stockReserved;
      if (dto.state === ServiceRequestState.ACCEPTED) {
        await this.enabled(booking.hotelId, tx);
        const stock = await tx.hotelProduct.updateMany({
          where: {
            id: row.productId,
            hotelId: row.hotelId,
            isActive: true,
            stock: { gte: row.quantity },
          },
          data: { stock: { decrement: row.quantity } },
        });
        if (stock.count !== 1)
          throw new ConflictException('Dịch vụ đã ngừng bán hoặc không đủ tồn kho');
        reserved = true;
      }
      if (
        [ServiceRequestState.CANCELLED, ServiceRequestState.REJECTED].includes(
          dto.state as 'CANCELLED' | 'REJECTED',
        ) &&
        reserved
      ) {
        await tx.hotelProduct.update({
          where: { id: row.productId },
          data: { stock: { increment: row.quantity } },
        });
        reserved = false;
      }
      let usageId = row.usageId;
      if (dto.state === ServiceRequestState.COMPLETED) {
        if (!reserved)
          throw new ConflictException('Dịch vụ chưa được tiếp nhận và giữ số lượng');
        const previous = await tx.bookingProductUsage.findUnique({
          where: {
            bookingId_requestId: { bookingId: row.bookingId, requestId: row.requestId },
          },
        });
        if (previous)
          throw new ConflictException(
            'Mã yêu cầu đã có dòng hóa đơn; cần đối chiếu trước khi hoàn thành',
          );
        const usage = await tx.bookingProductUsage.create({
          data: {
            bookingId: row.bookingId,
            hotelId: row.hotelId,
            productId: row.productId,
            requestId: row.requestId,
            productName: row.productName,
            unit: row.unit,
            unitPrice: row.unitPrice,
            quantity: row.quantity,
            amount: row.amount,
            createdById: actor.id,
          },
        });
        usageId = usage.id;
        reserved = false;
      }
      const updated = await tx.bookingServiceRequest.update({
        where: { id },
        data: {
          state: dto.state,
          stockReserved: reserved,
          usageId,
          decisionReason: dto.reason.trim(),
          processedById: customer ? row.processedById : actor.id,
          completedAt: dto.state === ServiceRequestState.COMPLETED ? new Date() : null,
          revision: { increment: 1 },
        },
      });
      if (!customer) await this.access.assertCanOperateHotel(actor, row.hotelId, tx);
      await this.event(tx, actor.id, updated, 'service.updated');
      return {
        message:
          dto.state === ServiceRequestState.COMPLETED
            ? 'Dịch vụ đã hoàn thành và được ghi đúng một lần vào hóa đơn.'
            : 'Đã cập nhật yêu cầu dịch vụ.',
      };
    });
  }
  private async event(
    tx: Tx,
    actorId: string,
    row: { id: string; bookingId: string; revision: number; state: ServiceRequestState },
    eventType: string,
  ) {
    const audit = await tx.auditLog.create({
      data: {
        actorId,
        action: eventType.toUpperCase().replaceAll('.', '_'),
        entityType: 'BookingServiceRequest',
        entityId: row.id,
        afterData: { bookingId: row.bookingId, state: row.state, revision: row.revision },
      },
    });
    await tx.outboxEvent.create({
      data: {
        aggregateType: 'Booking',
        aggregateId: row.bookingId,
        eventType,
        payload: {
          bookingId: row.bookingId,
          serviceRequestId: row.id,
          changeEventId: String(audit.id),
        },
      },
    });
  }
}