
import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';

/**
 * VOYNESTA - Geoapify Nearby Places
 *
 * - Thay thế Overpass bằng Geoapify Places API.
 * - Hỗ trợ 7 danh mục địa điểm.
 * - Tìm kiếm theo tọa độ và bán kính.
 * - Cache kết quả trong 60 phút.
 * - Sử dụng cache cũ khi API gặp lỗi.
 * - Chống gửi request trùng lặp.
 * - Không hard-code dữ liệu địa điểm.
 */

const GEOAPIFY_URL =
  'https://api.geoapify.com/v2/places';

const REQUEST_TIMEOUT = 12000;

const CACHE_MS = 60 * 60 * 1000;

const STALE_MS = 24 * 60 * 60 * 1000;

const CACHE_LIMIT = 500;

const RESULT_LIMIT = 12;

console.log('[VOYNESTA] GEOAPIFY PLACES API ENABLED');

/* =====================================================
   CATEGORY CONFIGURATION
===================================================== */

const CATEGORY_TAGS: Record<string, string[]> = {
  CONVENIENCE: [
    'commercial.convenience',
    'commercial.kiosk',
  ],

  MARKET: [
    'commercial.supermarket',
    'commercial.marketplace',
    'commercial.shopping_mall',
    'commercial.department_store',
  ],

  FOOD: [
    'catering.restaurant',
    'catering.cafe',
    'catering.fast_food',
    'catering.food_court',
  ],

  FUN: [
    'leisure.park',
    'leisure.playground',
    'entertainment.cinema',
    'entertainment.activity_park',
    'entertainment.amusement_arcade',
    'entertainment.theme_park',
    'entertainment.water_park',
  ],

  SIGHTS: [
    'tourism.attraction',
    'tourism.sights',
    'entertainment.museum',
    'entertainment.culture.gallery',
    'entertainment.zoo',
  ],

  TRANSIT: [
    'public_transport',
  ],

  HEALTH: [
    'healthcare.pharmacy',
    'healthcare.hospital',
    'healthcare.clinic_or_praxis',
    'service.financial.atm',
  ],
};

/* =====================================================
   TYPES
===================================================== */

interface GeoapifyProperties {
  place_id?: string;

  name?: string;

  formatted?: string;

  address_line1?: string;

  address_line2?: string;

  lat?: number;

  lon?: number;

  categories?: string[];

  distance?: number;
}

interface GeoapifyFeature {
  type?: string;

  properties?: GeoapifyProperties;

  geometry?: {
    type?: string;
    coordinates?: number[];
  };
}

interface GeoapifyResponse {
  type?: string;

  features?: GeoapifyFeature[];
}

export interface Result {
  category: string;

  radius: number;

  source: string;

  generatedAt: string;

  data: {
    id: string;

    name: string;

    address: string;

    lat: number;

    lng: number;

    url: string;

    rating: null;

    ratingCount: null;

    openNow: null;

    attributions: {
      name: string;
      url: string;
    }[];

    distanceMeters: number;
  }[];
}

interface CacheEntry {
  time: number;

  result: Result;
}

/* =====================================================
   CACHE
===================================================== */

const cache = new Map<string, CacheEntry>();

const pending = new Map<string, Promise<Result>>();

let blockedUntil = 0;

/* =====================================================
   CALCULATE DISTANCE
===================================================== */

function distanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const rad = Math.PI / 180;

  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) *
      Math.cos(lat2 * rad) *
      Math.sin(((lng2 - lng1) * rad) / 2) ** 2;

  return (
    6371000 *
    2 *
    Math.asin(
      Math.sqrt(
        Math.min(1, Math.max(0, a)),
      ),
    )
  );
}

/* =====================================================
   REQUEST GEOAPIFY API
===================================================== */

