export type NotificationType =
  | 'BOOKING'
  | 'PAYMENT'
  | 'ROOM'
  | 'REVIEW'
  | 'RECOMMENDATION'
  | 'SYSTEM';

export interface HotelNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResponse {
  data: HotelNotification[];

  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface UnreadCountResponse {
  unreadCount: number;
}

interface RequestOptions {
  token: string;
  apiBaseUrl: string;
}

interface ListOptions extends RequestOptions {
  page?: number;
  limit?: number;
  unreadOnly?: boolean;
}

function normalizeBaseUrl(
  url: string,
): string {
  return url.replace(/\/+$/, '');
}

async function request<T>(
  path: string,
  options: RequestOptions,
  method: 'GET' | 'PATCH' | 'DELETE' = 'GET',
): Promise<T> {
  const response = await fetch(
    `${normalizeBaseUrl(options.apiBaseUrl)}${path}`,
    {
      method,

      headers: {
        Authorization: `Bearer ${options.token}`,
        Accept: 'application/json',
      },
    },
  );

  const result: unknown = await response
    .json()
    .catch(() => null);

  if (!response.ok) {
    let message =
      `Yêu cầu thất bại (${response.status})`;

    if (
      result !== null &&
      typeof result === 'object' &&
      'message' in result
    ) {
      const serverMessage = result.message;

      if (
        typeof serverMessage === 'string'
      ) {
        message = serverMessage;
      } else if (
        Array.isArray(serverMessage)
      ) {
        message = serverMessage.join(', ');
      }
    }

    throw new Error(message);
  }

  return result as T;
}

// Lấy danh sách thông báo.
export function getNotifications(
  options: ListOptions,
): Promise<NotificationListResponse> {
  const params = new URLSearchParams({
    page: String(options.page ?? 1),
    limit: String(options.limit ?? 10),
  });

  if (options.unreadOnly === true) {
    params.set('unreadOnly', 'true');
  }

  return request<NotificationListResponse>(
    `/notifications?${params.toString()}`,
    options,
  );
}

// Đếm thông báo chưa đọc.
export function getUnreadCount(
  options: RequestOptions,
): Promise<UnreadCountResponse> {
  return request<UnreadCountResponse>(
    '/notifications/unread-count',
    options,
  );
}

// Đánh dấu một thông báo đã đọc.
export function markNotificationRead(
  id: string,
  options: RequestOptions,
): Promise<{
  message: string;
  notification: HotelNotification;
}> {
  return request(
    `/notifications/${encodeURIComponent(id)}/read`,
    options,
    'PATCH',
  );
}

// Đánh dấu tất cả thông báo đã đọc.
export function markAllNotificationsRead(
  options: RequestOptions,
): Promise<{
  message: string;
  updatedCount: number;
}> {
  return request(
    '/notifications/read-all',
    options,
    'PATCH',
  );
}

export function removeNotification(options: RequestOptions, id?: string): Promise<{message: string; deletedCount: number}> {
  return request(id ? `/notifications/${encodeURIComponent(id)}` : '/notifications/all', options, 'DELETE');
}
