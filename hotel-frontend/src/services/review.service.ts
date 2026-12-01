
const API_URL = (
  import.meta.env.VITE_API_URL ??
  'http://localhost:3000/api'
).replace(/\/+$/, '');

export type ReviewSort =
  | 'newest'
  | 'oldest'
  | 'highest'
  | 'lowest';

export type ReviewStatus =
  | 'PENDING'
  | 'PUBLISHED'
  | 'HIDDEN';

export interface HotelReview {
  id: string;
  bookingId: string;
  userId: string;
  hotelId: string;
  roomTypeId: string | null;
  rating: number;
  title: string | null;
  content: string;
  status: ReviewStatus;
  createdAt: string;
  updatedAt: string;
  replyContent?: string | null;
  repliedAt?: string | null;
  replyRevision?: number;

  user: {
    id: string;
    fullName: string | null;
    avatarUrl: string | null;
  };

  hotel: {
    id: string;
    name: string;
    slug: string;
  };

  roomType: {
    id: string;
    name: string;
    slug: string;
  } | null;
}

export interface ReviewsMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface HotelReviewsResponse {
  hotel: {
    id: string;
    name: string;
    slug: string;
    averageRating: string;
    reviewCount: number;
  };

  data: HotelReview[];
  meta: ReviewsMeta;
}

export interface MyReviewsResponse {
  data: HotelReview[];
  meta: ReviewsMeta;
}

export interface CreateReviewInput {
  bookingId: string;
  rating: number;
  title?: string;
  content: string;
}

export interface UpdateReviewInput {
  rating?: number;
  title?: string;
  content?: string;
}

export interface ReviewMutationResponse {
  message: string;
  review: HotelReview;
}

interface ListReviewOptions {
  page?: number;
  limit?: number;
  sort?: ReviewSort;
  rating?: number;
  signal?: AbortSignal;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  accessToken?: string;
  body?: unknown;
  signal?: AbortSignal;
}

function getErrorMessage(
  responseBody: unknown,
  status: number,
): string {
  if (
    responseBody !== null &&
    typeof responseBody === 'object' &&
    'message' in responseBody
  ) {
    const message = responseBody.message;

    if (typeof message === 'string') {
      return message;
    }

    if (Array.isArray(message)) {
      return message.join(', ');
    }
  }

  if (status === 401) {
    return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
  }

  if (status === 403) {
    return 'Bạn không có quyền thực hiện thao tác này.';
  }

  if (status === 404) {
    return 'Không tìm thấy đánh giá.';
  }

  return `Yêu cầu thất bại (${status}).`;
}

async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (options.accessToken) {
    headers.Authorization =
      `Bearer ${options.accessToken}`;
  }

  if (options.body !== undefined) {
    headers['Content-Type'] =
      'application/json';
  }

  const response = await fetch(
    `${API_URL}${path}`,
    {
      method: options.method ?? 'GET',
      headers,
      body:
        options.body === undefined
          ? undefined
          : JSON.stringify(options.body),
      signal: options.signal,
    },
  );

  const result: unknown =
    await response
      .json()
      .catch(() => null);

  if (!response.ok) {
    throw new Error(
      getErrorMessage(
        result,
        response.status,
      ),
    );
  }

  return result as T;
}

function buildListParams(
  options: ListReviewOptions,
  defaultLimit: number,
): URLSearchParams {
  const params =
    new URLSearchParams({
      page: String(options.page ?? 1),
      limit: String(
        options.limit ?? defaultLimit,
      ),
      sort:
        options.sort ?? 'newest',
    });

  if (
    options.rating !== undefined
  ) {
    params.set(
      'rating',
      String(options.rating),
    );
  }

  return params;
}

// Công khai: đánh giá của một khách sạn.
export function getHotelReviews(
  hotelId: string,
  options: ListReviewOptions = {},
): Promise<HotelReviewsResponse> {
  const params =
    buildListParams(options, 5);

  return request<HotelReviewsResponse>(
    `/reviews/hotel/${encodeURIComponent(hotelId)}?${params.toString()}`,
    {
      signal: options.signal,
    },
  );
}

// CUSTOMER: danh sách đánh giá của chính mình.
export function getMyReviews(
  accessToken: string,
  options: ListReviewOptions = {},
): Promise<MyReviewsResponse> {
  const params =
    buildListParams(options, 10);

  return request<MyReviewsResponse>(
    `/reviews/me?${params.toString()}`,
    {
      accessToken,
      signal: options.signal,
    },
  );
}

// CUSTOMER: tạo đánh giá.
export function createReview(
  input: CreateReviewInput,
  accessToken: string,
): Promise<ReviewMutationResponse> {
  return request<ReviewMutationResponse>(
    '/reviews',
    {
      method: 'POST',
      accessToken,
      body: input,
    },
  );
}

// CUSTOMER: cập nhật đánh giá thuộc tài khoản.
export function updateReview(
  reviewId: string,
  input: UpdateReviewInput,
  accessToken: string,
): Promise<ReviewMutationResponse> {
  return request<ReviewMutationResponse>(
    `/reviews/${encodeURIComponent(reviewId)}`,
    {
      method: 'PATCH',
      accessToken,
      body: input,
    },
  );
}

// CUSTOMER: xóa đánh giá thuộc tài khoản.
export function deleteReview(
  reviewId: string,
  accessToken: string,
): Promise<{
  message: string;
}> {
  return request<{
    message: string;
  }>(
    `/reviews/${encodeURIComponent(reviewId)}`,
    {
      method: 'DELETE',
      accessToken,
    },
  );
}
