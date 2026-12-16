import { useNavigate } from 'react-router-dom';
import { managementPath } from '../../services/management-navigation';
import { useAuthStore } from '../../stores/auth.store';
import { confirmPopup, usePopupFeedback } from '../RealtimeToast';

import { useCallback, useEffect, useId, useRef, useState } from 'react';

import type { Socket } from 'socket.io-client';

import {
  getNotifications,
  getUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  removeNotification,
} from '../../services/notification.service';

import type { HotelNotification } from '../../services/notification.service';

import './NotificationBell.css';

interface NotificationBellProps {
  accessToken: string | null;
  socket?: Socket | null;
  apiBaseUrl?: string;
  onOpenBooking?: (bookingId: string) => void;
}

const PAGE_SIZE = 10;

function formatTime(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '';
  }

  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'Không thể tải thông báo. Vui lòng thử lại.';
}

function getNotificationIcon(type: HotelNotification['type']): string {
  switch (type) {
    case 'BOOKING':
      return '🏨';

    case 'PAYMENT':
      return '💳';

    case 'ROOM':
      return '🛏️';

    case 'REVIEW':
      return '⭐';

    case 'RECOMMENDATION':
      return '✨';

    default:
      return '📢';
  }
}

export default function NotificationBell({
  accessToken,
  socket = null,
  apiBaseUrl = 'http://localhost:3000/api',
  onOpenBooking,
}: NotificationBellProps) {
  const panelId = useId();

  const containerRef = useRef<HTMLDivElement>(null);

  const currentTokenRef = useRef(accessToken);

  currentTokenRef.current = accessToken;

  const [isOpen, setIsOpen] = useState(false);

  const [notifications, setNotifications] = useState<HotelNotification[]>([]);

  const [unreadCount, setUnreadCount] = useState(0);

  const [page, setPage] = useState(1);

  const [total, setTotal] = useState(0);

  const [isLoading, setIsLoading] = useState(false);

  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const [isUpdating, setIsUpdating] = useState(false);

  const [error, setError] = useState<string | null>(null);
  usePopupFeedback(error ?? '');

  // Lấy số thông báo chưa đọc.
  const refreshUnreadCount = useCallback(async () => {
    if (!accessToken) {
      return;
    }

    try {
      const result = await getUnreadCount({
        token: accessToken,
        apiBaseUrl,
      });

      if (currentTokenRef.current === accessToken) {
        setUnreadCount(result.unreadCount);
      }
    } catch (caughtError: unknown) {
      if (currentTokenRef.current === accessToken) {
        setError(getErrorMessage(caughtError));
      }
    }
  }, [accessToken, apiBaseUrl]);

  // Tải lại trang thông báo đầu tiên.
  const refreshNotifications = useCallback(async () => {
    if (!accessToken) {
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const result = await getNotifications({
        token: accessToken,
        apiBaseUrl,
        page: 1,
        limit: PAGE_SIZE,
      });

      if (currentTokenRef.current !== accessToken) {
        return;
      }

      setNotifications(result.data);

      setPage(1);

      setTotal(result.meta.total);
    } catch (caughtError: unknown) {
      if (currentTokenRef.current === accessToken) {
        setError(getErrorMessage(caughtError));
      }
    } finally {
      if (currentTokenRef.current === accessToken) {
        setIsLoading(false);
      }
    }
  }, [accessToken, apiBaseUrl]);

  // Xóa dữ liệu cũ khi thay đổi tài khoản.
  useEffect(() => {
    setIsOpen(false);
    setNotifications([]);
    setUnreadCount(0);
    setPage(1);
    setTotal(0);
    setError(null);
    setIsLoading(false);
    setIsLoadingMore(false);
    setIsUpdating(false);
  }, [accessToken]);

  // Tải số chưa đọc và cập nhật định kỳ.
  useEffect(() => {
    if (!accessToken) {
      return;
    }

    void refreshUnreadCount();

    const interval = window.setInterval(() => {
      void refreshUnreadCount();
    }, 60_000);

    return () => {
      window.clearInterval(interval);
    };
  }, [accessToken, refreshUnreadCount]);

  // Mở chuông mới tải danh sách.
  useEffect(() => {
    if (isOpen && accessToken) {
      void refreshNotifications();
    }
  }, [isOpen, accessToken, refreshNotifications]);

  // Nhận sự kiện từ socket hiện có.
  useEffect(() => {
    if (!socket || !accessToken) {
      return;
    }

    const handleNotification = () => {
      if (isOpen) {
        void refreshNotifications();
      }

      void refreshUnreadCount();
    };

    socket.on('notification:new', handleNotification);

    // Đồng bộ sau khi kết nối lại.
    socket.on('connect', handleNotification);

    return () => {
      socket.off('notification:new', handleNotification);

      socket.off('connect', handleNotification);
    };
  }, [socket, accessToken, isOpen, refreshNotifications, refreshUnreadCount]);

  // Đóng khi bấm ra ngoài hoặc nhấn Escape.
  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const handleOutsideClick = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setIsOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);

    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);

      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  // Phân trang: xem thêm thông báo.
  async function handleLoadMore() {
    if (!accessToken || isLoading || isLoadingMore || notifications.length >= total) {
      return;
    }

    const nextPage = page + 1;

    setIsLoadingMore(true);
    setError(null);

    try {
      const result = await getNotifications({
        token: accessToken,
        apiBaseUrl,
        page: nextPage,
        limit: PAGE_SIZE,
      });

      if (currentTokenRef.current !== accessToken) {
        return;
      }

      setNotifications((previous) => {
        const existingIds = new Set(previous.map((item) => item.id));

        const newItems = result.data.filter((item) => !existingIds.has(item.id));

        return [...previous, ...newItems];
      });

      setPage(nextPage);

      setTotal(result.meta.total);
    } catch (caughtError: unknown) {
      if (currentTokenRef.current === accessToken) {
        setError(getErrorMessage(caughtError));
      }
    } finally {
      if (currentTokenRef.current === accessToken) {
        setIsLoadingMore(false);
      }
    }
  }

  const navigate = useNavigate();

  // Đánh dấu một thông báo đã đọc.
  async function handleNotificationClick(notification: HotelNotification) {
    if (!accessToken || isUpdating) {
      return;
    }

    if (!notification.readAt) {
      setIsUpdating(true);
      setError(null);

      try {
        const result = await markNotificationRead(notification.id, {
          token: accessToken,
          apiBaseUrl,
        });

        if (currentTokenRef.current !== accessToken) {
          return;
        }

        setNotifications((previous) =>
          previous.map((item) =>
            item.id === notification.id ? result.notification : item,
          ),
        );

        await refreshUnreadCount();
      } catch (caughtError: unknown) {
        if (currentTokenRef.current === accessToken) {
          setError(getErrorMessage(caughtError));
        }

        return;
      } finally {
        setIsUpdating(false);
      }
    }

    const experienceKind =
      typeof notification.data?.eventType === 'string' ? notification.data.eventType : '';
    if (
      experienceKind.startsWith('cancellation.') ||
      experienceKind.startsWith('service.')
    ) {
      setIsOpen(false);
      const role = useAuthStore.getState().user?.role;
      const path = experienceKind.startsWith('cancellation.')
        ? role === 'CUSTOMER'
          ? '/my-cancellations'
          : managementPath('cancellations')
        : role === 'CUSTOMER'
          ? '/my-services'
          : managementPath('service-requests');
      const id = notification.data?.bookingId;
      navigate(
        `${path}${typeof id === 'string' ? `?bookingId=${encodeURIComponent(id)}` : ''}`,
      );
      return;
    }
    const supportId = notification.data?.supportConversationId;
    if (typeof supportId === 'string') {
      setIsOpen(false);
      const role = useAuthStore.getState().user?.role;
      navigate(
        `${role === 'CUSTOMER' ? '/my-support' : managementPath('support')}?ticketId=${encodeURIComponent(supportId)}`,
      );
      return;
    }
    // Chuyển đến booking nếu có callback.
    const bookingId = notification.data?.bookingId;

    if (typeof bookingId === 'string' && onOpenBooking) {
      setIsOpen(false);

      onOpenBooking(bookingId);
    }
  }

  // Đánh dấu tất cả đã đọc.
  async function handleMarkAllRead() {
    if (!accessToken || isUpdating || unreadCount === 0) {
      return;
    }

    setIsUpdating(true);
    setError(null);

    try {
      await markAllNotificationsRead({
        token: accessToken,
        apiBaseUrl,
      });

      if (currentTokenRef.current !== accessToken) {
        return;
      }

      const readAt = new Date().toISOString();

      setNotifications((previous) =>
        previous.map((item) => ({
          ...item,

          readAt: item.readAt ?? readAt,
        })),
      );

      await refreshUnreadCount();
    } catch (caughtError: unknown) {
      if (currentTokenRef.current === accessToken) {
        setError(getErrorMessage(caughtError));
      }
    } finally {
      setIsUpdating(false);
    }
  }

  async function handleRemove(id?: string) {
    if (!accessToken || isUpdating) return;
    if (!(await confirmPopup(id ? 'Xóa thông báo này?' : 'Xóa tất cả thông báo của bạn?', { confirmLabel: 'Xóa' }))) return;
    const token = accessToken;
    setIsUpdating(true);
    setError(null);
    try {
      await removeNotification({ token, apiBaseUrl }, id);
      if (currentTokenRef.current !== token) return;
      await Promise.all([refreshNotifications(), refreshUnreadCount()]);
    } catch (err) {
      if (currentTokenRef.current === token) setError(getErrorMessage(err));
    } finally { setIsUpdating(false); }
  }

  // Chưa đăng nhập thì không hiển thị chuông.
  if (!accessToken) {
    return null;
  }

  const hasMore = notifications.length < total;

  return (
    <div className="hotel-notification" ref={containerRef}>
      <button
        type="button"
        className="hotel-notification__bell"
        aria-label={unreadCount > 0 ? `${unreadCount} thông báo chưa đọc` : 'Thông báo'}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => {
          setIsOpen((previous) => !previous);
        }}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="23"
          height="23"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M10 21h4" />
        </svg>

        {unreadCount > 0 && (
          <span className="hotel-notification__badge">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <section
          id={panelId}
          className="hotel-notification__panel"
          role="dialog"
          aria-label="Danh sách thông báo"
        >
          <div className="hotel-notification__header">
            <div>
              <h2>Thông báo</h2>

              <span className="hotel-notification__subtitle">{unreadCount} chưa đọc</span>
            </div>

            <button
              type="button"
              className="hotel-notification__mark-all"
              disabled={unreadCount === 0 || isUpdating}
              onClick={() => {
                void handleMarkAllRead();
              }}
            >
              Đọc tất cả
            </button>
            <button type="button" className="hotel-notification__mark-all hn-delete"
              disabled={isUpdating || isLoading || total === 0}
              onClick={() => void handleRemove()}>Xóa tất cả</button>
          </div>

          <div className="hotel-notification__list">
            {isLoading && (
              <p className="hotel-notification__state">Đang tải thông báo...</p>
            )}

            {!isLoading && notifications.length === 0 && (
              <div className="hotel-notification__empty">
                <span aria-hidden="true">🔔</span>

                <p>Bạn chưa có thông báo nào.</p>
              </div>
            )}

            {!isLoading &&
              notifications.map((notification) => (
                <div key={notification.id} className="hn-item-row">
                <button
                  type="button"
                  className={
                    'hotel-notification__item' +
                    (notification.readAt ? '' : ' hotel-notification__item--unread')
                  }
                  disabled={isUpdating}
                  onClick={() => {
                    void handleNotificationClick(notification);
                  }}
                >
                  <span className="hotel-notification__icon" aria-hidden="true">
                    {getNotificationIcon(notification.type)}
                  </span>

                  <span className="hotel-notification__content">
                    <span className="hotel-notification__title">
                      {notification.title}
                    </span>

                    <span className="hotel-notification__body">{notification.body}</span>

                    <time
                      className="hotel-notification__time"
                      dateTime={notification.createdAt}
                    >
                      {formatTime(notification.createdAt)}
                    </time>
                  </span>

                  {!notification.readAt && (
                    <span
                      className="hotel-notification__unread-dot"
                      aria-label="Chưa đọc"
                    />
                  )}
                </button>
                <button type="button" className="hn-delete hn-delete-one" aria-label={`Xóa ${notification.title}`}
                  disabled={isUpdating} onClick={() => void handleRemove(notification.id)}>Xóa</button>
                </div>
              ))}
          </div>

          {!isLoading && hasMore && (
            <div className="hotel-notification__footer">
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={() => {
                  void handleLoadMore();
                }}
              >
                {isLoadingMore ? 'Đang tải...' : 'Xem thêm'}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}