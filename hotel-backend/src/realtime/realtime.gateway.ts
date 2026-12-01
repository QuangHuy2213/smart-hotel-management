import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayDisconnect,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import type {
  AuthenticatedUser,
  JwtPayload,
} from '../auth/interfaces/auth-user.interface.js';
import { UserRole, UserStatus } from '../generated/prisma/client.js';
import {
  canonicalEventPayload,
  canReceiveOperation,
  notificationScope,
  operationalRecipientIds,
} from '../notifications/notification-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: [
      'http://localhost:5173',
      process.env.FRONTEND_URL,
    ].filter((origin): origin is string => Boolean(origin)),
    credentials: true,
  },
  transports: ['websocket', 'polling'],
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);
  @WebSocketServer()
  private server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const token = this.extractToken(client);
      if (!token) {
        this.rejectConnection(client, 'Không tìm thấy access token');
        return;
      }
      const payload = await this.jwtService.verifyAsync<JwtPayload & { exp?: number }>(
        token,
        {
          secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        },
      );
      if (
        typeof payload.exp !== 'number' ||
        !Number.isFinite(payload.exp) ||
        payload.exp * 1000 <= Date.now()
      ) {
        this.rejectConnection(client, 'Access token hết hạn hoặc thiếu expiry');
        return;
      }
      const user = await this.prisma.user.findUnique({
        where: { id: payload.sub },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
          tokenVersion: true,
        },
      });
      if (
        !user ||
        user.status !== UserStatus.ACTIVE ||
        (payload.ver ?? 0) !== user.tokenVersion
      ) {
        this.rejectConnection(client, 'Tài khoản không tồn tại hoặc đã bị khóa');
        return;
      }
      const actor: AuthenticatedUser = {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      };
      client.data.user = actor;
      client.data.realtimeTokenVersion = user.tokenVersion;
      client.data.realtimeExpiresAt = payload.exp * 1000;
      // Không có room role/management hoặc room tenant do client tự chọn.
      await client.join(`user:${user.id}`);
      client.emit('connection:ready', {
        message: 'Kết nối real-time thành công',
        socketId: client.id,
        user: actor,
        connectedAt: new Date().toISOString(),
      });
      this.logger.log(`Socket connected: ${client.id}`);
    } catch {
      this.rejectConnection(client, 'Access token không hợp lệ');
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.log(`Socket disconnected: ${client.id}`);
  }

  emitToUser(userId: string, event: string, payload: unknown): Promise<void> {
    if (event === 'notification:new') return this.emitNotification(userId, payload);
    if (
      [
        'booking:confirmed',
        'booking:cancelled',
        'booking:checked_in',
        'booking:checked_out',
        'payment:success',
      ].includes(event)
    ) {
      return this.domain(userId, event, payload);
    }
    return this.safe(async () => {
      await this.sendToUser(userId, event, payload);
    });
  }

  emitToRole(role: UserRole, event: string, payload: unknown): Promise<void> {
    return this.safe(async () => {
      const context = await canonicalEventPayload(this.prisma, this.object(payload));
      const eligible = new Set(
        await operationalRecipientIds(this.prisma, context.hotelId),
      );
      const users = await this.prisma.user.findMany({
        where: { role, status: UserStatus.ACTIVE },
        select: { id: true },
      });
      for (const user of users) {
        if (
          eligible.has(user.id) &&
          (await canReceiveOperation(this.prisma, user.id, context.hotelId))
        )
          await this.sendToUser(user.id, event, context);
      }
    });
  }

  emitToManagement(event: string, payload: unknown): Promise<void> {
    return this.safe(async () => {
      const context = await canonicalEventPayload(this.prisma, this.object(payload));
      await this.sendManagement(event, context);
    });
  }

  emitBookingConfirmed(userId: string | null, payload: unknown): Promise<void> {
    return this.domain(userId, 'booking:confirmed', payload);
  }
  emitBookingCancelled(userId: string | null, payload: unknown): Promise<void> {
    return this.domain(userId, 'booking:cancelled', payload);
  }
  emitBookingCheckedIn(userId: string | null, payload: unknown): Promise<void> {
    return this.domain(userId, 'booking:checked_in', payload);
  }
  emitBookingCheckedOut(userId: string | null, payload: unknown): Promise<void> {
    return this.domain(userId, 'booking:checked_out', payload);
  }
  emitBookingRoomTransferred(userId: string | null, payload: unknown): Promise<void> {
    return this.domain(userId, 'booking:room_transferred', payload);
  }
  emitPaymentSuccess(userId: string | null, payload: unknown): Promise<void> {
    return this.domain(userId, 'payment:success', payload);
  }

  emitNotification(userId: string, payload: unknown): Promise<void> {
    return this.safe(async () => {
      const id = this.object(payload).id;
      if (typeof id !== 'string') return;
      const scope = await notificationScope(this.prisma, userId);
      const notification = await this.prisma.notification.findFirst({
        where: { ...scope, id },
        select: {
          id: true,
          type: true,
          title: true,
          body: true,
          data: true,
          readAt: true,
          createdAt: true,
        },
      });
      if (notification) {
        const data = notification.data;
        if (
          data &&
          typeof data === 'object' &&
          !Array.isArray(data) &&
          data.channel === 'OPERATIONS'
        ) {
          if (
            typeof data.hotelId !== 'string' ||
            !(await canReceiveOperation(this.prisma, userId, data.hotelId))
          )
            return;
        }
        await this.sendToUser(userId, 'notification:new', notification);
      }
    });
  }

  private domain(userId: string | null, event: string, input: unknown): Promise<void> {
    return this.safe(async () => {
      const context = await canonicalEventPayload(this.prisma, this.object(input));
      // Không tin userId/hotelId truyền vào hoặc lưu trong outbox payload.
      if (context.userId !== userId) return;
      if (context.userId) await this.sendToUser(context.userId, event, context);
      await this.sendManagement(event, context);
    });
  }

  private async sendManagement(
    event: string,
    context: Record<string, unknown> & { hotelId: string; userId: string | null },
  ): Promise<void> {
    const recipients = await operationalRecipientIds(this.prisma, context.hotelId);
    for (const id of recipients) {
      if (id === context.userId) continue;
      // Recheck ngay trước từng recipient, không dùng snapshot quyền khi login.
      if (await canReceiveOperation(this.prisma, id, context.hotelId)) {
        await this.sendToUser(id, event, context);
      }
    }
  }

  private async sendToUser(
    userId: string,
    event: string,
    payload: unknown,
  ): Promise<void> {
    if (!this.server) return;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { status: true, role: true, tokenVersion: true },
    });
    const sockets = await this.server.in(`user:${userId}`).fetchSockets();
    for (const socket of sockets) {
      const expiry = socket.data.realtimeExpiresAt;
      const connectedActor = socket.data.user as AuthenticatedUser | undefined;
      if (
        !user ||
        user.status !== UserStatus.ACTIVE ||
        socket.data.realtimeTokenVersion !== user.tokenVersion ||
        !connectedActor ||
        connectedActor.id !== userId ||
        connectedActor.role !== user.role ||
        typeof expiry !== 'number' ||
        expiry <= Date.now()
      ) {
        socket.disconnect(true);
        continue;
      }
      socket.emit(event, payload);
    }
  }

  private async safe(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch {
      this.logger.warn('Bỏ qua realtime không đủ quyền hoặc lỗi gửi');
    }
  }
  private object(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Realtime payload phải là object');
    }
    return value as Record<string, unknown>;
  }
  private extractToken(client: Socket): string | null {
    const token =
      client.handshake.auth?.token ??
      client.handshake.headers.authorization ??
      client.handshake.query.token;
    return typeof token === 'string' ? token.replace(/^Bearer\s+/i, '').trim() : null;
  }
  private rejectConnection(client: Socket, message: string): void {
    client.emit('connection:error', { message, statusCode: 401 });
    client.disconnect(true);
  }
}