import {
  displayStayTime, STAY_UNIT_LABELS, type RoomSegment, type StayUnit,
} from '../partner/services/front-desk.service';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import http from '../api/http';
import { useAuthStore } from '../stores/auth.store';
import { BOOKING_STATUS_LABELS, formatBookingMoney, getAdminApiError } from '../admin/services/admin.service';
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

type InvoiceLine = Invoice['lines'][number];
type Representative = NonNullable<Invoice['roomRepresentatives']>[number];

interface GroupedRepresentative {
  key: string;
  roomNumbers: string[];
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  isPrimaryContact: boolean;
}

// Backend trả về chuỗi decimal có 2 chữ số thập phân.
// Cộng tiền bằng BigInt để không phát sinh sai số số thực.
function minorUnits(value: string): bigint | null {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -amount : amount;
}

function decimalString(value: bigint): string {
  const abs = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function groupInvoiceLines(lines: InvoiceLine[]): InvoiceLine[] {
  const result: InvoiceLine[] = [];
  const groups = new Map<string, number>();
  for (const line of lines) {
    // Không gộp tiền phòng hoặc phụ thu: giữ nguyên chi tiết từng phòng/khoản thu.
    // Sản phẩm trên API chứng từ không có productId, nên dùng tên, đơn vị, đơn giá.
    const price = minorUnits(line.unitPrice);
    const amount = minorUnits(line.amount);
    if (line.category !== 'PRODUCT' || price === null || amount === null) {
      result.push({ ...line });
      continue;
    }
    const key = JSON.stringify([line.name.trim(), line.unit.trim(), price.toString()]);
    const index = groups.get(key);
    if (index === undefined) {
      groups.set(key, result.length);
      result.push({ ...line });
    } else {
      const current = result[index];
      current.quantity += line.quantity;
      current.amount = decimalString(minorUnits(current.amount)! + amount);
    }
  }
  return result;
}

function groupRoomRepresentatives(representatives: Representative[]): GroupedRepresentative[] {
  const grouped = new Map<string, GroupedRepresentative>();
  for (const room of representatives) {
    const guestName = room.guestName?.trim() || '';
    const guestPhone = room.guestPhone?.trim() || '';
    const guestEmail = room.guestEmail?.trim() || '';
    // Không suy đoán hai người giống tên là cùng người nếu thiếu thông tin liên hệ.
    const key = JSON.stringify([guestName, guestPhone, guestEmail.toLowerCase(),
      room.isPrimaryContact, guestName && (guestPhone || guestEmail) ? null : room.detailId]);
    const existing = grouped.get(key);
    if (existing) {
      if (!existing.roomNumbers.includes(room.roomNumber)) existing.roomNumbers.push(room.roomNumber);
    } else {
      grouped.set(key, { key, roomNumbers: [room.roomNumber], guestName, guestPhone,
        guestEmail, isPrimaryContact: room.isPrimaryContact });
    }
  }
  return Array.from(grouped.values());
}

function displayLineName(line: InvoiceLine) {
  if (line.category !== 'ROOM') return line.name;
  return line.name.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1');
}

const paymentMethods: Record<string, string> = {
  CASH: 'Tiền mặt', VNPAY: 'VNPay', BANK_TRANSFER: 'Chuyển khoản', CARD: 'Thẻ / POS',
};
const paymentStatuses: Record<string, string> = {
  PENDING: 'Chờ xác nhận', SUCCESS: 'Thành công', FAILED: 'Thất bại',
  REFUNDED: 'Đã hoàn tiền', PARTIALLY_REFUNDED: 'Hoàn tiền một phần',
};

export default function InvoicePage() {
  const { id } = useParams();
  const role = useAuthStore((state) => state.user?.role);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const groupedLines = useMemo(() => groupInvoiceLines(invoice?.lines ?? []), [invoice?.lines]);
  const groupedRepresentatives = useMemo(() => groupRoomRepresentatives(invoice?.roomRepresentatives ?? []), [invoice?.roomRepresentatives]);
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
    document.title = invoice.documentCode;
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
      <header className="invoice-heading"><div><h2>{invoice.hotel.name}</h2><p>{invoice.hotel.addressLine}</p>
        <p>{invoice.hotel.phone || '—'} · {invoice.hotel.email || '—'}</p></div>
        <div className="invoice-code"><h1>{invoice.documentType === 'CANCELLED_STATEMENT'
          ? 'BẢNG KÊ BOOKING ĐÃ HỦY' : invoice.documentType === 'PROFORMA' ? 'PHIẾU TẠM TÍNH' : 'HÓA ĐƠN THANH TOÁN'}</h1>
          <strong>{invoice.documentCode}</strong><p>Mã đặt phòng: {invoice.bookingCode}</p>
          <p>Lập lúc: {displayStayTime(invoice.generatedAt)}</p></div></header>
      <div className="invoice-info"><section><h3>Thông tin khách hàng</h3>
        <p><b>{invoice.customer.billingName || invoice.customer.name}</b></p>
        {invoice.customer.billingName && invoice.customer.billingName !== invoice.customer.name &&
          <p>Người đặt: {invoice.customer.name}</p>}<p>Điện thoại: {invoice.customer.phone || '—'}</p>
        <p>Email: {invoice.customer.email || '—'}</p>
        <p>Mã số thuế: {invoice.customer.taxCode || '—'}</p><p>Địa chỉ: {invoice.customer.address || '—'}</p></section>
        <section><h3>Thông tin lưu trú</h3><p>Nhận phòng: {displayStayTime(invoice.stay.checkIn)}</p>
          <p>Trả phòng: {displayStayTime(invoice.stay.checkOut)}</p><p>Thời lượng tính giá: {invoice.stay.billedUnits ?? invoice.stay.nights}
            {' '}{STAY_UNIT_LABELS[invoice.stay.pricingUnit ?? 'NIGHT'].toLowerCase()}</p>
          <p>Trạng thái: {BOOKING_STATUS_LABELS[invoice.status] ?? invoice.status}</p><p>Đơn vị tiền tệ: {invoice.currency}</p></section></div>
      {!!groupedRepresentatives.length && <section className="invoice-representatives">
        <h3>Người đại diện lưu trú</h3>
        <div className="invoice-table-scroll">
          <table className="invoice-table invoice-representatives-table">
            <thead><tr><th scope="col">Phòng</th><th scope="col">Người đại diện</th><th scope="col">Thông tin liên hệ</th></tr></thead>
            <tbody>{groupedRepresentatives.map((room) => <tr key={room.key}>
              <td><strong>{room.roomNumbers.join(', ')}</strong></td>
              <td><strong>{room.guestName || 'Chưa cập nhật'}</strong>
                {room.isPrimaryContact && <small>Liên hệ chính</small>}</td>
              <td><span>{room.guestPhone || '—'}</span>
                {room.guestEmail && <small>{room.guestEmail}</small>}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>}
      <section className="invoice-items">
        <h3>Chi tiết chi phí</h3>
        <div className="invoice-table-scroll">
          <table className="invoice-table invoice-items-table"><thead><tr><th scope="col">STT</th><th scope="col">Nội dung</th><th scope="col">ĐVT</th>
            <th scope="col">SL</th><th scope="col">Đơn giá</th><th scope="col">Thành tiền</th></tr></thead>
            <tbody>{groupedLines.map((line, index) => <tr key={line.id}>
              <td>{index + 1}</td><td>{displayLineName(line)}</td><td>{line.unit}</td><td>{line.quantity}</td>
              <td>{formatBookingMoney(line.unitPrice)}</td><td>{formatBookingMoney(line.amount)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>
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
        ] as const).map(([label, value]) => <div key={label} className={label === 'Còn phải thanh toán' ? 'invoice-due' : label === 'Tổng giá trị' ? 'invoice-grand' : undefined}><span>{label}</span>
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
          {paymentMethods[payment.method] ?? payment.method} · {payment.purpose === 'PRODUCT_USAGE' ? 'Sản phẩm'
            : payment.purpose === 'STAY_CHARGE' ? 'Phụ thu / nâng hạng' : 'Tiền phòng'} ·
          {' '}{paymentStatuses[payment.status] ?? payment.status} · {formatBookingMoney(payment.amount)}
          {payment.paidAt ? ` · ${displayStayTime(payment.paidAt)}` : ''}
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
      <footer className="invoice-note">Chứng từ thanh toán / bảng kê nội bộ. Không thay thế hóa đơn điện tử thuế. Số liệu phản ánh trạng thái tại thời điểm xuất.</footer>
    </article>}
  </main>;
}