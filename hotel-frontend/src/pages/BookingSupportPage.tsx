import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import {
  changeBookingSupportState,
  createBookingSupport,
  getBookingSupport,
  getBookingSupportThread,
  getMyBookings,
  replyBookingSupport,
  SUPPORT_CATEGORY_LABELS as CATEGORIES,
  SUPPORT_PRIORITY_LABELS as PRIORITIES,
  SUPPORT_STATE_LABELS as STATES,
  type SupportCategory,
  type SupportDetail,
  type SupportList,
  type SupportPriority,
  type SupportState,
} from '../services/booking.service';
import { useAuthStore } from '../stores/auth.store';
import type { CustomerBooking } from '../types/booking.types';
import './BookingSupportPage.css';

const stamp = (value: string) =>
  new Date(value).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
const EMPTY = { OPEN: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0 };

type SupportIconName =
  | 'chat'
  | 'booking'
  | 'room'
  | 'clean'
  | 'service'
  | 'payment'
  | 'feedback'
  | 'arrow'
  | 'search'
  | 'refresh'
  | 'check';

function SupportIcon({ name }: { name: SupportIconName }) {
  const paths: Record<SupportIconName, string> = {
    chat: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5ZM8 10h8M8 14h5',
    booking:
      'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm3 10h3m-3 4h6',
    room: 'M3 19V7m18 12V9M3 15h18M3 11h18M7 11V8h5v3m0 0V8h5v3M3 19v2m18-2v2',
    clean:
      'm12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3ZM3 3v4M1 5h4m16 12v4m-2-2h4',
    service: 'M3 16h18M5 16a7 7 0 0 1 14 0M12 7V5m-2 0h4M3 20h18',
    payment:
      'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 10h18M7 15h3m4 0h3',
    feedback:
      'M8 10h8m-8 4h5M5 3h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9l-6 3V5a2 2 0 0 1 2-2Z',
    arrow: 'M5 12h14m-6-6 6 6-6 6',
    search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
    refresh:
      'M21 4v6h-6M3 20v-6h6M5.5 7a7.5 7.5 0 0 1 12.4-2L21 10M3 14l3.1 5A7.5 7.5 0 0 0 18.5 17',
    check: 'm5 12 4 4L19 6',
  };
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}

const HELP_TOPICS: {
  category: SupportCategory;
  icon: SupportIconName;
  title: string;
  description: string;
}[] = [
  {
    category: 'GENERAL',
    icon: 'booking',
    title: 'Đơn đặt phòng',
    description: 'Thông tin đặt phòng, nhận phòng và trả phòng.',
  },
  {
    category: 'PAYMENT',
    icon: 'payment',
    title: 'Thanh toán & hóa đơn',
    description: 'Trao đổi về giao dịch và hóa đơn của bạn.',
  },
  {
    category: 'ROOM_ISSUE',
    icon: 'room',
    title: 'Phòng & tiện nghi',
    description: 'Báo sự cố thiết bị hoặc tiện nghi trong phòng.',
  },
  {
    category: 'CLEANLINESS',
    icon: 'clean',
    title: 'Vệ sinh phòng',
    description: 'Gửi yêu cầu liên quan đến vệ sinh và buồng phòng.',
  },
  {
    category: 'SERVICE',
    icon: 'service',
    title: 'Dịch vụ tại khách sạn',
    description: 'Hỗ trợ về sản phẩm và dịch vụ bạn sử dụng.',
  },
  {
    category: 'OTHER',
    icon: 'feedback',
    title: 'Góp ý & vấn đề khác',
    description: 'Chia sẻ trải nghiệm để được khách sạn hỗ trợ.',
  },
];

const CUSTOMER_STATES: Record<SupportState, string> = {
  OPEN: 'Đã gửi yêu cầu',
  IN_PROGRESS: 'Đang hỗ trợ',
  RESOLVED: 'Đã giải quyết',
  CLOSED: 'Đã kết thúc',
};

