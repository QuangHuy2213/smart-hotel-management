import { BusinessHotelSelect } from '../../components/BusinessShared';
import PmsHighlights from '../../partner/components/PmsHighlights';
import BookingChangeDialog from '../../components/BookingChangeDialog';
import { useLocation } from 'react-router-dom';
import { getBookingChanges } from '../../services/booking.service';
import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import { useAuthStore } from '../../stores/auth.store';
import BookingDetailsPanel from '../components/BookingDetailsPanel';
import {
  BOOKING_STATUS_LABELS,
  formatBookingDate,
  formatBookingMoney,
  getAdminApiError,
  getManagementBooking,
  getManagementBookings,
  performBookingAction,
  type BookingAction,
  type BookingListResponse,
  type ManagementBooking,
} from '../services/admin.service';
import './BookingsPage.css';

const PAGE_SIZE = 10;
const STATUSES = [['', 'Tất cả trạng thái'], ...Object.entries(BOOKING_STATUS_LABELS)];

export default function BookingsPage() {
  const location = useLocation();
  const [changesOpen, setChangesOpen] = useState(false);
  const [pendingChanges, setPendingChanges] = useState<number | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has('changeRequests')) setChangesOpen(true);
  }, [location.key, location.search]);
  const user = useAuthStore((state) => state.user);
  const [list, setList] = useState<BookingListResponse | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [hotelFilter, setHotelFilter] = useState('');
  const [status, setStatus] = useState(() => {
    const value = new URLSearchParams(window.location.search).get('status');
    return value && Object.hasOwn(BOOKING_STATUS_LABELS, value) ? value : '';
  });
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('bookingId'),
  );
  const [detail, setDetail] = useState<ManagementBooking | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = usePopupMessage('error');
  const [working, setWorking] = useState(false);
  const [productsWorking, setProductsWorking] = useState(false);
  const busy = working || productsWorking;

  useEffect(() => {
    const id = new URLSearchParams(location.search).get('bookingId');
    if (id) setSelectedId(id);
  }, [location.key, location.search]);

  useEffect(() => {
    const controller = new AbortController();
    setPendingChanges(null);
    void getBookingChanges(false, { page: 1, status: 'PENDING' }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setPendingChanges(result.meta.total);
      })
      .catch(() => {
        /* Hộp yêu cầu có nút Làm mới và báo lỗi riêng khi mở. */
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    let timer: number | undefined;
    function queueRefresh() {
      if (busy) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setReload((value) => value + 1), 250);
    }
    function refresh(event: Event) {
      if (busy) return;
      if (event.type !== 'focus') {
        const raw = event instanceof CustomEvent ? event.detail : null;
        if (
          typeof raw?.data?.eventType !== 'string' ||
          !/^(booking\.|payment\.)/.test(raw.data.eventType)
        )
          return;
      }
      queueRefresh();
    }
    window.addEventListener('focus', refresh);
    window.addEventListener('realtime:notification-new', refresh);
    const refreshBookings = queueRefresh;
    const events = ['realtime:booking-confirmed','realtime:booking-cancelled','realtime:booking-checked-in','realtime:booking-checked-out','realtime:payment-success'];
    events.forEach((name) => window.addEventListener(name, refreshBookings));
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('realtime:notification-new', refresh);
      events.forEach((name) => window.removeEventListener(name, refreshBookings));
    };
  }, [busy]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');

    void getManagementBookings(
      {
        page,
        limit: PAGE_SIZE,
        search: search || undefined,
        status: status || undefined,
        hotelId: hotelFilter || undefined,
      },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        setList(result);
        if (page > 1 && result.meta.totalPages < page) {
          setPage(Math.max(1, result.meta.totalPages));
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setList(null);
        setError(getAdminApiError(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [page, search, status, hotelFilter, reload]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailError('');
      setDetailLoading(false);
      return;
    }

    const controller = new AbortController();
    setDetailLoading(true);
    setDetailError('');
    setDetail(null);

    void getManagementBooking(selectedId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setDetail(result);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) setDetailError(getAdminApiError(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });

    return () => controller.abort();
  }, [selectedId, reload]);

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const next = searchInput.trim();
    setSelectedId(null);
    setPage(1);
    setSearch(next);
    if (next === search && page === 1) setReload((current) => current + 1);
  }

  async function handleAction(action: BookingAction, label: string) {
    if (useAuthStore.getState().user?.role !== 'STAFF') return;
    if (!selectedId || busy || detailLoading || detailError) return;
    if (
      !(await confirmPopup(
        `Xác nhận ${label.toLowerCase()} cho booking ${detail?.code ?? selectedId}?`,
      ))
    )
      return;

    setWorking(true);
    setDetailError('');
    setNotice('');
    try {
      await performBookingAction(selectedId, action);
      setNotice(`${label} thành công.`);
      setReload((current) => current + 1);
    } catch (caught: unknown) {
      setDetailError(getAdminApiError(caught));
    } finally {
      setWorking(false);
    }
  }

  return (
    <main className="admin-bookings-page pms-page pms-bookings">
      {changesOpen && (
        <BookingChangeDialog
          onClose={() => setChangesOpen(false)}
          onChanged={() => setReload((value) => value + 1)}
          onOpenBooking={(id) => {
            setSelectedId(id);
            setChangesOpen(false);
          }}
        />
      )}

      <header className="admin-bookings-heading">
        <div>
          
          <h1>Quản lý đặt phòng</h1>
          <span>Xin chào, {user?.fullName || user?.email || 'Nhân viên'}</span>
        </div>
        <div className="bchange-page-actions">
          <button type="button" disabled={busy} onClick={() => setChangesOpen(true)}>
            Yêu cầu đổi lịch{pendingChanges === null ? '' : ` (${pendingChanges})`}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setReload((current) => current + 1)}
          >
            Làm mới
          </button>
        </div>
      </header>

      {(user?.role === 'STAFF' || user?.role === 'ADMIN') && <PmsHighlights busy={loading} label="Tình hình đặt phòng"
        items={[
          {label:'Booking khớp bộ lọc',value:list?.meta.total ?? '—',detail:'Tổng từ API'},
          {label:'Đang lưu trú',value:list?.data.filter(r=>r.status==='CHECKED_IN').length ?? '—',detail:'Trong trang hiện tại',tone:'blue'},
          {label:'Chờ thanh toán',value:list?.data.filter(r=>r.status==='PENDING_PAYMENT').length ?? '—',detail:'Trong trang hiện tại',tone:'amber'},
          {label:'Yêu cầu đổi lịch',value:pendingChanges ?? '—',detail:'Đang chờ xử lý',tone:'red'},
        ]} />}
      {user?.role !== 'ADMIN' && user?.role !== 'STAFF' && <div className="admin-booking-total">
        <span>Booking phù hợp</span>
        <strong>{loading ? '…' : (list?.meta.total ?? '—')}</strong>
        <small>Trong phạm vi khách sạn bạn được phép truy cập</small>
      </div>}

      <form className="admin-booking-filters" onSubmit={applySearch}>
        <label>
          Tìm kiếm
          <input
            disabled={busy}
            value={searchInput}
            onChange={(event: ChangeEvent<HTMLInputElement>) =>
              setSearchInput(event.target.value)
            }
            placeholder="Tên khách hoặc mã booking"
            type="search"
          />
        </label>
        <label>
          Trạng thái
          <select
            disabled={busy}
            value={status}
            onChange={(event: ChangeEvent<HTMLSelectElement>) => {
              setStatus(event.target.value);
              setPage(1);
              setSelectedId(null);
            }}
          >
            {STATUSES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <BusinessHotelSelect value={hotelFilter} disabled={busy} onChange={(id) => {
          setHotelFilter(id); setPage(1); setSelectedId(null);
        }} />
        <button type="submit" disabled={busy}>
          Tìm kiếm
        </button>
      </form>

      <div className="pms-booking-columns">
      <div className="pms-booking-table-area">
      {loading && (
        <p role="status" className="admin-booking-loading">
          Đang tải danh sách...
        </p>
      )}
      {!loading && !error && list?.data.length === 0 && (
        <div className="admin-booking-empty">Không tìm thấy booking phù hợp.</div>
      )}

      {!loading && !error && list && list.data.length > 0 && (
        <div className="admin-booking-table-scroll">
          <table className="admin-booking-table">
            <thead>
              <tr>
                <th>Mã booking</th>
                <th>Khách hàng</th>
                <th>Khách sạn</th>
                <th>Thời gian ở</th>
                <th>Trạng thái</th>
                <th>Tổng tiền</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((item) => (
                <tr key={item.id}>
                  <td>
                    <strong>{item.code}</strong>
                  </td>
                  <td>{item.guestName}</td>
                  <td>{item.hotelName}</td>
                  <td>
                    {formatBookingDate(item.checkIn)} – {formatBookingDate(item.checkOut)}
                  </td>
                  <td>
                    <span
                      className={`admin-booking-status admin-booking-status--${item.status.toLowerCase()}`}
                    >
                      {BOOKING_STATUS_LABELS[item.status] ?? item.status}
                    </span>
                  </td>
                  <td>{formatBookingMoney(item.totalAmount)}</td>
                  <td>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSelectedId(item.id);
                        setDetailError('');
                        setNotice('');
                      }}
                    >
                      Chi tiết
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && list && list.meta.totalPages > 1 && (
        <nav className="admin-booking-pagination" aria-label="Phân trang đặt phòng">
          <button
            type="button"
            disabled={busy || page <= 1}
            onClick={() => setPage((current) => current - 1)}
          >
            Trang trước
          </button>
          <span>
            Trang {list.meta.page} / {list.meta.totalPages}
          </span>
          <button
            type="button"
            disabled={busy || page >= list.meta.totalPages}
            onClick={() => setPage((current) => current + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}

      </div>
      {user?.role === 'STAFF' && <aside className="pms-booking-side">
        <h3>Điều hành nhanh</h3>
        <button type="button" disabled={busy} onClick={()=>setChangesOpen(true)}>
          Yêu cầu đổi lịch ({pendingChanges ?? '—'})
        </button>
        <h3>Trạng thái trên trang</h3>
        {[['Đang lưu trú','CHECKED_IN'],['Đã xác nhận','CONFIRMED'],
          ['Chờ thanh toán','PENDING_PAYMENT'],['Đã trả phòng','CHECKED_OUT']].map(([label,key])=><p key={key}>
            <span>{label}</span><strong>{list?.data.filter(row=>row.status===key).length ?? '—'}</strong>
          </p>)}
        <small>Đếm trong trang kết quả đang xem, không phải toàn khách sạn.</small>
      </aside>}
      </div>
      {selectedId && (
        <BookingDetailsPanel
          booking={detail}
          loading={detailLoading}
          error={detailError}
          working={busy}
          onProductsBusyChange={setProductsWorking}
          onClose={() => setSelectedId(null)}
          onRetry={() => setReload((current) => current + 1)}
          onAction={(action: BookingAction, label: string) => {
            void handleAction(action, label);
          }}
        />
      )}
    </main>
  );
}