import {
  displayStayTime, STAY_UNIT_LABELS, type RoomSegment, type StayUnit,
} from '../partner/services/front-desk.service';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import http from '../api/http';
import { useAuthStore } from '../stores/auth.store';
import { formatBookingMoney, getAdminApiError } from '../admin/services/admin.service';
import { notifyPopup } from '../components/RealtimeToast';
import { managementPath } from '../services/management-navigation';
import './InvoicePage.css';

interface Invoice {
  roomRepresentatives?: Array<{
    detailId: string; roomNumber: string;
    guestName: string; guestPhone: string; guestEmail: string;
    isPrimaryContact: boolean;
  }>;

  documentCode: string; documentType: string; generatedAt: string;
  bookingId: string; bookingCode: string; status: string; currency: string;
  cancelledDirect?: boolean;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  hotel: { name: string; addressLine: string; phone: string | null; email: string | null };
  customer: {
    name: string; email: string; phone: string; billingName: string | null;
    taxCode: string | null; address: string | null
  };
  stay: {
    checkIn: string; checkOut: string; nights: number;
    pricingUnit: StayUnit; billedUnits: number
  };
  lines: {
    id: string; category: string; name: string; unit: string;
    quantity: number; unitPrice: string; amount: string
  }[];
  totals: {
    roomSubtotal: string; discount: string; tax: string; roomTotal: string;
    productTotal: string; chargeTotal: string; total: string; grossPaid: string; refunded: string;
    netPaid: string; due: string; credit: string
  };
  payments: {
    id: string; method: string; purpose: string; status: string;
    amount: string; paidAt: string | null;
    refunds?: {
      id: string; amount: string; reason: string | null;
      completedAt: string | null
    }[]
  }[];
  roomHistory?: RoomSegment[];
}

