import BookingRepresentativesDialog from '../components/BookingRepresentativesDialog';
import { notifyPopup, usePopupMessage } from '../components/RealtimeToast';
import '../components/SearchableHotelSelect.css';
import BookingChangeDialog from '../components/BookingChangeDialog';
import { useLocation } from 'react-router-dom';
import BookingProductUsagePanel from '../admin/components/BookingProductUsagePanel';
import { BookingPassCard, CustomerBookingQrDialog } from '../components/BookingQrDialog';
import '../admin/pages/BookingsPage.css';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Link } from 'react-router-dom';

import { getMyBookings } from '../services/booking.service';

import type {
  BookingStatus,
  CustomerBooking,
  MyBookingsResponse,
} from '../types/booking.types';

import './MyBookingsPage.css';

const statusLabels: Record<BookingStatus, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã xác nhận',
  CHECKED_IN: 'Đã nhận phòng',
  CHECKED_OUT: 'Đã trả phòng',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Đã hết hạn',
  NO_SHOW: 'Không đến',
};

const realtimeEvents = [
  'realtime:booking-confirmed',
  'realtime:booking-cancelled',
  'realtime:booking-checked-in',
  'realtime:booking-checked-out',
  'realtime:payment-success',
];

function formatCurrency(amount: string | number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Number(amount));
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value));
}

function getErrorMessage(error: unknown): string {
  const requestError = error as {
    response?: {
      data?: {
        message?: string | string[];
      };
    };
  };

  const message = requestError.response?.data?.message;

  if (Array.isArray(message)) {
    return message.join(', ');
  }

  if (typeof message === 'string') {
    return message;
  }

  return error instanceof Error ? error.message : 'Không thể tải danh sách đặt phòng.';
}

