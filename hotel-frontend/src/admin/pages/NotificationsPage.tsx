import { useAuthStore } from '../../stores/auth.store';
import { managementPath } from '../../services/management-navigation';
import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import { useEffect, useRef, useState } from 'react';

import { createPortal } from 'react-dom';

import { Link } from 'react-router-dom';

import { getAdminApiError } from '../services/admin.service';

import {
  getAdminNotifications,
  getNotificationUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  deleteAllNotifications,
  type AdminNotification,
  type NotificationListResponse,
} from '../services/notification-admin.service';

import './NotificationsPage.css';

const PAGE_SIZE = 10;

const TYPE_LABELS: Record<string, string> = {
  BOOKING: 'Đặt phòng',
  PAYMENT: 'Thanh toán',
  ROOM: 'Phòng',
  REVIEW: 'Đánh giá',
  RECOMMENDATION: 'Gợi ý',
  SYSTEM: 'Hệ thống',
};

function formatDate(value: string): string {
  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('vi-VN');
}

function getTypeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type;
}

export default function NotificationsPage() {
  const [list, setList] = useState<NotificationListResponse | null>(null);

  const [page, setPage] = useState(1);

  const [unreadOnly, setUnreadOnly] = useState(false);

  const [unreadCount, setUnreadCount] = useState<number | null>(null);

  const [loading, setLoading] = useState(true);

  const [error, setError] = usePopupMessage('error');

  const [, setActionError] = usePopupMessage('error');

  const [, setNotice] = usePopupMessage('success');

  const [reload, setReload] = useState(0);

  const [selected, setSelected] = useState<AdminNotification | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);

  const [markingAll, setMarkingAll] = useState(false);

  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const previousFocusRef = useRef<HTMLElement | null>(null);

  const modalRef = useRef<HTMLDivElement>(null);

  const isBusy = busyId !== null || markingAll;

  /* =========================================
     LOAD DATA
     ========================================= */

  useEffect(() => {
    const controller = new AbortController();

    async function loadData() {
      setLoading(true);
      setError('');

      try {
        const result = await getAdminNotifications(
          {
            page,
            limit: PAGE_SIZE,
            unreadOnly,
          },
          controller.signal,
        );

        if (controller.signal.aborted) {
          return;
        }

        setList(result);

        if (page > 1 && page > result.meta.totalPages) {
          setPage(Math.max(1, result.meta.totalPages));
        }
      } catch (caught: unknown) {
        if (!controller.signal.aborted) {
          setList(null);

          setError(getAdminApiError(caught));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    async function loadUnreadCount() {
      try {
        const count = await getNotificationUnreadCount(controller.signal);

        if (!controller.signal.aborted) {
          setUnreadCount(count);
        }
      } catch {
        if (!controller.signal.aborted) {
          setUnreadCount(null);
        }
      }
    }

    void loadData();
    void loadUnreadCount();

    return () => {
      controller.abort();
    };
  }, [page, unreadOnly, reload]);

  /* =========================================
     REFRESH WHEN TAB BECOMES VISIBLE
     ========================================= */

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        setReload((current) => current + 1);
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  /* =========================================
     MODAL KEYBOARD AND SCROLL
     ========================================= */

  useEffect(() => {
    if (!selected) {
      return;
    }

    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = 'hidden';

    const frame = requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !isBusy) {
        setSelected(null);

        requestAnimationFrame(() => {
          previousFocusRef.current?.focus();
        });

        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const focusable = modalRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), ' + 'a[href], ' + 'input:not([disabled])',
      );

      if (!focusable?.length) {
        return;
      }

      const first = focusable[0];

      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (!modalRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;

      cancelAnimationFrame(frame);

      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [selected?.id, isBusy]);

  /* =========================================
     HANDLERS
     ========================================= */

  function refresh() {
    setReload((current) => current + 1);
  }

  function changeFilter(nextUnreadOnly: boolean) {
    setUnreadOnly(nextUnreadOnly);
    setPage(1);
  }

  function openDetail(notification: AdminNotification, trigger: HTMLElement) {
    previousFocusRef.current = trigger;

    setSelected(notification);
    setActionError('');
  }

  function closeDetail() {
    if (isBusy) {
      return;
    }

    setSelected(null);
    setActionError('');

    requestAnimationFrame(() => {
      previousFocusRef.current?.focus();
    });
  }

  /* =========================================
     MARK ONE AS READ
     ========================================= */

  async function markRead(notification: AdminNotification) {
    if (isBusy || notification.readAt) {
      return;
    }

    setBusyId(notification.id);
    setActionError('');
    setNotice('');

    try {
      const updated = await markNotificationRead(notification.id);

      setSelected((current) => (current?.id === updated.id ? updated : current));

      setList((current) =>
        current
          ? {
              ...current,

              data: current.data.map((item) => (item.id === updated.id ? updated : item)),
            }
          : current,
      );

      setNotice('Đã đánh dấu thông báo là đã đọc.');

      refresh();
    } catch (caught: unknown) {
      setActionError(getAdminApiError(caught));
    } finally {
      setBusyId(null);
    }
  }

  /* =========================================
     MARK ALL AS READ
     ========================================= */

  async function markAllRead() {
    if (isBusy || unreadCount === 0) {
      return;
    }

    const confirmed = await confirmPopup('Đánh dấu tất cả thông báo của bạn là đã đọc?');

    if (!confirmed) {
      return;
    }

    setMarkingAll(true);
    setActionError('');
    setNotice('');

    try {
      await markAllNotificationsRead();

      /*
       * Chỉ cập nhật trạng thái sau
       * khi backend xử lý thành công.
       */
      setSelected((current) =>
        current
          ? {
              ...current,
              readAt: current.readAt ?? new Date().toISOString(),
            }
          : null,
      );

      setNotice('Đã đánh dấu tất cả thông báo là đã đọc.');

      refresh();
    } catch (caught: unknown) {
      setActionError(getAdminApiError(caught));
    } finally {
      setMarkingAll(false);
    }
  }

  /* =========================================
     DERIVED VALUES
     ========================================= */

  async function remove(id?: string) {
    if (isBusy) return;
    if (!(await confirmPopup(id ? 'Xóa thông báo này?' : 'Xóa tất cả thông báo bạn có quyền xem?', { confirmLabel: 'Xóa' }))) return;
    setBusyId(id ?? 'all');
    try {
      if (id) await deleteNotification(id);
      else await deleteAllNotifications();
      setSelected(null);
      setNotice('Đã xóa thông báo.');
      if (!id) setPage(1);
      refresh();
    } catch (caught: unknown) {
      setActionError(getAdminApiError(caught));
    } finally { setBusyId(null); }
  }

  const totalPages = list?.meta.totalPages ?? 0;

  const experienceKind =
    typeof selected?.data?.eventType === 'string' ? selected.data.eventType : '';
  const experiencePage = experienceKind.startsWith('cancellation.')
    ? 'cancellations'
    : experienceKind.startsWith('service.')
      ? 'service-requests'
      : '';
  const experienceBooking = selected?.data?.bookingId;
  const experienceRoute = experiencePage
    ? `${managementPath(experiencePage)}${typeof experienceBooking === 'string' ? `?bookingId=${encodeURIComponent(experienceBooking)}` : ''}`
    : null;
  const supportId = selected?.data?.supportConversationId;
  const bookingRoute = typeof experienceBooking === 'string' && experienceBooking &&
    (selected?.type === 'BOOKING' || selected?.type === 'PAYMENT')
    ? `${managementPath(useAuthStore.getState().user?.role === 'STAFF' ? 'rooms' : 'bookings')}?bookingId=${encodeURIComponent(experienceBooking)}` : null;
  const selectedRoute =
    experienceRoute ??
    (typeof supportId === 'string'
      ? `${managementPath('support')}?ticketId=${encodeURIComponent(supportId)}`
      : bookingRoute ?? (selected?.type === 'BOOKING'
        ? managementPath('bookings')
        : selected?.type === 'PAYMENT'
          ? managementPath('payments')
          : null));

  /* =========================================
     RENDER
     ========================================= */

  return (
    <>
      <main className="admin-notifications-page pms-page">
        {/* HEADER */}

        <header className="admin-notifications-heading">
          <div>
            

            <h1>Trung tâm thông báo</h1>

            <p>Theo dõi thông báo của tài khoản và quản lý trạng thái đã đọc.</p>
          </div>

          <button
            type="button"
            className="admin-notifications-button"
            disabled={loading}
            onClick={refresh}
          >
            Làm mới
          </button>
        </header>

        {/* STATS */}

        <section className="admin-notifications-stats">
          <div>
            <span>Chưa đọc</span>

            <strong>{unreadCount ?? '—'}</strong>
          </div>

          <div>
            <span>Tổng kết quả hiện tại</span>

            <strong>{loading ? '...' : (list?.meta.total ?? '—')}</strong>
          </div>
        </section>

        {/* CONTENT */}

        <section className="admin-notifications-panel">
          {/* TOOLBAR */}

          <div className="admin-notifications-toolbar">
            <div
              className="admin-notifications-filters"
              role="group"
              aria-label="Lọc thông báo"
            >
              <button
                type="button"
                className={
                  !unreadOnly
                    ? 'admin-notifications-filter admin-notifications-filter--active'
                    : 'admin-notifications-filter'
                }
                aria-pressed={!unreadOnly}
                onClick={() => {
                  changeFilter(false);
                }}
              >
                Tất cả
              </button>

              <button
                type="button"
                className={
                  unreadOnly
                    ? 'admin-notifications-filter admin-notifications-filter--active'
                    : 'admin-notifications-filter'
                }
                aria-pressed={unreadOnly}
                onClick={() => {
                  changeFilter(true);
                }}
              >
                Chưa đọc
              </button>
            </div>

            <button
              type="button"
              className="admin-notifications-button admin-notifications-button--primary"
              disabled={isBusy || unreadCount === 0}
              onClick={() => {
                void markAllRead();
              }}
            >
              {markingAll ? 'Đang xử lý...' : 'Đánh dấu tất cả đã đọc'}
            </button>
            <button type="button" className="admin-notifications-button notification-delete"
              disabled={isBusy || loading} onClick={() => void remove()}>Xóa tất cả</button>
          </div>

          {/* SUCCESS */}

          {/* ACTION ERROR */}

          {/* FETCH ERROR */}

          {/* LOADING */}

          {loading && (
            <div className="admin-notifications-message" role="status">
              Đang tải thông báo...
            </div>
          )}

          {/* EMPTY */}

          {!loading && !error && list?.data.length === 0 && (
            <div className="admin-notifications-message">
              {unreadOnly
                ? 'Bạn không có thông báo chưa đọc.'
                : 'Bạn chưa có thông báo nào.'}
            </div>
          )}

          {/* LIST */}

          {!loading && !error && list && list.data.length > 0 && (
            <div className="admin-notifications-list">
              {list.data.map((notification) => (
                <article
                  key={notification.id}
                  className={
                    notification.readAt
                      ? 'admin-notifications-item'
                      : 'admin-notifications-item admin-notifications-item--unread'
                  }
                >
                  <div className="admin-notifications-item-main">
                    <div className="admin-notifications-item-meta">
                      <span className="admin-notifications-type">
                        {getTypeLabel(notification.type)}
                      </span>

                      {!notification.readAt && (
                        <span className="admin-notifications-unread">Chưa đọc</span>
                      )}

                      <time dateTime={notification.createdAt}>
                        {formatDate(notification.createdAt)}
                      </time>
                    </div>

                    <h3>{notification.title}</h3>

                    <p>{notification.body}</p>
                  </div>

                  <div className="admin-notifications-item-actions">
                    <button
                      type="button"
                      className="admin-notifications-button"
                      onClick={(event) => {
                        openDetail(notification, event.currentTarget);
                      }}
                    >
                      Chi tiết
                    </button>
                    <button type="button" className="admin-notifications-button notification-delete"
                      disabled={isBusy} onClick={() => void remove(notification.id)}>Xóa</button>

                    {!notification.readAt && (
                      <button
                        type="button"
                        className="admin-notifications-button admin-notifications-button--primary"
                        disabled={isBusy}
                        onClick={() => {
                          void markRead(notification);
                        }}
                      >
                        {busyId === notification.id ? 'Đang xử lý...' : 'Đã đọc'}
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* PAGINATION */}

          {!loading && !error && totalPages > 1 && (
            <nav
              className="admin-notifications-pagination"
              aria-label="Phân trang thông báo"
            >
              <button
                type="button"
                className="admin-notifications-button"
                disabled={page <= 1 || isBusy}
                onClick={() => {
                  setPage((current) => current - 1);
                }}
              >
                Trang trước
              </button>

              <span>
                Trang {list?.meta.page}
                {' / '}
                {totalPages}
              </span>

              <button
                type="button"
                className="admin-notifications-button"
                disabled={page >= totalPages || isBusy}
                onClick={() => {
                  setPage((current) => current + 1);
                }}
              >
                Trang sau
              </button>
            </nav>
          )}
        </section>
      </main>

      {/* =====================================
          DETAIL POPUP
          ===================================== */}

      {selected &&
        createPortal(
          <div
            className="admin-notifications-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                closeDetail();
              }
            }}
          >
            <div
              ref={modalRef}
              className="admin-notifications-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="notification-modal-title"
              tabIndex={-1}
            >
              {/* MODAL HEADER */}

              <div className="admin-notifications-modal-header">
                <div>
                  <span>{getTypeLabel(selected.type)}</span>

                  <h2 id="notification-modal-title">{selected.title}</h2>
                </div>

                <button
                  ref={closeButtonRef}
                  type="button"
                  className="admin-notifications-modal-close"
                  aria-label="Đóng popup"
                  disabled={isBusy}
                  onClick={closeDetail}
                >
                  ×
                </button>
              </div>

              {/* MODAL BODY */}

              <div className="admin-notifications-modal-body">
                <p className="admin-notifications-modal-message">{selected.body}</p>

                <div className="admin-notifications-modal-info">
                  <div>
                    <span>Thời gian</span>

                    <strong>{formatDate(selected.createdAt)}</strong>
                  </div>

                  <div>
                    <span>Trạng thái</span>

                    <strong>{selected.readAt ? 'Đã đọc' : 'Chưa đọc'}</strong>
                  </div>
                </div>
              </div>

              {/* MODAL FOOTER */}

              <div className="admin-notifications-modal-footer">
                {!selected.readAt && (
                  <button
                    type="button"
                    className="admin-notifications-button admin-notifications-button--primary"
                    disabled={isBusy}
                    onClick={() => {
                      void markRead(selected);
                    }}
                  >
                    Đánh dấu đã đọc
                  </button>
                )}

                {selectedRoute && (
                  <Link
                    to={selectedRoute}
                    className="admin-notifications-button"
                    onClick={closeDetail}
                  >
                    {selected.type === 'BOOKING'
                      ? 'Quản lý đặt phòng'
                      : 'Quản lý thanh toán'}
                  </Link>
                )}

                <button
                  type="button"
                  className="admin-notifications-button"
                  disabled={isBusy}
                  onClick={closeDetail}
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}