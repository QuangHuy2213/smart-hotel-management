import http from '../../api/http';

/* =========================================
   TYPES
   ========================================= */

export type AdminReviewStatus =
  | 'PUBLISHED'
  | 'HIDDEN';

export type ReviewSort =
  | 'newest'
  | 'oldest'
  | 'highest'
  | 'lowest';

export interface AdminReview {
  id: string;
  bookingId: string | null;
  hotelId: string;
  roomTypeId: string | null;

  rating: number;
  title: string;
  content: string;
  status: string;

  userName: string;
  hotelName: string;
  roomTypeName: string | null;

  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminReviewQuery {
  page: number;
  limit: number;

  hotelId?: string;
  status?: AdminReviewStatus;
  rating?: number;
  search?: string;
  sort?: ReviewSort;
}

export interface ReviewListResponse {
  data: AdminReview[];

  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

/* =========================================
   HELPERS
   ========================================= */

type ApiRecord =
  Record<string, unknown>;

function asRecord(
  value: unknown,
): ApiRecord | null {
  return value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value)
    ? value as ApiRecord
    : null;
}

function asString(
  value: unknown,
): string | null {
  if (typeof value === 'string') {
    return value;
  }

  return null;
}

function asNumber(
  value: unknown,
): number | null {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return null;
  }

  const number =
    Number(value);

  return Number.isFinite(number)
    ? number
    : null;
}

/* =========================================
   PARSE REVIEW
   ========================================= */

function parseReview(
  value: unknown,
): AdminReview {
  const record =
    asRecord(value);

  if (!record) {
    throw new Error(
      'Dữ liệu đánh giá không hợp lệ.',
    );
  }

  const id =
    asString(record.id);

  const hotelId =
    asString(record.hotelId);

  const rating =
    asNumber(record.rating);

  if (
    !id ||
    !hotelId ||
    rating === null
  ) {
    throw new Error(
      'Đánh giá thiếu ID, khách sạn hoặc số sao.',
    );
  }

  const user =
    asRecord(record.user);

  const hotel =
    asRecord(record.hotel);

  const roomType =
    asRecord(record.roomType);

  return {
    id,
    hotelId,

    bookingId:
      asString(record.bookingId),

    roomTypeId:
      asString(record.roomTypeId),

    rating,

    title:
      asString(record.title) ?? '',

    content:
      asString(record.content) ?? '',

    status:
      asString(record.status) ??
      'UNKNOWN',

    userName:
      asString(user?.fullName) ??
      'Khách hàng',

    hotelName:
      asString(hotel?.name) ??
      'Khách sạn',

    roomTypeName:
      asString(roomType?.name),

    createdAt:
      asString(record.createdAt),

    updatedAt:
      asString(record.updatedAt),
  };
}

/* =========================================
   PARSE LIST
   ========================================= */

function parseReviewList(
  payload: unknown,
): ReviewListResponse {
  const root =
    asRecord(payload);

  const nested =
    asRecord(root?.data);

  const items =
    Array.isArray(root?.data)
      ? root.data
      : Array.isArray(nested?.data)
        ? nested.data
        : null;

  const meta =
    asRecord(root?.meta) ??
    asRecord(nested?.meta);

  if (
    items === null ||
    meta === null
  ) {
    throw new Error(
      'API đánh giá trả về dữ liệu không đúng định dạng.',
    );
  }

  const page =
    asNumber(meta.page);

  const limit =
    asNumber(meta.limit);

  const total =
    asNumber(meta.total);

  const totalPages =
    asNumber(meta.totalPages);

  if (
    page === null ||
    limit === null ||
    total === null ||
    totalPages === null ||
    !Number.isInteger(page) ||
    !Number.isInteger(limit) ||
    !Number.isInteger(total) ||
    !Number.isInteger(totalPages) ||
    page < 1 ||
    limit < 1 ||
    total < 0 ||
    totalPages < 0
  ) {
    throw new Error(
      'Dữ liệu phân trang không hợp lệ.',
    );
  }

  return {
    data:
      items.map(parseReview),

    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

/* =========================================
   ADMIN: LIST
   ========================================= */

export async function getAdminReviews(
  query: AdminReviewQuery,
  signal?: AbortSignal,
): Promise<ReviewListResponse> {
  const response =
    await http.get<unknown>(
      '/reviews/admin',
      {
        params: {
          page: query.page,
          limit: query.limit,
          hotelId: query.hotelId,
          status: query.status,
          rating: query.rating,
          search: query.search,
          sort: query.sort ?? 'newest',
        },

        signal,
      },
    );

  return parseReviewList(
    response.data,
  );
}

/* =========================================
   ADMIN: HIDE
   ========================================= */

export async function hideAdminReview(
  reviewId: string,
): Promise<void> {
  await http.patch(
    `/reviews/${encodeURIComponent(
      reviewId,
    )}/hide`,
  );
}

/* =========================================
   ADMIN: PUBLISH
   ========================================= */

export async function publishAdminReview(
  reviewId: string,
): Promise<void> {
  await http.patch(
    `/reviews/${encodeURIComponent(
      reviewId,
    )}/publish`,
  );
}