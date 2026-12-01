import { notifyPopup, usePopupMessage } from '../../components/RealtimeToast';
import { type FormEvent, useEffect, useState } from 'react';
import { useAuthStore } from '../../stores/auth.store';
import { getAdminApiError } from '../services/admin.service';
import { getAdminHotels, type AdminHotel } from '../services/hotel-admin.service';
import {
  BusinessMetric,
  BusinessRangeFields,
  businessTime,
} from '../../components/BusinessShared';
import {
  downloadBusinessReport,
  getBusinessReport as getStayReport,
  type BusinessReport as StayReport,
  type RangeQuery,
} from '../../services/business.service';
import {
  exportBusinessCsv,
  getBusinessReport,
  groupBusinessMonths,
  type BusinessReport,
  formatFinanceMoney,
  getFinanceReport,
  vietnamMonthToDate,
  type FinanceReport,
} from '../services/finance.service';
import './FinancePage.css';

const METHODS: Record<string, string> = {
  CASH: 'Tiền mặt',
  VNPAY: 'VNPay',
  CARD: 'Thẻ',
  BANK_TRANSFER: 'Chuyển khoản',
};
const COMMISSION_STATUS: Record<string, string> = {
  EARNED: 'Đã ghi nhận',
  SETTLED: 'Đã đối soát',
  REVERSED: 'Đã đảo ngược',
  PENDING: 'Chờ ghi nhận',
};
function dateTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(date)
    : '—';
}

