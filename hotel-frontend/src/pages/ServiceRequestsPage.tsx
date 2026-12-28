import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getMyBookings } from '../services/booking.service';
import {
  createServiceRequest,
  decideServiceRequest,
  experienceMoney as money,
  experienceTime as time,
  getServiceCatalog,
  getServiceRequests,
  SERVICE_LABELS,
  type ApiPage,
  type ServiceCatalog,
  type ServiceProduct,
  type ServiceRequest,
  type ServiceState,
} from '../services/experience.service';
import { useAuthStore } from '../stores/auth.store';
import type { CustomerBooking } from '../types/booking.types';
import '../styles/guest-experience.css';
import './ServiceRequestsPage.css';
import '../styles/customer-page-heading.css';

const transitions: Record<ServiceState, ServiceState[]> = {
  REQUESTED: ['ACCEPTED', 'REJECTED'],
  ACCEPTED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};
export default function ServiceRequestsPage({ fixedBookingId }: { fixedBookingId?: string } = {}) {
  const user = useAuthStore((s) => s.user);
  const customer = user?.role === 'CUSTOMER';
  const staff = user?.role === 'STAFF';
  const admin = user?.role === 'ADMIN';
  const actorKey = `${user?.id}:${user?.role}`;
  const location = useLocation();
  const [bookingId, setBookingId] = useState(
    fixedBookingId ?? new URLSearchParams(location.search).get('bookingId') ?? '',
  );
  const [ownBookings, setOwnBookings] = useState<CustomerBooking[]>([]);
  const [bookingPage, setBookingPage] = useState(1);
  const [bookingPages, setBookingPages] = useState(1);
  const [response, setResponse] = useState<ApiPage<ServiceRequest> | null>(null);
  const [catalog, setCatalog] = useState<ServiceCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [state, setState] = useState<ServiceState | 'ACTIVE' | 'HISTORY' | ''>(() => staff && !bookingId ? 'ACTIVE' : '');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const lock = useRef(false);
  const [product, setProduct] = useState<ServiceProduct | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const requestId = useRef(crypto.randomUUID());
  const [decision, setDecision] = useState<{
    row: ServiceRequest;
    state: ServiceState;
  } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');
  useEffect(() => {
    setBookingId(fixedBookingId ?? new URLSearchParams(location.search).get('bookingId') ?? '');
    setPage(1);
  }, [location.search, fixedBookingId]);

  useEffect(() => {
    if (!customer || fixedBookingId) return;
    let active = true;
    void getMyBookings({ page: bookingPage, limit: 20, status: 'CHECKED_IN' })
      .then((result) => {
        if (!active) return;
        setOwnBookings((old) =>
          bookingPage === 1
            ? result.data
            : [...new Map([...old, ...result.data].map((b) => [b.id, b])).values()],
        );
        setBookingPages(result.meta.totalPages);
      })
      .catch((error: unknown) => {
        if (active) notifyPopup(getAdminApiError(error), { kind: 'error' });
      });
    return () => {
      active = false;
    };
  }, [customer, bookingPage, actorKey, fixedBookingId]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getServiceRequests(
      { page, bookingId: bookingId || undefined,
        state: state !== 'ACTIVE' && state !== 'HISTORY' ? state || undefined : undefined,
        view: state === 'ACTIVE' || state === 'HISTORY' ? state : undefined },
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
  }, [bookingId, page, state, reload, actorKey]);
  useEffect(() => {
    setCatalog(null);
    if (!customer || !bookingId) return;
    const controller = new AbortController();
    setCatalogLoading(true);
    void getServiceCatalog(bookingId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCatalog(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });
    return () => controller.abort();
  }, [customer, bookingId, reload, actorKey]);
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
  async function run(
    action: () => Promise<{ message: string }>,
    after: () => void,
    confirmation?: string,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (confirmation && !(await confirmPopup(confirmation))) return;
      const result = await action();
      notifyPopup(result.message, { kind: 'success' });
      after();
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
      setReload((v) => v + 1);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!product || !catalog) return;
    const count = Number(quantity);
    if (!Number.isInteger(count) || count < 1 || count > Math.min(100, product.stock)) {
      notifyPopup('Số lượng chưa hợp lệ hoặc vượt lượng hiện có.', { kind: 'warning' });
      return;
    }
    void run(
      () =>
        createServiceRequest({
          requestId: requestId.current,
          bookingId,
          productId: product.id,
          quantity: count,
          expectedUnitPrice: product.price,
          note: note.trim(),
        }),
      () => setProduct(null),
    );
  }
  async function submitDecision(event: FormEvent) {
    event.preventDefault();
    if (!decision || lock.current) return;
    void run(
      () =>
        decideServiceRequest(decision.row.id, {
          expectedRevision: decision.row.revision,
          state: decision.state,
          reason: decisionReason.trim(),
        }),
      () => setDecision(null),
      decision.state === 'COMPLETED'
        ? 'Xác nhận dịch vụ đã hoàn thành? Chi phí đã chốt sẽ được thêm vào hóa đơn của khách.'
        : undefined,
    );
  }
  const selectedDetail = admin && detailId ? response?.data.find(row => row.id === detailId) : undefined;
  function renderDetails(row: ServiceRequest) {
    return <>
                <p className="gx-note gx-request-meta">
                  {row.quantity} {row.unit} × {money(row.unitPrice)} · {time(row.createdAt)}
                </p>
                {row.note && (
                  <p className="gx-note">
                    <strong>Khách nhắn:</strong> {row.note}
                  </p>
                )}
                {row.decisionReason && (
                  <p className="gx-note">
                    <strong>Khách sạn:</strong> {row.decisionReason}
                  </p>
                )}
                {row.state === 'COMPLETED' && (
                  <p className="gx-info">
                    {row.usage?.voidedAt
                      ? 'Dịch vụ đã phục vụ; dòng chi phí sau đó được khách sạn hủy.'
                      : 'Đã ghi nhận vào hóa đơn.'}{' '}
                    <Link to={`/invoices/${encodeURIComponent(row.bookingId)}`}>
                      Xem chi phí →
                    </Link>
                  </p>
                )}
                <div className="gx-actions">
                  {customer && row.state === 'REQUESTED' && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        setDecision({ row, state: 'CANCELLED' });
                        setDecisionReason('Tôi không còn cần dịch vụ này.');
                      }}
                    >
                      Rút yêu cầu
                    </button>
                  )}
                  {staff &&
                    transitions[row.state].map((next) => (
                      <button
                        key={next}
                        className={
                          ['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'].includes(next)
                            ? 'gx-primary'
                            : ''
                        }
                        disabled={busy}
                        onClick={() => {
                          setDecision({ row, state: next });
                          setDecisionReason(
                            next === 'ACCEPTED'
                              ? 'Khách sạn đã tiếp nhận yêu cầu.'
                              : next === 'IN_PROGRESS'
                                ? 'Khách sạn đang phục vụ dịch vụ.'
                                : next === 'COMPLETED'
                                  ? 'Dịch vụ đã được phục vụ đầy đủ.'
                                  : '',
                          );
                        }}
                      >
                        {SERVICE_LABELS[next]}
                      </button>
                    ))}
                </div>
    </>;
  }

  return (
    <main className={`gx-page pms-page pms-services voy-services-page ${customer ? 'gx-page--customer' : ''}`}>
      {customer && !fixedBookingId && <nav className="voy-breadcrumb vn-page-breadcrumb" aria-label="Đường dẫn"><Link to="/">Trang chủ</Link><span aria-hidden="true">/</span><span aria-current="page">Dịch vụ lưu trú</span></nav>}
      <header className={`gx-heading${customer ? ' vn-page-heading' : ''}`}>
        <div>
          <h1>
            {customer
              ? 'Thêm tiện nghi cho kỳ nghỉ'
              : staff
                ? 'Yêu cầu dịch vụ của khách'
                : 'Giám sát yêu cầu dịch vụ'}
          </h1>
          <p>
            {customer
              ? 'Chọn sản phẩm, gửi yêu cầu và theo dõi khách sạn phục vụ ngay tại đây.'
              : 'Tiếp nhận, giữ số lượng, phục vụ và ghi chi phí vào hóa đơn khi hoàn thành.'}
          </p>
        </div>
        <div className="gx-actions">
          <button disabled={busy || loading} onClick={() => setReload((v) => v + 1)}>
            ↻ Làm mới
          </button>
          {customer && !fixedBookingId && <Link to="/my-bookings">Đơn đặt phòng của tôi →</Link>}
        </div>
      </header>
      {(staff || admin) && <PmsHighlights busy={loading} label="Tình hình yêu cầu dịch vụ"
        items={[
          { label: 'Yêu cầu khớp bộ lọc', value: response?.meta.total ?? '—', detail: 'Tổng từ API' },
          { label: 'Đang chờ tiếp nhận', value: response?.data.filter(r => r.state === 'REQUESTED').length ?? '—', detail: 'Trong trang hiện tại', tone: 'amber' },
          { label: 'Đang xử lý', value: response?.data.filter(r => ['ACCEPTED', 'IN_PROGRESS'].includes(r.state)).length ?? '—', detail: 'Trong trang hiện tại', tone: 'blue' },
          { label: 'Đã hoàn thành', value: response?.data.filter(r => r.state === 'COMPLETED').length ?? '—', detail: 'Trong trang hiện tại' },
        ]} />}
      {customer && (
        <section className="gx-card">
          <div className="gx-card-heading">
            <div>
              <h2>{fixedBookingId ? 'Danh mục dịch vụ của đơn này' : 'Bạn đang lưu trú ở đâu?'}</h2>
              <p>Khách chỉ đặt dịch vụ sau khi đã nhận phòng.</p>
            </div>
          </div>
          {!fixedBookingId && <label className="gx-field">
            Đơn đặt phòng
            <select
              value={bookingId}
              disabled={busy}
              onChange={(e) => {
                setBookingId(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Chọn đơn đang lưu trú / xem toàn bộ lịch sử</option>
              {bookingId && !ownBookings.some((b) => b.id === bookingId) && (
                <option value={bookingId}>Đơn đã chọn</option>
              )}
              {ownBookings.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} · {b.hotel.name}
                </option>
              ))}
            </select>
          </label>}
          {!fixedBookingId && bookingPage < bookingPages && (
            <button disabled={busy} onClick={() => setBookingPage((v) => v + 1)}>
              Tải thêm đơn lưu trú
            </button>
          )}
          {catalogLoading && <p role="status">Đang tải dịch vụ...</p>}
          {catalog && !catalog.canOrder && (
            <p className="gx-info">
              Đơn chưa nhận phòng hoặc đã kết thúc lưu trú. Bạn vẫn có thể xem lịch sử
              phía dưới.
            </p>
          )}
          {catalog && catalog.canOrder && (
            <div className="gx-product-grid">
              {catalog.data.map((item) => (
                <article className="gx-product" key={item.id}>
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt={item.name} loading="lazy" />
                  ) : (
                    <div className="gx-product-placeholder">◇</div>
                  )}
                  <div>
                    <small>{item.category || 'Dịch vụ khách sạn'}</small>
                    <h3>{item.name}</h3>
                    <p>{item.description || `Đơn vị: ${item.unit}`}</p>
                    <strong>
                      {money(item.price)} / {item.unit}
                    </strong>
                    <p>Hiện có: {item.stock}</p>
                    <button
                      className="gx-primary"
                      disabled={busy || item.stock < 1}
                      onClick={() => {
                        setProduct(item);
                        setQuantity('1');
                        setNote('');
                        requestId.current = crypto.randomUUID();
                      }}
                    >
                      {item.stock > 0 ? 'Yêu cầu dịch vụ' : 'Tạm hết'}
                    </button>
                  </div>
                </article>
              ))}
              {!catalog.data.length && (
                <p className="gx-note">Khách sạn chưa có dịch vụ đang mở bán.</p>
              )}
            </div>
          )}
        </section>
      )}
      <section className="gx-section">
        <div className="gx-section-heading">
          <h2>{customer ? 'Yêu cầu của bạn' : 'Danh sách yêu cầu'}</h2>
          <label className="gx-field">
            Trạng thái
            <select
              value={state}
              disabled={busy}
              onChange={(e) => {
                setState(e.target.value as ServiceState | 'ACTIVE' | 'HISTORY' | '');
                setPage(1);
              }}
            >
              <option value="">Tất cả trạng thái</option>
              <option value="ACTIVE">Đang cần xử lý</option>
              <option value="HISTORY">Lịch sử đã xử lý</option>
              {Object.entries(SERVICE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        {loading ? (
          <p className="gx-empty" role="status">
            Đang tải yêu cầu...
          </p>
        ) : !response ? (
          <p className="gx-empty">Chưa lấy được dữ liệu. Nhấn Làm mới để thử lại.</p>
        ) : !response.data.length ? (
          <div className="gx-empty">
            <span className="gx-empty-symbol">◇</span>
            <h3>Chưa có yêu cầu dịch vụ phù hợp</h3>
            <p>
              {customer
                ? 'Chọn đơn đang lưu trú và gửi yêu cầu từ danh mục phía trên.'
                : 'Yêu cầu từ khách trong khách sạn được gán sẽ xuất hiện tại đây.'}
            </p>
          </div>
        ) : (
          <div className="gx-list">
            {response.data.map((row) => (
              <article className="gx-card gx-request-card" key={row.id}>
                <header className="gx-card-heading">
                  <div>
                    <div className="gx-request-title"><h2>{row.productName}</h2>
                    <span className={`gx-badge gx-badge--${row.state.toLowerCase()}`}>
                      {SERVICE_LABELS[row.state]}
                    </span></div>
                    <p>
                      {row.booking.hotel.name} · {row.booking.code}
                      {!customer ? ` · ${row.booking.guestName}` : ''}
                    </p>
                  </div>
                  <strong className="gx-price">{money(row.amount)}</strong>
                </header>
              {admin ? <><p className="gx-note">{row.quantity} {row.unit} × {money(row.unitPrice)} · {time(row.createdAt)}</p><div className="gx-actions"><button type="button" disabled={busy}
                onClick={() => setDetailId(row.id)}>Xem chi tiết →</button></div></> : renderDetails(row)}
              </article>
            ))}
          </div>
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
      </section>
      {selectedDetail && (
        <PopupDialog title={`Chi tiết yêu cầu dịch vụ · ${selectedDetail.productName}`} busy={busy} onClose={() => setDetailId(null)}>
          <div className="admin-gx-detail gx-card">
            <h3>{selectedDetail.booking.hotel.name} · {selectedDetail.booking.code}</h3>
            <p>{selectedDetail.booking.guestName} · {SERVICE_LABELS[selectedDetail.state]}</p>
            {renderDetails(selectedDetail)}
          </div>
        </PopupDialog>
      )}

      {product && (
        <PopupDialog
          title={`Yêu cầu ${product.name}`}
          busy={busy}
          onClose={() => setProduct(null)}
        >
          <form className="gx-form" onSubmit={submit}>
            <p className="gx-info">
              Đơn giá đã xem:{' '}
              <strong>
                {money(product.price)} / {product.unit}
              </strong>
              . Khách sạn giữ số lượng khi tiếp nhận, chỉ ghi hóa đơn sau khi hoàn thành.
            </p>
            <label>
              Số lượng
              <input
                required
                type="number"
                min="1"
                max={Math.min(100, product.stock)}
                step="1"
                value={quantity}
                disabled={busy}
                onChange={(e) => {
                  setQuantity(e.target.value);
                  requestId.current = crypto.randomUUID();
                }}
              />
            </label>
            <label>
              Ghi chú cho khách sạn
              <textarea
                rows={3}
                maxLength={1000}
                value={note}
                disabled={busy}
                placeholder="Ví dụ: giao đến phòng, thời gian mong muốn..."
                onChange={(e) => {
                  setNote(e.target.value);
                  requestId.current = crypto.randomUUID();
                }}
              />
            </label>
            <button className="gx-primary" disabled={busy}>
              {busy ? 'Đang gửi...' : 'Gửi yêu cầu'}
            </button>
          </form>
        </PopupDialog>
      )}
      {decision && (
        <PopupDialog
          title={SERVICE_LABELS[decision.state]}
          busy={busy}
          onClose={() => setDecision(null)}
        >
          <form className="gx-form" onSubmit={submitDecision}>
            <p className="gx-info">
              {decision.row.productName} · {decision.row.booking.code} ·{' '}
              {money(decision.row.amount)}
            </p>
            <label>
              Nội dung cập nhật
              <textarea
                required
                minLength={5}
                maxLength={1000}
                rows={4}
                value={decisionReason}
                disabled={busy}
                onChange={(e) => setDecisionReason(e.target.value)}
              />
            </label>
            <button className="gx-primary" disabled={busy}>
              {busy ? 'Đang lưu...' : 'Xác nhận cập nhật'}
            </button>
          </form>
        </PopupDialog>
      )}
    </main>
  );
}