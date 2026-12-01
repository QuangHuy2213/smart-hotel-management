import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { managementPath } from '../../services/management-navigation';
import { usePopupFeedback } from '../../components/RealtimeToast';
import { useAuthStore } from '../../stores/auth.store';
import { getAdminApiError } from '../services/admin.service';
import { getAdminHotels } from '../services/hotel-admin.service';
import { getPartners, type AdminPartner } from '../services/partner-admin.service';
import {
  formatFinanceMoney, getBusinessReport, getFinanceReport, vietnamMonthToDate,
  type BusinessReport, type FinanceReport,
} from '../services/finance.service';
import '../pages/FinancePage.css';

type Period = 'MONTH' | 'WEEK' | 'TODAY';
function reportRange(period: Period) {
  const range = vietnamMonthToDate();
  if (period === 'MONTH') return range;
  if (period === 'TODAY') return { from: range.to, to: range.to };
  const from = new Date(`${range.to}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 6);
  return { from: from.toISOString().slice(0, 10), to: range.to };
}
function shortDate(value: string) {
  return value.slice(5).split('-').reverse().join('/');
}

/** Number conversions below serve SVG coordinates only, never billing. */
function RevenueChart({ rows }: { rows: BusinessReport['daily'] }) {
  const gradient = useId().replace(/:/g, '');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  if (!rows.length) return <div className="dashboard-chart-empty">Chưa có dữ liệu trong kỳ.</div>;
  const values = rows.flatMap((row) => [Number(row.grossAmount), Number(row.netAmount)]);
  if (values.some((value) => !Number.isFinite(value))) {
    return <div className="dashboard-chart-empty">Dữ liệu biểu đồ chưa hợp lệ.</div>;
  }
  const low = Math.min(0, ...values), high = Math.max(1, ...values);
  const width = 680, height = 224, left = 64, right = 16, top = 18, bottom = 35;
  const x = (index: number) => left + (rows.length === 1 ? .5 : index / (rows.length - 1))
    * (width - left - right);
  const y = (value: number) => top + (high - value) / (high - low)
    * (height - top - bottom);
  const line = (key: 'grossAmount' | 'netAmount') => rows.map((row, index) =>
    `${index ? 'L' : 'M'}${x(index)},${y(Number(row[key]))}`).join(' ');
  const selected = rows.find((row) => row.date === selectedDate) ?? rows[rows.length - 1];
  const tick = (value: number) => new Intl.NumberFormat('vi-VN', {
    notation: 'compact', maximumFractionDigits: 1,
  }).format(value);
  const showDates = new Set([0, Math.floor((rows.length - 1) / 2), rows.length - 1]);
  return <>
    <div className="dashboard-chart-readout" aria-live="polite">
      <span>{shortDate(selected.date)}</span>
      <strong>{formatFinanceMoney(selected.grossAmount)}</strong>
      <small>Sau hoàn: {formatFinanceMoney(selected.netAmount)}</small>
    </div>
    <svg className="dashboard-chart" viewBox={`0 0 ${width} ${height}`}
      role="img" aria-label="Tiền đã thu và thu ròng theo ngày, đơn vị đồng">
      <defs><linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#169a91" stopOpacity=".25" />
        <stop offset="100%" stopColor="#169a91" stopOpacity=".015" />
      </linearGradient></defs>
      {[0, 1, 2, 3].map((index) => {
        const value = low + (high - low) * index / 3;
        return <g key={index}>
          <line x1={left} x2={width - right} y1={y(value)} y2={y(value)}
            stroke="#e4edf0" strokeDasharray="3 5" />
          <text x={left - 12} y={y(value) + 4} textAnchor="end">{tick(value)}</text>
        </g>;
      })}
      <path d={`${line('grossAmount')} L${x(rows.length - 1)},${y(0)} L${x(0)},${y(0)} Z`}
        fill={`url(#${gradient})`} />
      <path d={line('grossAmount')} fill="none" stroke="#15394b" strokeWidth="2.5"
        strokeLinejoin="round" strokeLinecap="round" />
      <path d={line('netAmount')} fill="none" stroke="#00a995" strokeWidth="2"
        strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(rows.indexOf(selected))} cy={y(Number(selected.grossAmount))}
        r="4" fill="#15394b" stroke="white" strokeWidth="2" />
      {rows.map((row, index) => showDates.has(index) && <text key={row.date}
        x={x(index)} y={height - 10} textAnchor="middle">{shortDate(row.date)}</text>)}
    </svg>
    <div className="dashboard-chart-days">
      <select aria-label="Ngày trên biểu đồ" value={selected.date}
        onChange={(event) => setSelectedDate(event.target.value)}>
        {rows.map((row) => <option key={row.date} value={row.date}>Ngày {shortDate(row.date)}</option>)}
      </select>
      <span><i /> Tiền đã thu</span><span><i /> Thu ròng</span>
    </div>
  </>;
}

export default function DashboardOverview({ reload, children }: {
  reload: number; children?: ReactNode;
}) {
  const user = useAuthStore((state) => state.user);
  if (!user || !['ADMIN', 'STAFF'].includes(user.role)) return null;
  return <OverviewView key={`${user.id}:${user.role}`}
    isAdmin={user.role === 'ADMIN'} reload={reload}>{children}</OverviewView>;
}
function OverviewView({ isAdmin, reload, children }: {
  isAdmin: boolean; reload: number; children?: ReactNode;
}) {
  const [report, setReport] = useState<FinanceReport | null>(null);
  const [business, setBusiness] = useState<BusinessReport | null>(null);
  const [hotels, setHotels] = useState<number | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [pendingRows, setPendingRows] = useState<AdminPartner[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [errors, setErrors] = useState<string[]>([]);
  const [retry, setRetry] = useState(0);
  const [period, setPeriod] = useState<Period>('MONTH');
  usePopupFeedback(errors.join('\n'));
  useEffect(() => {
    const controller = new AbortController(), signal = controller.signal;
    setLoading(true); setReport(null); setBusiness(null);
    setHotels(null); setPending(null); setPendingRows(null); setErrors([]);
    async function load() {
      const range = reportRange(period);
      const [hotelResult, financeResult, partnerResult, businessResult] =
        await Promise.allSettled([
          getAdminHotels({ page: 1, limit: 1, status: 'ACTIVE' }, signal),
          getFinanceReport({ ...range, page: 1, limit: 1 }, signal),
          isAdmin ? getPartners({ page: 1, status: 'PENDING' }, signal) : Promise.resolve(null),
          getBusinessReport(range, signal),
        ]);
      if (signal.aborted) return;
      const failures: string[] = [];
      if (hotelResult.status === 'fulfilled') setHotels(hotelResult.value.meta.total);
      else failures.push(`Khách sạn: ${getAdminApiError(hotelResult.reason)}`);
      if (financeResult.status === 'fulfilled') setReport(financeResult.value);
      else failures.push(`Khoản thu: ${getAdminApiError(financeResult.reason)}`);
      if (partnerResult.status === 'fulfilled') {
        setPending(partnerResult.value?.meta.total ?? null);
        setPendingRows(partnerResult.value?.data.slice(0, 4) ?? []);
      }
      else failures.push(`Đối tác: ${getAdminApiError(partnerResult.reason)}`);
      if (businessResult.status === 'fulfilled') setBusiness(businessResult.value);
      else failures.push(`Biểu đồ: ${getAdminApiError(businessResult.reason)}`);
      setErrors(failures); setLoading(false);
    }
    void load();
    return () => controller.abort();
  }, [isAdmin, reload, retry, period]);
  const summary = report?.summary;
  const financial = (value: string | undefined) => loading ? '…'
    : value === undefined ? '—' : formatFinanceMoney(value);
  const count = (value: number | null | undefined) => loading ? '…' : value == null ? '—'
    : new Intl.NumberFormat('vi-VN').format(value);
  const rankedHotels = business ? [...business.hotels]
    .sort((a, b) => Number(b.netAmount) - Number(a.netAmount)).slice(0, 5) : [];
  return <section className="dashboard-overview" aria-label="Tổng quan kinh doanh">
    <div className="dashboard-overview-heading">
      <p><i className="dashboard-live-dot" /> Dữ liệu trong phạm vi được cấp quyền</p>
      <div className="dashboard-period" aria-label="Khoảng thời gian báo cáo">
        <button type="button" aria-pressed={period === 'TODAY'}
          onClick={() => setPeriod('TODAY')}>Hôm nay</button>
        <button type="button" aria-pressed={period === 'WEEK'}
          onClick={() => setPeriod('WEEK')}>7 ngày qua</button>
        <button type="button" aria-pressed={period === 'MONTH'}
          onClick={() => setPeriod('MONTH')}>Tháng này</button>
      </div>
    </div>
    {errors.length > 0 && <button type="button" className="admin-dashboard-refresh"
      disabled={loading} onClick={() => setRetry((value) => value + 1)}>Thử tải lại dữ liệu</button>}
    <div className="finance-cards" aria-busy={loading}>
      <article><span>Tiền đã thu trong kỳ <b>↗</b></span>
        <strong>{financial(summary?.grossAmount)}</strong>
        <Link to={managementPath('finance')}>Xem doanh thu →</Link></article>
      <article className="dashboard-featured-metric"><span>Hoa hồng ghi nhận <b>◈</b></span>
        <strong>{financial(summary?.commissionAmount)}</strong>
        <Link to={managementPath('settlements')}>Quản lý đối soát →</Link></article>
      <article><span>Booking mới trong kỳ <b>▤</b></span>
        <strong>{count(business?.summary.createdBookings)}<small>đơn</small></strong>
        <Link to={managementPath('bookings')}>Theo dõi đặt phòng →</Link></article>
      <article><span>Khách sạn đang hoạt động <b>⌂</b></span>
        <strong>{count(hotels)}<small>khách sạn</small></strong>
        <Link to={managementPath('hotels')}>Giám sát khách sạn →</Link></article>
    </div>
    <section className="dashboard-money-flow" aria-label="Cơ cấu khoản thu trước hoàn tiền">
      <span className="dashboard-flow-icon">⇄</span>
      <div className="dashboard-flow-copy"><h2>Cơ chế luân chuyển dòng tiền</h2>
        <p>Cơ cấu khoản thu đã ghi nhận, trước hoàn tiền. Số thực thanh toán xem ở Đối soát.</p></div>
      <div><span>Khoản thu đã có hoa hồng</span><strong>{financial(summary?.commissionedGrossAmount)}</strong></div>
      <b className="dashboard-flow-arrow">→</b>
      <div><span>Khách sạn hưởng trước hoàn</span><strong>{financial(summary?.partnerNetAmount)}</strong></div>
      <b className="dashboard-flow-arrow">+</b>
      <div><span>Hoa hồng nền tảng</span><strong>{financial(summary?.commissionAmount)}</strong></div>
    </section>
    <div className="dashboard-analysis-grid">
      <section className="dashboard-surface dashboard-trend">
        <header><div><p>HIỆU QUẢ KINH DOANH</p><h2>Xu hướng khoản thu</h2></div>
          <Link to={managementPath('finance')}>Chi tiết ↗</Link></header>
        {loading ? <div className="dashboard-chart-empty" role="status">Đang tải biểu đồ...</div>
          : business ? <RevenueChart rows={business.daily} />
            : <div className="dashboard-chart-empty">Chưa tải được biểu đồ. Vui lòng thử lại.</div>}
        <p className="dashboard-footnote">Tiền đã thu và thu ròng theo ngày giao dịch · VND</p>
      </section>
      <aside className="dashboard-surface dashboard-overview-side dashboard-share-panel">
        <header><div><h2>Tỷ trọng khoản thu</h2><p>THEO KHÁCH SẠN · TOP 5</p></div></header>
        <div className="dashboard-hotel-shares">
          {rankedHotels.map((hotel) => {
            const total = Number(business?.summary.grossAmount ?? 0);
            const share = total > 0 ? Math.max(0, Math.min(100, Number(hotel.grossAmount) / total * 100)) : 0;
            return <div key={hotel.id}><div><span>{hotel.name}</span><b>{share.toLocaleString('vi-VN', {
              maximumFractionDigits: 1,
            })}%</b></div><div className="dashboard-share-track"><span style={{ width: `${share}%` }} /></div></div>;
          })}
          {!rankedHotels.length && <p>{loading ? 'Đang tải phân bổ...' : 'Chưa có dữ liệu phân bổ.'}</p>}
        </div>
        <div className="dashboard-mini-summary"><span>HỒ SƠ ĐỐI TÁC</span>
          <strong>{count(pending)} <small>đang chờ phê duyệt</small></strong>
          <Link to={managementPath('partners')}>Mở danh sách hồ sơ →</Link></div>
      </aside>
    </div>
    {isAdmin && <section className="dashboard-surface dashboard-partner-queue">
      <header><div><h2><span className="dashboard-heading-icon">♧</span> Hồ sơ đối tác khách sạn chờ duyệt
        <small>{count(pending)} hồ sơ</small></h2>
        <p>Kiểm tra thông tin pháp lý và thỏa thuận hoa hồng trước khi duyệt.</p></div>
        <Link to={managementPath('partners')}>Xem toàn bộ hồ sơ →</Link></header>
      <div className="admin-dashboard-table-scroll"><table><thead><tr>
        <th>Cơ sở lưu trú</th><th>Pháp nhân / mã số thuế</th><th>Người đại diện</th>
        <th>Ngày gửi hồ sơ</th><th>Trạng thái hồ sơ</th><th>Thao tác</th>
      </tr></thead><tbody>{pendingRows?.map((partner) => <tr key={partner.id}>
        <td><div className="dashboard-identity"><span>{partner.name.split(' ').slice(0, 2)
          .map((word) => word[0]).join('')}</span><div><b>{partner.name}</b>
            <small>{partner.address || partner.code}</small></div></div></td>
        <td><b>{partner.legalName || 'Chưa cập nhật pháp nhân'}</b><small>{partner.taxCode || 'Chưa cập nhật MST'}</small></td>
        <td><b>{partner.representativeName || 'Chưa cập nhật'}</b>
          <small>{partner.representativePhone || partner.phone}</small></td>
        <td>{new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
          .format(new Date(partner.createdAt))}</td>
        <td><span className="dashboard-status-pill">Chờ phê duyệt</span></td>
        <td><Link className="dashboard-review-button"
          to={`${managementPath('partners')}?partnerId=${encodeURIComponent(partner.id)}`}>Xem hồ sơ ↗</Link></td>
      </tr>)}</tbody></table></div>
      {!pendingRows?.length && <div className="dashboard-chart-empty">
        {loading ? 'Đang tải hồ sơ...' : pendingRows ? 'Không có hồ sơ đang chờ duyệt.' : 'Chưa tải được hồ sơ.'}</div>}
    </section>}
    <div className="dashboard-analysis-grid dashboard-recent-grid">
      <div className="dashboard-recent-content">{children}</div>
      <aside className="dashboard-surface dashboard-attention">
        <header><div><h2>Cần chú ý</h2><p>KIỂM TRA VÀ XỬ LÝ</p></div></header>
        {errors.length > 0 && <div className="dashboard-alert-card dashboard-alert-card--danger">
          <b>Một số dữ liệu chưa tải được</b><p>Kiểm tra kết nối rồi tải lại để có đầy đủ số liệu.</p>
          <button type="button" disabled={loading} onClick={() => setRetry((value) => value + 1)}>Tải lại</button></div>}
        <Link className="dashboard-alert-card dashboard-alert-card--warning" to={managementPath('partners')}>
          <b>{count(pending)} hồ sơ chờ kiểm tra</b><small>Đối chiếu pháp nhân, thông tin đại diện và hồ sơ đính kèm.</small>
          <em>Xem hồ sơ →</em></Link>
        <Link className="dashboard-alert-card dashboard-alert-card--info" to={managementPath('settlements')}>
          <b>Rà soát kỳ đối soát</b><small>Kiểm tra số phải thu, phải trả và trạng thái giao dịch.</small>
          <em>Mở đối soát →</em></Link>
        <div className="dashboard-status-note"><i /> Dữ liệu theo quyền ADMIN
          <span>Không thực hiện nghiệp vụ nhận / trả phòng tại đây.</span></div>
      </aside>
    </div>
    <details className="management-finance-details">
      <summary>Thông tin phạm vi và các chỉ số tài chính khác</summary>
      <div className="management-finance-figures">
        {[
          ['Đã hoàn cho các khoản thu trong kỳ', summary?.refundedAmount],
          ['Khoản thu trong kỳ còn lại sau hoàn', summary?.netCollectedAmount],
          ['Khách sạn hưởng trước hoàn', summary?.partnerNetAmount],
          ['Khoản thu chưa có hoa hồng', summary?.untrackedGrossAmount],
        ].map(([label, value]) => <div key={label}><span>{label}</span>
          <strong>{financial(value)}</strong></div>)}
      </div>
      <p className="finance-note">Số khách sạn và hồ sơ chờ duyệt tính tại thời điểm xem.
        Các chỉ số khoản thu, hoa hồng và biểu đồ theo khoảng ngày đã chọn, giờ Việt Nam.
        Biểu đồ thu ròng trừ hoàn theo ngày giao dịch; khoản thu còn lại bên trên trừ hoàn
        của chính các thanh toán trong kỳ. Hoa hồng chưa trừ hoàn;
        xem Đối soát để biết số cần thanh toán.</p>
    </details>
  </section>;
}