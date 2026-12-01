import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { RoomInventoryAccessService } from '../hotel-access/room-inventory-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { writeBookingTransaction } from '../hotel-access/hotel-booking-policy.js';
import { businessAudit, businessDateRange } from './business-access.js';
import { analyzeReview } from './review-analysis.js';
@Injectable()
export class QualityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RoomInventoryAccessService,
  ) {}
  async list(
    actor: AuthenticatedUser,
    query: {
      page: number;
      from: string;
      to: string;
      hotelId?: string;
      unanswered?: string;
      rating?: number;
    },
  ) {
    const range = businessDateRange(query.from, query.to);
    return this.prisma.$transaction(
      async (tx) => {
        const ids = await this.access.readableIds(actor, tx);
        if (query.hotelId && ids !== null && !ids.includes(query.hotelId))
          throw new NotFoundException('Không tìm thấy khách sạn trong phạm vi của bạn');
        const base: Prisma.ReviewWhereInput = {
          ...(ids !== null ? { hotelId: { in: ids } } : {}),
          ...(query.hotelId ? { AND: [{ hotelId: query.hotelId }] } : {}),
          createdAt: { gte: range.start, lt: range.end },
          status: 'PUBLISHED',
        };
        const where = {
          ...base,
          ...(query.unanswered === 'true' ? { replyContent: null } : {}),
          ...(query.rating ? { rating: query.rating } : {}),
        };
        const data = await tx.review.findMany({
          where,
          include: {
            hotel: { select: { id: true, name: true } },
            user: { select: { fullName: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (query.page - 1) * 12,
          take: 12,
        });
        const total = await tx.review.count({ where });
        const recent = await tx.review.findMany({
          where: base,
          select: { rating: true, content: true, replyContent: true },
          take: 5000,
          orderBy: { createdAt: 'desc' },
        });
        const sampleTotal = await tx.review.count({ where: base });
        const topics = new Map<string, { count: number; negative: number }>();
        let sum = 0,
          negative = 0,
          positive = 0,
          unanswered = 0;
        for (const row of recent) {
          sum += row.rating;
          if (!row.replyContent) unanswered++;
          const result = analyzeReview(row.rating, row.content);
          if (result.sentimentLabel === 'NEGATIVE') negative++;
          if (result.sentimentLabel === 'POSITIVE') positive++;
          for (const topic of result.topics) {
            const value = topics.get(topic) ?? { count: 0, negative: 0 };
            value.count++;
            if (result.sentimentLabel === 'NEGATIVE') value.negative++;
            topics.set(topic, value);
          }
        }
        return {
          data: data.map((row) => ({
            ...row,
            analysis: analyzeReview(row.rating, row.content),
          })),
          summary: {
            total: sampleTotal,
            analyzed: recent.length,
            average: recent.length ? sum / recent.length : 0,
            positive,
            negative,
            neutral: recent.length - positive - negative,
            unanswered,
            sampled: recent.length < sampleTotal,
            topics: [...topics]
              .map(([name, value]) => ({ name, ...value }))
              .sort((a, b) => b.negative - a.negative || b.count - a.count),
          },
          method:
            'Phân loại theo điểm sao và từ khóa, cần nhân viên đọc nội dung để kết luận.',
          meta: { page: query.page, limit: 12, total, totalPages: Math.ceil(total / 12) },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 20000 },
    );
  }
  async reply(
    actor: AuthenticatedUser,
    id: string,
    input: { content: string; expectedRevision: number; expectedUpdatedAt: string },
  ) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const ids = await this.access.readableIds(actor, tx);
      const row = await tx.review.findFirst({
        where: { id, ...(ids !== null ? { hotelId: { in: ids } } : {}) },
      });
      if (!row)
        throw new NotFoundException('Không tìm thấy đánh giá trong phạm vi của bạn');
      await this.access.assertOperate(actor, row.hotelId, tx);
      if (row.status !== 'PUBLISHED')
        throw new ConflictException('Chỉ trả lời đánh giá đang công khai');
      if (
        row.replyRevision !== input.expectedRevision ||
        row.updatedAt.toISOString() !== new Date(input.expectedUpdatedAt).toISOString()
      )
        throw new ConflictException(
          'Đánh giá vừa thay đổi. Vui lòng mở lại nội dung mới nhất.',
        );
      if (row.replyContent === input.content.trim())
        return { message: 'Nội dung phản hồi đã được lưu trước đó' };
      const changed = await tx.review.updateMany({
        where: { id, replyRevision: input.expectedRevision, updatedAt: row.updatedAt },
        data: {
          replyContent: input.content.trim(),
          replyById: actor.id,
          repliedAt: new Date(),
          replyRevision: { increment: 1 },
        },
      });
      if (!changed.count) throw new ConflictException('Phản hồi vừa được thay đổi');
      await businessAudit(
        tx,
        actor.id,
        'REVIEW_REPLIED',
        'Review',
        id,
        row.hotelId,
        { replyContent: row.replyContent },
        { replyContent: input.content.trim(), reviewId: id },
      );
      return { message: 'Đã đăng phản hồi của khách sạn' };
    });
  }
}