async function requestGeoapify(
  lat: number,
  lng: number,
  category: string,
  radius: number,
): Promise<GeoapifyFeature[]> {
  const apiKey =
    process.env.GEOAPIFY_API_KEY?.trim();

  if (!apiKey) {
    throw new Error(
      'Thiếu GEOAPIFY_API_KEY trong file .env',
    );
  }

  if (Date.now() < blockedUntil) {
    throw new Error(
      'Geoapify đang giới hạn request',
    );
  }

  const categories =
    CATEGORY_TAGS[category].join(',');

  const params = new URLSearchParams({
    categories,

    // Geoapify sử dụng thứ tự:
    // longitude, latitude, radius.
    filter: `circle:${lng},${lat},${radius}`,

    // Ưu tiên địa điểm gần khách sạn nhất.
    bias: `proximity:${lng},${lat}`,

    // Chỉ lấy địa điểm có tên.
    conditions: 'named',

    // Tối đa 20 địa điểm mỗi request.
    limit: '20',

    lang: 'vi',

    apiKey,
  });

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT,
  );

  try {
    const response = await fetch(
      `${GEOAPIFY_URL}?${params.toString()}`,
      {
        method: 'GET',

        headers: {
          Accept: 'application/json',
        },

        signal: controller.signal,

        redirect: 'error',
      },
    );

    /* ---------- Handle API errors ---------- */

    if (!response.ok) {
      if (response.status === 429) {
        const retryAfter =
          response.headers.get('Retry-After');

        let delay = 60000;

        if (retryAfter) {
          const parsed =
            /^\d+$/.test(retryAfter)
              ? Number(retryAfter) * 1000
              : Date.parse(retryAfter) -
                Date.now();

          if (Number.isFinite(parsed)) {
            delay = Math.max(delay, parsed);
          }
        }

        blockedUntil = Date.now() + delay;

        throw new Error(
          'HTTP 429 - Vượt giới hạn Geoapify',
        );
      }

      if (
        response.status === 401 ||
        response.status === 403
      ) {
        throw new Error(
          `HTTP ${response.status} - Kiểm tra API Key và quyền truy cập`,
        );
      }

      if (response.status === 400) {
        throw new Error(
          `HTTP 400 - Tham số truy vấn không hợp lệ (${category})`,
        );
      }

      throw new Error(
        `HTTP ${response.status}`,
      );
    }

    /* ---------- Read response ---------- */

    const payload =
      (await response.json()) as GeoapifyResponse;

    if (!Array.isArray(payload.features)) {
      throw new Error(
        'Geoapify response không hợp lệ',
      );
    }

    return payload.features;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(
        `Timeout sau ${REQUEST_TIMEOUT / 1000} giây`,
      );
    }

    // Không ghi URL chứa API Key vào terminal.
    if (error instanceof TypeError) {
      throw new Error(
        'Không kết nối được Geoapify',
      );
    }

    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/* =====================================================
   FORMAT GEOAPIFY DATA
===================================================== */

function formatPlaces(
  features: GeoapifyFeature[],
  hotelLat: number,
  hotelLng: number,
  category: string,
  radius: number,
): Result {
  const data: Result['data'] = [];

  const seenIds = new Set<string>();

  for (const feature of features) {
    const properties = feature.properties;

    if (!properties) {
      continue;
    }

    /* ---------- Place name ---------- */

    const name =
      properties.name?.trim() ?? '';

    if (!name) {
      continue;
    }

    /* ---------- Coordinates ---------- */

    const coordinates =
      feature.geometry?.coordinates;

    const latitude =
      properties.lat ?? coordinates?.[1];

    const longitude =
      properties.lon ?? coordinates?.[0];

    if (
      typeof latitude !== 'number' ||
      typeof longitude !== 'number' ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      continue;
    }

    /* ---------- Place ID ---------- */

    const id = properties.place_id
      ? `geoapify-${properties.place_id}`
      : `geoapify-${latitude}-${longitude}-${name}`;

    if (seenIds.has(id)) {
      continue;
    }

    /* ---------- Distance ---------- */

    const distance = distanceMeters(
      hotelLat,
      hotelLng,
      latitude,
      longitude,
    );

    if (distance > radius) {
      continue;
    }

    /* ---------- Duplicate detection ---------- */

    // Loại bỏ những địa điểm trùng tên và
    // gần như cùng vị trí.
    // Ví dụ: Every day và everyday.

    const normalizedName = name
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, '');

    const duplicate = data.some((item) => {
      const existingName = item.name
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, '');

      if (existingName !== normalizedName) {
        return false;
      }

      const duplicateDistance =
        distanceMeters(
          item.lat,
          item.lng,
          latitude,
          longitude,
        );

      return duplicateDistance <= 15;
    });

    if (duplicate) {
      continue;
    }

    seenIds.add(id);

    /* ---------- Address ---------- */

    const address =
      properties.formatted?.trim() ||
      [
        properties.address_line1,
        properties.address_line2,
      ]
        .filter(Boolean)
        .join(', ') ||
      'Xem vị trí trên bản đồ';

    /* ---------- Format result ---------- */

    data.push({
      id,

      name,

      address,

      lat: latitude,

      lng: longitude,

      url:
        'https://www.google.com/maps/search/?api=1' +
        `&query=${latitude},${longitude}`,

      // Không tạo thông tin đánh giá giả.
      rating: null,

      ratingCount: null,

      openNow: null,

      attributions: [
        {
          name: 'Powered by Geoapify',

          url: 'https://www.geoapify.com/',
        },

        {
          name: '© OpenStreetMap contributors',

          url:
            'https://www.openstreetmap.org/copyright',
        },
      ],

      distanceMeters: Math.round(distance),
    });
  }

  /* ---------- Sort by nearest distance ---------- */

  data.sort(
    (a, b) =>
      a.distanceMeters - b.distanceMeters,
  );

  return {
    category,

    radius,

    source: 'Geoapify / OpenStreetMap',

    generatedAt: new Date().toISOString(),

    data: data.slice(0, RESULT_LIMIT),
  };
}

