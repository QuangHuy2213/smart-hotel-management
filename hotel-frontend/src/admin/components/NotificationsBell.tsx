import { managementPath } from '../../services/management-navigation';
import { usePopupMessage } from '../../components/RealtimeToast';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Link } from 'react-router-dom';

import { getAdminApiError } from '../services/admin.service';

import {
  getAdminNotifications,
  getNotificationUnreadCount,
  markNotificationRead,
  type AdminNotification,
} from '../services/notification-admin.service';

import { useAuthStore } from '../../stores/auth.store';

import './NotificationsBell.css';

/* =========================================
   CONSTANTS
   ========================================= */

const PREVIEW_LIMIT = 5;

const REFRESH_INTERVAL = 60_000;

/* =========================================
   HELPERS
   ========================================= */

function formatNotificationTime(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getNotificationRoute(notification: AdminNotification): {
  path: string;
  label: string;
} | null {
  const kind =
    typeof notification.data?.eventType === 'string' ? notification.data.eventType : '';
  if (kind.startsWith('cancellation.') || kind.startsWith('service.')) {
    const path = managementPath(
      kind.startsWith('cancellation.') ? 'cancellations' : 'service-requests',
    );
    const id = notification.data?.bookingId;
    return {
      path: `${path}${typeof id === 'string' ? `?bookingId=${encodeURIComponent(id)}` : ''}`,
      label: 'Mở yêu cầu',
    };
  }
  const supportId = notification.data?.supportConversationId;
  if (typeof supportId === 'string')
    return {
      path: `${managementPath('support')}?ticketId=${encodeURIComponent(supportId)}`,
      label: 'Mở yêu cầu hỗ trợ',
    };
  const normalizedType = notification.type.toUpperCase();

  const bookingId = notification.data?.bookingId;
  if (typeof bookingId === 'string' && bookingId && (normalizedType.includes('BOOKING') || normalizedType.includes('PAYMENT'))) {
    const page = useAuthStore.getState().user?.role === 'STAFF' ? 'rooms' : 'bookings';
    return { path: `${managementPath(page)}?bookingId=${encodeURIComponent(bookingId)}`, label: 'Mở chi tiết đơn đặt phòng' };
  }

  if (normalizedType.includes('PAYMENT')) {
    return {
      path: managementPath('payments'),
      label: 'Mở trang thanh toán',
    };
  }

  if (normalizedType.includes('BOOKING')) {
    return {
      path: managementPath('bookings'),
      label: 'Mở trang đặt phòng',
    };
  }

  /*
   * Không tự tạo đường dẫn chi tiết
   * từ notification.data vì hiện tại
   * chưa có route booking/:id.
   */
  return null;
}

/* =========================================
   COMPONENT
   ========================================= */

export default function NotificationsBell() {
  const user = useAuthStore((state) => state.user);

  if (user?.role !== 'ADMIN' && user?.role !== 'STAFF') {
    return null;
  }

  // Không giữ thông báo của tài khoản trước sau khi đổi tài khoản/role.
  return <NotificationPreview key={`${user.id}:${user.role}`} />;
}

function NotificationPreview() {
  const [open, setOpen] = useState(false);

  const [notifications, setNotifications] = useState<AdminNotification[]>([]);

  const [unreadCount, setUnreadCount] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);

  const [error, setError] = usePopupMessage('error');

  const [, setActionError] = usePopupMessage('error');

  const [busyId, setBusyId] = useState<string | null>(null);

  const [expandedId, setExpandedId] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);

  const bellButtonRef = useRef<HTMLButtonElement>(null);

  const requestRef = useRef<AbortController | null>(null);

  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  /* =========================================
     LOAD NOTIFICATIONS
     ========================================= */

  const refresh = useCallback(async () => {
    /*
     * Hủy yêu cầu trước đó để tránh
     * response cũ ghi đè response mới.
     */
    requestRef.current?.abort();

    const controller = new AbortController();

    requestRef.current = controller;

    setLoading(true);
    setError('');

    /*
     * Cho phép một API thành công
     * ngay cả khi API còn lại bị lỗi.
     */
    const [listResult, countResult] = await Promise.allSettled([
      getAdminNotifications(
        {
          page: 1,
          limit: PREVIEW_LIMIT,
          unreadOnly: false,
        },
        controller.signal,
      ),

      getNotificationUnreadCount(controller.signal),
    ]);

    if (controller.signal.aborted) {
      return;
    }

    if (listResult.status === 'fulfilled') {
      setNotifications(listResult.value.data);
    } else {
      setNotifications([]);
      setExpandedId(null);
      setError(getAdminApiError(listResult.reason));
    }

    if (countResult.status === 'fulfilled') {
      setUnreadCount(countResult.value);
    } else {
      setUnreadCount(null);
    }

    setLoading(false);
  }, []);

  /* =========================================
     AUTOMATIC REFRESH
     ========================================= */

  useEffect(() => {
    void refresh();

    const interval = window.setInterval(() => {
      if (!document.hidden) {
        void refresh();
      }
    }, REFRESH_INTERVAL);

    function handleVisibilityChange() {
      if (!document.hidden) {
        void refresh();
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(interval);

      document.removeEventListener('visibilitychange', handleVisibilityChange);

      requestRef.current?.abort();
    };
  }, [refresh]);

  useEffect(() => {
    const update = () => {
      void refresh();
    };
    window.addEventListener('realtime:notification-new', update);
    return () => window.removeEventListener('realtime:notification-new', update);
  }, [refresh]);

  /* =========================================
     CLICK OUTSIDE AND ESCAPE
     ========================================= */

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleOutsideClick(event: PointerEvent) {
      const target = event.target;

      if (target instanceof Node && !rootRef.current?.contains(target)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);

        bellButtonRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handleOutsideClick);

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('pointerdown', handleOutsideClick);

      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  /* =========================================
     HANDLERS
     ========================================= */

  function toggleBell(): void {
    const nextOpen = !open;

    setOpen(nextOpen);

    if (nextOpen) {
      setActionError('');
      setExpandedId(null);

      void refresh();
    }
  }

  function closeBell(): void {
    setOpen(false);
    setExpandedId(null);
    setActionError('');
  }

  function toggleNotification(id: string): void {
    setExpandedId((current) => (current === id ? null : id));
  }

  /* =========================================
     MARK AS READ
     ========================================= */

  async function handleMarkRead(notification: AdminNotification): Promise<void> {
    if (busyId !== null || notification.readAt) {
      return;
    }

    setBusyId(notification.id);
    setActionError('');

    try {
      const updated = await markNotificationRead(notification.id);

      if (!mountedRef.current) {
        return;
      }

      setNotifications((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );

      /*
       * Lấy lại số lượng chưa đọc
       * từ backend, không tự trừ.
       */
      void refresh();
    } catch (caught: unknown) {
      if (!mountedRef.current) {
        return;
      }

      setActionError(getAdminApiError(caught));
    } finally {
      if (mountedRef.current) {
        setBusyId(null);
      }
    }
  }

  /* =========================================
     RENDER
     ========================================= */

  const badgeText =
    unreadCount !== null && unreadCount > 99 ? '99+' : String(unreadCount ?? 0);

  return (
    <div ref={rootRef} className="admin-bell">
      {/* BELL BUTTON */}

      <button
        ref={bellButtonRef}
        type="button"
        className={
          open ? 'admin-bell-trigger admin-bell-trigger--active' : 'admin-bell-trigger'
        }
        aria-label={
          unreadCount !== null ? `Thông báo, ${unreadCount} chưa đọc` : 'Mở thông báo'
        }
        aria-expanded={open}
        aria-controls="admin-bell-panel"
        onClick={toggleBell}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d={'M18 8a6 6 0 0 0-12 0' + 'c0 7-3 7-3 9h18c0-2-3-2-3-9'} />

          <path d="M10 21h4" />
        </svg>

        {unreadCount !== null && unreadCount > 0 && (
          <span className="admin-bell-badge">{badgeText}</span>
        )}
      </button>

      {/* DROPDOWN */}

      {open && (
        <section
          id="admin-bell-panel"
          className="admin-bell-panel"
          aria-label="Thông báo gần đây"
        >
          {/* PANEL HEADER */}

          <div className="admin-bell-panel-header">
            <div>
              <h2>Thông báo</h2>

              <p>
                {unreadCount === null
                  ? 'Đang kiểm tra thông báo'
                  : `${unreadCount} thông báo chưa đọc`}
              </p>
            </div>

            <button
              type="button"
              className="admin-bell-refresh"
              onClick={() => {
                void refresh();
              }}
              disabled={loading}
              aria-label="Làm mới thông báo"
              title="Làm mới"
            >
              ↻
            </button>
          </div>

          {/* ACTION ERROR */}

          {/* FETCH ERROR */}

          {/* LOADING */}

          {loading && notifications.length === 0 && !error && (
            <p className="admin-bell-message" role="status">
              Đang tải thông báo...
            </p>
          )}

          {/* EMPTY */}

          {!loading && !error && notifications.length === 0 && (
            <p className="admin-bell-message">Bạn chưa có thông báo nào.</p>
          )}

          {/* NOTIFICATION LIST */}

          {notifications.length > 0 && (
            <div className="admin-bell-list">
              {notifications.map((notification) => {
                const isExpanded = expandedId === notification.id;

                const route = getNotificationRoute(notification);

                return (
                  <article
                    key={notification.id}
                    className={
                      notification.readAt
                        ? 'admin-bell-item'
                        : 'admin-bell-item admin-bell-item--unread'
                    }
                  >
                    {/* CLICK TO EXPAND */}

                    <button
                      type="button"
                      className="admin-bell-item-button"
                      aria-expanded={isExpanded}
                      onClick={() => {
                        toggleNotification(notification.id);
                      }}
                    >
                      <span className="admin-bell-item-heading">
                        <strong>{notification.title}</strong>

                        {!notification.readAt && (
                          <span className="admin-bell-unread-dot" aria-label="Chưa đọc" />
                        )}
                      </span>

                      <span className="admin-bell-item-preview">{notification.body}</span>

                      <time dateTime={notification.createdAt}>
                        {formatNotificationTime(notification.createdAt)}
                      </time>
                    </button>

                    {/* EXPANDED CONTENT */}

                    {isExpanded && (
                      <div className="admin-bell-item-detail">
                        <p>{notification.body}</p>

                        <div className="admin-bell-item-actions">
                          {!notification.readAt && (
                            <button
                              type="button"
                              className="admin-bell-text-button"
                              disabled={busyId !== null}
                              onClick={() => {
                                void handleMarkRead(notification);
                              }}
                            >
                              {busyId === notification.id
                                ? 'Đang xử lý...'
                                : 'Đánh dấu đã đọc'}
                            </button>
                          )}

                          {route && (
                            <Link
                              to={route.path}
                              onClick={closeBell}
                              className="admin-bell-text-link"
                            >
                              {route.label}
                            </Link>
                          )}
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          {/* PANEL FOOTER */}

          <div className="admin-bell-panel-footer">
            <Link
              to={managementPath('notifications')}
              className="admin-bell-view-all"
              onClick={closeBell}
            >
              Xem tất cả thông báo →
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}