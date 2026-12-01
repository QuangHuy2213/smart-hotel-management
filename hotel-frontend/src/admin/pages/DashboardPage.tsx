import { managementPath } from '../../services/management-navigation';
import { usePopupMessage } from '../../components/RealtimeToast';
import DashboardOverview from '../components/DashboardOverview';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuthStore } from '../../stores/auth.store';
import {
  BOOKING_STATUS_LABELS,
  formatBookingDate,
  formatBookingMoney,
  getAdminApiError,
  getManagementBookings,
  type ManagementBooking,
} from '../services/admin.service';

import './DashboardPage.css';

type MetricKey = 'total' | 'confirmed' | 'checkedIn' | 'checkedOut';
type DashboardMetrics = Record<MetricKey, number | null>;

const EMPTY_METRICS: DashboardMetrics = {
  total: null,
  confirmed: null,
  checkedIn: null,
  checkedOut: null,
};

const METRIC_CARDS: {
  key: MetricKey;
  label: string;
  description: string;
  variant: string;
  symbol: string;
}[] = [
  {
    key: 'total',
    label: 'Tổng số đặt phòng',
    description: 'Tất cả trạng thái',
    variant: 'blue',
    symbol: '▤',
  },
  {
    key: 'confirmed',
    label: 'Đã xác nhận',
    description: 'Booking đang chờ nhận phòng',
    variant: 'violet',
    symbol: '✓',
  },
  {
    key: 'checkedIn',
    label: 'Đang lưu trú',
    description: 'Booking đã check-in',
    variant: 'green',
    symbol: '⌂',
  },
  {
    key: 'checkedOut',
    label: 'Đã hoàn thành',
    description: 'Booking đã check-out',
    variant: 'orange',
    symbol: '↗',
  },
];

function formatCount(value: number | null): string {
  return value === null
    ? '—'
    : new Intl.NumberFormat('vi-VN').format(value);
}

export default function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  if (!user || !['ADMIN', 'STAFF'].includes(user.role)) {
    return <p role="alert">Bạn không có quyền xem trang quản lý.</p>;
  }
  return (
    <DashboardContent
      key={`${user.id}:${user.role}`}
      displayName={user.fullName || user.email}
      isAdmin={user.role === 'ADMIN'}
    />
  );
}

