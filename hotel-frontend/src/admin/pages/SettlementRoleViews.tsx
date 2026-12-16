import { formatFinanceMoney } from '../services/finance.service';
import type { Settlement, SettlementStatus, SettlementSummary, SettlementDirection } from '../services/settlement.service';

export const directionLabel: Record<SettlementDirection, string> = {
  HOTEL_TO_PLATFORM: 'Khách sạn trả hoa hồng',
  PLATFORM_TO_HOTEL: 'Nền tảng trả khách sạn',
};
export const statusLabel: Record<SettlementStatus, string> = {
  PENDING: 'Chờ thanh toán',
  AWAITING_CONFIRMATION: 'Chờ xác nhận',
  PAID: 'Đã hoàn tất',
  DISPUTED: 'Cần kiểm tra',
};
export const day = (value: string) => value.slice(0, 10).split('-').reverse().join('/');
export const hasBank = (row: Settlement) => Boolean(row.bankName && row.bankAccount && row.accountName);
export function nextStep(row: Settlement, admin: boolean) {
  if (row.status === 'PAID') return 'Xem phiếu';
  if (row.status === 'DISPUTED') return admin ? 'Kiểm tra phiếu' : 'Xem lý do';
  if (row.status === 'AWAITING_CONFIRMATION') return admin ? 'Theo dõi xác nhận' : 'Xác nhận nhận tiền';
  if (row.direction === 'HOTEL_TO_PLATFORM') return admin ? 'Theo dõi VNPay' : 'Thanh toán VNPay';
  if (admin) return hasBank(row) ? 'Ghi nhận chuyển khoản' : 'Chờ thông tin ngân hàng';
  return hasBank(row) ? 'Xem / sửa tài khoản' : 'Nhập tài khoản nhận tiền';
}
export function SettlementStatusTag({ status }: { status: SettlementStatus }) {
  return <span className="settlement-state" data-state={status}>{statusLabel[status]}</span>;
}

type SummaryProps = { summary: SettlementSummary | null; admin: boolean; onFilter: (direction: SettlementDirection | '', status: SettlementStatus | '') => void };
export function SettlementMetrics({ summary, admin, onFilter }: SummaryProps) {
  const items: { title: string; value: keyof SettlementSummary; direction: SettlementDirection | ''; status: SettlementStatus; description: string; kind: string }[] = [
    { title: admin ? 'Hoa hồng phải thu' : 'Hoa hồng cần thanh toán', value: 'hotelDebt', direction: 'HOTEL_TO_PLATFORM', status: 'PENDING', description: admin ? 'Khách sạn thanh toán qua VNPay' : 'Thanh toán qua VNPay', kind: 'pay' },
    { title: admin ? 'Doanh thu phải chi' : 'Doanh thu chờ nhận', value: 'platformDebt', direction: 'PLATFORM_TO_HOTEL', status: 'PENDING', description: admin ? 'Kiểm tra tài khoản và chuyển khoản' : 'Cung cấp tài khoản ngân hàng', kind: 'receive' },
    { title: admin ? 'Chờ khách sạn xác nhận' : 'Cần xác nhận nhận tiền', value: 'awaiting', direction: 'PLATFORM_TO_HOTEL', status: 'AWAITING_CONFIRMATION', description: 'Đã ghi nhận chuyển khoản', kind: 'waiting' },
    { title: 'Cần kiểm tra', value: 'disputed', direction: '', status: 'DISPUTED', description: 'Xem lý do và xử lý', kind: 'review' },
    { title: 'Đã hoàn tất', value: 'paid', direction: '', status: 'PAID', description: 'Lịch sử phiếu đối soát', kind: 'done' },
  ];
  return <section className={`st-metrics ${admin ? 'st-admin-metrics' : 'st-staff-metrics'}`} aria-label="Tổng giá trị phiếu theo khách sạn">
    {items.map(item => <button key={item.value} type="button" className="st-metric" data-kind={item.kind} onClick={() => onFilter(item.direction, item.status)}>
      <span>{item.title}</span><strong>{summary ? formatFinanceMoney(summary[item.value]) : '—'}</strong><small>{item.description} <span aria-hidden="true">↗</span></small>
    </button>)}
  </section>;
}

type ListProps = { rows: Settlement[]; loading: boolean; working: boolean; onOpen: (row: Settlement) => void };
function Empty({ loading }: { loading: boolean }) {
  return <div className="st-empty" role="status"><strong>{loading ? 'Đang tải danh sách…' : 'Không tìm thấy phiếu đối soát'}</strong><p>{loading ? 'Đang lấy dữ liệu mới nhất.' : 'Thử thay đổi bộ lọc hoặc làm mới dữ liệu.'}</p></div>;
}
export function AdminSettlementsView({ rows, loading, working, onOpen }: ListProps) {
  return <div className="st-admin-table finance-table-wrap">
    {loading || !rows.length ? <Empty loading={loading} /> : <table className="finance-table"><thead><tr><th>Phiếu / khách sạn</th><th>Kỳ đối soát</th><th>Chiều đối soát</th><th className="st-number">Số tiền</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.id}><td><strong>{row.hotel.name}</strong><small>#{row.id.slice(0, 8)} · {row._count.commissions} khoản</small></td><td>{day(row.periodFrom)}<br />{day(row.periodTo)}</td><td>{directionLabel[row.direction]}</td><td className="st-number"><strong>{formatFinanceMoney(row.amount)}</strong></td><td><SettlementStatusTag status={row.status} /></td><td><button className={row.status === 'DISPUTED' || (row.status === 'PENDING' && row.direction === 'PLATFORM_TO_HOTEL' && hasBank(row)) ? 'finance-primary' : ''} disabled={working} onClick={() => onOpen(row)}>{nextStep(row, true)}</button></td></tr>)}
    </tbody></table>}
  </div>;
}
export function StaffSettlementsView({ rows, loading, working, onOpen }: ListProps) {
  if (loading || !rows.length) return <Empty loading={loading} />;
  return <section className="st-staff-list" aria-label="Phiếu của khách sạn">{rows.map(row => <article className="st-staff-card" key={row.id} data-direction={row.direction}>
    <div className="st-card-top"><span className="st-direction">{row.direction === 'HOTEL_TO_PLATFORM' ? 'Hoa hồng phải trả' : 'Doanh thu được nhận'}</span><SettlementStatusTag status={row.status} /></div>
    <div><h3>{row.hotel.name}</h3><small>#{row.id.slice(0, 8)} · {row._count.commissions} khoản</small></div>
    <div className="st-staff-amount"><span>Giá trị phiếu</span><strong>{formatFinanceMoney(row.amount)}</strong></div>
    <p className="st-period">Kỳ: {day(row.periodFrom)} – {day(row.periodTo)}</p>
    {row.status === 'DISPUTED' && row.disputeReason && <p className="st-reason">{row.disputeReason}</p>}
    <button className={row.status === 'PENDING' || row.status === 'AWAITING_CONFIRMATION' ? 'finance-primary' : ''} disabled={working} onClick={() => onOpen(row)}>{nextStep(row, false)} <span aria-hidden="true">→</span></button>
  </article>)}</section>;
}