export default function InvoicePage() {
  const { id } = useParams();
  const role = useAuthStore((state) => state.user?.role);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController(); setLoading(true); setInvoice(null); setFailed(false);
    const base = role === 'CUSTOMER' ? '/bookings' : '/management/bookings';
    void http.get<Invoice>(`${base}/${encodeURIComponent(id)}/invoice`, { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setInvoice(data); })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setFailed(true); notifyPopup(getAdminApiError(caught), { kind: 'error' });
        }
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, role, reload]);
  useEffect(() => {
    if (!invoice) return;
    const oldTitle = document.title;
    document.title = `${invoice.documentCode} - VOYNESTA`;
    return () => { document.title = oldTitle; };
  }, [invoice]);
  return <main className="invoice-page">
    <div className="invoice-actions">
      <Link to={role === 'CUSTOMER' ? '/my-bookings' : managementPath('bookings')}>← Quay lại đặt phòng</Link>
      <button type="button" disabled={loading} onClick={() => setReload((value) => value + 1)}>↻ Cập nhật</button>
      <button type="button" className="sh-button-primary" disabled={!invoice || loading}
        onClick={() => window.print()}>
        {invoice?.documentType === 'PAYMENT_INVOICE'
          ? 'In hóa đơn / Lưu PDF'
          : invoice?.documentType === 'CANCELLED_STATEMENT'
            ? 'In bảng kê / Lưu PDF'
            : 'In phiếu tạm tính / Lưu PDF'}
      </button>
    </div>
    {loading && <p role="status">Đang tải chứng từ...</p>}
    {failed && <p>Chưa tải được chứng từ. Nhấn “Cập nhật” để thử lại.</p>}
    {invoice && <article className="invoice-sheet">
      <header className="invoice-heading"><div><span className="invoice-brand">VOYNESTA</span>
        <h2>{invoice.hotel.name}</h2><p>{invoice.hotel.addressLine}</p>
        <p>{invoice.hotel.phone || '—'} · {invoice.hotel.email || '—'}</p></div>
        <div className="invoice-code"><h1>{invoice.documentType === 'CANCELLED_STATEMENT'
          ? 'BẢNG KÊ BOOKING ĐÃ HỦY' : invoice.documentType === 'PROFORMA' ? 'PHIẾU TẠM TÍNH' : 'HÓA ĐƠN THANH TOÁN'}</h1>
          <strong>{invoice.documentCode}</strong><p>Booking: {invoice.bookingCode}</p>
          <p>Lập lúc: {new Date(invoice.generatedAt).toLocaleString('vi-VN')}</p></div></header>
      <div className="invoice-info"><section><h3>Thông tin khách hàng</h3>
        <p><b>{invoice.customer.billingName || invoice.customer.name}</b></p>
        <p>Đại diện liên hệ: {invoice.customer.name}</p><p>Điện thoại: {invoice.customer.phone || '—'}</p>
        <p>Email: {invoice.customer.email || '—'}</p>
        <p>Mã số thuế: {invoice.customer.taxCode || '—'}</p><p>Địa chỉ: {invoice.customer.address || '—'}</p></section>
        <section><h3>Thông tin lưu trú</h3><p>Nhận phòng: {displayStayTime(invoice.stay.checkIn)}</p>
          <p>Trả phòng: {displayStayTime(invoice.stay.checkOut)}</p><p>Thời lượng tính giá: {invoice.stay.billedUnits ?? invoice.stay.nights}
            {' '}{STAY_UNIT_LABELS[invoice.stay.pricingUnit ?? 'NIGHT'].toLowerCase()}</p>
          <p>Trạng thái: {invoice.status}</p><p>Đơn vị tiền tệ: {invoice.currency}</p></section></div>
      {!!invoice.roomRepresentatives?.length && <section className="invoice-payments">
        <h3>Người đại diện các phòng</h3>
        <table className="invoice-table">
          <thead><tr><th>Phòng</th><th>Người đại diện</th><th>Điện thoại</th></tr></thead>
          <tbody>{invoice.roomRepresentatives.map((room) => <tr key={room.detailId}>
            <td>{room.roomNumber}</td>
            <td>{room.guestName}{room.isPrimaryContact ? ' · Liên hệ chung' : ''}</td>
            <td>{room.guestPhone || '—'}</td>
          </tr>)}</tbody>
        </table>
      </section>}
      <table className="invoice-table"><thead><tr><th>STT</th><th>Nội dung</th><th>ĐVT</th>
        <th>SL</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead>
        <tbody>{invoice.lines.map((line, index) => <tr key={line.id}>
          <td>{index + 1}</td><td>{line.name}</td><td>{line.unit}</td><td>{line.quantity}</td>
          <td>{formatBookingMoney(line.unitPrice)}</td><td>{formatBookingMoney(line.amount)}</td>
        </tr>)}</tbody></table>
      {invoice.cancelledDirect && <section className="invoice-payments">
        <h3>Lượt đặt phòng đã hủy</h3>
        <p>{invoice.cancellationReason}</p>
        <p>Lịch đặt phòng đã được giải phóng. Tiền phòng của lượt đặt đã hủy
          không còn phải thu. Bảng kê giữ các sản phẩm/phụ thu đã thanh toán.</p>
      </section>}
      <section className="invoice-totals">
        {([
          ['Tiền phòng trước giảm giá', invoice.totals.roomSubtotal],
          ['Giảm giá tiền phòng', invoice.totals.discount], ['Thuế đã ghi nhận', invoice.totals.tax],
          ['Sản phẩm / dịch vụ', invoice.totals.productTotal],
          ['Phụ thu / nâng hạng', invoice.totals.chargeTotal], ['Tổng giá trị', invoice.totals.total],
          ['Đã thu', invoice.totals.grossPaid], ['Đã hoàn tiền', invoice.totals.refunded],
          ['Đã thanh toán ròng', invoice.totals.netPaid], ['Còn phải thanh toán', invoice.totals.due],
          [invoice.cancelledDirect ? 'Tạm ứng còn chờ hoàn' : 'Số dư thanh toán',
          invoice.totals.credit],
        ] as const).map(([label, value]) => <div key={label}><span>{label}</span>
          <strong>{formatBookingMoney(value)}</strong></div>)}
      </section>
      {!!invoice.roomHistory?.some((row) => !row.current) &&
        <section className="invoice-payments">
          <h3>Lịch sử sử dụng phòng</h3>
          <p>Các lần nâng hạng có thu chênh lệch được ghi riêng trong bảng kê phụ thu.</p>
          <table className="invoice-table">
            <thead><tr><th>Phòng</th><th>Hạng phòng</th>
              <th>Từ</th><th>Đến / dự kiến</th></tr></thead>
            <tbody>{invoice.roomHistory.map((row) => <tr key={row.id}>
              <td>{row.number}</td><td>{row.type}</td>
              <td>{displayStayTime(row.from)}</td>
              <td>{displayStayTime(row.to)}</td>
            </tr>)}</tbody>
          </table>
        </section>}
      <section className="invoice-payments"><h3>Giao dịch thanh toán</h3>
        {invoice.payments.length ? invoice.payments.map((payment) => <p key={payment.id}>
          {payment.method} · {payment.purpose === 'PRODUCT_USAGE' ? 'Sản phẩm'
            : payment.purpose === 'STAY_CHARGE' ? 'Phụ thu / nâng hạng' : 'Tiền phòng'} ·
          {' '}{payment.status} · {formatBookingMoney(payment.amount)}
          {payment.paidAt ? ` · ${new Date(payment.paidAt).toLocaleString('vi-VN')}` : ''}
        </p>) : <p>Chưa ghi nhận giao dịch.</p>}</section>
      {invoice.payments.some((payment) => payment.refunds?.length) &&
        <section className="invoice-payments">
          <h3>Chi tiết hoàn tiền đã ghi nhận</h3>
          <table className="invoice-table" style={{ tableLayout: 'fixed' }}>
            <thead><tr><th>Thời điểm</th><th>Mã phiếu hoàn</th>
              <th>Lý do</th><th>Số tiền</th></tr></thead>
            <tbody>{invoice.payments.flatMap((payment) =>
              (payment.refunds ?? []).map((refund) => <tr key={refund.id}>
                <td>{refund.completedAt ? displayStayTime(refund.completedAt) : '—'}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{refund.id}</td>
                <td style={{ overflowWrap: 'anywhere' }}>{refund.reason}</td>
                <td>{formatBookingMoney(refund.amount)}</td>
              </tr>))}</tbody>
          </table>
        </section>}
      <div className="invoice-signatures"><section><strong>Khách hàng</strong><p>Ký, ghi rõ họ tên</p></section>
        <section><strong>Nhân viên thu ngân</strong><p>Ký, ghi rõ họ tên</p></section></div>
      <footer className="invoice-note">Chứng từ thanh toán / bảng kê từ VOYNESTA.
        Không thay thế hóa đơn điện tử thuế. Số liệu phản ánh trạng thái tại thời điểm xuất.</footer>
    </article>}
  </main>;
}