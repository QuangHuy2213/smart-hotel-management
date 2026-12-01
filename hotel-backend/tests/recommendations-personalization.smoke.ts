/**
 * Smoke test không kết nối DB: kiểm tra cá nhân hóa từ SEARCH và opt-out.
 * Chạy: node --import tsx test/recommendations-personalization.smoke.ts
 */
import assert from 'node:assert/strict';
import { RecommendationsService } from '../src/business/recommendations.service.js';
import { InteractionsService } from '../src/interactions/interactions.service.js';
import { UserRole, UserStatus } from '../src/generated/prisma/client.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';

const hotels = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Khách sạn khác tỉnh',
    slug: 'hotel-a',
    starRating: 4,
    averageRating: 4.5,
    reviewCount: 5,
    addressLine: 'Địa chỉ A',
    provinceCode: '01',
    province: { name: 'Hà Nội' },
    images: [],
    amenities: [],
    roomTypes: [{ id: '11111111-1111-4111-8111-111111111111', basePrice: 800000 }],
  },
  {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    name: 'Khách sạn theo sở thích',
    slug: 'hotel-b',
    starRating: 4,
    averageRating: 4.5,
    reviewCount: 5,
    addressLine: 'Địa chỉ B',
    provinceCode: '79',
    province: { name: 'TP. Hồ Chí Minh' },
    images: [],
    amenities: [],
    roomTypes: [{ id: '22222222-2222-4222-8222-222222222222', basePrice: 800000 }],
  },
];

const account = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  role: UserRole.CUSTOMER,
  status: UserStatus.ACTIVE,
  recommendationsEnabled: true,
};

let savedRank: unknown[] = [];
const prisma = {
  user: { findUnique: async () => account },
  hotel: {
    findMany: async (args: { select: { slug?: unknown } }) =>
      args.select.slug ? hotels : [],
  },
  favorite: { findMany: async () => [] },
  booking: { findMany: async () => [] },
  userInteraction: {
    findMany: async () => [
      {
        hotelId: null,
        type: 'SEARCH',
        metadata: {
          provinceCode: '79',
          minPrice: 600000,
          maxPrice: 1000000,
        },
      },
    ],
    create: async () => {
      throw new Error('Opt-out không được ghi dữ liệu');
    },
  },
  recommendation: {
    findFirst: async () => null,
    deleteMany: async () => ({ count: 0 }),
    createMany: async ({ data }: { data: unknown[] }) => {
      savedRank = data;
      return { count: data.length };
    },
  },
  $queryRaw: async () => [],
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
};

async function main() {
  const recommendations = new RecommendationsService(
    prisma as unknown as PrismaService,
  );
  const actor = {
    id: account.id,
    email: 'user@example.com',
    fullName: 'Khách thử nghiệm',
    role: UserRole.CUSTOMER,
  };

  const personalized = await recommendations.list(actor, { limit: 2 });
  assert.equal(personalized.personalized, true);
  assert.equal(personalized.data[0]?.provinceCode, '79');
  assert.ok(personalized.data[0]?.reasons.some((r) => r.includes('nơi bạn từng quan tâm')));
  assert.equal(savedRank.length, 2);

  const generic = await recommendations.list(null, { limit: 2 });
  assert.equal(generic.personalized, false);
  assert.equal(generic.data[0]?.provinceCode, '01');

  account.recommendationsEnabled = false;
  const interactions = new InteractionsService(prisma as unknown as PrismaService);
  const optOut = await interactions.create(account.id, {
    type: 'SEARCH' as never,
    sessionId: 'a-test-session-id',
    metadata: { provinceCode: '79' },
  });
  assert.equal(optOut.recorded, false);

  const disabled = await recommendations.list(actor, { limit: 2 });
  assert.equal(disabled.personalized, false);
  assert.equal(disabled.data[0]?.provinceCode, '01');

  console.log('PASS: SEARCH xếp hạng theo sở thích; fallback phổ biến; opt-out không ghi hành vi.');
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});