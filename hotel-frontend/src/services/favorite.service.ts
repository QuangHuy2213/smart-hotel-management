
const API_URL = (
  import.meta.env.VITE_API_URL ??
  'http://localhost:3000/api'
).replace(/\/+$/, '');

interface FavoriteOptions {
  accessToken: string;
  signal?: AbortSignal;
}

export interface FavoriteHotel {
  hotelId: string;
  name: string;
  slug: string;
  addressLine: string | null;
  provinceName: string | null;
  districtName: string | null;
  thumbnail: {
    url: string;
    altText: string | null;
  } | null;
  starRating: number | null;
  averageRating: number | null;
  reviewCount: number | null;
  startingPrice: string | null;
  createdAt: string | null;
}

export interface FavoriteListResponse {
  data: FavoriteHotel[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface FavoriteListOptions
  extends FavoriteOptions {
  page?: number;
  limit?: number;
}

function asRecord(
  value: unknown,
): Record<string, unknown> | null {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as Record<string, unknown>;
}

function asString(
  value: unknown,
): string | null {
  return typeof value === 'string'
    ? value
    : null;
}

function asNumber(
  value: unknown,
): number | null {
  if (
    typeof value !== 'number' &&
    typeof value !== 'string'
  ) {
    return null;
  }

  if (
    typeof value === 'string' &&
    !value.trim()
  ) {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

function getErrorMessage(
  responseBody: unknown,
  status: number,
): string {
  const body = asRecord(responseBody);

  const message = body?.message;

  if (typeof message === 'string') {
    return message;
  }

  if (Array.isArray(message)) {
    return message.join(', ');
  }

  if (status === 401) {
    return 'Phiên đăng nhập đã hết hạn.';
  }

  if (status === 403) {
    return 'Bạn không có quyền truy cập chức năng này.';
  }

  return `Yêu cầu thất bại (${status}).`;
}

async function request(
  path: string,
  method: 'GET' | 'POST' | 'DELETE',
  options: FavoriteOptions,
): Promise<unknown> {
  const response = await fetch(
    `${API_URL}${path}`,
    {
      method,
      signal: options.signal,
      headers: {
        Authorization:
          `Bearer ${options.accessToken}`,
        Accept: 'application/json',
      },
    },
  );

  const body: unknown = await response
    .json()
    .catch(() => null);

  if (!response.ok) {
    throw new Error(
      getErrorMessage(
        body,
        response.status,
      ),
    );
  }

  return body;
}

function parseFavoriteStatus(
  value: unknown,
): boolean {
  let current: unknown = value;

  for (
    let depth = 0;
    depth < 3;
    depth++
  ) {
    if (typeof current === 'boolean') {
      return current;
    }

    const record = asRecord(current);

    if (!record) {
      break;
    }

    for (
      const key of [
        'isFavorite',
        'isFavorited',
        'favorited',
      ]
    ) {
      if (
        typeof record[key] === 'boolean'
      ) {
        return record[key] as boolean;
      }
    }

    if ('data' in record) {
      current = record.data;
      continue;
    }

    break;
  }

  throw new Error(
    'Response kiểm tra yêu thích không đúng định dạng.',
  );
}

function parseThumbnail(
  hotel: Record<string, unknown>,
): FavoriteHotel['thumbnail'] {
  let thumbnail =
    asRecord(hotel.thumbnail);

  if (!thumbnail) {
    const images = hotel.images;

    if (
      Array.isArray(images) &&
      images.length > 0
    ) {
      thumbnail =
        asRecord(images[0]);
    }
  }

  const url =
    asString(thumbnail?.url) ??
    asString(hotel.thumbnailUrl);

  if (!url) {
    return null;
  }

  return {
    url,
    altText:
      asString(thumbnail?.altText),
  };
}

function parseFavoriteHotel(
  value: unknown,
): FavoriteHotel {
  const item = asRecord(value);

  if (!item) {
    throw new Error(
      'Dữ liệu khách sạn yêu thích không hợp lệ.',
    );
  }

  const hotel =
    asRecord(item.hotel) ??
    asRecord(item.hotelInfo) ??
    item;

  const hotelId =
    asString(item.hotelId) ??
    asString(hotel.id);

  const name =
    asString(hotel.name);

  const slug =
    asString(hotel.slug);

  if (
    !hotelId ||
    !name ||
    !slug
  ) {
    throw new Error(
      'Dữ liệu Favorites thiếu hotelId, tên hoặc slug. Cần đối chiếu response backend.',
    );
  }

  const province =
    asRecord(hotel.province);

  const district =
    asRecord(hotel.district);

  const price =
    hotel.startingPrice ??
    hotel.minPrice ??
    null;

  return {
    hotelId,
    name,
    slug,

    addressLine:
      asString(hotel.addressLine),

    provinceName:
      asString(province?.name) ??
      asString(hotel.provinceName),

    districtName:
      asString(district?.name) ??
      asString(hotel.districtName),

    thumbnail:
      parseThumbnail(hotel),

    starRating:
      asNumber(hotel.starRating),

    averageRating:
      asNumber(hotel.averageRating),

    reviewCount:
      asNumber(hotel.reviewCount),

    startingPrice:
      price === null
        ? null
        : String(price),

    createdAt:
      asString(item.createdAt) ??
      asString(item.favoritedAt),
  };
}

function parseFavoriteList(
  response: unknown,
): FavoriteListResponse {
  const root =
    asRecord(response);

  if (!root) {
    throw new Error(
      'Response danh sách yêu thích không hợp lệ.',
    );
  }

  const nestedData =
    asRecord(root.data);

  const rawItems =
    Array.isArray(root.data)
      ? root.data
      : Array.isArray(root.favorites)
        ? root.favorites
        : Array.isArray(nestedData?.data)
          ? nestedData.data
          : Array.isArray(nestedData?.favorites)
            ? nestedData.favorites
            : null;

  if (!rawItems) {
    throw new Error(
      'Không tìm thấy mảng danh sách Favorites trong response.',
    );
  }

  const rawMeta =
    asRecord(root.meta) ??
    asRecord(root.pagination) ??
    asRecord(nestedData?.meta) ??
    asRecord(nestedData?.pagination);

  if (!rawMeta) {
    throw new Error(
      'Response Favorites thiếu metadata phân trang.',
    );
  }

  const page =
    asNumber(rawMeta.page);

  const limit =
    asNumber(rawMeta.limit);

  const total =
    asNumber(rawMeta.total);

  const totalPages =
    asNumber(rawMeta.totalPages);

  if (
    page === null ||
    limit === null ||
    total === null
  ) {
    throw new Error(
      'Metadata phân trang Favorites không hợp lệ.',
    );
  }

  return {
    data:
      rawItems.map(
        parseFavoriteHotel,
      ),

    meta: {
      page,
      limit,
      total,
      totalPages:
        totalPages ??
        Math.ceil(total / limit),
    },
  };
}

export async function checkFavorite(
  hotelId: string,
  options: FavoriteOptions,
): Promise<boolean> {
  const response = await request(
    `/favorites/${encodeURIComponent(hotelId)}/check`,
    'GET',
    options,
  );

  return parseFavoriteStatus(
    response,
  );
}

export async function addFavorite(
  hotelId: string,
  options: FavoriteOptions,
): Promise<void> {
  await request(
    `/favorites/${encodeURIComponent(hotelId)}`,
    'POST',
    options,
  );
}

export async function removeFavorite(
  hotelId: string,
  options: FavoriteOptions,
): Promise<void> {
  await request(
    `/favorites/${encodeURIComponent(hotelId)}`,
    'DELETE',
    options,
  );
}

export async function getMyFavorites(
  options: FavoriteListOptions,
): Promise<FavoriteListResponse> {
  const params =
    new URLSearchParams({
      page: String(
        options.page ?? 1,
      ),
      limit: String(
        options.limit ?? 9,
      ),
    });

  const response = await request(
    `/favorites/me?${params.toString()}`,
    'GET',
    options,
  );

  return parseFavoriteList(
    response,
  );
}