function DashboardContent({ displayName, isAdmin }: {
  displayName: string;
  isAdmin: boolean;
}) {
  const [metrics, setMetrics] = useState<DashboardMetrics>(EMPTY_METRICS);
  const [bookings, setBookings] = useState<ManagementBooking[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [, setError] = usePopupMessage('error');
  const [updatedAt, setUpdatedAt] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadDashboard() {
      setLoading(true);
      setError('');
      setUpdatedAt('');
      setMetrics({ ...EMPTY_METRICS });
      setBookings(null);

      // Chỉ yêu cầu một trang nhỏ. Các số đếm được lấy từ meta.total
      // do backend trả về, không đếm số dòng ở trang đầu.
      const requests = [
        getManagementBookings({ page: 1, limit: 5 }, controller.signal),
        getManagementBookings(
          { page: 1, limit: 1, status: 'CONFIRMED' },
          controller.signal,
        ),
        getManagementBookings(
          { page: 1, limit: 1, status: 'CHECKED_IN' },
          controller.signal,
        ),
        getManagementBookings(
          { page: 1, limit: 1, status: 'CHECKED_OUT' },
          controller.signal,
        ),
      ];

      const results = await Promise.allSettled(requests);

      if (controller.signal.aborted) {
        return;
      }

      function getTotal(index: number): number | null {
        const result = results[index];
        return result.status === 'fulfilled'
          ? result.value.meta.total
          : null;
      }

      setMetrics({
        total: getTotal(0),
        confirmed: getTotal(1),
        checkedIn: getTotal(2),
        checkedOut: getTotal(3),
      });

      if (results[0].status === 'fulfilled') {
        setBookings(results[0].value.data);
      }

      const failures = results.filter(
        (result) => result.status === 'rejected',
      );

      if (failures.length > 0) {
        if (failures.length === results.length) {
          const firstFailure = failures[0];
          setError(
            firstFailure.status === 'rejected'
              ? getAdminApiError(firstFailure.reason)
              : 'Không thể tải dữ liệu tổng quan.',
          );
        } else {
          setError(
            'Một số chỉ số chưa tải được. Bạn có thể nhấn “Làm mới” để thử lại.',
          );
        }
      }

      setUpdatedAt(
        new Date().toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh',
          hour: '2-digit',
          minute: '2-digit',
        }),
      );
      setLoading(false);
    }

    void loadDashboard();

    return () => {
      controller.abort();
    };
  }, [reload]);

  return (
    <main className="admin-dashboard-page">
      <header className="admin-dashboard-heading">
        <div>
          <p className="admin-dashboard-eyebrow">VOYNESTA MANAGEMENT</p>
          <h1>{isAdmin ? 'Tổng quan nền tảng' : 'Tổng quan khách sạn'}</h1>
          <p className="admin-dashboard-subtitle">
            Xin chào, {displayName}.
            {' '}{isAdmin
              ? 'Bạn đang giám sát dữ liệu toàn nền tảng.'
              : 'Bạn đang quản lý các khách sạn được cấp quyền.'}
          </p>
        </div>

        <button
          type="button"
          className="admin-dashboard-refresh"
          onClick={() => setReload((current) => current + 1)}
          disabled={loading}
        >
          {loading ? 'Đang cập nhật...' : '↻ Làm mới'}
        </button>
      </header>

      

      <DashboardOverview reload={reload} />

      <section className="admin-dashboard-metrics" aria-label="Thống kê đặt phòng">
        {METRIC_CARDS.map((card) => (
          <article
            key={card.key}
            className={`admin-dashboard-metric admin-dashboard-metric--${card.variant}`}
          >
            <div className="admin-dashboard-metric-top">
              <span>{card.label}</span>
              <span className="admin-dashboard-metric-icon" aria-hidden="true">
                {card.symbol}
              </span>
            </div>
            <strong aria-busy={loading}>
              {loading ? '…' : formatCount(metrics[card.key])}
            </strong>
            <p>{card.description}</p>
            <Link to={card.key === 'total' ? managementPath('bookings')
              : `${managementPath('bookings')}?status=${card.key === 'confirmed'
                ? 'CONFIRMED' : card.key === 'checkedIn'
                  ? 'CHECKED_IN' : 'CHECKED_OUT'}`}>
              Xem danh sách →
            </Link>
          </article>
        ))}
      </section>

      <section className="admin-dashboard-panel">
        <div className="admin-dashboard-panel-header">
          <div>
            <h2>Đặt phòng gần đây</h2>
            <p>Các đặt phòng mới nhất trong phạm vi được cấp quyền.</p>
          </div>
          <Link to={managementPath('bookings')} className="admin-dashboard-view-all">
            Xem tất cả →
          </Link>
        </div>

        {loading ? (
          <div className="admin-dashboard-loading" role="status">
            Đang tải dữ liệu đặt phòng...
          </div>
        ) : bookings === null ? (
          <div className="admin-dashboard-empty">
            Chưa lấy được danh sách đặt phòng.
          </div>
        ) : bookings.length === 0 ? (
          <div className="admin-dashboard-empty">
            Chưa có booking nào trong phạm vi quản lý.
          </div>
        ) : (
          <div className="admin-dashboard-table-scroll">
            <table className="admin-dashboard-table">
              <thead>
                <tr>
                  <th>Mã booking</th>
                  <th>Khách hàng</th>
                  <th>Khách sạn</th>
                  <th>Ngày nhận phòng</th>
                  <th>Trạng thái</th>
                  <th>Tổng tiền</th>
                </tr>
              </thead>
              <tbody>
                {bookings.map((booking) => (
                  <tr key={booking.id}>
                    <td className="admin-dashboard-booking-code">{booking.code}</td>
                    <td>{booking.guestName}</td>
                    <td>{booking.hotelName}</td>
                    <td>{formatBookingDate(booking.checkIn)}</td>
                    <td>
                      <span className={`admin-dashboard-status admin-dashboard-status--${booking.status.toLowerCase()}`}>
                        {BOOKING_STATUS_LABELS[booking.status] ?? booking.status}
                      </span>
                    </td>
                    <td className="admin-dashboard-amount">
                      {formatBookingMoney(booking.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {updatedAt && !loading && (
          <p className="admin-dashboard-updated">
            Cập nhật lúc {updatedAt} · Các số liệu lấy từ API quản lý booking.
          </p>
        )}
      </section>


    </main>
  );
}