export default function BookingSupportPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const customer = user?.role === 'CUSTOMER';
  const admin = user?.role === 'ADMIN';
  const actorKey = `${user?.id}:${user?.role}`;
  const bookingFilter = new URLSearchParams(location.search).get('bookingId') || '';
  const [list, setList] = useState<SupportList | null>(null);
  const [state, setState] = useState<SupportState | 'ACTIVE' | 'HISTORY' | ''>(() => !customer && !admin && !bookingFilter && !new URLSearchParams(location.search).get('ticketId') ? 'ACTIVE' : '');
  const [category, setCategory] = useState<SupportCategory | ''>('');
  const [priorityFilter, setPriorityFilter] = useState<SupportPriority | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const [detail, setDetail] = useState<SupportDetail | null>(null);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const readController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [reply, setReply] = useState('');
  const replyId = useRef(crypto.randomUUID());
  const [createOpen, setCreateOpen] = useState(false);
  const [bookingId, setBookingId] = useState(bookingFilter);
  const [subject, setSubject] = useState('');
  const [content, setContent] = useState('');
  const [newCategory, setNewCategory] = useState<SupportCategory>('GENERAL');
  const [newPriority, setNewPriority] = useState<SupportPriority>('NORMAL');
  const createId = useRef(crypto.randomUUID());
  const [ownBookings, setOwnBookings] = useState<CustomerBooking[]>([]);
  const [bookingPage, setBookingPage] = useState(1);
  const [bookingPages, setBookingPages] = useState(1);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [decision, setDecision] = useState<SupportState | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [decisionRevision, setDecisionRevision] = useState(0);
  const [decisionPriority, setDecisionPriority] = useState<SupportPriority>('NORMAL');
  const actionId = useRef(crypto.randomUUID());
  const messagesEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      readController.current?.abort();
    };
  }, []);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    setSelectedId(query.get('ticketId') ?? '');
    if (customer && query.has('create')) {
      setBookingId(query.get('bookingId') ?? '');
      setCreateOpen(true);
      setBookingPage(1);
      createId.current = crypto.randomUUID();
    }
  }, [location.key, location.search, customer]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setListError(false);
    void getBookingSupport(
      {
        page,
        bookingId: bookingFilter || undefined,
        state: state !== 'ACTIVE' && state !== 'HISTORY' ? state || undefined : undefined,
        view: state === 'ACTIVE' || state === 'HISTORY' ? state : undefined,
        category: category || undefined,
        priority: priorityFilter || undefined,
        search: search || undefined,
      },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setList(result);
        if (page > Math.max(1, result.meta.totalPages))
          setPage(Math.max(1, result.meta.totalPages));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setList(null);
          setListError(true);
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, bookingFilter, state, category, priorityFilter, search, reload, actorKey]);

  const loadThread = useCallback(async (id: string, reset = false) => {
    if (readController.current && !readController.current.signal.aborted) return;
    const controller = new AbortController();
    readController.current = controller;
    setDetailLoading(true);
    setDetailError(false);
    try {
      const previous =
        !reset && detailRef.current?.conversation.id === id ? detailRef.current : null;
      const result = await getBookingSupportThread(
        id,
        previous?.nextSequence ?? 0,
        controller.signal,
      );
      if (controller.signal.aborted || !mounted.current || selectedRef.current !== id)
        return;
      const messages = previous
        ? [
            ...new Map(
              [...previous.messages, ...result.messages].map((m) => [m.sequence, m]),
            ).values(),
          ]
        : result.messages;
      const next = { ...result, messages };
      detailRef.current = next;
      setDetail(next);
    } catch (error: unknown) {
      if (!controller.signal.aborted && mounted.current && selectedRef.current === id) {
        setDetailError(true);
        if (
          [401, 403, 404].includes(
            (error as { response?: { status?: number } }).response?.status ?? 0,
          )
        ) {
          detailRef.current = null;
          setDetail(null);
        }
        notifyPopup(getAdminApiError(error), { kind: 'error' });
      }
    } finally {
      if (readController.current === controller) {
        readController.current = null;
        if (mounted.current) setDetailLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    readController.current?.abort();
    readController.current = null;
    setDetail(null);
    detailRef.current = null;
    setReply('');
    setDecision(null);
    setDetailError(false);
    setDetailLoading(false);
    replyId.current = crypto.randomUUID();
    if (selectedId) void loadThread(selectedId, true);
    return () => {
      readController.current?.abort();
    };
  }, [selectedId, actorKey, loadThread]);

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [detail?.messages.length]);

  useEffect(() => {
    function refresh(event?: Event) {
      if (busyRef.current || document.hidden) return;
      if (event?.type === 'realtime:notification-new') {
        const raw = event instanceof CustomEvent ? event.detail : null;
        if (
          typeof raw?.data?.eventType !== 'string' ||
          !raw.data.eventType.startsWith('support.')
        )
          return;
      }
      setReload((v) => v + 1);
      if (selectedRef.current) void loadThread(selectedRef.current);
    }
    const timer = window.setInterval(refresh, 20000);
    window.addEventListener('focus', refresh);
    window.addEventListener('realtime:notification-new', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('realtime:notification-new', refresh);
    };
  }, [loadThread]);

  useEffect(() => {
    if (!customer || !createOpen) return;
    const controller = new AbortController();
    setBookingsLoading(true);
    void getMyBookings({ page: bookingPage, limit: 20 })
      .then((result) => {
        if (controller.signal.aborted) return;
        setOwnBookings((old) =>
          bookingPage === 1
            ? result.data
            : [...new Map([...old, ...result.data].map((b) => [b.id, b])).values()],
        );
        setBookingPages(result.meta.totalPages);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setBookingsLoading(false);
      });
    return () => controller.abort();
  }, [customer, createOpen, bookingPage, actorKey]);

  function openThread(id: string) {
    if (busyRef.current) return;
    const query = new URLSearchParams(location.search);
    query.delete('create');
    query.set('ticketId', id);
    navigate(`${location.pathname}?${query.toString()}`);
  }
  function newRequest(topic: SupportCategory = 'GENERAL') {
    setBookingId(bookingFilter);
    setSubject('');
    setContent('');
    setNewCategory(topic);
    setNewPriority('NORMAL');
    setBookingPage(1);
    createId.current = crypto.randomUUID();
    setCreateOpen(true);
  }
  async function mutate(
    action: () => Promise<{ message: string }>,
    success?: () => void,
    confirmation?: string,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    readController.current?.abort();
    try {
      if (confirmation && !(await confirmPopup(confirmation))) return;
      const result = await action();
      if (!mounted.current) return;
      notifyPopup(result.message, { kind: 'success' });
      success?.();
      setReload((v) => v + 1);
    } catch (error: unknown) {
      if (mounted.current) {
        notifyPopup(getAdminApiError(error), { kind: 'error' });
        if ((error as { response?: { status?: number } }).response?.status === 409)
          setDecision(null);
        setReload((v) => v + 1);
      }
    } finally {
      busyRef.current = false;
      if (mounted.current) {
        setBusy(false);
        if (selectedRef.current) void loadThread(selectedRef.current);
      }
    }
  }
  function submitNew(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bookingId || subject.trim().length < 5 || content.trim().length < 10) {
      notifyPopup('Chọn đơn đặt phòng, nhập tiêu đề từ 5 ký tự và mô tả từ 10 ký tự.', {
        kind: 'warning',
      });
      return;
    }
    let created = '';
    void mutate(
      async () => {
        const result = await createBookingSupport({
          requestId: createId.current,
          bookingId,
          subject: subject.trim(),
          content: content.trim(),
          category: newCategory,
          priority: newPriority,
        });
        created = result.id;
        return result;
      },
      () => {
        setCreateOpen(false);
        setPage(1);
        navigate(`${location.pathname}?ticketId=${created}`);
      },
    );
  }
  function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedId || !reply.trim()) return;
    void mutate(
      () =>
        replyBookingSupport(selectedId, {
          messageId: replyId.current,
          content: reply.trim(),
        }),
      () => {
        setReply('');
        replyId.current = crypto.randomUUID();
      },
    );
  }
  function beginDecision(target: SupportState) {
    if (!detail || busyRef.current) return;
    setDecision(target);
    setDecisionPriority(detail.conversation.priority);
    setDecisionRevision(detail.conversation.revision);
    setDecisionReason(
      customer && target === 'CLOSED' && detail.conversation.state === 'RESOLVED'
        ? 'Vấn đề của tôi đã được giải quyết. Cảm ơn khách sạn.'
        : target === 'IN_PROGRESS'
          ? 'Khách sạn đã tiếp nhận và đang xử lý yêu cầu'
          : '',
    );
    actionId.current = crypto.randomUUID();
  }
  function commitDecision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision || !detail || decisionReason.trim().length < 5) {
      notifyPopup('Nhập ghi chú từ 5 ký tự.', { kind: 'warning' });
      return;
    }
    void mutate(
      () =>
        changeBookingSupportState(detail.conversation.id, {
          actionId: actionId.current,
          state: decision,
          expectedRevision: decisionRevision,
          reason: decisionReason.trim(),
          ...(!customer ? { priority: decisionPriority } : {}),
        }),
      () => setDecision(null),
      `Xác nhận chuyển yêu cầu sang “${customer ? CUSTOMER_STATES[decision] : STATES[decision]}”?`,
    );
  }
  const thread = detail?.conversation.id === selectedId ? detail.conversation : undefined;
  const canReopen =
    thread &&
    ['RESOLVED', 'CLOSED'].includes(thread.state) &&
    Date.now() -
      new Date(thread.closedAt ?? thread.resolvedAt ?? thread.updatedAt).getTime() <=
      7 * 86400000;
  const summary = list?.summary ?? EMPTY;

  function closeThread() {
    if (busyRef.current) return;
    readController.current?.abort();
    const query = new URLSearchParams(location.search);
    query.delete('ticketId');
    const suffix = query.toString();
    navigate(`${location.pathname}${suffix ? `?${suffix}` : ''}`, { replace: true });
  }

  function clearFilters() {
    setState('');
    setCategory('');
    setPriorityFilter('');
    setSearchInput('');
    setSearch('');
    setPage(1);
  }

  const hasFilters = Boolean(state || search || category || priorityFilter);
  const customerStateLabel = state === 'ACTIVE' ? 'Đang hỗ trợ' : state === 'HISTORY' ? 'Lịch sử đã kết thúc' : state ? CUSTOMER_STATES[state] : 'Tất cả yêu cầu';
  const threadContent = (
    <section
      className={customer ? 'bsp-thread bsp-customer-conversation' : 'bsp-thread'}
      aria-label="Nội dung trao đổi"
    >
      {!selectedId && (
        <div className="bsp-welcome">
          <span>✉</span>
          <h2>Mỗi trải nghiệm đều được lắng nghe</h2>
          <p>Chọn một yêu cầu để xem trao đổi và tiến độ xử lý.</p>
        </div>
      )}
      {selectedId && !detail && detailLoading && (
        <p className="bsp-empty" role="status">
          Đang tải cuộc trao đổi...
        </p>
      )}
      {selectedId && detailError && (
        <p className="bsp-empty">
          Không thể tải nội dung trao đổi.
          <button
            type="button"
            disabled={busy || detailLoading}
            onClick={() => void loadThread(selectedId)}
          >
            Thử lại
          </button>
        </p>
      )}
      {thread && detail && (
        <>
          <header className="bsp-thread-heading">
            <div>
              <span className={`bsp-badge bsp-badge--${thread.state.toLowerCase()}`}>
                {customer ? CUSTOMER_STATES[thread.state] : STATES[thread.state]}
              </span>
              <h2>{thread.subject}</h2>
              <p>
                {thread.hotelName} · {thread.bookingCode}
                {!customer && ` · ${thread.guestName}`}
              </p>
            </div>
            {(!customer || thread.priority !== 'NORMAL') && (
              <span
                className={`bsp-priority bsp-priority--${thread.priority.toLowerCase()}`}
              >
                {PRIORITIES[thread.priority]}
              </span>
            )}
          </header>
          <div className="bsp-thread-meta">
            <span>{CATEGORIES[thread.category]}</span>
            <span>Gửi {stamp(thread.createdAt)}</span>
            <Link to={`/invoices/${encodeURIComponent(thread.bookingId)}`}>
              Xem hóa đơn
            </Link>
          </div>
          {!admin && (
            <div className="bsp-thread-actions">
              {!customer && thread.state === 'OPEN' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => beginDecision('IN_PROGRESS')}
                >
                  Tiếp nhận
                </button>
              )}
              {!customer && ['OPEN', 'IN_PROGRESS'].includes(thread.state) && (
                <button
                  type="button"
                  disabled={busy}
                  className="bsp-primary"
                  onClick={() => beginDecision('RESOLVED')}
                >
                  Đánh dấu đã xử lý
                </button>
              )}
              {((customer && thread.state !== 'CLOSED') ||
                (!customer && thread.state === 'RESOLVED')) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => beginDecision('CLOSED')}
                >
                  {customer
                    ? thread.state === 'RESOLVED'
                      ? 'Vấn đề đã được giải quyết'
                      : 'Kết thúc yêu cầu'
                    : 'Xác nhận hoàn tất'}
                </button>
              )}
              {(customer ? canReopen : ['RESOLVED', 'CLOSED'].includes(thread.state)) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => beginDecision(customer ? 'OPEN' : 'IN_PROGRESS')}
                >
                  {customer ? 'Tôi cần hỗ trợ thêm' : 'Mở lại'}
                </button>
              )}
              {!customer && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => beginDecision(thread.state)}
                >
                  Đổi mức ưu tiên
                </button>
              )}
            </div>
          )}
          {admin && (
            <p className="bsp-hint">
              Đang xem lịch sử giám sát. STAFF của khách sạn tiếp nhận và phản hồi khách.
            </p>
          )}
          <div className="bsp-messages" aria-live="polite">
            {detail.messages.map((message) =>
              message.kind === 'STATUS' ? (
                <div key={message.id} className="bsp-timeline">
                  <span>
                    ● {message.senderName} · {stamp(message.createdAt)}
                  </span>
                  <strong>
                    {message.fromState &&
                      (customer ? CUSTOMER_STATES : STATES)[message.fromState]}{' '}
                    →{' '}
                    {message.toState &&
                      (customer ? CUSTOMER_STATES : STATES)[message.toState]}
                  </strong>
                  <p>{message.content}</p>
                </div>
              ) : (
                <article
                  key={message.id}
                  className={`bsp-message ${(customer ? message.sender === 'USER' : message.sender === 'STAFF') ? 'bsp-message--own' : ''}`}
                >
                  <div>
                    <strong>{message.senderName}</strong>
                    <span>{message.sender === 'STAFF' ? 'Khách sạn' : 'Khách hàng'}</span>
                  </div>
                  <p>{message.content}</p>
                  <time>{stamp(message.createdAt)}</time>
                </article>
              ),
            )}
            {detail.hasMore && (
              <button
                type="button"
                disabled={busy || detailLoading}
                onClick={() => {
                  void loadThread(selectedId);
                }}
              >
                Tải tiếp nội dung trao đổi
              </button>
            )}
            <div ref={messagesEnd} />
          </div>
          {!admin &&
            thread.state !== 'CLOSED' &&
            (!customer || thread.state !== 'RESOLVED' || canReopen) && (
              <form className="bsp-composer" onSubmit={sendReply}>
                <label htmlFor="support-reply">
                  {customer ? 'Tin nhắn của bạn' : 'Phản hồi'}
                  <textarea
                    id="support-reply"
                    rows={3}
                    maxLength={4000}
                    value={reply}
                    disabled={busy || detailLoading || detail.hasMore || detailError}
                    placeholder={
                      customer
                        ? 'Bạn muốn trao đổi thêm điều gì?'
                        : 'Nhập nội dung trao đổi...'
                    }
                    onChange={(e) => {
                      setReply(e.target.value);
                      replyId.current = crypto.randomUUID();
                    }}
                  />
                </label>
                <div>
                  <small>
                    {customer && thread.state === 'RESOLVED'
                      ? 'Phản hồi sẽ mở lại yêu cầu trong vòng 7 ngày kể từ khi xử lý.'
                      : 'Nội dung trao đổi được lưu trong lịch sử hỗ trợ.'}
                  </small>
                  <button
                    type="submit"
                    className="bsp-primary"
                    disabled={
                      busy ||
                      detailLoading ||
                      detail.hasMore ||
                      detailError ||
                      !reply.trim()
                    }
                  >
                    {busy ? 'Đang gửi...' : customer ? 'Gửi tin nhắn' : 'Gửi phản hồi →'}
                  </button>
                </div>
              </form>
            )}
          {thread.state === 'CLOSED' && (
            <p className="bsp-hint">
              {customer
                ? canReopen
                  ? 'Cuộc trao đổi đã kết thúc. Bạn có thể chọn “Tôi cần hỗ trợ thêm” trong vòng 7 ngày.'
                  : 'Cuộc trao đổi đã kết thúc. Nếu gặp vấn đề mới, hãy gửi một yêu cầu hỗ trợ mới.'
                : 'Yêu cầu đã đóng. Bạn có thể mở lại theo quyền và thời hạn của yêu cầu.'}
            </p>
          )}
        </>
      )}
    </section>
  );

  return (
    <main className={customer ? 'bsp-page bsp-customer' : 'bsp-page pms-page pms-support'}>
      {customer && (
        <>
          <nav className="bsp-breadcrumb" aria-label="Đường dẫn">
            <Link to="/">Trang chủ</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Trung tâm hỗ trợ</span>
          </nav>
          <header className="bsp-help-hero">
            <div className="bsp-hero-copy">
              <p className="bsp-hero-eyebrow">
                <SupportIcon name="chat" /> Luôn lắng nghe bạn
              </p>
              <h1>
                Chúng tôi có thể
                <br />
                giúp gì cho bạn?
              </h1>
              <p className="bsp-hero-description">
                Từ thông tin đặt phòng đến trải nghiệm lưu trú, gửi yêu cầu để trao đổi
                trực tiếp với khách sạn của bạn.
              </p>
              <div className="bsp-hero-actions">
                <button
                  type="button"
                  className="bsp-primary"
                  disabled={busy}
                  onClick={() => newRequest()}
                >
                  <SupportIcon name="chat" /> Gửi yêu cầu hỗ trợ
                </button>
                <Link to="/my-bookings">
                  Xem đơn đặt phòng <SupportIcon name="arrow" />
                </Link>
              </div>
            </div>
            <div className="bsp-hero-art" aria-hidden="true">
              <div className="bsp-art-orbit" />
              <div className="bsp-art-card">
                <span className="bsp-art-logo">
                  <SupportIcon name="chat" />
                </span>
                <strong>
                  Mỗi trải nghiệm
                  <br />
                  đều được lắng nghe.
                </strong>
                <span className="bsp-art-line" />
                <span className="bsp-art-line bsp-art-line--short" />
                <div className="bsp-art-footer">
                  <span>SH</span> Khách sạn của bạn
                </div>
              </div>
              <span className="bsp-art-tag">
                <SupportIcon name="check" /> Theo dõi tại một nơi
              </span>
              <span className="bsp-art-bubble">
                <SupportIcon name="clean" />
              </span>
            </div>
          </header>

          <section className="bsp-topics" aria-labelledby="bsp-topics-title">
            <div className="bsp-section-heading">
              <div>
                <h2 id="bsp-topics-title">Bạn cần hỗ trợ về điều gì?</h2>
                <p>Chọn chủ đề phù hợp để bắt đầu.</p>
              </div>
            </div>
            <div className="bsp-topic-grid">
              {HELP_TOPICS.map((topic) => (
                <button
                  type="button"
                  key={topic.category}
                  className="bsp-topic"
                  disabled={busy}
                  onClick={() => newRequest(topic.category)}
                >
                  <span className="bsp-topic-icon">
                    <SupportIcon name={topic.icon} />
                  </span>
                  <span>
                    <strong>{topic.title}</strong>
                    <small>{topic.description}</small>
                  </span>
                  <SupportIcon name="arrow" />
                </button>
              ))}
            </div>
          </section>
        </>
      )}
      {!customer && (
        <>
          <header className="bsp-heading">
            <div>
              <h1>
                {customer
                  ? 'Hỗ trợ & góp ý'
                  : admin
                    ? 'Giám sát hỗ trợ khách hàng'
                    : 'Chăm sóc khách hàng'}
              </h1>
              <p>
                {customer
                  ? 'Trao đổi với khách sạn về booking, phòng, dịch vụ và thanh toán.'
                  : admin
                    ? 'Theo dõi yêu cầu và lịch sử xử lý trên toàn nền tảng.'
                    : 'Tiếp nhận và phản hồi yêu cầu của khách trong các khách sạn bạn quản lý.'}
              </p>
            </div>
            <div className="bsp-actions">
              <button
                type="button"
                disabled={busy || loading}
                onClick={() => {
                  setReload((v) => v + 1);
                  if (selectedId) void loadThread(selectedId);
                }}
              >
                ↻ Làm mới
              </button>
              {customer && (
                <button
                  type="button"
                  className="bsp-primary"
                  disabled={busy}
                  onClick={() => newRequest()}
                >
                  ＋ Gửi yêu cầu
                </button>
              )}
            </div>
          </header>
          <section className="bsp-stats" aria-label="Tình hình hỗ trợ">
            {(Object.entries(STATES) as [SupportState, string][]).map(
              ([key, label], index) => (
                <button
                  type="button"
                  key={key}
                  className={`bsp-stat bsp-stat--${key.toLowerCase()} ${state === key ? 'bsp-stat--active' : ''}`}
                  disabled={busy}
                  onClick={() => {
                    setState(state === key ? '' : key);
                    setPage(1);
                  }}
                >
                  <span>
                    {['◷', '↻', '✓', '▣'][index]} {label}
                  </span>
                  <strong>{loading && !list ? '—' : summary[key]}</strong>
                </button>
              ),
            )}
          </section>
          <form
            className="bsp-filters"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(searchInput.trim());
              setPage(1);
              setReload((v) => v + 1);
            }}
          >
            <label>
              Tìm yêu cầu
              <input
                type="search"
                value={searchInput}
                maxLength={80}
                disabled={busy}
                placeholder="Tiêu đề, mã booking hoặc tên khách"
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </label>
            <label>
              Trạng thái
              <select
                value={state}
                disabled={busy}
                onChange={(e) => {
                  setState(e.target.value as SupportState | 'ACTIVE' | 'HISTORY' | '');
                  setPage(1);
                }}
              >
                <option value="">Tất cả trạng thái</option>
                <option value="ACTIVE">Đang hỗ trợ / chờ kết thúc</option>
                <option value="HISTORY">Lịch sử đã kết thúc</option>
                {Object.entries(STATES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Loại yêu cầu
              <select
                value={category}
                disabled={busy}
                onChange={(e) => {
                  setCategory(e.target.value as SupportCategory | '');
                  setPage(1);
                }}
              >
                <option value="">Tất cả loại</option>
                {Object.entries(CATEGORIES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Mức ưu tiên
              <select
                value={priorityFilter}
                disabled={busy}
                onChange={(e) => {
                  setPriorityFilter(e.target.value as SupportPriority | '');
                  setPage(1);
                }}
              >
                <option value="">Tất cả mức</option>
                {Object.entries(PRIORITIES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" disabled={busy}>
              Tìm kiếm
            </button>
          </form>
        </>
      )}
      {bookingFilter && (
        <div className="bsp-scope">
          {customer
            ? 'Đang xem hỗ trợ cho đơn đặt phòng đã chọn.'
            : 'Đang xem yêu cầu của booking đã chọn.'}{' '}
          <Link to={location.pathname}>
            {customer ? 'Xem tất cả yêu cầu' : 'Xem tất cả booking'}
          </Link>
        </div>
      )}
      <div className={customer ? 'bsp-customer-requests' : 'bsp-workspace'}>
        <section className="bsp-inbox" aria-label="Danh sách yêu cầu">
          {customer ? (
            <>
              <div className="bsp-section-heading bsp-requests-heading">
                <div>
                  <h2>Yêu cầu của bạn</h2>
                  <p>Xem phản hồi từ khách sạn và tiếp tục cuộc trao đổi.</p>
                </div>
                <button
                  type="button"
                  className="bsp-refresh-button"
                  disabled={busy || loading}
                  onClick={() => {
                    setReload((v) => v + 1);
                    if (selectedId) void loadThread(selectedId);
                  }}
                >
                  <SupportIcon name="refresh" /> {loading ? 'Đang tải...' : 'Làm mới'}
                </button>
              </div>
              <div className="bsp-request-toolbar">
                <nav className="bsp-status-tabs" aria-label="Lọc yêu cầu theo trạng thái">
                  <button
                    type="button"
                    aria-pressed={state === ''}
                    disabled={busy}
                    onClick={() => {
                      setState('');
                      setPage(1);
                    }}
                  >
                    Tất cả
                  </button>
                  {(Object.entries(CUSTOMER_STATES) as [SupportState, string][]).map(
                    ([key, label]) => (
                      <button
                        type="button"
                        key={key}
                        aria-pressed={state === key}
                        disabled={busy}
                        onClick={() => {
                          setState(key);
                          setPage(1);
                        }}
                      >
                        {label}
                      </button>
                    ),
                  )}
                </nav>
                <form
                  className="bsp-customer-search"
                  role="search"
                  onSubmit={(event) => {
                    event.preventDefault();
                    setSearch(searchInput.trim());
                    setPage(1);
                  }}
                >
                  <label htmlFor="bsp-customer-search" className="bsp-sr-only">
                    Tìm yêu cầu của bạn
                  </label>
                  <input
                    id="bsp-customer-search"
                    type="search"
                    value={searchInput}
                    maxLength={80}
                    disabled={busy}
                    placeholder="Tìm tiêu đề hoặc mã đặt phòng..."
                    onChange={(event) => setSearchInput(event.target.value)}
                  />
                  <button type="submit" disabled={busy} aria-label="Tìm yêu cầu">
                    <SupportIcon name="search" />
                  </button>
                </form>
              </div>
              {hasFilters && (
                <div className="bsp-filter-summary">
                  <span>
                    {customerStateLabel}
                    {search ? ` · “${search}”` : ''}
                  </span>
                  <button type="button" disabled={busy} onClick={clearFilters}>
                    Bỏ bộ lọc
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="bsp-panel-heading">
              <h2>Hộp yêu cầu</h2>
              <span>{list?.meta.total ?? 0} yêu cầu</span>
            </div>
          )}
          {loading && (
            <p className="bsp-empty" role="status">
              Đang tải danh sách...
            </p>
          )}
          {!loading && listError && (
            <div className="bsp-empty">
              <b>Chưa tải được yêu cầu của bạn</b>
              <p>Vui lòng thử lại sau ít phút.</p>
              <button
                type="button"
                className="bsp-retry-button"
                disabled={busy}
                onClick={() => setReload((v) => v + 1)}
              >
                Thử lại
              </button>
            </div>
          )}
          {!loading && !listError && list?.data.length === 0 && (
            <div className="bsp-empty bsp-customer-empty">
              {customer && (
                <span className="bsp-empty-icon">
                  <SupportIcon name={hasFilters ? 'search' : 'chat'} />
                </span>
              )}
              <h3>
                {customer && hasFilters
                  ? 'Chưa tìm thấy yêu cầu phù hợp'
                  : 'Chưa có yêu cầu hỗ trợ nào'}
              </h3>
              <p>
                {customer
                  ? hasFilters
                    ? 'Thử thay đổi từ khóa hoặc xem lại tất cả yêu cầu của bạn.'
                    : 'Nếu cần giúp đỡ trong chuyến đi, hãy gửi yêu cầu. Cuộc trao đổi với khách sạn sẽ được lưu tại đây.'
                  : 'Yêu cầu trong phạm vi quản lý sẽ xuất hiện tại đây.'}
              </p>
              {customer && (
                <button
                  type="button"
                  className={hasFilters ? 'bsp-secondary-button' : 'bsp-primary'}
                  disabled={busy}
                  onClick={() => (hasFilters ? clearFilters() : newRequest())}
                >
                  {hasFilters ? 'Xem tất cả yêu cầu' : 'Gửi yêu cầu đầu tiên'}
                </button>
              )}
            </div>
          )}
          {list?.data.map((row) =>
            customer ? (
              <button
                type="button"
                key={row.id}
                disabled={busy}
                className="bsp-customer-ticket"
                onClick={() => openThread(row.id)}
                aria-label={`Xem yêu cầu: ${row.subject}`}
              >
                <span className="bsp-request-icon">
                  <SupportIcon
                    name={
                      HELP_TOPICS.find((topic) => topic.category === row.category)
                        ?.icon ?? 'chat'
                    }
                  />
                </span>
                <span className="bsp-request-info">
                  <span className="bsp-request-category">{CATEGORIES[row.category]}</span>
                  <strong>{row.subject}</strong>
                  <span>
                    {row.hotelName} <span aria-hidden="true">·</span> {row.bookingCode}
                  </span>
                  <time dateTime={row.updatedAt}>Cập nhật {stamp(row.updatedAt)}</time>
                </span>
                <span className="bsp-request-end">
                  <span className={`bsp-badge bsp-badge--${row.state.toLowerCase()}`}>
                    {CUSTOMER_STATES[row.state]}
                  </span>
                  <span className="bsp-open-request">
                    Xem trao đổi <SupportIcon name="arrow" />
                  </span>
                </span>
              </button>
            ) : (
              <button
                type="button"
                key={row.id}
                disabled={busy}
                className={`bsp-ticket ${selectedId === row.id ? 'bsp-ticket--selected' : ''}`}
                onClick={() => openThread(row.id)}
              >
                <div>
                  <span className={`bsp-badge bsp-badge--${row.state.toLowerCase()}`}>
                    {STATES[row.state]}
                  </span>
                  <span
                    className={`bsp-priority bsp-priority--${row.priority.toLowerCase()}`}
                  >
                    {PRIORITIES[row.priority]}
                  </span>
                </div>
                <h3>{row.subject}</h3>
                <p>
                  {row.bookingCode} · {row.hotelName}
                </p>
                {!customer && <p>{row.guestName}</p>}
                <footer>
                  <span>{CATEGORIES[row.category]}</span>
                  <time>{stamp(row.updatedAt)}</time>
                </footer>
              </button>
            ),
          )}
          {list && list.meta.totalPages > 1 && (
            <nav className="bsp-pagination" aria-label="Phân trang hỗ trợ">
              <button
                type="button"
                disabled={busy || loading || page <= 1}
                onClick={() => setPage((v) => v - 1)}
              >
                Trước
              </button>
              <span>
                {page}/{list.meta.totalPages}
              </span>
              <button
                type="button"
                disabled={busy || loading || page >= list.meta.totalPages}
                onClick={() => setPage((v) => v + 1)}
              >
                Sau
              </button>
            </nav>
          )}
        </section>
        {!customer && !admin && threadContent}
      </div>

      {customer && (
        <section className="bsp-help-bottom" aria-labelledby="bsp-faq-title">
          <div className="bsp-help-booking">
            <span className="bsp-topic-icon">
              <SupportIcon name="booking" />
            </span>
            <h2>Cần xem lại thông tin chuyến đi?</h2>
            <p>
              Kiểm tra lịch lưu trú, trạng thái thanh toán và các thông tin đặt phòng của
              bạn.
            </p>
            <Link to="/my-bookings">
              Đơn đặt phòng của tôi <SupportIcon name="arrow" />
            </Link>
            <small>
              Nếu cần trợ giúp ngay khi đang lưu trú, hãy liên hệ trực tiếp lễ tân khách
              sạn.
            </small>
          </div>
          <div className="bsp-faq">
            <h2 id="bsp-faq-title">Thông tin hữu ích</h2>
            <details>
              <summary>Làm thế nào để gửi yêu cầu hỗ trợ?</summary>
              <p>
                Chọn một chủ đề hoặc nhấn “Gửi yêu cầu hỗ trợ”, chọn đơn đặt phòng liên
                quan và mô tả vấn đề. Yêu cầu sẽ được gửi đến khách sạn của đơn đặt phòng
                đó.
              </p>
            </details>
            <details>
              <summary>Tôi xem phản hồi của khách sạn ở đâu?</summary>
              <p>
                Mở yêu cầu trong danh sách phía trên để xem và gửi tin nhắn. Bạn cũng có
                thể mở cuộc trao đổi từ thông báo trên biểu tượng chuông.
              </p>
            </details>
            <details>
              <summary>Gửi yêu cầu có tự hủy phòng hoặc hoàn tiền không?</summary>
              <p>
                Yêu cầu hỗ trợ dùng để trao đổi với khách sạn. Hủy đặt phòng và hoàn tiền
                cần được xử lý theo điều kiện đặt phòng và thanh toán của bạn.
              </p>
            </details>
          </div>
        </section>
      )}

      {(customer || admin) && selectedId && (
        <PopupDialog title={admin ? "Chi tiết yêu cầu hỗ trợ" : "Trao đổi với khách sạn"} onClose={closeThread} busy={busy}>
          {admin ? <div className="admin-support-popup">{threadContent}</div> : threadContent}
        </PopupDialog>
      )}

      {createOpen && customer && (
        <PopupDialog
          title="Gửi yêu cầu hỗ trợ"
          onClose={() => setCreateOpen(false)}
          busy={busy}
        >
          <form className="bsp-modal bsp-customer-form" onSubmit={submitNew}>
            <p className="bsp-hint">
              Chọn đơn đặt phòng và mô tả điều bạn cần giúp đỡ. Khách sạn sẽ phản hồi
              trong cuộc trao đổi của bạn.
            </p>
            <label>
              Đơn đặt phòng cần hỗ trợ
              <select
                value={bookingId}
                required
                disabled={busy || bookingsLoading}
                onChange={(e) => {
                  setBookingId(e.target.value);
                  createId.current = crypto.randomUUID();
                }}
              >
                <option value="">
                  {bookingsLoading
                    ? 'Đang tải đơn đặt phòng...'
                    : 'Chọn đơn đặt phòng của bạn'}
                </option>
                {bookingId && !ownBookings.some((b) => b.id === bookingId) && (
                  <option value={bookingId}>Đơn được chọn từ Đặt phòng của tôi</option>
                )}
                {ownBookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} · {b.hotel.name}
                  </option>
                ))}
              </select>
            </label>
            {bookingPage < bookingPages && (
              <button
                type="button"
                disabled={busy || bookingsLoading}
                onClick={() => setBookingPage((v) => v + 1)}
              >
                Xem thêm đơn đặt phòng
              </button>
            )}
            {!bookingsLoading && ownBookings.length === 0 && !bookingId && (
              <p className="bsp-hint">
                Bạn cần có đơn đặt phòng để gửi yêu cầu.{' '}
                <Link to="/my-bookings">Xem đặt phòng</Link>
              </p>
            )}
            <label>
              Bạn cần hỗ trợ về
              <select
                value={newCategory}
                disabled={busy}
                onChange={(e) => {
                  setNewCategory(e.target.value as SupportCategory);
                  createId.current = crypto.randomUUID();
                }}
              >
                {Object.entries(CATEGORIES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <details className="bsp-extra-options">
              <summary>Yêu cầu của bạn cần được ưu tiên?</summary>
              <label>
                Mức độ cần hỗ trợ
                <select
                  value={newPriority}
                  disabled={busy}
                  onChange={(e) => {
                    setNewPriority(e.target.value as SupportPriority);
                    createId.current = crypto.randomUUID();
                  }}
                >
                  {Object.entries(PRIORITIES).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>

              <small>
                Với tình huống cần trợ giúp ngay, hãy liên hệ trực tiếp lễ tân khách sạn.
              </small>
            </details>

            <label>
              Tiêu đề yêu cầu
              <input
                required
                minLength={5}
                maxLength={180}
                value={subject}
                disabled={busy}
                placeholder="Ví dụ: Cần hỗ trợ điều hòa phòng 302"
                onChange={(e) => {
                  setSubject(e.target.value);
                  createId.current = crypto.randomUUID();
                }}
              />
            </label>
            <label>
              Mô tả vấn đề
              <textarea
                required
                minLength={10}
                maxLength={4000}
                rows={5}
                value={content}
                disabled={busy}
                placeholder="Mô tả vấn đề, thời điểm xảy ra và điều bạn cần được hỗ trợ..."
                onChange={(e) => {
                  setContent(e.target.value);
                  createId.current = crypto.randomUUID();
                }}
              />
            </label>
            <div className="bsp-actions">
              <button type="button" disabled={busy} onClick={() => setCreateOpen(false)}>
                Hủy
              </button>
              <button
                type="submit"
                className="bsp-primary"
                disabled={busy || bookingsLoading}
              >
                {busy ? 'Đang gửi...' : 'Gửi đến khách sạn'}
              </button>
            </div>
          </form>
        </PopupDialog>
      )}
      {decision && thread && (
        <PopupDialog
          title={
            customer
              ? decision === 'OPEN'
                ? 'Tiếp tục nhận hỗ trợ'
                : 'Kết thúc yêu cầu hỗ trợ'
              : 'Cập nhật yêu cầu'
          }
          onClose={() => setDecision(null)}
          busy={busy}
        >
          <form className="bsp-modal" onSubmit={commitDecision}>
            <h3>{thread.subject}</h3>
            <p>
              {customer ? 'Yêu cầu của bạn:' : 'Trạng thái:'}{' '}
              <b>
                {(customer ? CUSTOMER_STATES : STATES)[thread.state]} →{' '}
                {(customer ? CUSTOMER_STATES : STATES)[decision]}
              </b>
            </p>
            {!customer && (
              <label>
                Mức ưu tiên
                <select
                  value={decisionPriority}
                  disabled={busy}
                  onChange={(e) => {
                    setDecisionPriority(e.target.value as SupportPriority);
                    actionId.current = crypto.randomUUID();
                  }}
                >
                  {Object.entries(PRIORITIES).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {customer ? 'Chia sẻ thêm với khách sạn' : 'Ghi chú / lý do'}
              <textarea
                required
                minLength={5}
                maxLength={1000}
                rows={4}
                value={decisionReason}
                disabled={busy}
                onChange={(e) => {
                  setDecisionReason(e.target.value);
                  actionId.current = crypto.randomUUID();
                }}
              />
            </label>
            <p className="bsp-hint">
              Cập nhật này áp dụng cho yêu cầu hỗ trợ. Việc hủy booking hoặc hoàn tiền
              được xử lý trong nghiệp vụ đặt phòng/thanh toán.
            </p>
            <div className="bsp-actions">
              <button type="button" disabled={busy} onClick={() => setDecision(null)}>
                Hủy
              </button>
              <button type="submit" className="bsp-primary" disabled={busy}>
                {busy ? 'Đang lưu...' : customer ? 'Xác nhận' : 'Lưu cập nhật'}
              </button>
            </div>
          </form>
        </PopupDialog>
      )}
    </main>
  );
}