export default function MyBookingsPage() {
  const location = useLocation();
  const [changeDialog, setChangeDialog] = useState<{ bookingId?: string } | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('changeBookingId');
    if (id) setChangeDialog({ bookingId: id });
  }, [location.key, location.search]);
  const [qrBookingId, setQrBookingId] = useState<string | null>(null);
  const [productBookingId, setProductBookingId] = useState<string | null>(null);
  const [response, setResponse] = useState<MyBookingsResponse | null>(null);

  const [status, setStatus] = useState<BookingStatus | ''>('');

  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);

  const [, setError] = usePopupMessage('error');

  const requestIdRef = useRef(0);

  const loadBookings = useCallback(async (): Promise<void> => {
    const requestId = ++requestIdRef.current;

    try {
      setLoading(true);
      setError('');

      const result = await getMyBookings({
        page,
        limit: 10,
        status: status || undefined,
      });

      if (requestId !== requestIdRef.current) {
        return;
      }

      setResponse(result);
    } catch (caughtError: unknown) {
      if (requestId !== requestIdRef.current) {
        return;
      }

      setError(getErrorMessage(caughtError));
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [page, status]);

  useEffect(() => {
    void loadBookings();

    return () => {
      ++requestIdRef.current;
    };
  }, [loadBookings]);

  // Làm mới khi backend phát sự kiện
  // hoặc người dùng quay lại tab.
  useEffect(() => {
    function handleRealtimeUpdate() {
      void loadBookings();
    }

    function handleWindowFocus() {
      void loadBookings();
    }

    for (const eventName of realtimeEvents) {
      window.addEventListener(eventName, handleRealtimeUpdate);
    }

    function handleChangeNotification(event: Event) {
      const raw = event instanceof CustomEvent ? event.detail : null;
      if (
        typeof raw?.data?.eventType === 'string' &&
        raw.data.eventType.startsWith('booking.change_')
      )
        void loadBookings();
    }
    window.addEventListener('realtime:notification-new', handleChangeNotification);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      window.removeEventListener('realtime:notification-new', handleChangeNotification);
      for (const eventName of realtimeEvents) {
        window.removeEventListener(eventName, handleRealtimeUpdate);
      }

      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [loadBookings]);

  function handleStatusChange(value: string): void {
    setStatus(value as BookingStatus | '');

    setPage(1);
    setResponse(null);
  }

  return (
    <main className="my-bookings-page voy-my-bookings" aria-busy={loading}>
      {changeDialog && (
        <BookingChangeDialog
          bookingId={changeDialog.bookingId}
          customerMode
          onClose={() => setChangeDialog(null)}
          onChanged={() => {
            void loadBookings();
          }}
        />
      )}

      {qrBookingId && (
        <CustomerBookingQrDialog
          key={qrBookingId}
          bookingId={qrBookingId}
          onClose={() => setQrBookingId(null)}
        />
      )}
      <div className="my-bookings-container">
        <header className="my-bookings-header">
          <div>
            <Link to="/">← Quay lại trang chủ</Link>

            <h1>Đơn đặt phòng của tôi</h1>

            <p>Thông tin lưu trú, người nhận phòng và các dịch vụ trong cùng một hành trình.</p>
          </div>

          <button
            type="button"
            onClick={() => {
              void loadBookings();
            }}
            disabled={loading}
          >
            {loading ? 'Đang tải...' : 'Làm mới'}
          </button>
        </header>

        <button
          type="button"
          className="bchange-trigger"
          onClick={() => setChangeDialog({})}
        >
          Xem yêu cầu đổi lịch của tôi
        </button>

        <nav className="voy-booking-tabs" aria-label="Lọc đơn đặt phòng">
          {([['', 'Tất cả đơn'], ['CONFIRMED', 'Sắp tới'],
            ['CHECKED_IN', 'Đang lưu trú'], ['CHECKED_OUT', 'Đã hoàn thành'],
            ['CANCELLED', 'Đã hủy'], ['PENDING_PAYMENT', 'Chờ thanh toán']
          ] as const).map(([value, label]) => <button type="button" key={value}
            aria-pressed={status === value} onClick={() => handleStatusChange(value)}>
            {label}</button>)}
        </nav>
        <section className="booking-filter">
          <label htmlFor="booking-status">Trạng thái</label>

          <select
            id="booking-status"
            value={status}
            onChange={(event) => handleStatusChange(event.target.value)}
          >
            <option value="">Tất cả booking</option>

            <option value="PENDING_PAYMENT">Chờ thanh toán</option>

            <option value="CONFIRMED">Đã xác nhận</option>

            <option value="CHECKED_IN">Đã nhận phòng</option>

            <option value="CHECKED_OUT">Đã trả phòng</option>

            <option value="CANCELLED">Đã hủy</option>

            <option value="EXPIRED">Đã hết hạn</option>

            <option value="NO_SHOW">Không đến</option>
          </select>
        </section>

        <div className="gx-actions" style={{ marginBottom: 20 }}>
          <Link className="gx-link-button" to="/my-cancellations">
            Hủy phòng & tiền hoàn
          </Link>
          <Link className="gx-link-button" to="/my-services">
            Dịch vụ lưu trú
          </Link>
          <Link className="gx-link-button" to="/my-emails">
            Email giao dịch
          </Link>
        </div>
        {loading && !response ? (
          <div className="bookings-loading">Đang tải danh sách đặt phòng...</div>
        ) : response?.data.length === 0 ? (
          <div className="bookings-empty">
            <h2>Chưa có booking</h2>

            <p>Không tìm thấy booking phù hợp với trạng thái đã chọn.</p>

            <Link to="/">Tìm khách sạn</Link>
          </div>
        ) : (
          <div className="booking-list">
            {response?.data.map((booking: CustomerBooking) => {
              const active = ['CONFIRMED', 'CHECKED_IN'].includes(booking.status);
              const paid = booking.latestPayment &&
                ['PAID', 'SUCCESS'].includes(booking.latestPayment.status);
              const rooms = booking.rooms?.length ? booking.rooms : null;
              return <article className={`booking-card voy-trip-card${active ? ' voy-trip-card--active' : ''}`}
                key={booking.id}>
                <header className="voy-trip-card-top">
                  <div><span className="booking-code">#{booking.code}</span>
                    <button type="button" className="booking-copy-code" onClick={async () => {
                      try { await navigator.clipboard.writeText(booking.code); notifyPopup('Đã sao chép mã đặt phòng.', { kind: 'success' }); }
                      catch { notifyPopup('Không thể sao chép tự động. Hãy bôi đen và sao chép mã đặt phòng.', { kind: 'warning' }); }
                    }}>Sao chép mã</button>
                    <span className={`booking-status booking-status-${booking.status.toLowerCase()}`}>
                      {statusLabels[booking.status]}</span>
                    {booking.latestPayment && <span className="voy-payment-badge">
                      {paid ? '✓ Đã thanh toán giao dịch gần nhất'
                        : booking.latestPayment.status === 'PENDING' ? 'Đang chờ thanh toán'
                          : booking.latestPayment.status === 'REFUNDED' ? 'Giao dịch đã hoàn tiền'
                            : 'Giao dịch chưa thành công'}
                    </span>}
                  </div>
                  <Link to={`/invoices/${encodeURIComponent(booking.id)}`}>
                    ▤ {booking.status === 'CHECKED_OUT' ? 'Chứng từ thanh toán' : 'Phiếu đặt phòng'}
                  </Link>
                </header>
                <div className="voy-trip-card-body">
                  <div className="voy-trip-main">
                    <div className="voy-trip-hotel">
                      {booking.roomType?.thumbnail && <img
                        src={booking.roomType.thumbnail.url}
                        alt={booking.roomType.thumbnail.altText ?? booking.hotel.name} loading="lazy" />}
                      <div><span>ĐIỂM ĐẾN CỦA BẠN</span>
                        <h2><Link to={`/hotels/${encodeURIComponent(booking.hotel.slug)}`}>
                          {booking.hotel.name}</Link></h2>
                        <p>⌖ {booking.hotel.addressLine}</p></div>
                    </div>
                    <div className="voy-trip-dates">
                      <div><span>Nhận phòng</span><strong>{formatDate(booking.checkIn)}</strong></div>
                      <div><span>Trả phòng</span><strong>{formatDate(booking.checkOut)}</strong></div>
                      <div><span>Thời gian lưu trú</span><strong>{booking.nights} đêm</strong></div>
                      <div><span>Quy mô đặt phòng</span><strong>
                        {rooms?.length ?? booking.roomCount ?? 1} phòng · {booking.adults} người lớn
                        {booking.children ? `, ${booking.children} trẻ em` : ''}
                      </strong></div>
                    </div>
                    <section className="voy-trip-rooms" aria-label="Phòng và người nhận phòng">
                      <h3>Phân bổ phòng & khách lưu trú</h3>
                      {rooms ? rooms.map((room, index) => <div className="voy-trip-room"
                        key={room.bookingDetailId}>
                        <span className="voy-room-index">{String(index + 1).padStart(2, '0')}</span>
                        <div><strong>{room.roomType.name} · Phòng {room.room.roomNumber}</strong>
                          <p>Người nhận phòng: {room.guestName || 'Chưa cập nhật'}
                            {room.isPrimaryContact && <b>Liên hệ chính</b>}</p>
                          {room.guestPhone && <small>{room.guestPhone}</small>}
                        </div>
                      </div>) : <div className="voy-trip-room">
                        <span className="voy-room-index">01</span><div>
                          <strong>{booking.roomType?.name || 'Hạng phòng đang cập nhật'}</strong>
                          <p>Phòng {booking.room?.roomNumber || 'đang được sắp xếp'}</p>
                        </div></div>}
                    </section>
                  </div>
                  {active && <aside className="voy-trip-pass"><BookingPassCard bookingId={booking.id} />
                    <button type="button" onClick={() => setQrBookingId(booking.id)}>
                      Mở QR trong cửa sổ riêng ↗</button></aside>}
                </div>
                <footer className="voy-trip-footer">
                  <div className="voy-trip-total"><span>Tổng tiền đặt phòng</span>
                    <strong>{formatCurrency(booking.totalAmount)}</strong>
                    <small>Chi phí phát sinh được theo dõi riêng tại mục dịch vụ.</small></div>
                  <div className="voy-trip-actions">
                    <BookingRepresentativesDialog bookingId={booking.id}
                      onChanged={() => { void loadBookings(); }} />
                    {booking.status === 'CONFIRMED' && <>
                      <button type="button" className="bchange-trigger"
                        onClick={() => setChangeDialog({ bookingId: booking.id })}>Đổi lịch lưu trú</button>
                      <Link className="voy-trip-cancel"
                        to={`/my-cancellations?bookingId=${encodeURIComponent(booking.id)}`}>
                        Hủy phòng / hoàn tiền</Link>
                    </>}
                    {['CHECKED_IN', 'CHECKED_OUT'].includes(booking.status) && <>
                      <Link to={`/my-services?bookingId=${encodeURIComponent(booking.id)}`}>
                        {booking.status === 'CHECKED_IN' ? 'Yêu cầu dịch vụ' : 'Lịch sử dịch vụ'}</Link>
                      <button type="button" onClick={() => setProductBookingId((current) =>
                        current === booking.id ? null : booking.id)}>Sản phẩm & thanh toán dịch vụ</button>
                    </>}
                    {booking.status === 'CHECKED_OUT' && <Link
                      to={`/hotels/${booking.hotel.slug}?reviewBookingId=${encodeURIComponent(booking.id)}#hotel-reviews`}>
                      Viết / xem đánh giá</Link>}
                    <Link to={`/my-support?bookingId=${encodeURIComponent(booking.id)}&create=1`}>
                      Hỗ trợ chuyến đi</Link>
                    <Link to={`/hotels/${encodeURIComponent(booking.hotel.slug)}`}>Xem / đặt lại khách sạn</Link>
                  </div>
                </footer>
                {productBookingId === booking.id && <BookingProductUsagePanel
                  key={booking.id} bookingId={booking.id} blocked={false} customerMode />}
              </article>;
            })}
          </div>
        )}

        {response && response.meta.totalPages > 1 && (
          <div className="bookings-pagination">
            <button
              type="button"
              disabled={loading || response.meta.page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              Trang trước
            </button>

            <span>
              Trang {response.meta.page}/{response.meta.totalPages}
            </span>

            <button
              type="button"
              disabled={loading || response.meta.page >= response.meta.totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              Trang sau
            </button>
          </div>
        )}
      </div>
    </main>
  );
}