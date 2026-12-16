import http from '../../api/http';

export interface AdminNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationQuery {
  page: number;
  limit: number;
  unreadOnly: boolean;
}

export interface NotificationListResponse {
  data: AdminNotification[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

type ApiRecord = Record<string, unknown>;

function asRecord(
  value: unknown,
): ApiRecord | null {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as ApiRecord;
}

function asString(
  value: unknown,
): string | null {
  return typeof value === 'string'
    ? value
    : null;
}

function asInteger(
  value: unknown,
): number | null {
  const number = Number(value);

  return Number.isInteger(number)
    ? number
    : null;
}

function parseNotification(
  value: unknown,
): AdminNotification {
  const record = asRecord(value);

  if (!record) {
    throw new Error(
      'Thông báo không đúng định dạng.',
    );
  }

  const id = asString(record.id);
  const title = asString(record.title);
  const body = asString(record.body);
  const createdAt = asString(record.createdAt);

  if (
    !id ||
    title === null ||
    body === null ||
    !createdAt
  ) {
    throw new Error(
      'Thông báo thiếu thông tin bắt buộc.',
    );
  }

  return {
    id,
    title,
    body,
    createdAt,

    type:
      asString(record.type) ??
      'SYSTEM',

    data:
      asRecord(record.data),

    readAt:
      asString(record.readAt),
  };
}

function parseNotificationList(
  value: unknown,
): NotificationListResponse {
  const root = asRecord(value);
  const nested = asRecord(root?.data);

  const items =
    Array.isArray(root?.data)
      ? root.data
      : Array.isArray(nested?.data)
        ? nested.data
        : null;

  const meta =
    asRecord(root?.meta) ??
    asRecord(nested?.meta);

  if (!items || !meta) {
    throw new Error(
      'API Notifications trả về danh sách không hợp lệ.',
    );
  }

  const page = asInteger(meta.page);
  const limit = asInteger(meta.limit);
  const total = asInteger(meta.total);
  const totalPages = asInteger(
    meta.totalPages,
  );

  if (
    page === null ||
    page < 1 ||
    limit === null ||
    limit < 1 ||
    total === null ||
    total < 0 ||
    totalPages === null ||
    totalPages < 0
  ) {
    throw new Error(
      'Thông tin phân trang không hợp lệ.',
    );
  }

  return {
    data: items.map(parseNotification),

    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

/* =========================================
   GET NOTIFICATIONS
   ========================================= */

export async function getAdminNotifications(
  query: NotificationQuery,
  signal?: AbortSignal,
): Promise<NotificationListResponse> {
  const response = await http.get<unknown>(
    '/notifications',
    {
      params: {
        page: query.page,
        limit: query.limit,

        unreadOnly:
          query.unreadOnly
            ? 'true'
            : undefined,
      },

      signal,
    },
  );

  return parseNotificationList(
    response.data,
  );
}

/* =========================================
   GET UNREAD COUNT
   ========================================= */

export async function getNotificationUnreadCount(
  signal?: AbortSignal,
): Promise<number> {
  const response = await http.get<unknown>(
    '/notifications/unread-count',
    { signal },
  );

  const root = asRecord(response.data);

  const payload =
    asRecord(root?.data) ??
    root;

  const count = asInteger(
    payload?.unreadCount,
  );

  if (count === null || count < 0) {
    throw new Error(
      'Không thể đọc số thông báo chưa đọc.',
    );
  }

  return count;
}

/* =========================================
   MARK ONE AS READ
   ========================================= */

export async function markNotificationRead(
  id: string,
): Promise<AdminNotification> {
  const response = await http.patch<unknown>(
    `/notifications/${encodeURIComponent(
      id,
    )}/read`,
  );

  const root = asRecord(response.data);

  const payload =
    asRecord(root?.notification) ??
    asRecord(
      asRecord(root?.data)?.notification,
    );

  if (!payload) {
    throw new Error(
      'Backend chưa trả về thông báo sau khi cập nhật.',
    );
  }

  return parseNotification(
    payload,
  );
}

/* =========================================
   MARK ALL AS READ
   ========================================= */

export async function markAllNotificationsRead():
  Promise<void> {
  await http.patch(
    '/notifications/read-all',
  );
}
export async function deleteNotification(id: string): Promise<void> {
  await http.delete(`/notifications/${encodeURIComponent(id)}`);
}
export async function deleteAllNotifications(): Promise<void> {
  await http.delete('/notifications/all');
}
