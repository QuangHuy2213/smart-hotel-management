import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getMyBookings } from '../services/booking.service';
import {
  CANCELLATION_LABELS,
  TRANSFER_LABELS,
  decideCancellation,
  experienceMoney as money,
  experienceTime as time,
  getCancellationQuote,
  getCancellations,
  recordRefund,
  requestCancellation,
  sendVnpayRefund,
  withdrawCancellation,
  type ApiPage,
  type CancellationQuote,
  type CancellationRequest,
  type CancellationState,
  type RefundTransfer,
} from '../services/experience.service';
import { useAuthStore } from '../stores/auth.store';
import type { CustomerBooking } from '../types/booking.types';
import '../styles/guest-experience.css';
import './CancellationsPage.css';

export default function CancellationsPage() {
  const user = useAuthStore((s) => s.user);
  const customer = user?.role === 'CUSTOMER';
  const staff = user?.role === 'STAFF';
  const admin = user?.role === 'ADMIN';
  const location = useLocation();
  const selectedBooking = new URLSearchParams(location.search).get('bookingId') ?? '';
  const [response, setResponse] = useState<ApiPage<CancellationRequest> | null>(null);
  const [state, setState] = useState<CancellationState | ''>(staff ? 'REQUESTED' : '');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const lock = useRef(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [bookingId, setBookingId] = useState(selectedBooking);
  const [ownBookings, setOwnBookings] = useState<CustomerBooking[]>([]);
  const [bookingPage, setBookingPage] = useState(1);
  const [bookingPages, setBookingPages] = useState(1);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [quote, setQuote] = useState<CancellationQuote | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [reason, setReason] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const [decision, setDecision] = useState<{
    row: CancellationRequest;
    action: 'APPROVE' | 'REJECT';
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [transfer, setTransfer] = useState<RefundTransfer | null>(null);
  const [reference, setReference] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [channel, setChannel] = useState<'CASH' | 'BANK_TRANSFER' | 'VNPAY'>(
    'BANK_TRANSFER',
  );
  const [outcome, setOutcome] = useState<'SUCCESS' | 'FAILED'>('SUCCESS');
  const actorKey = `${user?.id}:${user?.role}`;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getCancellations(
      { page, bookingId: selectedBooking || undefined, state: state || undefined },
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setResponse(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setResponse(null);
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, state, reload, selectedBooking, actorKey]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden && !lock.current) setReload((v) => v + 1);
    };
    const timer = window.setInterval(refresh, 20000);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  useEffect(() => {
    if (!customer || !createOpen) return;
    let active = true;
    setBookingsLoading(true);
    void getMyBookings({ page: bookingPage, limit: 20 })
      .then((value) => {
        if (!active) return;
        setOwnBookings((old) =>
          bookingPage === 1
            ? value.data
            : [...new Map([...old, ...value.data].map((b) => [b.id, b])).values()],
        );
        setBookingPages(value.meta.totalPages);
      })
      .catch((error: unknown) => {
        if (active) notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (active) setBookingsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [customer, createOpen, bookingPage, actorKey]);
  useEffect(() => {
    setQuote(null);
    if (!bookingId || !createOpen) return;
    const controller = new AbortController();
    setQuoteLoading(true);
    void getCancellationQuote(bookingId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setQuote(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setQuoteLoading(false);
      });
    return () => controller.abort();
  }, [bookingId, createOpen, actorKey]);

  async function run(
    action: () => Promise<{ message: string }>,
    after?: () => void,
    confirmation?: string,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (confirmation && !(await confirmPopup(confirmation))) return;
      const result = await action();
      notifyPopup(result.message, { kind: 'success' });
      after?.();
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
      setReload((v) => v + 1);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function openCreate() {
    setBookingId(selectedBooking);
    setReason('');
    setQuote(null);
    setBookingPage(1);
    requestId.current = crypto.randomUUID();
    setCreateOpen(true);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!quote || reason.trim().length < 5) {
      notifyPopup('Chọn đơn đặt phòng và nhập lý do ít nhất 5 ký tự.', {
        kind: 'warning',
      });
      return;
    }
    void run(
      () =>
        requestCancellation({
          bookingId,
          requestId: requestId.current,
          quoteHash: quote.quoteHash,
          reason: reason.trim(),
        }),
      () => setCreateOpen(false),
      'Gửi yêu cầu hủy đến khách sạn? Booking vẫn được giữ trong lúc chờ duyệt.',
    );
  }
  function submitDecision(event: FormEvent) {
    event.preventDefault();
    if (!decision) return;
    void run(
      () =>
        decideCancellation(decision.row.id, {
          action: decision.action,
          expectedRevision: decision.row.revision,
          reason: decisionReason.trim(),
          ...(decision.action === 'APPROVE' ? { approvedAmount } : {}),
        }),
      () => setDecision(null),
      decision.action === 'APPROVE'
        ? 'Duyệt hủy sẽ giải phóng phòng và tạo nghĩa vụ hoàn tiền. Tiền chỉ được ghi nhận hoàn khi giao dịch thực tế hoàn tất.'
        : 'Từ chối yêu cầu và giữ nguyên booking?',
    );
  }
  function submitTransfer(event: FormEvent) {
    event.preventDefault();
    if (!transfer) return;
    void run(
      () =>
        recordRefund(transfer.id, {
          expectedRevision: transfer.revision,
          outcome,
          channel,
          reference: reference.trim(),
          reason: transferReason.trim(),
        }),
      () => setTransfer(null),
      outcome === 'SUCCESS'
        ? 'Chỉ xác nhận khi đã kiểm tra tiền thực sự được trả cho khách và mã chứng từ là chính xác. Tiếp tục ghi nhận?'
        : 'Ghi nhận giao dịch hoàn chưa thành công?',
    );
  }
  const selectedDetail = admin && detailId ? response?.data.find(row => row.id === detailId) : undefined;
  function renderDetails(row: CancellationRequest) {
    return <>
              <dl className="gx-money-grid">
                <div>
                  <dt>Đã thanh toán khi gửi</dt>
                  <dd>{money(row.quotedPaidAmount)}</dd>
                </div>
                <div>
                  <dt>Dự kiến được hoàn</dt>
                  <dd>{money(row.quotedRefundAmount)}</dd>
                </div>
                <div>
                  <dt>Được duyệt hoàn</dt>
                  <dd>
                    {row.approvedRefundAmount === null
                      ? 'Chưa duyệt'
                      : money(row.approvedRefundAmount)}
                  </dd>
                </div>
                <div>
                  <dt>Đã hoàn thực tế</dt>
                  <dd>
                    {money(
                      row.refunds
                        .filter((r) => r.status === 'SUCCESS')
                        .reduce((sum, r) => sum + Number(r.amount), 0),
                    )}
                  </dd>
                </div>
              </dl>
              <p className="gx-note">
                <strong>Lý do của khách:</strong> {row.reason}
              </p>
              {row.decisionReason && (
                <p className="gx-note">
                  <strong>Khách sạn phản hồi:</strong> {row.decisionReason}
                </p>
              )}
              <div className="gx-actions">
                {customer && row.state === 'REQUESTED' && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () => withdrawCancellation(row.id, row.revision),
                        undefined,
                        'Rút yêu cầu hủy và tiếp tục giữ booking?',
                      )
                    }
                  >
                    Rút yêu cầu
                  </button>
                )}
                {staff && row.state === 'REQUESTED' && (
                  <>
                    <button
                      className="gx-primary"
                      disabled={busy}
                      onClick={() => {
                        setDecision({ row, action: 'APPROVE' });
                        setApprovedAmount(row.quotedRefundAmount);
                        setDecisionReason('');
                      }}
                    >
                      Xem và duyệt hủy
                    </button>
                    <button
                      disabled={busy}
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
              {!!row.refunds.length && (
                <div className="gx-transfers">
                  <h3>Các giao dịch hoàn tiền</h3>
                  {row.refunds.map((refund) => (
                    <div key={refund.id} className="gx-transfer">
                      <div>
                        <strong>
                          {money(refund.amount)} · {refund.payment.method}
                        </strong>
                        <p>
                          {refund.transferState
                            ? TRANSFER_LABELS[refund.transferState]
                            : refund.status}
                          {refund.transferReference
                            ? ` · ${refund.transferReference}`
                            : ''}
                        </p>
                        {refund.completedAt && (
                          <small>Hoàn tất {time(refund.completedAt)}</small>
                        )}
                      </div>
                      <div className="gx-actions">
                        {admin &&
                          refund.payment.method === 'VNPAY' &&
                          ['READY', 'FAILED'].includes(refund.transferState ?? '') && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                void run(
                                  () => sendVnpayRefund(refund.id, refund.revision),
                                  undefined,
                                  `Gửi yêu cầu hoàn ${money(refund.amount)} đến VNPay? Đây là giao dịch tài chính thực tế.`,
                                )
                              }
                            >
                              Hoàn qua VNPay
                            </button>
                          )}
                        {refund.status !== 'SUCCESS' &&
                          ((admin && refund.payment.method === 'VNPAY') ||
                            (staff && refund.payment.method !== 'VNPAY')) && (
                            <button
                              disabled={busy}
                              onClick={() => {
                                setDetailId(null);
                                setTransfer(refund);
                                setChannel(
                                  refund.payment.method === 'VNPAY' ? 'VNPAY' : 'CASH',
                                );
                                setReference('');
                                setTransferReason('');
                                setOutcome('SUCCESS');
                              }}
                            >
                              Đối chiếu / ghi nhận
                            </button>
                          )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
    </>;
  }

  return (
    <main className={`gx-page pms-page pms-cancellations ${customer ? 'gx-page--customer' : ''}`}>
      <header className="gx-heading">
        <div>
          
          <h1>
            {customer
              ? 'Hủy phòng & tiền hoàn'
              : admin
                ? 'Giám sát hủy phòng và hoàn tiền'
                : 'Xử lý yêu cầu hủy phòng'}
          </h1>
          <p>
            {customer
              ? 'Xem điều kiện hủy và theo dõi từng bước xử lý khoản tiền của bạn.'
              : 'Booking chỉ bị hủy khi STAFF duyệt. Tiền hoàn được ghi nhận theo giao dịch thực tế.'}
          </p>
        </div>
        <div className="gx-actions">
          <button disabled={busy || loading} onClick={() => setReload((v) => v + 1)}>
            ↻ Làm mới
          </button>
          {customer && (
            <button className="gx-primary" disabled={busy} onClick={openCreate}>
              Gửi yêu cầu hủy
            </button>
          )}
        </div>
      </header>
      {(staff || admin) && <PmsHighlights busy={loading} label="Tình hình yêu cầu hủy"
        items={[
          { label: 'Yêu cầu khớp bộ lọc', value: response?.meta.total ?? '—', detail: 'Tổng từ API' },
          { label: 'Chờ phê duyệt', value: response?.data.filter(r => r.state === 'REQUESTED').length ?? '—', detail: 'Trong trang hiện tại', tone: 'amber' },
          { label: 'Đã phê duyệt', value: response?.data.filter(r => r.state === 'APPROVED').length ?? '—', detail: 'Trong trang hiện tại', tone: 'blue' },
          { label: 'Đã từ chối', value: response?.data.filter(r => r.state === 'REJECTED').length ?? '—', detail: 'Trong trang hiện tại', tone: 'red' },
        ]} />}
      <div className="gx-toolbar">
        <label>
          Trạng thái
          <select
            value={state}
            disabled={busy}
            onChange={(e) => {
              setState(e.target.value as CancellationState | '');
              setPage(1);
            }}
          >
            <option value="">Tất cả yêu cầu</option>
            {Object.entries(CANCELLATION_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {customer && <Link to="/my-bookings">← Đơn đặt phòng của tôi</Link>}
        {selectedBooking && <Link to={location.pathname}>Xem tất cả đơn</Link>}
      </div>
      {loading ? (
        <div className="gx-empty" role="status">
          Đang tải yêu cầu...
        </div>
      ) : !response ? (
        <div className="gx-empty">Chưa lấy được dữ liệu. Nhấn Làm mới để thử lại.</div>
      ) : !response.data.length ? (
        <div className="gx-empty">
          <span className="gx-empty-symbol">↶</span>
          <h2>Chưa có yêu cầu phù hợp</h2>
          <p>
            {customer
              ? 'Bạn có thể xem điều kiện và số tiền dự kiến trước khi gửi yêu cầu hủy.'
              : 'Các yêu cầu trong phạm vi quyền sẽ xuất hiện tại đây.'}
          </p>
          {customer && (
            <button className="gx-primary" onClick={openCreate}>
              Xem điều kiện hủy phòng
            </button>
          )}
        </div>
      ) : (
        <section className="gx-list">
          {response.data.map((row) => (
            <article className="gx-card" key={row.id}>
              <header className="gx-card-heading">
                <div>
                  <span className={`gx-badge gx-badge--${row.state.toLowerCase()}`}>
                    {CANCELLATION_LABELS[row.state]}
                  </span>
                  <h2>{row.booking.hotel.name}</h2>
                  <p>
                    {row.booking.code}
                    {!customer ? ` · ${row.booking.guestName}` : ''} ·{' '}
                    {time(row.createdAt)}
                  </p>
                </div>
                <Link to={`/invoices/${encodeURIComponent(row.bookingId)}`}>
                  Xem chứng từ →
                </Link>
              </header>
              {admin ? <><dl className="gx-money-grid"><div><dt>Dự kiến hoàn</dt><dd>{money(row.quotedRefundAmount)}</dd></div><div><dt>Đã hoàn thực tế</dt><dd>{money(row.refunds.filter(r => r.status === 'SUCCESS').reduce((sum, r) => sum + Number(r.amount), 0))}</dd></div></dl><div className="gx-actions"><button type="button" disabled={busy}
                onClick={() => setDetailId(row.id)}>Xem chi tiết →</button></div></> : renderDetails(row)}
            </article>
          ))}
        </section>
      )}
      {response && response.meta.totalPages > 1 && (
        <nav className="gx-pagination">
          <button
            disabled={busy || loading || page <= 1}
            onClick={() => setPage((v) => v - 1)}
          >
            Trước
          </button>
          <span>
            {page}/{response.meta.totalPages}
          </span>
          <button
            disabled={busy || loading || page >= response.meta.totalPages}
            onClick={() => setPage((v) => v + 1)}
          >
            Sau
          </button>
        </nav>
      )}

      {selectedDetail && !transfer && (
        <PopupDialog title={`Chi tiết hủy phòng · ${selectedDetail.booking.code}`} busy={busy} onClose={() => setDetailId(null)}>
          <div className="admin-gx-detail gx-card">
            <h3>{selectedDetail.booking.hotel.name} · {selectedDetail.booking.code}</h3>
            <p>{selectedDetail.booking.guestName} · {CANCELLATION_LABELS[selectedDetail.state]}</p>
            {renderDetails(selectedDetail)}
          </div>
        </PopupDialog>
      )}

      {createOpen && customer && (
        <PopupDialog
          title="Điều kiện hủy đặt phòng"
          busy={busy}
          onClose={() => setCreateOpen(false)}
        >
          <form className="gx-form" onSubmit={submit}>
            <label>
              Đơn cần hủy
              <select
                required
                value={bookingId}
                disabled={busy || bookingsLoading}
                onChange={(e) => {
                  setBookingId(e.target.value);
                  requestId.current = crypto.randomUUID();
                }}
              >
                <option value="">Chọn đơn đặt phòng</option>
                {selectedBooking &&
                  !ownBookings.some((b) => b.id === selectedBooking) && (
                    <option value={selectedBooking}>Đơn đang được chọn</option>
                  )}
                {ownBookings
                  .filter((b) => b.status === 'CONFIRMED')
                  .map((b) => (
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
                Tải thêm đơn
              </button>
            )}
            {quoteLoading && <p role="status">Đang tính điều kiện hủy...</p>}
            {quote && (
              <>
                <div className="gx-info">
                  <strong>
                    {quote.hotelName} · {quote.bookingCode}
                  </strong>
                  <p>{quote.policy.description}</p>
                  <p>{quote.message}</p>
                </div>
                <dl className="gx-money-grid">
                  <div>
                    <dt>Đã thanh toán</dt>
                    <dd>{money(quote.paidAmount)}</dd>
                  </div>
                  <div>
                    <dt>
                      {quote.manualReview
                        ? 'Mức hoàn tối đa để xem xét'
                        : 'Dự kiến được hoàn'}
                    </dt>
                    <dd>{money(quote.refundAmount)}</dd>
                  </div>
                  <div>
                    <dt>Phí hủy dự kiến</dt>
                    <dd>
                      {quote.manualReview
                        ? 'Chờ khách sạn xem xét'
                        : money(quote.feeAmount)}
                    </dd>
                  </div>
                </dl>
                <label>
                  Lý do hủy
                  <textarea
                    required
                    minLength={5}
                    maxLength={1000}
                    rows={4}
                    value={reason}
                    disabled={busy}
                    placeholder="Chia sẻ lý do để khách sạn xem xét..."
                    onChange={(e) => {
                      setReason(e.target.value);
                      requestId.current = crypto.randomUUID();
                    }}
                  />
                </label>
              </>
            )}
            <div className="gx-actions">
              <button type="button" disabled={busy} onClick={() => setCreateOpen(false)}>
                Để sau
              </button>
              <button className="gx-primary" disabled={busy || !quote || quoteLoading}>
                {busy ? 'Đang gửi...' : 'Gửi yêu cầu đến khách sạn'}
              </button>
            </div>
          </form>
        </PopupDialog>
      )}
      {decision && (
        <PopupDialog
          title={
            decision.action === 'APPROVE'
              ? 'Duyệt hủy và khoản cần hoàn'
              : 'Phản hồi yêu cầu hủy'
          }
          busy={busy}
          onClose={() => setDecision(null)}
        >
          <form className="gx-form" onSubmit={submitDecision}>
            <div className="gx-info">
              <strong>{decision.row.booking.code}</strong>
              <p>
                Đã thu {money(decision.row.quotedPaidAmount)} · Đề nghị hoàn{' '}
                {money(decision.row.quotedRefundAmount)}
              </p>
            </div>
            {decision.action === 'APPROVE' && (
              <label>
                Số tiền duyệt hoàn (VNĐ)
                <input
                  required
                  type="number"
                  min="0"
                  max={decision.row.quotedRefundAmount}
                  step="1"
                  value={approvedAmount}
                  disabled={busy || !decision.row.policySnapshot.manualReview}
                  onChange={(e) => setApprovedAmount(e.target.value)}
                />
              </label>
            )}
            <label>
              Lý do / phản hồi cho khách
              <textarea
                required
                rows={4}
                minLength={5}
                maxLength={1000}
                value={decisionReason}
                disabled={busy}
                onChange={(e) => setDecisionReason(e.target.value)}
              />
            </label>
            <p className="gx-note">
              Khoản online được nền tảng hoàn qua VNPay hoặc đối chiếu chứng từ. Khoản
              khách sạn đã thu do STAFF thực hiện hoàn.
            </p>
            <button className="gx-primary" disabled={busy}>
              {busy ? 'Đang xử lý...' : 'Xác nhận kết quả'}
            </button>
          </form>
        </PopupDialog>
      )}
      {transfer && (
        <PopupDialog
          title="Ghi nhận kết quả hoàn thực tế"
          busy={busy}
          onClose={() => setTransfer(null)}
        >
          <form className="gx-form" onSubmit={submitTransfer}>
            <p className="gx-info">
              Khoản cần hoàn: <strong>{money(transfer.amount)}</strong>. Chỉ đánh dấu
              thành công sau khi kiểm tra giao dịch thực tế.
            </p>
            <div className="gx-form-grid">
              <label>
                Kết quả
                <select
                  value={outcome}
                  disabled={busy}
                  onChange={(e) => setOutcome(e.target.value as 'SUCCESS' | 'FAILED')}
                >
                  <option value="SUCCESS">Đã hoàn tiền thành công</option>
                  <option value="FAILED">Hoàn tiền thất bại</option>
                </select>
              </label>
              <label>
                Hình thức hoàn
                <select
                  value={channel}
                  disabled={busy}
                  onChange={(e) => setChannel(e.target.value as typeof channel)}
                >
                  {transfer.payment.method === 'VNPAY' ? (
                    <option value="VNPAY">VNPay (đã đối chiếu)</option>
                  ) : (
                    <option value="CASH">Tiền mặt</option>
                  )}
                  <option value="BANK_TRANSFER">Chuyển khoản</option>
                </select>
              </label>
            </div>
            <label>
              Mã giao dịch / chứng từ
              <input
                required
                minLength={6}
                maxLength={150}
                pattern="[A-Za-z0-9._:/-]+"
                value={reference}
                disabled={busy}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
            <label>
              Nội dung đối chiếu
              <textarea
                required
                rows={3}
                minLength={5}
                maxLength={1000}
                value={transferReason}
                disabled={busy}
                onChange={(e) => setTransferReason(e.target.value)}
              />
            </label>
            <button className="gx-primary" disabled={busy}>
              {busy ? 'Đang lưu...' : 'Ghi nhận kết quả'}
            </button>
          </form>
        </PopupDialog>
      )}
    </main>
  );
}