import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/interfaces/auth-user.interface.js';
import {
  bookableHotelWhere,
  writeBookingTransaction,
} from '../hotel-access/hotel-booking-policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertBusinessActor } from './business-access.js';
import { loadRankingModel, eventProfile, buildMlProfile, similarity } from './ml-ranking.js';
import { buildContentProfile, contentScore, hybridScore } from './ml-v3-score.js';
const VERSION = 'explainable-rules-v2';
@Injectable()
export class RecommendationsService {
  constructor(private readonly prisma: PrismaService) {}
  async preferences(actor: AuthenticatedUser, enabled?: boolean) {
    return writeBookingTransaction(this.prisma, async (tx) => {
      const user = await assertBusinessActor(tx, actor, [UserRole.CUSTOMER]);
      if (enabled === undefined) return { enabled: user.recommendationsEnabled };
      await tx.user.update({
        where: { id: user.id },
        data: { recommendationsEnabled: enabled },
      });
      if (!enabled) await tx.recommendation.deleteMany({ where: { userId: user.id } });
      return {
        message: enabled
          ? 'Đã bật gợi ý cá nhân hóa'
          : 'Đã tắt cá nhân hóa; chỉ hiển thị gợi ý phổ biến',
        enabled,
      };
    });
  }
  async list(
    actor: AuthenticatedUser | null,
    query: { limit: number; provinceCode?: string; minPrice?: number; maxPrice?: number },
    readOnly = false,
  ) {
    if (
      query.minPrice !== undefined &&
      query.maxPrice !== undefined &&
      query.minPrice > query.maxPrice
    )
      throw new BadRequestException('Giá tối đa phải lớn hơn hoặc bằng giá tối thiểu');
    const current =
      actor?.role === UserRole.CUSTOMER
        ? await this.prisma.user.findUnique({
            where: { id: actor.id },
            select: { id: true, role: true, status: true, recommendationsEnabled: true },
          })
        : null;
    const personalized =
      !!current &&
      current.role === UserRole.CUSTOMER &&
      current.status === UserStatus.ACTIVE &&
      current.recommendationsEnabled;
    const roomWhere = {
      isActive: true,
      ...(query.minPrice !== undefined || query.maxPrice !== undefined
        ? { basePrice: { gte: query.minPrice, lte: query.maxPrice } }
        : {}),
      rooms: {
        some: { isActive: true, status: { notIn: ['MAINTENANCE', 'OUT_OF_SERVICE'] } },
      },
    } satisfies Prisma.RoomTypeWhereInput;
    const candidates = await this.prisma.hotel.findMany({
      where: {
        ...bookableHotelWhere(),
        ...(query.provinceCode ? { provinceCode: query.provinceCode } : {}),
        roomTypes: { some: roomWhere },
      },
      orderBy: [{ reviewCount: 'desc' }, { averageRating: 'desc' }, { id: 'asc' }],
      take: 300,
      select: {
        id: true,
        name: true,
        slug: true,
        starRating: true,
        averageRating: true,
        reviewCount: true,
        addressLine: true,
        provinceCode: true,
        province: { select: { name: true } },
        images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true } },
        amenities: { select: { amenityId: true, amenity: { select: { name: true } } } },
        roomTypes: {
          where: roomWhere,
          orderBy: [{ basePrice: 'asc' }, { id: 'asc' }],
          take: 1,
          select: { id: true, basePrice: true },
        },
      },
    });
    const preferenceWeights = new Map<string, number>(),
      favorites = new Set<string>();
    let usedSignals = 0,
      budget: number | null = null;
    const searchPlaces = new Map<string, number>();
    const searchPrices: number[] = [];
    if (personalized) {
      const [saved, bookings, interactions] = await Promise.all([
        this.prisma.favorite.findMany({
          where: { userId: current!.id },
          select: { hotelId: true },
          take: 200,
        }),
        this.prisma.booking.findMany({
          where: {
            userId: current!.id,
            status: { in: ['CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] },
          },
          orderBy: { createdAt: 'desc' },
          take: 100,
          select: {
            hotelId: true,
            totalAmount: true,
            details: {
              select: { nights: true, pricingUnit: true },
            },
            status: true,
          },
        }),
        this.prisma.userInteraction.findMany({
          where: {
            userId: current!.id,
            occurredAt: { gte: new Date(Date.now() - 90 * 86400000) },
            type: { in: ['VIEW', 'CLICK', 'SEARCH'] },
          },
          orderBy: { occurredAt: 'desc' },
          take: 600,
          select: { hotelId: true, type: true, metadata: true },
        }),
      ]);
      const add = (id: string, weight: number) =>
        preferenceWeights.set(id, (preferenceWeights.get(id) ?? 0) + weight);
      for (const item of saved) {
        favorites.add(item.hotelId);
        add(item.hotelId, 5);
      }
      const prices: number[] = [];
      for (const item of bookings) {
        add(item.hotelId, item.status === 'CHECKED_OUT' ? 9 : 6);
        const roomNights = item.details.reduce(
          (sum, detail) => sum + detail.nights, 0,
        );
        if (roomNights > 0 && item.details.every(
          (detail) => detail.pricingUnit === 'NIGHT',
        )) {
          prices.push(Number(item.totalAmount) / roomNights);
        }
      }
      // SEARCH đã được validate nguồn từ DTO tương tác.
      // Chỉ lấy thuộc tính có ích, không sử dụng từ khóa tự do.
      const viewWeight = new Map<string, number>();
      for (const item of interactions) {
        if (item.type === 'SEARCH') {
          const meta = item.metadata;
          if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
            const provinceCode = meta.provinceCode;
            if (
              typeof provinceCode === 'string' &&
              /^[a-zA-Z0-9_-]{1,20}$/.test(provinceCode)
            ) {
              searchPlaces.set(
                provinceCode,
                Math.min(20, (searchPlaces.get(provinceCode) ?? 0) + 3),
              );
            }
            const min = meta.minPrice;
            const max = meta.maxPrice;
            if (
              typeof min === 'number' &&
              typeof max === 'number' &&
              Number.isFinite(min) &&
              Number.isFinite(max) &&
              min >= 0 && max >= min && max <= 1_000_000_000
            ) {
              searchPrices.push((min + max) / 2);
            }
          }
        }
        if (item.hotelId)
          viewWeight.set(
            item.hotelId,
            Math.min(
              3,
              (viewWeight.get(item.hotelId) ?? 0) + (item.type === 'VIEW' ? 0.25 : 0.4),
            ),
          );
      }
      for (const [id, weight] of viewWeight) add(id, weight);
      // Lịch sử đặt phòng được ưu tiên. Nếu khách mới chưa đặt lần nào,
      // dùng khoảng giá khách đã chủ động tìm kiếm làm ngân sách ước tính.
      const budgetSamples = prices.length ? prices : searchPrices;
      budgetSamples.sort((a, b) => a - b);
      budget = budgetSamples.length
        ? budgetSamples[Math.floor(budgetSamples.length / 2)]
        : null;
      usedSignals = saved.length + bookings.length + interactions.length;
    }
    const history = preferenceWeights.size
      ? await this.prisma.hotel.findMany({
          where: { id: { in: [...preferenceWeights.keys()] } },
          select: {
            id: true,
            provinceCode: true,
            amenities: { select: { amenityId: true } },
          },
        })
      : [];
    const places = new Map<string, number>(),
      amenities = new Map<string, number>();
    for (const item of history) {
      const weight = preferenceWeights.get(item.id) ?? 0;
      places.set(item.provinceCode, (places.get(item.provinceCode) ?? 0) + weight);
      for (const amenity of item.amenities)
        amenities.set(
          amenity.amenityId,
          (amenities.get(amenity.amenityId) ?? 0) + weight,
        );
    }
    for (const [code, weight] of searchPlaces) {
      places.set(code, (places.get(code) ?? 0) + weight);
    }
    const maxPlace = Math.max(1, ...places.values()),
      maxAmenity = Math.max(1, ...amenities.values());
    // Model only participates for opted-in customers. Never changes booking eligibility.
    const model = personalized ? loadRankingModel() : null;
    let mlProfile: number[] | null = null;
    let contentProfile: ReturnType<typeof buildContentProfile> = [];
    if (model && current) {
      const events = await this.prisma.userInteraction.findMany({
        where: { userId: current.id, hotelId: { not: null },
          occurredAt: { gte: new Date(Date.now() - 180 * 86400000) },
          type: { in: ['VIEW', 'CLICK', 'FAVORITE', 'UNFAVORITE', 'BOOKING', 'REVIEW'] } },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 10000,
        select: { hotelId: true, type: true },
      });
      const weights = eventProfile(events.reverse());
      mlProfile = buildMlProfile(model, weights);
      if (model.v3) contentProfile = buildContentProfile(model.v3, weights);
    }
    const v3Used = Boolean(model?.v3 && contentProfile.length && candidates.some(h => model.v3!.catalog[h.id]));
    const mlUsed = Boolean(model && mlProfile && (!model.v3 || (v3Used && model.v3.alpha > 0)) && candidates.some(h => (!model.v3 || model.v3.catalog[h.id]) && similarity(model, mlProfile!, h.id) !== null));
    const version = mlUsed || v3Used ? model!.version : VERSION;
    const ranked = candidates
      .flatMap((hotel) => {
        const type = hotel.roomTypes[0];
        if (!type) return [];
        const price = Number(type.basePrice),
          rating = Number(hotel.averageRating);
        const quality = hotel.reviewCount ? (rating / 5) * 30 : 10;
        const popularity = Math.min(10, Math.log1p(hotel.reviewCount) * 2);
        const place = personalized
          ? ((places.get(hotel.provinceCode) ?? 0) / maxPlace) * 25
          : 0;
        const matching = hotel.amenities.filter((a) => amenities.has(a.amenityId));
        const amenityScore = personalized
          ? Math.min(
              15,
              matching.reduce(
                (a, x) => a + ((amenities.get(x.amenityId) ?? 0) / maxAmenity) * 5,
                0,
              ),
            )
          : 0;
        const budgetScore =
          personalized && budget
            ? Math.max(
                0,
                20 * (1 - Math.abs(Math.log(Math.max(1, price) / Math.max(1, budget)))),
              )
            : 0;
        const learned = model && mlProfile ? similarity(model, mlProfile, hotel.id) : null;
        const baseScore = quality + popularity + place + amenityScore + budgetScore;
        // Centered adjustment avoids giving unseen hotels a blanket penalty.
        const content = model?.v3 && v3Used ? contentScore(model.v3, contentProfile, hotel.id) : null;
        const finalScore = content !== null && model?.v3
          ? 100 * hybridScore(content, learned, model.v3.alpha)
          : Math.max(0, Math.min(100, baseScore + (model?.v3 || learned === null ? 0 : 20 * learned)));
        const reasons: string[] = [];
        if (learned !== null && learned > 0.35 && (!model?.v3 || (content !== null && model.v3.alpha > 0))) reasons.push('Có đặc trưng hành vi tương đồng với khách sạn bạn đã quan tâm');
        if (content !== null && content >= .4) reasons.push('Tương đồng về địa điểm, mức giá hoặc tiện nghi với lịch sử quan tâm');
        if (content === null && place > 5) reasons.push(`Ở ${hotel.province.name}, nơi bạn từng quan tâm`);
        if (content === null && budgetScore >= 12) reasons.push('Gần mức giá bạn thường lựa chọn');
        if (content === null && matching.length)
          reasons.push(
            `Có ${matching
              .slice(0, 2)
              .map((a) => a.amenity.name)
              .join(', ')}`,
          );
        if (hotel.reviewCount > 0 && rating >= 4)
          reasons.push(`Được khách lưu trú đánh giá ${rating.toFixed(1)}/5`);
        if (favorites.has(hotel.id)) reasons.push('Có trong danh sách yêu thích của bạn');
        if (!reasons.length)
          reasons.push(
            hotel.reviewCount
              ? 'Được khách lưu trú quan tâm'
              : 'Một lựa chọn đang nhận đặt phòng',
          );
        return [
          {
            id: hotel.id,
            name: hotel.name,
            slug: hotel.slug,
            starRating: hotel.starRating,
            averageRating: hotel.averageRating.toString(),
            reviewCount: hotel.reviewCount,
            addressLine: hotel.addressLine,
            provinceName: hotel.province.name,
            provinceCode: hotel.provinceCode,
            thumbnailUrl: hotel.images[0]?.url ?? null,
            startingPrice: type.basePrice.toFixed(2),
            roomTypeId: type.id,
            score: Number(
              finalScore.toFixed(2),
            ),
            reasons: reasons.slice(0, 3),
            ...(readOnly ? { breakdown: { base: baseScore, content: content === null ? null : content * 100, svdCosine: learned, alpha: content !== null && model?.v3 ? model.v3.alpha : null, final: finalScore, mode: content !== null ? "v3" : model && !model.v3 && learned !== null ? "v1" : "rules" } } : {}),
          },
        ];
      })
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    const chosen: typeof ranked = [],
      deferred: typeof ranked = [];
    const provinces = new Map<string, number>();
    for (const row of ranked) {
      const n = provinces.get(row.provinceCode) ?? 0;
      if (n >= 3 && !query.provinceCode) deferred.push(row);
      else {
        chosen.push(row);
        provinces.set(row.provinceCode, n + 1);
      }
    }
    const data = [...chosen, ...deferred].slice(0, query.limit);
    if (!readOnly && personalized && data.length) {
      await writeBookingTransaction(this.prisma, async (tx) => {
        const user = await assertBusinessActor(tx, actor!, [UserRole.CUSTOMER]);
        await tx.$queryRaw`SELECT id FROM users WHERE id=${user.id}::uuid FOR UPDATE`;
        if (!user.recommendationsEnabled) return;
        const last = await tx.recommendation.findFirst({
          where: { userId: user.id, modelVersion: version },
          orderBy: { generatedAt: 'desc' },
        });
        if (last && Date.now() - last.generatedAt.getTime() < 600000) return;
        await tx.recommendation.deleteMany({
          // Xóa cả kết quả từ thuật toán cũ để không tích lũy dữ liệu trùng.
          where: {
            userId: user.id,
            OR: [{ modelVersion: { in: ['explainable-rules-v1', VERSION] } }, { modelVersion: { startsWith: 'hybrid-svd-v1-' } }, { modelVersion: { startsWith: 'hybrid-svd-v3-' } }],
          },
        });
        await tx.recommendation.createMany({
          data: data.map((row, index) => ({
            userId: user.id,
            roomTypeId: row.roomTypeId,
            method: mlUsed ? 'HYBRID' : 'CONTENT_BASED',
            score: row.score,
            rank: index + 1,
            reasons: row.reasons,
            modelVersion: version,
            expiresAt: new Date(Date.now() + 86400000),
          })),
        });
      });
    }
    return {
      data,
      personalized: personalized && (usedSignals > 0 || mlUsed || v3Used),
      enabled: current?.recommendationsEnabled ?? false,
      modelVersion: version,
      method: v3Used ? (mlUsed ? 'Hybrid V3: SVD + Content-based' : 'Content-based V3 (chưa có điểm SVD phù hợp hoặc alpha = 0)') : mlUsed ? 'Hybrid: Matrix Factorization (SVD) + chấm điểm theo nội dung' : 'Chấm điểm có giải thích (dự phòng, chưa sử dụng mô hình ML)',
      candidateCount: candidates.length,
      signalCount: usedSignals,
      note: 'Giá cơ bản tham khảo cho một đêm. Chọn ngày lưu trú để kiểm tra giá và phòng thực tế.',
    };
  }
}