import { managementPath } from '../services/management-navigation';
import {
  useEffect,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/auth.store';
import './RealtimeToast.css';

export type PopupKind = 'success' | 'error' | 'warning' | 'info';
interface PopupOptions {
  title?: string;
  kind?: PopupKind;
  duration?: number;
  onOpen?: () => void;
}
interface ToastItem extends PopupOptions {
  id: number;
  message: string;
}
interface Confirmation {
  id: number;
  message: string;
  title: string;
  confirmLabel: string;
  danger: boolean;
  resolve: (value: boolean) => void;
}
interface PopupSnapshot {
  toasts: ToastItem[];
  confirmations: Confirmation[];
}
let nextId = 0;
let snapshot: PopupSnapshot = { toasts: [], confirmations: [] };
const listeners = new Set<() => void>();
const modalStack: symbol[] = [];
let modalOriginal: { overflow: string; inert: boolean } | null = null;
const timers = new Map<number, ReturnType<typeof setTimeout>>();
const titles: Record<PopupKind, string> = {
  success: 'Thành công',
  error: 'Không thể hoàn tất',
  warning: 'Cần chú ý',
  info: 'Thông báo',
};
function publish(next: PopupSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function dismiss(id: number) {
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
  publish({
    ...snapshot,
    toasts: snapshot.toasts.filter((item) => item.id !== id),
  });
}
export function notifyPopup(message: string, options: PopupOptions = {}): void {
  if (!message.trim()) return;
  const kind = options.kind ?? 'info';
  if (snapshot.toasts.some((item) => item.message === message && item.kind === kind))
    return;
  if (snapshot.toasts.length >= 4) dismiss(snapshot.toasts[0].id);
  const id = ++nextId;
  publish({
    ...snapshot,
    toasts: [...snapshot.toasts, { ...options, id, message, kind }],
  });
  const duration = options.duration ?? (kind === 'error' ? 0 : 6000);
  if (duration > 0)
    timers.set(
      id,
      setTimeout(() => dismiss(id), duration),
    );
}
export function confirmPopup(
  message: string,
  options: {
    title?: string;
    confirmLabel?: string;
    danger?: boolean;
  } = {},
): Promise<boolean> {
  // Một xác nhận tại một thời điểm; chặn nhấn lặp trước khi người dùng trả lời.
  if (snapshot.confirmations.length) return Promise.resolve(false);
  return new Promise((resolve) => {
    publish({
      ...snapshot,
      confirmations: [
        ...snapshot.confirmations,
        {
          id: ++nextId,
          message,
          resolve,
          title: options.title ?? 'Xác nhận thao tác',
          confirmLabel: options.confirmLabel ?? 'Xác nhận',
          danger: options.danger ?? false,
        },
      ],
    });
  });
}
function answer(id: number, value: boolean) {
  const item = snapshot.confirmations.find((entry) => entry.id === id);
  if (!item) return;
  publish({
    ...snapshot,
    confirmations: snapshot.confirmations.filter((entry) => entry.id !== id),
  });
  item.resolve(value);
}
function clearPopups() {
  const pending = snapshot.confirmations;
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
  publish({ toasts: [], confirmations: [] });
  pending.forEach((item) => item.resolve(false));
}
export function usePopupFeedback(message: string, kind: PopupKind = 'error'): void {
  useEffect(() => {
    if (message) notifyPopup(message, { kind });
  }, [message, kind]);
}
export function usePopupMessage(kind: PopupKind = 'error') {
  const [message, setMessage] = useState('');
  const current = useRef('');
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const updateMessage = useCallback(
    (value: SetStateAction<string>) => {
      if (!mounted.current) return;
      const next = typeof value === 'function' ? value(current.current) : value;
      current.current = next;
      setMessage(next);
      if (next) notifyPopup(next, { kind });
    },
    [kind],
  );
  return [message, updateMessage] as const;
}

export function PopupDialog({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const latest = useRef({ onClose, busy });
  latest.current = { onClose, busy };
  useEffect(() => {
    const token = Symbol('dialog');
    const appRoot = document.getElementById('root');
    if (!modalStack.length) {
      modalOriginal = {
        overflow: document.body.style.overflow,
        inert: appRoot?.inert ?? false,
      };
    }
    modalStack.push(token);
    if (appRoot) appRoot.inert = true;
    const previous = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    const selector =
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), ' +
      'textarea:not(:disabled), a[href], [tabindex="0"]';
    const focusable = () =>
      Array.from(panel.current?.querySelectorAll<HTMLElement>(selector) ?? []).filter(
        (element) => element.getClientRects().length > 0,
      );
    (focusable()[0] ?? panel.current)?.focus();
    function onKey(event: KeyboardEvent) {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!latest.current.busy) latest.current.onClose();
      }
      if (event.key !== 'Tab') return;
      const elements = focusable();
      if (!elements.length) {
        event.preventDefault();
        panel.current?.focus();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const index = modalStack.indexOf(token);
      if (index !== -1) modalStack.splice(index, 1);
      if (!modalStack.length && modalOriginal) {
        if (appRoot) appRoot.inert = modalOriginal.inert;
        document.body.style.overflow = modalOriginal.overflow;
        modalOriginal = null;
      }
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return createPortal(
    <div className="sh-popup-backdrop">
      <div
        ref={panel}
        className="sh-popup-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <header className="sh-popup-heading">
          <div>
            <span>VOYNESTA</span>
            <h2>{title}</h2>
          </div>
          <button
            type="button"
            className="sh-popup-close"
            aria-label="Đóng cửa sổ"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <div className="sh-popup-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
const events: [string, string, string, PopupKind][] = [
  [
    'realtime:booking-confirmed',
    'Đặt phòng đã xác nhận',
    'Thông tin đặt phòng đã được cập nhật.',
    'success',
  ],
  [
    'realtime:booking-cancelled',
    'Đặt phòng đã hủy',
    'Trạng thái đặt phòng đã được cập nhật.',
    'warning',
  ],
  [
    'realtime:payment-success',
    'Thanh toán thành công',
    'Hệ thống đã xác nhận thanh toán.',
    'success',
  ],
  [
    'realtime:booking-checked-in',
    'Nhận phòng thành công',
    'Khách đã nhận phòng.',
    'info',
  ],
  [
    'realtime:booking-checked-out',
    'Trả phòng thành công',
    'Khách đã hoàn tất trả phòng.',
    'info',
  ],
  [
    'realtime:booking-room-transferred',
    'Đã chuyển phòng',
    'Phòng lưu trú đã được cập nhật; giữ giá đã chốt.',
    'info',
  ],
];
export default function RealtimeToast() {
  const state = useSyncExternalStore(subscribe, () => snapshot);
  const navigate = useNavigate();
  const location = useLocation();
  const actorKey = useAuthStore(
    (store) =>
      `${store.user?.id ?? ''}:${store.user?.role ?? ''}:${store.accessToken ?? ''}`,
  );
  useEffect(() => {
    return () => clearPopups();
  }, [actorKey]);
  useEffect(() => {
    return () => {
      snapshot.confirmations.forEach((item) => answer(item.id, false));
    };
  }, [location.pathname]);
  useEffect(() => {
    const handlers = events.map(([name, title, message, kind]) => {
      const handler = (event: Event) => {
        const actor = useAuthStore.getState().user;
        if (!actor) return;
        const raw: unknown = event instanceof CustomEvent ? event.detail : null;
        const code =
          raw &&
          typeof raw === 'object' &&
          'bookingCode' in raw &&
          typeof raw.bookingCode === 'string'
            ? raw.bookingCode
            : '';
        let text = message;
        if (
          name === 'realtime:booking-room-transferred' &&
          raw &&
          typeof raw === 'object' &&
          'fromRoomNumber' in raw &&
          'toRoomNumber' in raw &&
          typeof raw.fromRoomNumber === 'string' &&
          typeof raw.toRoomNumber === 'string'
        )
          text = `Đã chuyển phòng ${raw.fromRoomNumber} → ${raw.toRoomNumber}. Giữ giá đã chốt.`;
        notifyPopup(code ? `${text} Mã đơn: ${code}.` : text, {
          title,
          kind,
          onOpen: () =>
            navigate(
              actor.role === 'CUSTOMER' ? '/my-bookings' : managementPath('bookings'),
            ),
        });
      };
      window.addEventListener(name, handler);
      return { name, handler };
    });
    return () =>
      handlers.forEach(({ name, handler }) => window.removeEventListener(name, handler));
  }, [navigate]);
  useEffect(() => {
    function handleChangeNotification(event: Event) {
      const raw: unknown = event instanceof CustomEvent ? event.detail : null;
      if (
        !raw ||
        typeof raw !== 'object' ||
        !('data' in raw) ||
        !raw.data ||
        typeof raw.data !== 'object' ||
        !('eventType' in raw.data) ||
        typeof raw.data.eventType !== 'string' ||
        !raw.data.eventType.startsWith('booking.change_')
      )
        return;
      const actor = useAuthStore.getState().user;
      if (
        !actor ||
        !('title' in raw) ||
        typeof raw.title !== 'string' ||
        !('body' in raw) ||
        typeof raw.body !== 'string'
      )
        return;
      const id =
        'bookingId' in raw.data && typeof raw.data.bookingId === 'string'
          ? raw.data.bookingId
          : '';
      const approved = raw.data.eventType === 'booking.change_approved';
      const rejected = raw.data.eventType === 'booking.change_rejected';
      notifyPopup(raw.body, {
        title: raw.title,
        kind: approved ? 'success' : rejected ? 'warning' : 'info',
        onOpen: () =>
          navigate(
            actor.role === 'CUSTOMER'
              ? `/my-bookings?changeBookingId=${encodeURIComponent(id)}`
              : `${managementPath('bookings')}?changeRequests=1`,
          ),
      });
    }
    window.addEventListener('realtime:notification-new', handleChangeNotification);
    return () =>
      window.removeEventListener('realtime:notification-new', handleChangeNotification);
  }, [navigate]);
  useEffect(() => {
    function handleSupport(event: Event) {
      const raw: unknown = event instanceof CustomEvent ? event.detail : null;
      if (
        !raw ||
        typeof raw !== 'object' ||
        !('data' in raw) ||
        !raw.data ||
        typeof raw.data !== 'object' ||
        !('eventType' in raw.data) ||
        typeof raw.data.eventType !== 'string' ||
        !raw.data.eventType.startsWith('support.') ||
        !('supportConversationId' in raw.data) ||
        typeof raw.data.supportConversationId !== 'string' ||
        !('title' in raw) ||
        typeof raw.title !== 'string' ||
        !('body' in raw) ||
        typeof raw.body !== 'string'
      )
        return;
      const actor = useAuthStore.getState().user;
      if (!actor) return;
      const path = actor.role === 'CUSTOMER' ? '/my-support' : managementPath('support');
      const id = raw.data.supportConversationId;
      notifyPopup(raw.body, {
        title: raw.title,
        kind: 'info',
        onOpen: () => navigate(`${path}?ticketId=${encodeURIComponent(id)}`),
      });
    }
    window.addEventListener('realtime:notification-new', handleSupport);
    return () => window.removeEventListener('realtime:notification-new', handleSupport);
  }, [navigate]);
  useEffect(() => {
    function handleExperience(event: Event) {
      const raw: unknown = event instanceof CustomEvent ? event.detail : null;
      if (
        !raw ||
        typeof raw !== 'object' ||
        !('data' in raw) ||
        !raw.data ||
        typeof raw.data !== 'object' ||
        !('eventType' in raw.data) ||
        typeof raw.data.eventType !== 'string' ||
        !('title' in raw) ||
        typeof raw.title !== 'string' ||
        !('body' in raw) ||
        typeof raw.body !== 'string'
      )
        return;
      const cancellation = raw.data.eventType.startsWith('cancellation.');
      if (!cancellation && !raw.data.eventType.startsWith('service.')) return;
      const actor = useAuthStore.getState().user;
      if (!actor) return;
      const path =
        actor.role === 'CUSTOMER'
          ? cancellation
            ? '/my-cancellations'
            : '/my-services'
          : managementPath(cancellation ? 'cancellations' : 'service-requests');
      const bookingId =
        'bookingId' in raw.data && typeof raw.data.bookingId === 'string'
          ? raw.data.bookingId
          : '';
      notifyPopup(raw.body, {
        title: raw.title,
        kind: 'info',
        onOpen: () =>
          navigate(
            `${path}${bookingId ? `?bookingId=${encodeURIComponent(bookingId)}` : ''}`,
          ),
      });
    }
    window.addEventListener('realtime:notification-new', handleExperience);
    return () =>
      window.removeEventListener('realtime:notification-new', handleExperience);
  }, [navigate]);
  const confirmation = state.confirmations[0];
  return (
    <>
      {createPortal(
        <div className="sh-popup-stack" aria-label="Thông báo">
          {state.toasts.map((item) => (
            <article
              key={item.id}
              className={`sh-popup-toast sh-popup-toast--${item.kind}`}
              role={item.kind === 'error' ? 'alert' : 'status'}
            >
              <span className="sh-popup-symbol" aria-hidden="true">
                {item.kind === 'success' ? '✓' : item.kind === 'info' ? 'i' : '!'}
              </span>
              <div>
                <strong>{item.title ?? titles[item.kind ?? 'info']}</strong>
                <p>{item.message}</p>
                {item.onOpen && (
                  <button
                    type="button"
                    onClick={() => {
                      item.onOpen?.();
                      dismiss(item.id);
                    }}
                  >
                    Xem chi tiết →
                  </button>
                )}
              </div>
              <button
                type="button"
                className="sh-popup-close"
                aria-label="Đóng thông báo"
                onClick={() => dismiss(item.id)}
              >
                ×
              </button>
            </article>
          ))}
        </div>,
        document.body,
      )}
      {confirmation && (
        <PopupDialog
          key={confirmation.id}
          title={confirmation.title}
          onClose={() => answer(confirmation.id, false)}
        >
          <p className="sh-popup-confirm-message">{confirmation.message}</p>
          <footer className="sh-popup-actions">
            <button type="button" onClick={() => answer(confirmation.id, false)}>
              Hủy
            </button>
            <button
              type="button"
              className={confirmation.danger ? 'sh-button-danger' : 'sh-button-primary'}
              onClick={() => answer(confirmation.id, true)}
            >
              {confirmation.confirmLabel}
            </button>
          </footer>
        </PopupDialog>
      )}
    </>
  );
}