function StayStatisticsView({ isAdmin }: { isAdmin: boolean }) {
  const initialRange = (): RangeQuery => vietnamMonthToDate();
  const [draft, setDraft] = useState<RangeQuery>(initialRange);
  const [query, setQuery] = useState<RangeQuery>(initialRange);
  const [report, setReport] = useState<StayReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReport(null);
    void getStayReport(query, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setReport(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, reload]);

  function applyRange(value: RangeQuery) {
    const start = new Date(`${value.from}T00:00:00Z`);
    const end = new Date(`${value.to}T00:00:00Z`);
    const difference = end.getTime() - start.getTime();
    if (
      !Number.isFinite(difference) ||
      start.toISOString().slice(0, 10) !== value.from ||
      end.toISOString().slice(0, 10) !== value.to ||
      difference < 0 ||
      difference >= 366 * 86400000
    ) {
      notifyPopup('Chọn khoảng ngày hợp lệ từ 1 đến 366 ngày.', {
        kind: 'warning',
      });
      return;
    }
    setDraft(value);
    setQuery({ ...value, hotelId: value.hotelId || undefined });
    setReload((current) => current + 1);
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!loading && !exporting) applyRange(draft);
  }

  function choosePeriod(year: boolean) {
    const today = vietnamMonthToDate();
    applyRange({
      ...draft,
      from: year ? `${today.to.slice(0, 4)}-01-01` : today.from,
      to: today.to,
    });
  }

  async function exportExcel() {
    if (loading || exporting || !report) return;
    setExporting(true);
    try {
      await downloadBusinessReport(query);
      notifyPopup('Đã xuất báo cáo Excel theo bộ lọc đang áp dụng.', {
        kind: 'success',
      });
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      setExporting(false);
    }
  }

  const count = (value: number) =>
    new Intl.NumberFormat('vi-VN').format(value);
  const percent = (value: number | null) =>
    value === null
      ? '—'
      : `${new Intl.NumberFormat('vi-VN', {
          maximumFractionDigits: 1,
        }).format(value)}%`;
  const money = (value: string | null) =>
    value === null ? '—' : formatFinanceMoney(value);
  const summary = report?.summary;
  const busy = loading || exporting;

  return (
    <main className="biz-page" aria-busy={loading}>
      <header className="biz-heading">
        <div>
          <p className="biz-eyebrow">
            {isAdmin ? 'HIỆU QUẢ KHAI THÁC NỀN TẢNG' : 'HIỆU QUẢ KHÁCH SẠN'}
          </p>
          <h1>Thống kê phòng</h1>
          <p>Đêm phòng sử dụng, công suất và giá phòng bình quân theo kỳ.</p>
        </div>
        <div className="biz-actions biz-no-print">
          <button
            type="button"
            disabled={busy}
            onClick={() => setReload((value) => value + 1)}
          >
            ↻ Làm mới
          </button>
          <button
            type="button"
            disabled={busy || !report}
            onClick={() => void exportExcel()}
          >
            {exporting ? 'Đang xuất…' : '↓ Xuất Excel (.xlsx)'}
          </button>
          <button
            type="button"
            className="biz-primary"
            disabled={busy || !report}
            onClick={() => window.print()}
          >
            In / lưu PDF
          </button>
        </div>
      </header>

      <form className="biz-filters biz-no-print" onSubmit={apply}>
        <BusinessRangeFields value={draft} onChange={setDraft} disabled={busy} />
        <button type="submit" className="biz-primary" disabled={busy}>
          Xem thống kê
        </button>
        <button type="button" disabled={busy} onClick={() => choosePeriod(false)}>
          Tháng này
        </button>
        <button type="button" disabled={busy} onClick={() => choosePeriod(true)}>
          Năm nay
        </button>
      </form>

      {loading ? (
        <div className="biz-empty" role="status">
          Đang tổng hợp thống kê phòng…
        </div>
      ) : !report || !summary ? (
        <div className="biz-empty">
          Chưa tải được thống kê. Nhấn Làm mới để thử lại.
        </div>
      ) : (
        <>
          <p className="biz-note">
            Kỳ {report.criteria.from} — {report.criteria.to} · Giờ Việt Nam · Cập nhật{' '}
            {businessTime(report.generatedAt)}
          </p>

          <section className="biz-metrics" aria-label="Hiệu quả sử dụng phòng">
            <BusinessMetric
              label="TỶ LỆ SỬ DỤNG PHÒNG"
              value={percent(summary.occupancy)}
              note="Đêm phòng sử dụng / năng lực đêm phòng"
            />
            <BusinessMetric
              label="ĐÊM PHÒNG SỬ DỤNG"
              value={count(summary.roomNights)}
              note="Các lượt ở qua đêm đã nhận hoặc trả phòng"
            />
            <BusinessMetric
              label="NĂNG LỰC ĐÊM PHÒNG"
              value={count(summary.capacity)}
              note="Năng lực phòng trong phần kỳ đã phát sinh"
            />
            <BusinessMetric
              label="DOANH THU ĐÊM PHÒNG"
              value={money(summary.roomRevenue)}
              note="Đã phân bổ giảm giá theo đêm lưu trú"
            />
            <BusinessMetric
              label="GIÁ PHÒNG BÌNH QUÂN · ADR"
              value={money(summary.adr)}
              note="Doanh thu đêm phòng / đêm phòng sử dụng"
            />
            <BusinessMetric
              label="DOANH THU TRÊN NĂNG LỰC · REVPAR"
              value={money(summary.revpar)}
              note="Doanh thu đêm phòng / năng lực đêm phòng"
            />
          </section>

          <section className="biz-panel">
            <div className="biz-panel-head">
              <h2>Khai thác phòng theo ngày</h2>
              <span className="biz-badge">Lưu trú qua đêm</span>
            </div>
            <div className="biz-table-wrap">
              <table className="biz-table">
                <thead>
                  <tr>
                    <th>Ngày</th>
                    <th className="biz-number">Đêm phòng sử dụng</th>
                    <th className="biz-number">Năng lực đêm phòng</th>
                    <th className="biz-number">Công suất</th>
                    <th className="biz-number">Doanh thu đêm phòng</th>
                    <th className="biz-number">ADR</th>
                    <th className="biz-number">RevPAR</th>
                  </tr>
                </thead>
                <tbody>
                  {report.data.map((day) => (
                    <tr key={day.day}>
                      <td>{day.day}</td>
                      <td className="biz-number">{count(day.roomNights)}</td>
                      <td className="biz-number">{count(day.capacity)}</td>
                      <td className="biz-number">{percent(day.occupancy)}</td>
                      <td className="biz-number">{money(day.roomRevenue)}</td>
                      <td className="biz-number">{money(day.adr)}</td>
                      <td className="biz-number">{money(day.revpar)}</td>
                    </tr>
                  ))}
                  {report.data.length === 0 && (
                    <tr>
                      <td colSpan={7}>Chưa có dữ liệu trong kỳ đã chọn.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section className="biz-panel">
            <div className="biz-panel-body">
              <h2>Đọc số liệu và xuất báo cáo</h2>
              <p>
                Công suất ở đây tính theo lưu trú qua đêm đã phát sinh. Công suất đặt
                theo lịch trong tab Doanh thu còn bao gồm các ngày đã đặt sắp tới.
              </p>
              <p>
                Hoa hồng hiệu lực trong kỳ: <strong>{money(summary.effectiveCommission)}</strong>.
                Số này đã trừ phần hoàn tiền được xác nhận; chi tiết khoản thu và hoa
                hồng gốc nằm trong tab Hoa hồng &amp; khoản thu.
              </p>
              <p>
                Tệp Excel gồm số liệu theo ngày, tổng hợp khách sạn và cách tính.
                PDF được in từ tab đang mở với bộ lọc hiện tại.
              </p>
              <ul>
                {report.notes.map((note) => <li key={note}>{note}</li>)}
              </ul>
            </div>
          </section>
        </>
      )}
    </main>
  );
}

export default function FinancePage() {
  const user = useAuthStore((state) => state.user);
  const [view, setView] = useState<'business' | 'receipts' | 'stays'>('business');
  if (!user || !['ADMIN', 'STAFF'].includes(user.role)) {
    return <p role="alert">Bạn không có quyền đọc báo cáo quản lý.</p>;
  }
  return (
    <div className="finance-workspace biz-print-report">
      <nav className="finance-view-tabs" aria-label="Loại báo cáo">
        <button
          type="button"
          aria-pressed={view === 'business'}
          onClick={() => setView('business')}
        >
          Doanh thu
        </button>
        <button
          type="button"
          aria-pressed={view === 'receipts'}
          onClick={() => setView('receipts')}
        >
          Hoa hồng & khoản thu
        </button>
        <button
          type="button"
          aria-pressed={view === 'stays'}
          onClick={() => setView('stays')}
        >
          Thống kê phòng
        </button>
      </nav>
      {view === 'business' ? (
        <BusinessReportView
          key={`business:${user.id}:${user.role}`}
          isAdmin={user.role === 'ADMIN'}
        />
      ) : view === 'receipts' ? (
        <FinanceView
          key={`receipts:${user.id}:${user.role}`}
          isAdmin={user.role === 'ADMIN'}
        />
      ) : (
        <StayStatisticsView
          key={`stays:${user.id}:${user.role}`}
          isAdmin={user.role === 'ADMIN'}
        />
      )}
    </div>
  );
}

function FinanceView({ isAdmin }: { isAdmin: boolean }) {
  const [draft, setDraft] = useState(() => ({
    ...vietnamMonthToDate(),
    hotelId: '',
    method: '',
  }));
  const [filters, setFilters] = useState(draft);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState<FinanceReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [, setError] = usePopupMessage('error');
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelSearch, setHotelSearch] = useState('');
  const [, setHotelError] = usePopupMessage('error');
  const [selectedHotelName, setSelectedHotelName] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void getFinanceReport(
      {
        ...filters,
        hotelId: filters.hotelId || undefined,
        method: filters.method || undefined,
        page,
        limit: 20,
      },
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setReport(value);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) setError(getAdminApiError(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filters, page, reload]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void getAdminHotels(
        { page: 1, limit: 50, search: hotelSearch.trim() || undefined },
        controller.signal,
      )
        .then((value) => {
          if (!controller.signal.aborted) {
            setHotels(value.data);
            setHotelError('');
          }
        })
        .catch((caught: unknown) => {
          if (!controller.signal.aborted) setHotelError(getAdminApiError(caught));
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hotelSearch, reload]);

  function startLoad() {
    setReport(null);
    setError('');
    setLoading(true);
  }
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const from = new Date(`${draft.from}T00:00:00Z`);
    const to = new Date(`${draft.to}T00:00:00Z`);
    if (
      !Number.isFinite(from.getTime()) ||
      !Number.isFinite(to.getTime()) ||
      from.toISOString().slice(0, 10) !== draft.from ||
      to.toISOString().slice(0, 10) !== draft.to ||
      to < from ||
      to.getTime() - from.getTime() >= 366 * 86_400_000
    ) {
      setError('Vui lòng chọn khoảng ngày hợp lệ, tối đa 366 ngày.');
      return;
    }
    startLoad();
    setFilters({ ...draft });
    setPage(1);
  }
  function refresh() {
    startLoad();
    setReload((current) => current + 1);
  }
  function move(next: number) {
    startLoad();
    setPage(next);
  }
  const cards = report && [
    ['Tiền đã thu', report.summary.grossAmount],
    ['Đã hoàn cho các khoản thu này', report.summary.refundedAmount],
    ['Tiền thu còn lại', report.summary.netCollectedAmount],
    ['Hoa hồng ghi nhận', report.summary.commissionAmount],
    ['Khách sạn hưởng trước hoàn tiền', report.summary.partnerNetAmount],
    ['Khoản thu chưa có hoa hồng', report.summary.untrackedGrossAmount],
  ];

  return (
    <main className="finance-page">
      <header className="finance-heading">
        <div>
          <p>{isAdmin ? 'GIÁM SÁT NỀN TẢNG' : 'KHÁCH SẠN ĐƯỢC CẤP QUYỀN'}</p>
          <h1>Hoa hồng & khoản thu</h1>
          <span>Tiền thực thu và hoa hồng đã ghi nhận, theo giờ Việt Nam.</span>
        </div>
        <button type="button" onClick={refresh} disabled={loading}>
          Làm mới
        </button>
      </header>

      <form className="finance-filters finance-no-print" onSubmit={apply}>
        <label>
          Từ ngày
          <input
            type="date"
            value={draft.from}
            required
            disabled={loading}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
          />
        </label>
        <label>
          Đến ngày
          <input
            type="date"
            value={draft.to}
            required
            disabled={loading}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </label>
        <label>
          Tìm khách sạn
          <input
            value={hotelSearch}
            placeholder="Nhập tên khách sạn"
            onChange={(event) => setHotelSearch(event.target.value)}
          />
        </label>
        <label>
          Khách sạn
          <select
            value={draft.hotelId}
            disabled={loading}
            onChange={(event) => {
              setSelectedHotelName(
                hotels.find((item) => item.id === event.target.value)?.name ??
                  'Khách sạn đã chọn',
              );
              setDraft({ ...draft, hotelId: event.target.value });
            }}
          >
            <option value="">Tất cả trong phạm vi quyền</option>
            {draft.hotelId && !hotels.some((item) => item.id === draft.hotelId) && (
              <option value={draft.hotelId}>{selectedHotelName}</option>
            )}
            {hotels.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Phương thức
          <select
            value={draft.method}
            disabled={loading}
            onChange={(event) => setDraft({ ...draft, method: event.target.value })}
          >
            <option value="">Tất cả phương thức</option>
            {Object.entries(METHODS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button className="finance-primary" type="submit" disabled={loading}>
          Xem báo cáo
        </button>
      </form>

      {loading && <p role="status">Đang tải báo cáo...</p>}

      {!loading && report && (
        <>
          <p className="finance-period">
            Kỳ báo cáo: {report.criteria.from} – {report.criteria.to} · VND ·{' '}
            {report.summary.successfulPaymentCount} khoản thu
          </p>
          <section className="finance-cards" aria-label="Tổng hợp doanh thu">
            {cards &&
              cards.map(([label, value]) => (
                <article key={label}>
                  <span>{label}</span>
                  <strong>{formatFinanceMoney(value)}</strong>
                </article>
              ))}
          </section>
          <p className="finance-note">
            Hoa hồng chốt theo tỷ lệ Partner khi thanh toán thành công. Phần khách sạn
            hưởng chỉ tính các khoản đã có hoa hồng. Khoản thu cũ hoặc hotel chưa có
            Partner không được tự áp tỷ lệ mới. Hoàn tiền hiển thị riêng; bản ghi hoa hồng
            chưa tự đảo khi hoàn tiền.
          </p>
          {report.summary.untrackedPaymentCount > 0 && (
            <p className="finance-notice">
              Có {report.summary.untrackedPaymentCount} khoản thu chưa có bản ghi hoa
              hồng.
            </p>
          )}
          <div className="finance-table-wrap">
            <table className="finance-table">
              <thead>
                <tr>
                  <th>Ngày ghi nhận</th>
                  <th>Booking / Khách sạn</th>
                  <th>Khoản thu</th>
                  <th>Phương thức</th>
                  <th>Đã thu</th>
                  <th>Đã hoàn</th>
                  <th>Tỷ lệ</th>
                  <th>Hoa hồng</th>
                  <th>Khách sạn hưởng</th>
                  <th>Ghi nhận</th>
                </tr>
              </thead>
              <tbody>
                {report.data.map((row) => (
                  <tr key={row.id}>
                    <td>
                      {dateTime(row.recordedAt)}
                      {row.recordedAtSource === 'CREATED_AT' && (
                        <small>Dùng ngày tạo giao dịch</small>
                      )}
                    </td>
                    <td>
                      <strong>{row.booking.code}</strong>
                      <small>{row.booking.hotel.name}</small>
                    </td>
                    <td>
                      {row.purpose === 'PRODUCT_USAGE'
                        ? 'Tiền sản phẩm'
                        : row.purpose === 'STAY_CHARGE'
                          ? 'Phụ thu / nâng hạng'
                          : 'Tiền phòng'}
                    </td>
                    <td>
                      {METHODS[row.method] ?? row.method}
                      {row.status === 'REFUNDED' && <small>Đã hoàn toàn bộ</small>}
                      {row.status === 'PARTIALLY_REFUNDED' && (
                        <small>Đã hoàn một phần</small>
                      )}
                    </td>
                    <td>{formatFinanceMoney(row.amount)}</td>
                    <td>{formatFinanceMoney(row.refundedAmount)}</td>
                    <td>{row.commission ? `${row.commission.rate}%` : '—'}</td>
                    <td>
                      {row.commission
                        ? formatFinanceMoney(row.commission.commissionAmount)
                        : '—'}
                    </td>
                    <td>
                      {row.commission
                        ? formatFinanceMoney(row.commission.partnerNetAmount)
                        : '—'}
                    </td>
                    <td>
                      {row.commission
                        ? (COMMISSION_STATUS[row.commission.status] ??
                          row.commission.status)
                        : 'Chưa ghi hoa hồng'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {report.data.length === 0 && (
              <p className="finance-empty">Chưa có khoản thu trong kỳ đã chọn.</p>
            )}
          </div>
          <nav className="finance-pagination" aria-label="Phân trang báo cáo">
            <button type="button" disabled={page <= 1} onClick={() => move(page - 1)}>
              Trang trước
            </button>
            <span>
              Trang {page} / {Math.max(1, report.meta.totalPages)} · {report.meta.total}{' '}
              giao dịch
            </span>
            <button
              type="button"
              disabled={page >= report.meta.totalPages}
              onClick={() => move(page + 1)}
            >
              Trang sau
            </button>
          </nav>
        </>
      )}
    </main>
  );
}
function BusinessReportView({ isAdmin }: { isAdmin: boolean }) {
  const [draft, setDraft] = useState(() => ({ ...vietnamMonthToDate(), hotelId: '' }));
  const [filters, setFilters] = useState(draft);
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState<BusinessReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [hotelSearch, setHotelSearch] = useState('');
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [selectedHotelName, setSelectedHotelName] = useState('');
  const [group, setGroup] = useState<'DAY' | 'MONTH'>('DAY');
  const [table, setTable] = useState<'period' | 'hotels' | 'products'>('period');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setReport(null);
    void getBusinessReport(
      { ...filters, hotelId: filters.hotelId || undefined },
      controller.signal,
    )
      .then((value) => {
        if (!controller.signal.aborted) setReport(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filters, reload]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void getAdminHotels(
        { page: 1, limit: 50, search: hotelSearch.trim() || undefined },
        controller.signal,
      )
        .then((value) => {
          if (!controller.signal.aborted) setHotels(value.data);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted)
            notifyPopup(getAdminApiError(error), { kind: 'error' });
        });
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [hotelSearch]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const start = new Date(`${draft.from}T00:00:00Z`),
      end = new Date(`${draft.to}T00:00:00Z`);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start.toISOString().slice(0, 10) !== draft.from ||
      end.toISOString().slice(0, 10) !== draft.to ||
      end < start ||
      end.getTime() - start.getTime() >= 366 * 86400000
    ) {
      notifyPopup('Chọn khoảng ngày hợp lệ từ 1 đến 366 ngày.', { kind: 'warning' });
      return;
    }
    setFilters({ ...draft });
    setReload((value) => value + 1);
  }
  function exportCsv() {
    if (!report || loading) return;
    try {
      exportBusinessCsv(report, group === 'MONTH');
      notifyPopup(
        'Đã xuất CSV UTF-8. Có thể mở bằng Excel hoặc nhập qua Data → From Text/CSV.',
        { kind: 'success' },
      );
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    }
  }
  const rows = report
    ? group === 'MONTH'
      ? groupBusinessMonths(report.daily)
      : report.daily
    : [];
  const max = Math.max(
    1,
    ...rows.map((row) => Math.max(Number(row.grossAmount), Number(row.refundedAmount))),
  );
  const count = (value: number) => new Intl.NumberFormat('vi-VN').format(value);
  const occupancy = (value: string | null) =>
    value === null
      ? '—'
      : `${Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%`;
  const cards = report
    ? [
        {
          label: 'Tiền đã thu',
          value: formatFinanceMoney(report.summary.grossAmount),
          note: `${count(report.summary.paymentCount)} khoản thanh toán thành công`,
          tone: 'blue',
        },
        {
          label: 'Hoàn tiền trong kỳ',
          value: formatFinanceMoney(report.summary.refundedAmount),
          note: 'Theo ngày hoàn, kể cả khoản thu từ kỳ trước',
          tone: 'orange',
        },
        {
          label: 'Thu trừ hoàn trong kỳ',
          value: formatFinanceMoney(report.summary.netAmount),
          note: 'Dòng tiền thu/hoàn, không phải lợi nhuận',
          tone: 'green',
        },
        {
          label: 'Công suất đặt theo lịch',
          value: occupancy(report.summary.bookingOccupancy),
          note: `${count(report.summary.bookedRoomDays)} / ${count(report.summary.capacityRoomDays)} ngày-phòng`,
          tone: 'violet',
        },
        {
          label: 'Lượt đặt / giữ mới',
          value: count(report.summary.createdBookings),
          note: 'Theo ngày tạo, bao gồm mọi trạng thái',
          tone: 'blue',
        },
        {
          label: 'Booking hủy trong kỳ',
          value: count(report.summary.cancellations),
          note: 'Có ngày hủy ghi nhận trong kỳ, không gồm hold hết hạn',
          tone: 'orange',
        },
      ]
    : [];

  return (
    <main className="finance-page business-report-page" aria-busy={loading}>
      <header className="finance-heading business-hero">
        <div>
          <p>
            {isAdmin
              ? 'VOYNESTA / GIÁM SÁT KINH DOANH'
              : 'HOTEL PARTNER / BÁO CÁO KINH DOANH'}
          </p>
          <h1>
            Doanh thu & hoa hồng
          </h1>
          <span>Tiền thực thu, lịch phòng và sản phẩm trong cùng kỳ báo cáo.</span>
        </div>
        <div className="business-actions finance-no-print">
          <button
            type="button"
            disabled={loading}
            onClick={() => setReload((value) => value + 1)}
          >
            ↻ Làm mới
          </button>
          <button type="button" disabled={loading || !report} onClick={exportCsv}>
            ↓ Xuất CSV
          </button>
          <button
            type="button"
            className="finance-primary"
            disabled={loading || !report}
            onClick={() => window.print()}
          >
            In báo cáo
          </button>
        </div>
      </header>
      <form className="finance-filters finance-no-print" noValidate onSubmit={apply}>
        <label>
          Từ ngày
          <input
            type="date"
            value={draft.from}
            disabled={loading}
            onChange={(event) => setDraft({ ...draft, from: event.target.value })}
          />
        </label>
        <label>
          Đến ngày
          <input
            type="date"
            value={draft.to}
            disabled={loading}
            onChange={(event) => setDraft({ ...draft, to: event.target.value })}
          />
        </label>
        <label>
          Tìm khách sạn
          <input
            value={hotelSearch}
            maxLength={100}
            placeholder="Tìm theo tên"
            onChange={(event) => setHotelSearch(event.target.value)}
          />
        </label>
        <label>
          Khách sạn
          <select
            value={draft.hotelId}
            disabled={loading}
            onChange={(event) => {
              setSelectedHotelName(
                hotels.find((hotel) => hotel.id === event.target.value)?.name ??
                  'Khách sạn đã chọn',
              );
              setDraft({ ...draft, hotelId: event.target.value });
            }}
          >
            <option value="">Tất cả trong phạm vi quyền</option>
            {draft.hotelId && !hotels.some((hotel) => hotel.id === draft.hotelId) && (
              <option value={draft.hotelId}>{selectedHotelName}</option>
            )}
            {hotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="finance-primary" disabled={loading}>
          Xem báo cáo
        </button>
      </form>
      {loading ? (
        <div className="business-loading" role="status">
          Đang tổng hợp số liệu...
        </div>
      ) : !report ? (
        <div className="finance-empty">
          Chưa tải được báo cáo. Nhấn Làm mới để thử lại.
        </div>
      ) : (
        <>
          <p className="finance-period business-period">
            {report.criteria.from} → {report.criteria.to} · {report.summary.hotelCount}{' '}
            khách sạn trong phạm vi · Giờ Việt Nam
            <small>Lập lúc {dateTime(report.criteria.generatedAt)}</small>
          </p>
          <section className="business-cards" aria-label="Chỉ số kinh doanh">
            {cards.map((card) => (
              <article
                key={card.label}
                className={`business-card business-card--${card.tone}`}
              >
                <span>{card.label}</span>
                <strong>{card.value}</strong>
                <small>{card.note}</small>
              </article>
            ))}
          </section>
          {(report.summary.receiptDateFallbackCount > 0 ||
            report.summary.refundDateFallbackCount > 0) && (
            <p className="finance-notice">
              Dữ liệu cũ: {report.summary.receiptDateFallbackCount} khoản thu thiếu ngày
              trả tiền và {report.summary.refundDateFallbackCount} khoản hoàn thiếu ngày
              hoàn; báo cáo dùng ngày tạo bản ghi tương ứng.
            </p>
          )}
          <div className="business-charts">
            <section className="business-panel">
              <header>
                <div>
                  <p>DÒNG TIỀN TRONG KỲ</p>
                  <h2>Tiền thu và hoàn</h2>
                </div>
                <div className="business-segments finance-no-print">
                  <button
                    type="button"
                    aria-pressed={group === 'DAY'}
                    onClick={() => setGroup('DAY')}
                  >
                    Theo ngày
                  </button>
                  <button
                    type="button"
                    aria-pressed={group === 'MONTH'}
                    onClick={() => setGroup('MONTH')}
                  >
                    Theo tháng
                  </button>
                </div>
              </header>
              <div className="business-chart-legend">
                <span>
                  <i /> Đã thu
                </span>
                <span>
                  <i /> Đã hoàn
                </span>
              </div>
              <div
                className="business-chart-scroll"
                role="region"
                aria-label="Biểu đồ tiền thu và hoàn theo kỳ"
                tabIndex={0}
              >
                <div className="business-chart-bars">
                  {rows.map((row) => (
                    <button
                      type="button"
                      key={row.date}
                      className="business-chart-column"
                      title={`${row.date}: thu ${formatFinanceMoney(row.grossAmount)}, hoàn ${formatFinanceMoney(row.refundedAmount)}`}
                      onClick={() =>
                        notifyPopup(
                          `${row.date}: đã thu ${formatFinanceMoney(row.grossAmount)}; đã hoàn ${formatFinanceMoney(row.refundedAmount)}; còn lại ${formatFinanceMoney(row.netAmount)}.`,
                          { title: 'Chi tiết dòng tiền' },
                        )
                      }
                    >
                      <span className="business-chart-pair">
                        <i
                          style={{ height: `${(Number(row.grossAmount) / max) * 100}%` }}
                        />
                        <i
                          style={{
                            height: `${(Number(row.refundedAmount) / max) * 100}%`,
                          }}
                        />
                      </span>
                      <small>
                        {group === 'MONTH'
                          ? row.date.slice(5) + '/' + row.date.slice(0, 4)
                          : row.date.slice(8) + '/' + row.date.slice(5, 7)}
                      </small>
                    </button>
                  ))}
                </div>
              </div>
              <p className="finance-note">
                Cuộn ngang để xem đủ kỳ; chọn cột để mở chi tiết. Chế độ tháng chỉ cộng
                các ngày thuộc khoảng đã chọn.
              </p>
            </section>
            <section className="business-panel">
              <header>
                <div>
                  <p>CƠ CẤU THỰC THU</p>
                  <h2>Nguồn tiền đã thu</h2>
                </div>
              </header>
              <div className="business-sources">
                {[
                  ['Tiền phòng', report.summary.roomAmount],
                  ['Sản phẩm / dịch vụ', report.summary.productAmount],
                  ['Phụ thu / nâng hạng', report.summary.chargeAmount],
                ].map(([label, value]) => (
                  <div key={label}>
                    <p>
                      <span>{label}</span>
                      <b>{formatFinanceMoney(value)}</b>
                    </p>
                    <div className="business-progress">
                      <i
                        style={{
                          width: `${Number(report.summary.grossAmount) > 0 ? (Number(value) / Number(report.summary.grossAmount)) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
              <div className="business-source-counts">
                <div>
                  <span>Online · lượt tạo mới</span>
                  <strong>{count(report.summary.onlineBookings)}</strong>
                </div>
                <div>
                  <span>Lễ tân · lượt tạo mới</span>
                  <strong>{count(report.summary.frontDeskBookings)}</strong>
                </div>
              </div>
              <p className="finance-note">
                Tiền mặt: {formatFinanceMoney(report.summary.cashAmount)} · Không tiền
                mặt: {formatFinanceMoney(report.summary.nonCashAmount)}. Các giá trị này
                là trước hoàn tiền.
              </p>
            </section>
          </div>
          <section className="business-panel business-detail">
            <header>
              <div>
                <p>BẢNG SỐ LIỆU</p>
                <h2>Chi tiết báo cáo</h2>
              </div>
            </header>
            <nav
              className="business-detail-tabs finance-no-print"
              aria-label="Bảng báo cáo"
            >
              <button
                type="button"
                aria-pressed={table === 'period'}
                onClick={() => setTable('period')}
              >
                Theo {group === 'MONTH' ? 'tháng' : 'ngày'}
              </button>
              <button
                type="button"
                aria-pressed={table === 'hotels'}
                onClick={() => setTable('hotels')}
              >
                Theo khách sạn
              </button>
              <button
                type="button"
                aria-pressed={table === 'products'}
                onClick={() => setTable('products')}
              >
                Top sản phẩm
              </button>
            </nav>
            <div className="finance-table-wrap">
              <table className="finance-table business-table">
                {table === 'period' ? (
                  <>
                    <thead>
                      <tr>
                        <th>Kỳ</th>
                        <th>Đã thu</th>
                        <th>Đã hoàn</th>
                        <th>Thu trừ hoàn</th>
                        <th>Lượt đặt/giữ mới</th>
                        <th>Ngày-phòng đặt / danh mục</th>
                        <th>Công suất lịch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.date}>
                          <td>{row.date}</td>
                          <td>{formatFinanceMoney(row.grossAmount)}</td>
                          <td>{formatFinanceMoney(row.refundedAmount)}</td>
                          <td>{formatFinanceMoney(row.netAmount)}</td>
                          <td>{count(row.createdBookings)}</td>
                          <td>
                            {count(row.bookedRoomDays)} / {count(row.capacityRoomDays)}
                          </td>
                          <td>{occupancy(row.bookingOccupancy)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                ) : table === 'hotels' ? (
                  <>
                    <thead>
                      <tr>
                        <th>Khách sạn</th>
                        <th>Đã thu</th>
                        <th>Đã hoàn</th>
                        <th>Thu trừ hoàn</th>
                        <th>Lượt đặt/giữ mới</th>
                        <th>Công suất lịch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.hotels.map((row) => (
                        <tr key={row.id}>
                          <td>{row.name}</td>
                          <td>{formatFinanceMoney(row.grossAmount)}</td>
                          <td>{formatFinanceMoney(row.refundedAmount)}</td>
                          <td>{formatFinanceMoney(row.netAmount)}</td>
                          <td>{count(row.createdBookings)}</td>
                          <td>{occupancy(row.bookingOccupancy)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                ) : (
                  <>
                    <thead>
                      <tr>
                        <th>Sản phẩm</th>
                        <th>Khách sạn</th>
                        <th>Đơn vị</th>
                        <th>Số lượng</th>
                        <th>Số booking</th>
                        <th>Giá trị ghi nhận</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.topProducts.map((row) => (
                        <tr key={`${row.hotelId}:${row.productId}:${row.unit}`}>
                          <td>{row.name}</td>
                          <td>{row.hotelName}</td>
                          <td>{row.unit}</td>
                          <td>{count(row.quantity)}</td>
                          <td>{count(row.bookings)}</td>
                          <td>{formatFinanceMoney(row.recordedAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </>
                )}
              </table>
              {((table === 'hotels' && !report.hotels.length) ||
                (table === 'products' && !report.topProducts.length)) && (
                <p className="finance-empty">Chưa có dữ liệu trong kỳ.</p>
              )}
            </div>
          </section>
          <div className="business-notes">
            <h2>Cách đọc số liệu</h2>
            <ul>
              <li>
                Tiền thu và hoàn ghi theo ngày phát sinh ở Việt Nam; số thu trừ hoàn có
                thể âm khi hoàn khoản thu từ kỳ trước. Không cộng hoa hồng vào tiền thu.
              </li>
              <li>
                Công suất lịch = ngày-phòng đã đặt / ngày-phòng theo danh mục đang active.
                Chỉ tính booking xác nhận, đang ở hoặc đã trả; không tính hold. Phòng tính
                từ ngày đưa vào sử dụng, hoặc ngày tạo nếu chưa khai báo.
              </li>
              <li>
                Chỉ số lịch dùng danh mục và lịch booking hiện lưu, chưa trừ thời gian bảo
                trì và không thay thế thống kê thực tế từng giờ/chuyển phòng trong quá
                khứ.
              </li>
              <li>
                Top 10 sản phẩm theo số lượng sử dụng ghi nhận trong kỳ, loại dòng đã hủy.
                Giá trị ghi nhận có thể chưa thu và chưa trừ hoàn tiền; không cộng trực
                tiếp vào tổng thực thu.
              </li>
            </ul>
          </div>
        </>
      )}
    </main>
  );
}