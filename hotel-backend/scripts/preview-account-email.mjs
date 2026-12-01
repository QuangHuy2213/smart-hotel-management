import 'dotenv/config';
import { createHash, createDecipheriv } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../dist/generated/prisma/client.js';
const options = new Map();
for (let i = 2; i < process.argv.length; i += 2)
  options.set(process.argv[i], process.argv[i + 1]);
const email = options.get('--email')?.trim().toLowerCase();
const purpose = options.get('--purpose') ?? 'VERIFY_EMAIL';
if (!email || !['RESET_PASSWORD', 'VERIFY_EMAIL', 'TEAM_INVITE'].includes(purpose))
  throw new Error(
    'Dùng: node scripts/preview-account-email.mjs --email EMAIL --purpose VERIFY_EMAIL|RESET_PASSWORD|TEAM_INVITE',
  );
if ((process.env.MAIL_MODE ?? 'preview') !== 'preview')
  throw new Error('Lệnh chỉ dùng trong MAIL_MODE=preview');
if (!process.env.DATABASE_URL || !process.env.JWT_ACCESS_SECRET)
  throw new Error('Thiếu cấu hình database/JWT của backend');
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
try {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, tokenVersion: true },
  });
  if (!user) throw new Error('Không tìm thấy tài khoản');
  const action = await prisma.accountAction.findFirst({
    where: {
      userId: user.id,
      purpose,
      usedAt: null,
      expiresAt: { gt: new Date() },
      tokenVersion: user.tokenVersion,
    },
    orderBy: { createdAt: 'desc' },
  });
  if (!action?.tokenCiphertext)
    throw new Error('Chưa có liên kết đang hiệu lực. Gửi yêu cầu trên giao diện trước.');
  const app = new URL(process.env.PUBLIC_APP_URL ?? 'http://localhost:5173');
  if (!['http:', 'https:'].includes(app.protocol) || app.username || app.password)
    throw new Error('PUBLIC_APP_URL không hợp lệ');
  const key = createHash('sha256')
    .update(process.env.JWT_ACCESS_SECRET)
    .update('smart-hotel-account-actions-v1')
    .digest();
  const [iv, tag, encrypted] = action.tokenCiphertext
    .split('.')
    .map((value) => Buffer.from(value, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const token = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
    'utf8',
  );
  const path = purpose === 'RESET_PASSWORD' ? '/reset-password' : '/verify-email';
  console.log('Liên kết demo chỉ dành cho người quản trị database cục bộ:');
  console.log(
    purpose === 'TEAM_INVITE'
      ? `${app.origin}/team-invitations`
      : `${app.origin}${path}#token=${token}`,
  );
  console.log('Hết hạn:', action.expiresAt.toISOString());
} finally {
  await prisma.$disconnect();
}