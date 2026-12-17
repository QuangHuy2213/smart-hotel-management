import { smtpRecipientAllowed } from '../mail/smtp-policy.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from 'node:crypto';
import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { writeBookingTransaction } from '../hotel-access/hotel-booking-policy.js';
import type { AuthenticatedUser } from './interfaces/auth-user.interface.js';
import { assertBusinessActor } from '../business/business-access.js';

const generic = {
  message: 'Nếu email phù hợp, hệ thống sẽ gửi hướng dẫn. Vui lòng kiểm tra cả thư rác.',
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

@Injectable()
export class SecurityService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SecurityService.name);
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopping = false;
  private pollFailures = 0;
  private nextPollAt = 0;
  private readonly limits = new Map<string, { count: number; reset: number }>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}
  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.poll(), 5000);
    this.timer.unref?.();
  }
  onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
  }
  private key() {
    return createHash('sha256')
      .update(this.config.getOrThrow<string>('JWT_ACCESS_SECRET'))
      .update('smart-hotel-account-actions-v1')
      .digest();
  }
  private seal(token: string) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const value = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), value].map((v) => v.toString('base64url')).join('.');
  }
  private unseal(value: string) {
    const [iv, tag, data] = value.split('.').map((v) => Buffer.from(v, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', this.key(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }
  private allowed(key: string, maximum: number) {
    const now = Date.now();
    if (this.limits.size > 10000)
      for (const [k, v] of this.limits) {
        if (v.reset <= now || this.limits.size > 10000) this.limits.delete(k);
      }
    const previous = this.limits.get(key);
    const entry =
      !previous || previous.reset <= now ? { count: 0, reset: now + 900000 } : previous;
    entry.count += 1;
    this.limits.set(key, entry);
    return entry.count <= maximum;
  }
  async createAction(
    tx: Prisma.TransactionClient,
    user: {
      id: string;
      tokenVersion: number;
    },
    purpose: 'RESET_PASSWORD' | 'VERIFY_EMAIL',
  ) {
    const token = randomBytes(32).toString('base64url');
    await tx.accountAction.updateMany({
        where: { userId: user.id, purpose, usedAt: null },
        data: { usedAt: new Date(), tokenCiphertext: null, deliveryState: 'CANCELLED' },
      });
    return tx.accountAction.create({
      data: {
        userId: user.id,
        purpose,
        tokenHash: hash(token),
        tokenCiphertext: this.seal(token),
        tokenVersion: user.tokenVersion,
        expiresAt: new Date(
          Date.now() + (purpose === 'RESET_PASSWORD' ? 1800000 : 86400000),
        ),
      },
      select: { id: true },
    });
  }
  async requestReset(email: string, ip: string) {
    const started = Date.now(),
      normalized = email.trim().toLowerCase();
    const ipAllowed = this.allowed(`ip:${ip}`, 10);
    const emailAllowed = this.allowed(`email:${hash(normalized)}`, 3);
    if (ipAllowed && emailAllowed) {
      try {
        await writeBookingTransaction(this.prisma, async (tx) => {
          const user = await tx.user.findUnique({ where: { email: normalized } });
          if (!user || user.status !== UserStatus.ACTIVE) return;
          await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
          const count = await tx.accountAction.count({
            where: {
              userId: user.id,
              purpose: 'RESET_PASSWORD',
              createdAt: { gte: new Date(Date.now() - 900000) },
            },
          });
          if (count < 3) await this.createAction(tx, user, 'RESET_PASSWORD');
        });
      } catch {
        this.logger.warn(
          'Không thể tiếp nhận email khôi phục; không công bố trạng thái tài khoản',
        );
      }
    }
    await new Promise((resolve) =>
      setTimeout(resolve, Math.max(0, 450 - (Date.now() - started))),
    );
    return generic;
  }
  async requestVerification(actor: AuthenticatedUser) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const user = await assertBusinessActor(tx, actor, [
        UserRole.CUSTOMER,
        UserRole.STAFF,
        UserRole.ADMIN,
      ]);
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id}::uuid FOR UPDATE`;
      if (user.emailVerifiedAt) return { message: 'Email đã được xác thực' };
      const last = await tx.accountAction.findFirst({
        where: {
          userId: user.id,
          purpose: 'VERIFY_EMAIL',
          createdAt: { gte: new Date(Date.now() - 120000) },
        },
      });
      if (last) throw new ConflictException('Vui lòng chờ 2 phút trước khi gửi lại');
      await this.createAction(tx, user, 'VERIFY_EMAIL');
      return {
        message: 'Đã xếp hàng email xác thực. Liên kết có hiệu lực trong 24 giờ.',
      };
    });
  }
  async finish(
    purpose: 'RESET_PASSWORD' | 'VERIFY_EMAIL',
    token: string,
    password?: string,
    ip = 'internal',
  ) {
    if (ip !== 'internal' && !this.allowed(`finish:${ip}`, 20))
      throw new BadRequestException(
        'Quá nhiều yêu cầu xác nhận. Vui lòng thử lại sau 15 phút',
      );
    if (!/^[A-Za-z0-9_-]{43}$/.test(token))
      throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn');
    if (
      purpose === 'RESET_PASSWORD' &&
      (!password ||
        password.length < 10 ||
        Buffer.byteLength(password, 'utf8') > 72 ||
        !/\p{L}/u.test(password) ||
        !/\d/.test(password))
    )
      throw new BadRequestException(
        'Mật khẩu cần từ 10 ký tự, có chữ và số, tối đa 72 byte',
      );
    const candidate = await this.prisma.accountAction.findUnique({
      where: { tokenHash: hash(token) },
      select: { purpose: true, usedAt: true, expiresAt: true },
    });
    if (
      !candidate ||
      candidate.purpose !== purpose ||
      candidate.usedAt ||
      candidate.expiresAt <= new Date()
    )
      throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn');
    const passwordHash = password ? await bcrypt.hash(password, 12) : null;
    return writeBookingTransaction(this.prisma, async (tx) => {
      const action = await tx.accountAction.findUnique({
        where: { tokenHash: hash(token) },
      });
      if (!action || action.purpose !== purpose)
        throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn');
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${action.userId}::uuid FOR UPDATE`;
      const fresh = await tx.accountAction.findUniqueOrThrow({
        where: { id: action.id },
      });
      const user = await tx.user.findUnique({ where: { id: action.userId } });
      if (
        !user ||
        user.status !== UserStatus.ACTIVE ||
        user.tokenVersion !== fresh.tokenVersion ||
        fresh.usedAt ||
        fresh.expiresAt <= new Date()
      )
        throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn');
      await tx.accountAction.update({
        where: { id: fresh.id },
        data: { usedAt: new Date(), tokenCiphertext: null, deliveryState: 'CANCELLED' },
      });
      await tx.user.update({
        where: { id: user.id },
        data:
          purpose === 'VERIFY_EMAIL'
            ? { emailVerifiedAt: new Date() }
            : { passwordHash: passwordHash!, tokenVersion: { increment: 1 } },
      });
      if (purpose === 'RESET_PASSWORD')
        await tx.accountAction.updateMany({
          where: {
            userId: user.id,
            usedAt: null,
            purpose: { in: ['RESET_PASSWORD', 'VERIFY_EMAIL'] },
          },
          data: { usedAt: new Date(), tokenCiphertext: null, deliveryState: 'CANCELLED' },
        });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          action:
            purpose === 'VERIFY_EMAIL'
              ? 'ACCOUNT_EMAIL_VERIFIED'
              : 'ACCOUNT_PASSWORD_RESET',
          entityType: 'User',
          entityId: user.id,
          afterData: { sessionsRevoked: purpose === 'RESET_PASSWORD' },
        },
      });
      return {
        message:
          purpose === 'VERIFY_EMAIL'
            ? 'Đã xác thực email thành công'
            : 'Đã đặt lại mật khẩu và kết thúc các phiên cũ. Vui lòng đăng nhập lại.',
      };
    });
  }
  private appUrl() {
    const url = new URL(
      this.config.get<string>('PUBLIC_APP_URL', 'http://localhost:5173'),
    );
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      (url.protocol === 'http:' &&
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
      throw new Error('PUBLIC_APP_URL cần HTTPS, hoặc localhost cho demo');
    return url.origin;
  }
  private async poll() {
    if (
      this.running ||
      this.stopping ||
      Date.now() < this.nextPollAt
    ) return;
    this.running = true;
    try {
      const mode = this.config.get<string>('MAIL_MODE', 'preview');
      await this.prisma.accountAction.updateMany({
        where: { usedAt: null, expiresAt: { lte: new Date() } },
        data: {
          deliveryState: 'EXPIRED',
          usedAt: new Date(),
          tokenCiphertext: null,
          claimToken: null,
          lockedUntil: null,
        },
      });
      if (mode === 'off') return;
      await this.prisma.accountAction.updateMany({
        where: { deliveryState: 'SENDING', lockedUntil: { lt: new Date() } },
        data: { deliveryState: 'PENDING', claimToken: null, lockedUntil: null },
      });
      await this.prisma.accountAction.updateMany({
        where: { deliveryState: 'PENDING', attempts: { gte: 5 } },
        data: { deliveryState: 'FAILED', claimToken: null, lockedUntil: null },
      });
      const rows = await this.prisma.accountAction.findMany({
        where: {
          deliveryState: 'PENDING',
          purpose: { in: ['RESET_PASSWORD', 'VERIFY_EMAIL'] },
          usedAt: null,
          expiresAt: { gt: new Date() },
          attempts: { lt: 5 },
          availableAt: { lte: new Date() },
        },
        take: 5,
        orderBy: { createdAt: 'asc' },
      });
      for (const row of rows) {
        if (this.stopping) break;
        const claim = randomUUID();
        const claimed = await this.prisma.accountAction.updateMany({
          where: {
            id: row.id,
            deliveryState: 'PENDING',
            attempts: row.attempts,
            usedAt: null,
          },
          data: {
            deliveryState: 'SENDING',
            claimToken: claim,
            lockedUntil: new Date(Date.now() + 120000),
            attempts: { increment: 1 },
          },
        });
        if (!claimed.count) continue;
        try {
          const user = await this.prisma.user.findUnique({ where: { id: row.userId } });
          if (
            !user ||
            user.status !== UserStatus.ACTIVE ||
            user.tokenVersion !== row.tokenVersion
          )
            throw new Error('Tài khoản không còn hiệu lực');
          const fresh = await this.prisma.accountAction.findUniqueOrThrow({
            where: { id: row.id },
          });
          if (fresh.usedAt || !fresh.tokenCiphertext || fresh.expiresAt <= new Date())
            throw new Error('Liên kết đã hết hiệu lực');
          if (mode !== 'smtp' || !smtpRecipientAllowed(this.config.get<string>('MAIL_SMTP_ALLOWED_RECIPIENTS', ''), user.email)) {
            await this.prisma.accountAction.updateMany({
              where: { id: row.id, claimToken: claim, usedAt: null },
              data: { deliveryState: 'PREVIEW', claimToken: null, lockedUntil: null },
            });
            continue;
          }
          const path =
            row.purpose === 'RESET_PASSWORD' ? '/reset-password' : '/verify-email';
          const link = `${this.appUrl()}${path}#token=${this.unseal(fresh.tokenCiphertext)}`;
          const subject =
            row.purpose === 'RESET_PASSWORD'
              ? 'Đặt lại mật khẩu VOYNESTA'
              : 'Xác thực email VOYNESTA';
          const port = Number(this.config.get('SMTP_PORT', '587'));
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
          try {
            await transport.sendMail({
              from: this.config.getOrThrow<string>('SMTP_FROM'),
              to: user.email,
              subject,
              messageId: `<account-${row.id}@smart-hotel.local>`,
              text: `${subject}\n${link}\nBỏ qua nếu bạn không yêu cầu.`,
              html: `<div style="background:#f2f7f7;padding:24px 12px;font:15px/1.65 Arial,sans-serif;color:#183b48"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:auto;background:#fff;border:1px solid #dce9e9;border-radius:16px;overflow:hidden"><tr><td style="padding:22px 28px;background:#0a746e;color:#fff"><strong style="font-size:23px;letter-spacing:2px">VOYNESTA</strong><br><span style="font-size:13px;color:#e1f6f2">Your Journey, Your Stay.</span></td></tr><tr><td style="padding:28px"><p style="font-size:12px;font-weight:bold;letter-spacing:1px;color:#087e74;margin:0">BẢO MẬT TÀI KHOẢN</p><h2 style="font-size:24px;line-height:1.35;margin:10px 0 20px;color:#123747">${row.purpose === 'RESET_PASSWORD' ? 'Đặt lại mật khẩu' : 'Xác thực địa chỉ email'}</h2><p>Xin chào ${escape(user.fullName)}.</p><p>${row.purpose === 'RESET_PASSWORD' ? 'Bạn đã yêu cầu đặt lại mật khẩu. Nhấn nút bên dưới để tạo mật khẩu mới.' : 'Nhấn nút bên dưới để xác nhận địa chỉ email của tài khoản.'}</p><p style="margin:24px 0"><a href="${escape(link)}" style="display:inline-block;background:#087e74;color:#fff;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:8px">${row.purpose === 'RESET_PASSWORD' ? 'Đặt lại mật khẩu' : 'Xác nhận email'}</a></p><p style="background:#edf7f5;padding:12px 14px;border-radius:8px;font-size:13px">Liên kết có hiệu lực ${row.purpose === 'RESET_PASSWORD' ? '30 phút' : '24 giờ'} kể từ khi được tạo và chỉ sử dụng một lần.</p><p style="font-size:13px;color:#506773">Nếu không thực hiện yêu cầu này, bạn có thể bỏ qua email.</p></td></tr><tr><td style="border-top:1px solid #e3ecec;padding:16px 28px;font-size:12px;color:#506773">VOYNESTA · Email tự động về bảo mật tài khoản</td></tr></table></div>`,
            });
          } finally {
            transport.close();
          }
          await this.prisma.accountAction.updateMany({
            where: { id: row.id, claimToken: claim, usedAt: null },
            data: {
              deliveryState: 'SENT',
              sentAt: new Date(),
              claimToken: null,
              lockedUntil: null,
            },
          });
        } catch {
          await this.prisma.accountAction.updateMany({
            where: { id: row.id, claimToken: claim, usedAt: null },
            data: {
              deliveryState: row.attempts + 1 >= 5 ? 'FAILED' : 'PENDING',
              availableAt: new Date(Date.now() + 60000 * (row.attempts + 1)),
              claimToken: null,
              lockedUntil: null,
            },
          });
          this.logger.warn(
            'Không gửi được email tài khoản; hệ thống sẽ xử lý theo số lần thử còn lại',
          );
        }
      }
      this.pollFailures = 0;
      this.nextPollAt = 0;
    } catch {
      this.pollFailures = Math.min(
        this.pollFailures + 1,
        5,
      );
      const retryAfterMs = Math.min(
        60_000,
        5_000 * 2 ** (this.pollFailures - 1),
      );
      this.nextPollAt = Date.now() + retryAfterMs;
      this.logger.warn(
        `Hàng đợi email tài khoản chưa sẵn sàng; thử lại sau ${retryAfterMs / 1000}s.`,
      );
    } finally {
      this.running = false;
    }
  }
}