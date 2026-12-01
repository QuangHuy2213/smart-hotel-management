import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  cancelBookingChange,
  decideBookingChange,
  getBookingChanges,
  previewBookingChange,
  sendBookingChange,
  type BookingChangeQuote,
  type BookingChangeRequest,
  type BookingChangesResponse,
  type BookingChangeStatus,
} from '../services/booking.service';
import { useAuthStore } from '../stores/auth.store';
import { confirmPopup, notifyPopup, PopupDialog } from './RealtimeToast';
import './BookingChangeDialog.css';

const LABELS: Record<BookingChangeStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
  CANCELLED: 'Đã rút',
  EXPIRED: 'Hết hạn',
};
const money = (value: string) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Number(value));
const day = (value: string) => value.slice(0, 10).split('-').reverse().join('/');
const timestamp = (value: string) => new Date(value).toLocaleString('vi-VN');

function QuoteSummary({ quote }: { quote: BookingChangeQuote }) {
  const delta = Number(quote.difference);
  return (
    <section className="bchange-quote" aria-label="Chi phí đổi lịch">
      <div className="bchange-dates">
        <div>
          <span>Lịch hiện tại</span>
          <strong>
            {day(quote.oldCheckIn)} → {day(quote.oldCheckOut)}
          </strong>
        </div>
        <div>
          <span>Lịch đề nghị · {quote.nights} đêm</span>
          <strong>
            {day(quote.checkIn)} → {day(quote.checkOut)}
          </strong>
        </div>
      </div>
      <dl className="bchange-prices">
        <div>
          <dt>Tiền phòng lịch mới</dt>
          <dd>{money(quote.subtotal)}</dd>
        </div>
        <div>
          <dt>Ưu đãi đã áp dụng</dt>
          <dd>−{money(quote.discountAmount)}</dd>
        </div>
        <div>
          <dt>Tổng tiền hiện tại</dt>
          <dd>{money(quote.oldTotalAmount)}</dd>
        </div>
        <div className="bchange-total">
          <dt>Tổng tiền sau đổi lịch</dt>
          <dd>{money(quote.totalAmount)}</dd>
        </div>
        <div className="bchange-difference">
          <dt>Chênh lệch</dt>
          <dd>
            {delta > 0 ? '+' : ''}
            {money(quote.difference)}
          </dd>
        </div>
      </dl>
      <p className="bchange-note">
        {quote.paymentMode === 'PAID'
          ? 'Đã thanh toán đủ; yêu cầu này không thay đổi tổng tiền đã thu.'
          : 'Tiền mặt chưa thu; nếu được duyệt, số tiền cần thanh toán sẽ cập nhật theo lịch mới.'}
      </p>
      <details className="bchange-breakdown">
        <summary>Xem giá từng phòng, từng đêm</summary>
        {quote.details.map((room) => (
          <div key={room.id}>
            <h4>
              Phòng {room.roomNumber} · {room.roomTypeName}
            </h4>
            <ul>
              {room.nightlyPrices.map((night) => (
                <li key={night.date}>
                  <span>{day(night.date)}</span>
                  <strong>{money(night.price)}</strong>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </details>
    </section>
  );
}

interface Props {
  bookingId?: string;
  customerMode?: boolean;
  onClose: () => void;
  onChanged: () => void;
  onOpenBooking?: (id: string) => void;
}

export default function BookingChangeDialog({
  bookingId,
  customerMode = false,
  onClose,
  onChanged,
  onOpenBooking,
}: Props) {
  const actorKey = useAuthStore((s) => `${s.user?.id}:${s.user?.role}`);
  const canDecide = useAuthStore((s) => s.user?.role === 'STAFF') && !customerMode;
  const [response, setResponse] = useState<BookingChangesResponse | null>(null);
  const [status, setStatus] = useState<BookingChangeStatus | ''>(
    customerMode ? '' : 'PENDING',
  );
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [hasPending, setHasPending] = useState(false);
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{
    quote: BookingChangeQuote;
    quoteHash: string;
  } | null>(null);
  const [decision, setDecision] = useState<{
    row: BookingChangeRequest;
    action: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const mounted = useRef(true);
  const previewController = useRef<AbortController | null>(null);
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      previewController.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setResponse(null);
    const listRequest = getBookingChanges(
      customerMode,
      {
        page,
        bookingId,
        status: status || undefined,
      },
      controller.signal,
    );
    const pendingRequest =
      customerMode && bookingId
        ? getBookingChanges(
            true,
            { page: 1, bookingId, status: 'PENDING' },
            controller.signal,
          )
        : Promise.resolve(null);
    void Promise.all([listRequest, pendingRequest])
      .then(([result, pendingResult]) => {
        if (controller.signal.aborted) return;
        setResponse(result);
        setHasPending((pendingResult?.meta.total ?? 0) > 0);
        if (page > Math.max(1, result.meta.totalPages))
          setPage(Math.max(1, result.meta.totalPages));
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setFailed(true);
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [bookingId, customerMode, page, status, reload, actorKey]);

  useEffect(() => {
    const refresh = (event: Event) => {
      if (lock.current) return;
      if (event.type === 'realtime:notification-new') {
        const payload = event instanceof CustomEvent ? event.detail : null;
        if (
          typeof payload?.data?.eventType !== 'string' ||
          !payload.data.eventType.startsWith('booking.change_')
        )
          return;
      }
      setReload((v) => v + 1);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('realtime:notification-new', refresh);
    const timer = window.setInterval(() => {
      if (!document.hidden && !lock.current) setReload((v) => v + 1);
    }, 60000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('realtime:notification-new', refresh);
    };
  }, []);

  function invalidatePreview() {
    previewController.current?.abort();
    setPreview(null);
    requestId.current = crypto.randomUUID();
  }

  async function getQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!bookingId || lock.current) return;
    if (!checkIn || !checkOut || checkOut <= checkIn) {
      notifyPopup('Chọn ngày trả phòng sau ngày nhận phòng.', { kind: 'warning' });
      return;
    }
    lock.current = true;
    setWorking(true);
    setPreview(null);
    const controller = new AbortController();
    previewController.current = controller;
    try {
      const result = await previewBookingChange(
        bookingId,
        { checkIn, checkOut },
        controller.signal,
      );
      if (!controller.signal.aborted && mounted.current) setPreview(result);
    } catch (error: unknown) {
      if (!controller.signal.aborted)
        notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  async function mutate(message: string, action: () => Promise<{ message: string }>) {
    if (lock.current) return;
    lock.current = true;
    setWorking(true);
    try {
      if (!(await confirmPopup(message))) return;
      const result = await action();
      if (!mounted.current) return;
      notifyPopup(result.message, { kind: 'success' });
      setPreview(null);
      setDecision(null);
      setDecisionReason('');
      setReload((v) => v + 1);
      onChanged();
    } catch (error: unknown) {
      if (!mounted.current) return;
      notifyPopup(getAdminApiError(error), { kind: 'error' });
      setPreview(null);
      setReload((v) => v + 1);
    } finally {
      lock.current = false;
      if (mounted.current) setWorking(false);
    }
  }

  function submitRequest() {
    if (!bookingId || !preview) return;
    if (reason.trim().length < 5 || reason.trim().length > 500) {
      notifyPopup('Nhập lý do từ 5 đến 500 ký tự.', { kind: 'warning' });
      return;
    }
    void mutate(
      'Gửi yêu cầu đổi lịch này đến khách sạn? Lịch cũ được giữ đến khi duyệt.',
      () =>
        sendBookingChange(bookingId, {
          requestId: requestId.current,
          checkIn,
          checkOut,
          expectedQuoteHash: preview.quoteHash,
          reason: reason.trim(),
        }),
    );
  }

  const pending = hasPending || response?.data.some((row) => row.status === 'PENDING');
  return (
    <PopupDialog
      title={customerMode ? 'Đổi lịch đặt phòng' : 'Yêu cầu đổi lịch'}
      onClose={onClose}
      busy={working}
    >
      <div className="bchange">
        <p className="bchange-intro">
          {customerMode
            ? 'Khách sạn xem xét ngày mới và báo kết quả. Giữ nguyên khách sạn, hạng phòng và các phòng đã đặt.'
            : canDecide
              ? 'Duyệt lịch mới sau khi kiểm tra giá và phòng trống. Lịch cũ chỉ thay đổi khi phê duyệt thành công.'
              : 'Theo dõi yêu cầu trong toàn nền tảng. Nhân viên được gán khách sạn thực hiện duyệt hoặc từ chối.'}
        </p>

        {customerMode && bookingId && !loading && !failed && !pending && (
          <form
            className="bchange-form"
            onSubmit={(event) => {
              void getQuote(event);
            }}
          >
            <h3>Chọn lịch mới</h3>
            <div className="bchange-fields">
              <label>
                Ngày nhận phòng
                <input
                  type="date"
                  required
                  min={today}
                  value={checkIn}
                  disabled={working}
                  onChange={(event) => {
                    setCheckIn(event.target.value);
                    invalidatePreview();
                  }}
                />
              </label>
              <label>
                Ngày trả phòng
                <input
                  type="date"
                  required
                  min={checkIn || today}
                  value={checkOut}
                  disabled={working}
                  onChange={(event) => {
                    setCheckOut(event.target.value);
                    invalidatePreview();
                  }}
                />
              </label>
            </div>
            <label>
              Lý do đổi lịch
              <textarea
                rows={3}
                maxLength={500}
                value={reason}
                disabled={working}
                placeholder="Ví dụ: Tôi cần dời chuyến đi sang tuần sau..."
                onChange={(event) => {
                  setReason(event.target.value);
                  requestId.current = crypto.randomUUID();
                }}
              />
            </label>
            <button type="submit" disabled={working} className="bchange-primary">
              {working ? 'Đang xử lý...' : 'Kiểm tra phòng và xem giá'}
            </button>
            <p className="bchange-note">
              Tối đa 30 đêm, gửi trước giờ nhận phòng. Booking đã trả tiền chỉ đổi sang
              lịch cùng tổng tiền.
            </p>
          </form>
        )}

        {customerMode && bookingId && pending && !loading && (
          <p className="bchange-note">
            Booking đang có yêu cầu chờ xử lý. Bạn có thể xem hoặc rút yêu cầu trong bộ lọc
            Chờ duyệt bên dưới.
          </p>
        )}
        {preview && !pending && (
          <div className="bchange-preview">
            <h3>
              {preview.quote.bookingCode} · {preview.quote.hotelName}
            </h3>
            <QuoteSummary quote={preview.quote} />
            <button
              type="button"
              className="bchange-primary"
              disabled={working}
              onClick={submitRequest}
            >
              Gửi yêu cầu đổi lịch
            </button>
          </div>
        )}

        <div className="bchange-list-heading">
          <h3>
            {customerMode ? 'Yêu cầu của tôi' : 'Hộp yêu cầu'}
            {response ? ` (${response.meta.total})` : ''}
          </h3>
          <select
            aria-label="Lọc trạng thái yêu cầu"
            disabled={working}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as BookingChangeStatus | '');
              setPage(1);
              setDecision(null);
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {Object.entries(LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={working || loading}
            onClick={() => setReload((v) => v + 1)}
          >
            Làm mới
          </button>
        </div>
        {loading && (
          <p className="bchange-empty" role="status">
            Đang tải yêu cầu...
          </p>
        )}
        {!loading && failed && (
          <p className="bchange-empty">Chưa tải được yêu cầu. Nhấn Làm mới để thử lại.</p>
        )}
        {!loading && !failed && response?.data.length === 0 && (
          <p className="bchange-empty">Chưa có yêu cầu trong bộ lọc này.</p>
        )}
        {!loading &&
          response?.data.map((row) => (
            <article key={row.id} className="bchange-card">
              <header>
                <div>
                  <strong>{row.bookingCode}</strong>
                  <p>
                    {row.hotelName} · {row.guestName}
                  </p>
                </div>
                <span
                  className={`bchange-status bchange-status--${row.status.toLowerCase()}`}
                >
                  {LABELS[row.status]}
                </span>
              </header>
              <p className="bchange-note">Báo giá lưu tại thời điểm gửi yêu cầu.</p>
              <QuoteSummary quote={row.quote} />
              <p className="bchange-reason">
                <b>Lý do của khách:</b> {row.reason}
              </p>
              {row.decisionReason && (
                <p className="bchange-reason">
                  <b>Phản hồi của khách sạn:</b> {row.decisionReason}
                </p>
              )}
              <small>
                Gửi {timestamp(row.createdAt)} ·{' '}
                {row.status === 'PENDING'
                  ? `Hạn xử lý ${timestamp(row.expiresAt)}`
                  : row.decidedAt
                    ? `Xử lý ${timestamp(row.decidedAt)}`
                    : `Hạn ${timestamp(row.expiresAt)}`}
              </small>
              <div className="bchange-actions">
                {onOpenBooking && (
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => onOpenBooking(row.bookingId)}
                  >
                    Mở booking
                  </button>
                )}
                {customerMode && row.status === 'PENDING' && (
                  <button
                    type="button"
                    disabled={working}
                    onClick={() => {
                      void mutate('Rút yêu cầu đổi lịch này?', () =>
                        cancelBookingChange(row.id),
                      );
                    }}
                  >
                    Rút yêu cầu
                  </button>
                )}
                {canDecide && row.status === 'PENDING' && (
                  <>
                    <button
                      type="button"
                      disabled={working}
                      className="bchange-primary"
                      onClick={() => {
                        setDecision({ row, action: 'APPROVE' });
                        setDecisionReason('Đồng ý đổi lịch theo yêu cầu của khách');
                      }}
                    >
                      Duyệt đổi lịch
                    </button>
                    <button
                      type="button"
                      disabled={working}
                      className="bchange-danger"
                      onClick={() => {
                        setDecision({ row, action: 'REJECT' });
                        setDecisionReason('');
                      }}
                    >
                      Từ chối
                    </button>
                  </>
                )}
              </div>
              {decision?.row.id === row.id && row.status === 'PENDING' && (
                <div className="bchange-decision">
                  <label>
                    {decision.action === 'APPROVE'
                      ? 'Ghi chú phê duyệt'
                      : 'Lý do từ chối'}
                    <textarea
                      rows={3}
                      maxLength={500}
                      value={decisionReason}
                      disabled={working}
                      onChange={(event) => setDecisionReason(event.target.value)}
                    />
                  </label>
                  <div className="bchange-actions">
                    <button
                      type="button"
                      disabled={working}
                      onClick={() => setDecision(null)}
                    >
                      Đóng quyết định
                    </button>
                    <button
                      type="button"
                      disabled={working}
                      className="bchange-primary"
                      onClick={() => {
                        if (decisionReason.trim().length < 5) {
                          notifyPopup('Nhập lý do hoặc ghi chú từ 5 đến 500 ký tự.', {
                            kind: 'warning',
                          });
                          return;
                        }
                        void mutate(
                          decision.action === 'APPROVE'
                            ? `Duyệt đổi lịch booking ${row.bookingCode}? Hệ thống sẽ kiểm tra lại phòng và giá.`
                            : `Từ chối yêu cầu của booking ${row.bookingCode}?`,
                          () =>
                            decideBookingChange(row.id, {
                              action: decision.action,
                              reason: decisionReason.trim(),
                              expectedRevision: row.revision,
                            }),
                        );
                      }}
                    >
                      Xác nhận {decision.action === 'APPROVE' ? 'duyệt' : 'từ chối'}
                    </button>
                  </div>
                </div>
              )}
            </article>
          ))}
        {response && response.meta.totalPages > 1 && (
          <nav className="bchange-pagination" aria-label="Phân trang yêu cầu">
            <button
              type="button"
              disabled={working || loading || page === 1}
              onClick={() => setPage((v) => v - 1)}
            >
              Trước
            </button>
            <span>
              Trang {page}/{response.meta.totalPages}
            </span>
            <button
              type="button"
              disabled={working || loading || page >= response.meta.totalPages}
              onClick={() => setPage((v) => v + 1)}
            >
              Sau
            </button>
          </nav>
        )}
      </div>
    </PopupDialog>
  );
}