/* =====================================================
   LOAD NEARBY PLACES
===================================================== */

async function fetchNearby(
  lat: number,
  lng: number,
  category: string,
  radius: number,
  old?: CacheEntry,
): Promise<Result> {
  try {
    const features = await requestGeoapify(
      lat,
      lng,
      category,
      radius,
    );

    const result = formatPlaces(
      features,
      lat,
      lng,
      category,
      radius,
    );

    console.log(
      `[VOYNESTA/Geoapify] ${category}: ` +
        `${result.data.length} địa điểm ` +
        `trong bán kính ${radius}m`,
    );

    return result;
  } catch (error) {
    console.warn(
      `[VOYNESTA/Geoapify] ${category} lỗi:`,

      error instanceof Error
        ? error.message
        : 'Unknown error',
    );

    /* ---------- Stale cache fallback ---------- */

    if (
      old &&
      Date.now() - old.time < STALE_MS
    ) {
      console.log(
        `[VOYNESTA/Geoapify] Sử dụng cache cũ: ${category}`,
      );

      return old.result;
    }

    throw new ServiceUnavailableException(
      'Dịch vụ tìm kiếm địa điểm Geoapify tạm thời không phản hồi. Vui lòng thử lại sau.',
    );
  }
}

/* =====================================================
   MAIN FUNCTION
===================================================== */

// Giữ nguyên tên findOsmNearby để tương thích
// với discovery.service.ts hiện tại.

export function findOsmNearby(
  lat: number,
  lng: number,
  category: string,
  radius: number,
): Promise<Result> {
  /* ---------- Validate category ---------- */

  if (
    !Object.prototype.hasOwnProperty.call(
      CATEGORY_TAGS,
      category,
    )
  ) {
    throw new BadRequestException(
      'Nhóm địa điểm không hợp lệ',
    );
  }

  /* ---------- Validate coordinates ---------- */

  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    !Number.isInteger(radius) ||
    radius < 100 ||
    radius > 10000
  ) {
    throw new BadRequestException(
      'Tọa độ hoặc bán kính tìm kiếm không hợp lệ',
    );
  }

  /* ---------- Cache key ---------- */

  const key =
    `${lat}:${lng}:` +
    `${category}:${radius}`;

  const old = cache.get(key);

  /* ---------- Fresh cache ---------- */

  if (
    old &&
    Date.now() - old.time < CACHE_MS
  ) {
    // Cập nhật thứ tự sử dụng cache.
    cache.delete(key);

    cache.set(key, old);

    console.log(
      `[VOYNESTA/Geoapify] Cache HIT: ${category}`,
    );

    return Promise.resolve(old.result);
  }

  /* ---------- Prevent duplicate requests ---------- */

  const inFlight = pending.get(key);

  if (inFlight) {
    return inFlight;
  }

  /* ---------- Fetch new places ---------- */

  const job = fetchNearby(
    lat,
    lng,
    category,
    radius,
    old,
  )
    .then((result) => {
      // Không gia hạn tuổi cache khi
      // đang sử dụng dữ liệu cũ.

      if (result !== old?.result) {
        if (cache.has(key)) {
          cache.delete(key);
        }

        /* ---------- Limit cache size ---------- */

        while (cache.size >= CACHE_LIMIT) {
          const first =
            cache.keys().next().value;

          if (first === undefined) {
            break;
          }

          cache.delete(first);
        }

        cache.set(key, {
          time: Date.now(),

          result,
        });
      }

      return result;
    })
    .finally(() => {
      pending.delete(key);
    });

  pending.set(key, job);

  return job;
}
