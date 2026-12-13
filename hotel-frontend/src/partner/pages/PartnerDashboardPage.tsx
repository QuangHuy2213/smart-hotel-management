import SearchableHotelSelect from '../../components/SearchableHotelSelect';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { notifyPopup } from '../../components/RealtimeToast';
import {
  getAdminHotels, type AdminHotel,
} from '../../admin/services/hotel-admin.service';
import {
  getAdminRooms, ROOM_STATUS_LABELS, type RoomStatus,
} from '../../admin/services/room-admin.service';
import {
  BOOKING_STATUS_LABELS, getManagementBookings, getAdminApiError,
  formatBookingMoney, type ManagementBooking,
} from '../../admin/services/admin.service';
import {
  getFinanceReport, vietnamMonthToDate, formatFinanceMoney,
} from '../../admin/services/finance.service';

const statuses: RoomStatus[] = [
  'AVAILABLE', 'OCCUPIED', 'CLEANING', 'MAINTENANCE', 'OUT_OF_SERVICE',
];

export default function PartnerDashboardPage() {
  const user = useAuthStore((state) => state.user);
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  useEffect(() => {
    if (user?.id && hotelId && hotels.some((hotel) => hotel.id === hotelId)) {
      localStorage.setItem(`front-desk-hotel:${user?.id}`, hotelId);
    }
  }, [user?.id, hotelId, hotels]);
  const [loadingHotels, setLoadingHotels] = useState(true);
  const [hotelFailed, setHotelFailed] = useState(false);
  const [hotelRetry, setHotelRetry] = useState(0);
  const [counts, setCounts] = useState<Partial<Record<RoomStatus, number>>>({});
  const [bookings, setBookings] = useState<ManagementBooking[]>([]);
  const [bookingFailed, setBookingFailed] = useState(false);
  const [revenue, setRevenue] = useState<string | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoadingHotels(true);
    setHotelFailed(false);
    void (async () => {
      const first = await getAdminHotels({ page: 1, limit: 50 }, controller.signal);
      const rows = [...first.data];
      for (let page = 2; page <= first.meta.totalPages; page++) {
        if (controller.signal.aborted) return;
        const result = await getAdminHotels({ page, limit: 50 }, controller.signal);
        rows.push(...result.data);
      }
      if (controller.signal.aborted) return;
      setHotels(rows);
      setHotelId((current) => rows.some((hotel) => hotel.id === current)
        ? current : rows.find((hotel) => hotel.id === localStorage.getItem(`front-desk-hotel:${user?.id}`))?.id ?? rows[0]?.id ?? '');
    })().catch((caught: unknown) => {
      if (controller.signal.aborted) return;
      setHotelFailed(true);
      notifyPopup(getAdminApiError(caught), { kind: 'error' });
    }).finally(() => {
      if (!controller.signal.aborted) setLoadingHotels(false);
    });
    return () => controller.abort();
  }, [hotelRetry, user?.id]);

  useEffect(() => {
    if (!hotelId) return;
    const controller = new AbortController();
    setLoading(true);
    setCounts({});
    setBookings([]);
    setBookingFailed(false);
    setRevenue(null);
    setTotal(null);

    void (async () => {
      const results = await Promise.allSettled([
        ...statuses.map((status) => getAdminRooms({
          hotelId, page: 1, limit: 1, status, isActive: true,
        }, controller.signal)),
        getManagementBookings({ hotelId, page: 1, limit: 5 }, controller.signal),
        getFinanceReport({
          ...vietnamMonthToDate(), hotelId, page: 1, limit: 1,
        }, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const next: Partial<Record<RoomStatus, number>> = {};
      statuses.forEach((status, index) => {
        const result = results[index];
        if (result.status === 'fulfilled' && 'meta' in result.value) {
          next[status] = result.value.meta.total;
        }
      });
      setCounts(next);
      const bookingResult = results[5];
      if (bookingResult.status === 'fulfilled' && !('summary' in bookingResult.value)) {
        const data = bookingResult.value as Awaited<ReturnType<typeof getManagementBookings>>;
        setBookings(data.data);
        setTotal(data.meta.total);
      } else {
        setBookingFailed(true);
      }
      const financeResult = results[6];
      if (financeResult.status === 'fulfilled' && 'summary' in financeResult.value) {
        setRevenue(financeResult.value.summary.netCollectedAmount);
      }
      if (results.some((result) => result.status === 'rejected')) {
        notifyPopup('Một số chỉ số chưa tải được. Nhấn Làm mới để thử lại.', {
          kind: 'warning',
        });
      }
      setLoading(false);
    })();
    return () => controller.abort();
  }, [hotelId, reload]);

  const selectedHotel = hotels.find((hotel) => hotel.id === hotelId);
  const isBusy = loading || loadingHotels;

  return (
    <main className="hotel-work-page partner-dashboard">
      <header className="hotel-work-heading">
        <div>
          <h1>Tổng quan khách sạn</h1>
          <span>Xin chào, {user?.fullName || 'bạn'}.
            {' '}Theo dõi phòng, lưu trú và khoản thu tại một nơi.</span>
        </div>
        <button type="button" disabled={isBusy || !hotelId}
          onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button>
      </header>

      {hotelFailed ? (
        <div className="partner-dashboard-failure">
          <p>Chưa tải được danh sách khách sạn.</p>
          <button type="button" onClick={() => setHotelRetry((value) => value + 1)}>
            Thử lại
          </button>
        </div>
      ) : loadingHotels ? (
        <div className="partner-dashboard-failure" role="status">
          Đang tải khách sạn được cấp quyền…
        </div>
      ) : !hotels.length ? (
        <div className="partner-dashboard-failure">
          <p>Chưa có khách sạn được cấp quyền quản lý.</p>
          <Link to="/partner-application">Kiểm tra hồ sơ đối tác →</Link>
        </div>
      ) : (
        <>
          <div className="hotel-work-toolbar">
            <label>Khách sạn đang xem
              <SearchableHotelSelect value={hotelId} onChange={(event) => setHotelId(event.target.value)}>
                {hotels.map((hotel) => (
                  <option key={hotel.id} value={hotel.id}>{hotel.name}</option>
                ))}
              </SearchableHotelSelect>
            </label>
            <Link to={`/partner/rooms?hotelId=${encodeURIComponent(hotelId)}`} className="partner-dashboard-primary">
              Mở màn hình lễ tân →
            </Link>
          </div>

          <div className="partner-dashboard-section-heading">
            <h2>Tình trạng phòng</h2>
            <span>Phòng đang hoạt động</span>
          </div>
          <section className="partner-dashboard-metrics" aria-label="Tình trạng phòng">
            {statuses.map((status) => (
              <Link key={status} to="/partner/rooms"
                className={`partner-dashboard-stat ${status.toLowerCase()}`}>
                <span>{ROOM_STATUS_LABELS[status]}</span>
                <strong>{loading ? '…' : counts[status] ?? '—'}</strong>
                <small>Xem tại màn hình lễ tân →</small>
              </Link>
            ))}
          </section>

          <div className="partner-dashboard-highlights">
            <section>
              <span>Tiền thu còn lại trong tháng</span>
              <strong>{loading ? '…' : revenue !== null
                ? formatFinanceMoney(revenue) : '—'}</strong>
              <small>Theo các khoản thu trong kỳ, giờ Việt Nam.</small>
              <Link to="/partner/finance">Xem doanh thu & hoa hồng →</Link>
            </section>
            <section>
              <span>Tổng đặt phòng của khách sạn</span>
              <strong>{loading ? '…' : total === null ? '—'
                : total.toLocaleString('vi-VN')}</strong>
              <small>Tất cả trạng thái, trong phạm vi được cấp quyền.</small>
              <Link to="/partner/bookings">Mở danh sách đặt phòng →</Link>
            </section>
          </div>

          <section className="partner-dashboard-table-panel">
            <div className="partner-dashboard-section-heading">
              <div><h2>Đặt phòng gần đây</h2>
                <span>{selectedHotel?.name}</span></div>
              <Link to="/partner/bookings">Xem tất cả →</Link>
            </div>
            <div className="hotel-work-table-scroll">
              <table className="hotel-work-table">
                <thead><tr>
                  <th>Mã đặt phòng</th><th>Khách đại diện</th>
                  <th>Phòng</th><th>Trạng thái</th><th>Tổng tiền</th><th />
                </tr></thead>
                <tbody>
                  {bookings.map((booking) => (
                    <tr key={booking.id}>
                      <td><strong>{booking.code}</strong></td>
                      <td>{booking.guestName || 'Chưa cập nhật'}</td>
                      <td>{booking.roomNumbers.join(', ') || '—'}</td>
                      <td><span className={`partner-dashboard-status partner-dashboard-status--${booking.status.toLowerCase()}`}>
                        {BOOKING_STATUS_LABELS[booking.status] ?? booking.status}
                      </span></td>
                      <td>{formatBookingMoney(booking.totalAmount)}</td>
                      <td><Link to={`/partner/bookings?bookingId=${encodeURIComponent(booking.id)}`}>
                        Chi tiết →
                      </Link></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!bookings.length && <p className="hotel-work-empty" role="status">
                {loading ? 'Đang tải đặt phòng…' : bookingFailed
                  ? 'Chưa tải được đặt phòng. Nhấn Làm mới để thử lại.'
                  : 'Chưa có đặt phòng để hiển thị.'}
              </p>}
            </div>
          </section>
        </>
      )}
    </main>
  );
}