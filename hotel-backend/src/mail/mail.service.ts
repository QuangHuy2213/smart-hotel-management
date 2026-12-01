import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import { bookingGuestData, bookingGuestSelect } from '../bookings/booking-guest-data.js';
import { bookingStayFields, withBookingStay } from '../bookings/booking-stay-data.js';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { HotelAccessService } from '../hotel-access/hotel-access.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const money = (value: Prisma.Decimal) => new Intl.NumberFormat('vi-VN', {
  style: 'currency',
  currency: 'VND',
  maximumFractionDigits: 0,
}).format(value.toNumber());
const labels: Record<string, string> = {
  CONFIRMED: 'Đã xác nhận',
  CHECKED_IN: 'Đang lưu trú',
  CHECKED_OUT: 'Đã trả phòng',
  CANCELLED: 'Đã hủy',
  PENDING_PAYMENT: 'Chờ thanh toán',
  EXPIRED: 'Hết hạn',
  NO_SHOW: 'Không đến',
};
const subjects: Record<string, string> = {
  'booking.confirmed': 'Xác nhận đặt phòng',
  'booking.cancelled': 'Cập nhật hủy đặt phòng',
  'payment.success': 'Xác nhận thanh toán',
  'booking.checked_out': 'Hóa đơn lưu trú',
  'booking.reminder': 'Nhắc lịch nhận phòng',
  'cancellation.refunded': 'Cập nhật hoàn tiền',
};
export async function queueBookingEmail(tx: Prisma.TransactionClient, eventType: string, bookingId: string, eventKey: string) {
  if (!subjects[eventType])
    return;
  const booking = await tx.booking.findUnique({
    where: {
      id: bookingId
    },
    select: {
      ...bookingGuestSelect,
      user: { select: { email: true, emailNotifications: true, status: true } },
      details: {
        select: {
          ...bookingStayFields
        }
      }
    }
  }).then(row => withBookingStay(row));
  if (!booking ||
    booking.user?.emailNotifications === false ||
    (booking.user && booking.user.status !== UserStatus.ACTIVE))
    return;
  const recipient = booking.user?.email ?? bookingGuestData(booking).guestEmail;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient))
    return;
  const key = `${eventType}:${eventKey}`;
  await tx.emailDelivery.upsert({
    where: { deduplicationKey: key },
    update: {},
    create: { deduplicationKey: key, bookingId, kind: eventType, recipient },
  });
}
@Injectable()
export class MailService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopping = false;
  private pollFailures = 0;
  private nextPollAt = 0;
  private nextReminders = 0;
  private reminderCursor = '';
  constructor(private readonly prisma: PrismaService, private readonly config: ConfigService, private readonly access: HotelAccessService) { }
  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.poll(), 5000);
    this.timer.unref?.();
    void this.poll();
  }
  onModuleDestroy() {
    this.stopping = true;
    if (this.timer)
      clearInterval(this.timer);
  }
  private mode(): 'smtp' | 'preview' | 'off' {
    const value = this.config.get<string>('MAIL_MODE', 'preview');
    return value === 'smtp' ? 'smtp' : value === 'off' ? 'off' : 'preview';
  }
  private async scope(actor: AuthenticatedUser): Promise<Prisma.EmailDeliveryWhereInput> {
    const user = await this.prisma.user.findUnique({
      where: { id: actor.id },
      select: { role: true, status: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE || user.role !== actor.role)
      throw new ForbiddenException('Tài khoản không còn quyền truy cập');
    const ids = actor.role === UserRole.CUSTOMER
      ? null
      : await this.access.getReadableHotelIds(actor);
    return {
      booking: {
        is: actor.role === UserRole.CUSTOMER
          ? { userId: actor.id }
          : ids === null
            ? {}
            : { hotelId: { in: ids } }
      },
    };
  }
  async list(actor: AuthenticatedUser, page = 1) {
    const where = await this.scope(actor);
    const data = await this.prisma.emailDelivery.findMany({
      where,
      select: {
        id: true,
        bookingId: true,
        kind: true,
        recipient: true,
        status: true,
        attempts: true,
        createdAt: true,
        sentAt: true,
        subject: true,
        lastError: true,
        booking: {
          select: {
            code: true,
            details: {
              select: {
                ...bookingStayFields
              }
            }
          }
        },
      },
      skip: (page - 1) * 12,
      take: 12,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const total = await this.prisma.emailDelivery.count({ where });
    return {
      mode: this.mode(),
      data,
      meta: { page, limit: 12, total, totalPages: Math.ceil(total / 12) },
    };
  }
  async preview(actor: AuthenticatedUser, id: string) {
    const row = await this.prisma.emailDelivery.findFirst({
      where: { ...(await this.scope(actor)), id },
    });
    if (!row)
      throw new NotFoundException('Không tìm thấy email');
    return {
      id: row.id,
      subject: row.subject,
      status: row.status,
      html: row.previewHtml ?? '',
      recipient: row.recipient,
      sentAt: row.sentAt,
    };
  }
  async retry(actor: AuthenticatedUser, id: string) {
    if (actor.role === UserRole.STAFF)
      throw new ForbiddenException('STAFF chỉ xem email giao dịch trong phạm vi khách sạn');
    const where = await this.scope(actor);
    const row = await this.prisma.emailDelivery.findFirst({ where: { ...where, id } });
    if (!row)
      throw new NotFoundException('Không tìm thấy email');
    if (!['FAILED', 'PREVIEW'].includes(row.status))
      throw new ConflictException('Chỉ gửi lại email thất bại hoặc bản xem trước');
    if (row.lastRetryAt && Date.now() - row.lastRetryAt.getTime() < 120000)
      throw new ConflictException('Chờ ít nhất 2 phút trước khi gửi lại');
    const changed = await this.prisma.emailDelivery.updateMany({
      where: { ...where, id, status: row.status, attempts: row.attempts },
      data: {
        status: 'PENDING',
        attempts: 0,
        lastRetryAt: new Date(),
        availableAt: new Date(),
        claimToken: null,
        lockedUntil: null,
        lastError: null,
      },
    });
    if (!changed.count)
      throw new ConflictException('Email vừa được xử lý ở thao tác khác');
    return {
      message: this.mode() === 'smtp'
        ? 'Đã đưa email vào hàng đợi gửi.'
        : 'Đã đưa email vào hàng đợi tạo bản xem trước; chưa gửi ra ngoài.',
    };
  }
  private async reminders() {
    if (Date.now() < this.nextReminders)
      return;
    this.nextReminders = Date.now() + 60000;
    const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
    const bookings = await this.prisma.booking.findMany({
      where: {
        ...(this.reminderCursor ? { id: { gt: this.reminderCursor } } : {}),
        status: 'CONFIRMED',
        details: {
          some: {
            checkIn: {
              gte: new Date(`${today}T00:00:00Z`),
              lte: new Date(new Date(`${today}T00:00:00Z`).getTime() + 86400000),
            }
          }
        }
      },
      include: {
        hotel: { select: { checkInTime: true } },
        details: {
          select: {
            ...bookingStayFields
          }
        }
      },
      orderBy: { id: 'asc' },
      take: 200
    }).then(rows => rows.map(row => withBookingStay(row)));
    this.reminderCursor =
      bookings.length === 200 ? bookings[bookings.length - 1]!.id : '';
    for (const booking of bookings) {
      if (this.stopping)
        return;
      const arrival = booking.arrivalAt ??
        new Date(`${booking.checkIn.toISOString().slice(0, 10)}T${booking.hotel.checkInTime.toISOString().slice(11, 19)}+07:00`);
      if (arrival.getTime() > Date.now() && arrival.getTime() <= Date.now() + 86400000) {
        await this.prisma.$transaction((tx) => queueBookingEmail(tx, 'booking.reminder', booking.id, `${booking.id}:${arrival.toISOString()}`));
      }
    }
  }
  private async poll() {
    if (this.running ||
      this.stopping ||
      this.mode() === 'off' ||
      Date.now() < this.nextPollAt)
      return;
    this.running = true;
    try {
      await this.prisma.emailDelivery.updateMany({
        where: {
          status: 'SENDING',
          lockedUntil: { lt: new Date() },
          attempts: { gte: 5 },
        },
        data: {
          status: 'FAILED',
          claimToken: null,
          lockedUntil: null,
          lastError: 'Lần gửi trước chưa xác nhận hoàn tất. Kiểm tra hộp thư trước khi gửi lại.',
        },
      });
      await this.reminders();
      for (let index = 0;index < 10 && !this.stopping;index++) {
        const token = randomUUID();
        const rows = await this.prisma.$queryRaw<Array<{
          id: string;
        }>> `
          WITH candidate AS (
            SELECT id FROM email_deliveries WHERE
              ((status = 'PENDING' AND available_at <= now()) OR
               (status = 'SENDING' AND locked_until < now())) AND attempts < 5
            ORDER BY available_at, id FOR UPDATE SKIP LOCKED LIMIT 1
          ) UPDATE email_deliveries e SET status = 'SENDING', attempts = attempts + 1,
            locked_until = now() + interval '2 minutes', claim_token = ${token}::uuid
          FROM candidate WHERE e.id = candidate.id RETURNING e.id`;
        if (!rows.length)
          break;
        await this.deliver(rows[0]!.id, token);
      }
      this.pollFailures = 0;
      this.nextPollAt = 0;
    }
    catch {
      this.pollFailures = Math.min(this.pollFailures + 1, 5);
      const retryAfterMs = Math.min(60000, 5000 * 2 ** (this.pollFailures - 1));
      this.nextPollAt = Date.now() + retryAfterMs;
      this.logger.warn(`Hàng đợi email chưa sẵn sàng; thử lại sau ${retryAfterMs / 1000}s.`);
    }
    finally {
      this.running = false;
    }
  }
  private async deliver(id: string, token: string) {
    const row = await this.prisma.emailDelivery.findFirst({
      where: { id, claimToken: token, status: 'SENDING' },
    });
    if (!row)
      return;
    try {
      const booking = await this.prisma.booking.findUnique({
        where: {
          id: row.bookingId
        },
        include: {
          ...bookingGuestSelect,
          user: { select: { email: true, status: true, emailNotifications: true } },
          hotel: {
            select: { name: true, addressLine: true, phone: true, checkInTime: true },
          },
          payments: {
            where: { status: { in: ['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED'] } },
            include: { refunds: { where: { status: 'SUCCESS' } } },
          },
          productUsages: { where: { voidedAt: null } },
          charges: { where: { voidedAt: null } },
          cancellationRequests: {
            where: { state: { in: ['APPROVED', 'COMPLETED'] } },
            orderBy: { decidedAt: 'desc' },
            take: 1,
          },
          details: {
            select: {
              ...bookingStayFields
            }
          }
        }
      }).then(row => withBookingStay(row));
      if (!booking ||
        booking.user?.emailNotifications === false ||
        (booking.user && booking.user.status !== UserStatus.ACTIVE) ||
        (['booking.confirmed', 'booking.reminder'].includes(row.kind) &&
          !['CONFIRMED', 'CHECKED_IN'].includes(booking.status))) {
        await this.prisma.emailDelivery.updateMany({
          where: { id, claimToken: token },
          data: { status: 'SKIPPED', lockedUntil: null, claimToken: null },
        });
        return;
      }
      const recipient = booking.user?.email ?? bookingGuestData(booking).guestEmail;
      const paid = booking.payments.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
      const refunded = booking.payments.reduce((sum, p) => p.refunds.reduce((s, f) => s.plus(f.amount), sum), new Prisma.Decimal(0));
      const products = booking.productUsages.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
      const charges = booking.charges.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
      const cancellation = booking.cancellationRequests[0];
      const room = cancellation
        ? cancellation.quotedPaidAmount.minus(cancellation.approvedRefundAmount ?? 0)
        : booking.status === 'CANCELLED'
          ? new Prisma.Decimal(0)
          : booking.totalAmount;
      const total = room.plus(products).plus(charges);
      const subject = `${subjects[row.kind] ?? 'Cập nhật đặt phòng'} · ${booking.code}`;
      const base = this.config
        .get<string>('PUBLIC_APP_URL', 'http://localhost:5173')
        .replace(/\/$/, '');
      const link = `${base}/invoices/${encodeURIComponent(booking.id)}`;
      const intro = row.kind === 'booking.reminder'
        ? 'Chuyến đi của bạn đang đến gần. Vui lòng kiểm tra thông tin nhận phòng bên dưới.'
        : 'Thông tin đặt phòng của bạn đã được cập nhật. Bạn có thể xem chi tiết trong tài khoản VOYNESTA.';
      const line = (label: string, value: unknown) => `<tr><td style="padding:10px 0;color:#64748b">${escape(label)}</td><td style="padding:10px 0;text-align:right;font-weight:600">${escape(value)}</td></tr>`;
      const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escape(subject)}</title></head><body style="margin:0;padding:30px 12px;background:#eef4ff;font-family:Arial,sans-serif;color:#19365d"><div style="max-width:620px;margin:auto;background:white;padding:32px;border-radius:20px"><p style="color:#2563eb;font-weight:bold;letter-spacing:2px">VOYNESTA</p><h1 style="font-size:24px">${escape(subjects[row.kind] ?? 'Đặt phòng của bạn')}</h1><p>Xin chào ${escape(bookingGuestData(booking).guestName)},</p><p style="line-height:1.8;color:#64748b">${escape(intro)}</p><h2 style="font-size:20px">${escape(booking.hotel.name)}</h2><p style="color:#64748b">${escape(booking.hotel.addressLine)}</p><table style="width:100%;border-collapse:collapse">${line('Mã đặt phòng', booking.code)}${line('Trạng thái', labels[booking.status] ?? booking.status)}${line('Nhận phòng', booking.checkIn.toISOString().slice(0, 10))}${line('Trả phòng', booking.checkOut.toISOString().slice(0, 10))}${line(cancellation ? 'Phí hủy được giữ lại' : 'Tiền phòng sau ưu đãi', money(room))}${line('Sản phẩm / dịch vụ', money(products))}${line('Phụ thu', money(charges))}${line('Tổng giá trị chứng từ', money(total))}${line('Đã thu', money(paid))}${line('Đã hoàn thực tế', money(refunded))}${line('Còn cần thanh toán', money(Prisma.Decimal.max(total.minus(paid.minus(refunded)), 0)))}</table><p style="margin:24px 0"><a style="display:inline-block;padding:13px 20px;background:#2563eb;color:white;border-radius:10px;text-decoration:none" href="${escape(link)}">Xem đặt phòng và chứng từ</a></p><p style="font-size:12px;line-height:1.8;color:#8492a8">Email giao dịch từ VOYNESTA. Đây là chứng từ hệ thống, không thay thế hóa đơn điện tử thuế. Thông tin thanh toán được cập nhật theo các giao dịch đã xác nhận.</p></div></body></html>`;
      await this.prisma.emailDelivery.updateMany({
        where: { id, claimToken: token },
        data: { recipient, subject, previewHtml: html },
      });
      if (this.mode() !== 'smtp') {
        await this.prisma.emailDelivery.updateMany({
          where: { id, claimToken: token },
          data: {
            status: 'PREVIEW',
            sentAt: null,
            lockedUntil: null,
            claimToken: null,
            lastError: null,
          },
        });
        return;
      }
      const port = Number(this.config.get<string>('SMTP_PORT', '587'));
      const transport = nodemailer.createTransport({
        host: this.config.getOrThrow<string>('SMTP_HOST'),
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: {
          user: this.config.getOrThrow<string>('SMTP_USER'),
          pass: this.config.getOrThrow<string>('SMTP_PASSWORD'),
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 20000,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      const from = this.config.getOrThrow<string>('SMTP_FROM');
      const result = await transport.sendMail({
        from,
        to: recipient,
        subject,
        html,
        text: `${subject}\n${intro}\nMã đặt phòng: ${booking.code}\nKhách sạn: ${booking.hotel.name}\nXem hóa đơn: ${link}`,
        messageId: `<${row.id}@smart-hotel.local>`,
        attachments: row.kind === 'booking.checked_out'
          ? [
            {
              filename: `Hoa-don-${booking.code}.html`,
              content: html,
              contentType: 'text/html; charset=utf-8',
            },
          ]
          : [],
      });
      if (!result.accepted?.length)
        throw new Error('SMTP_REJECTED');
      await this.prisma.emailDelivery.updateMany({
        where: { id, claimToken: token },
        data: {
          status: 'SENT',
          sentAt: new Date(),
          providerMessageId: result.messageId,
          lockedUntil: null,
          claimToken: null,
          lastError: null,
        },
      });
    }
    catch {
      await this.prisma.emailDelivery.updateMany({
        where: { id, claimToken: token },
        data: {
          status: row.attempts >= 5 ? 'FAILED' : 'PENDING',
          availableAt: new Date(Date.now() + Math.min(300000, 5000 * 2 ** row.attempts)),
          lockedUntil: null,
          claimToken: null,
          lastError: 'Chưa gửi được email. Kiểm tra cấu hình SMTP và thử lại.',
        },
      });
    }
  }
}