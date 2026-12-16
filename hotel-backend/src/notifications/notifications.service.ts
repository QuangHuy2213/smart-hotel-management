import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { QueryNotificationsDto } from './dto/query-notifications.dto.js';
import { notificationScope } from './notification-policy.js';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async findMine(userId: string, query: QueryNotificationsDto) {
    const scope = await notificationScope(this.prisma, userId);
    const where = {
      ...scope,
      ...(query.unreadOnly === 'true' && { readAt: null }),
    };
    const [data, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return {
      data,
      meta: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    };
  }

  async unreadCount(userId: string) {
    const scope = await notificationScope(this.prisma, userId);
    const count = await this.prisma.notification.count({
      where: { ...scope, readAt: null },
    });
    return { unreadCount: count };
  }

  async markRead(userId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await notificationScope(tx, userId);
      const result = await tx.notification.updateMany({
        where: { ...scope, id, readAt: null },
        data: { readAt: new Date() },
      });
      const notification = await tx.notification.findFirst({
        where: { ...scope, id },
      });
      if (!notification) {
        throw new NotFoundException('Không tìm thấy thông báo');
      }
      return {
        message:
          result.count > 0
            ? 'Đã đánh dấu đã đọc'
            : 'Thông báo đã được đọc trước đó',
        notification,
      };
    });
  }

  async removeMine(userId: string, id?: string) {
    return this.prisma.$transaction(async (tx) => {
      const scope = await notificationScope(tx, userId);
      const result = await tx.notification.deleteMany({
        where: { ...scope, ...(id ? { id } : {}) },
      });
      if (id && result.count === 0)
        throw new NotFoundException('Không tìm thấy thông báo');
      return { message: 'Đã xóa thông báo', deletedCount: result.count };
    });
  }

  async markAllRead(userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      const scope = await notificationScope(tx, userId);
      return tx.notification.updateMany({
        where: { ...scope, readAt: null },
        data: { readAt: new Date() },
      });
    });
    return {
      message: 'Đã đánh dấu tất cả thông báo là đã đọc',
      updatedCount: result.count,
    };
  }
}