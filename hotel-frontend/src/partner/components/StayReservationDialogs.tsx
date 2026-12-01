import { useEffect, useRef, useState } from 'react';
import {
  confirmPopup, notifyPopup, PopupDialog,
} from '../../components/RealtimeToast';
import {
  formatBookingMoney, getAdminApiError,
} from '../../admin/services/admin.service';
import {
  cancelFrontDeskBooking,
  editFrontDeskBooking,
  inputToIso,
  previewFrontDeskEdit,
  refundFrontDeskDeposit,
  STAY_UNIT_LABELS,
  vietnamInput,
  type FrontDeskStay,
  type ReceiptMethod,
  type StayEditInput,
  type StayEditPreview,
} from '../services/front-desk.service';

interface DialogProps {
  stay: FrontDeskStay;
  onClose: () => void;
  onSaved: (stay: FrontDeskStay) => void;
}

const money = (value: string) => formatBookingMoney(value);

function requestId(
  ref: { current: { body: string; id: string } | null }, body: unknown,
) {
  const text = JSON.stringify(body);
  if (!ref.current || ref.current.body !== text)
    ref.current = { body: text, id: crypto.randomUUID() };
  return ref.current.id;
}

export function EditStayDialog({ stay, onClose, onSaved }: DialogProps) {
  const canReschedule = stay.status === 'CONFIRMED';
  const [mode, setMode] = useState<'CONTACT' | 'RESERVATION'>(
    canReschedule ? 'RESERVATION' : 'CONTACT',
  );
  const [name, setName] = useState(stay.guest.name);
  const [phone, setPhone] = useState(stay.guest.phone);
  const [email, setEmail] = useState(stay.guest.email);
  const [source, setSource] = useState(stay.sourceChannel);
  const [notes, setNotes] = useState(stay.notes ?? '');
  const [billingName, setBillingName] = useState(stay.billingName ?? '');
  const [taxCode, setTaxCode] = useState(stay.billingTaxCode ?? '');
  const [address, setAddress] = useState(stay.billingAddress ?? '');
  const [arrival, setArrival] = useState(vietnamInput(new Date(stay.arrivalAt)));
  const [departure, setDeparture] = useState(vietnamInput(new Date(stay.departureAt)));
  const [discount, setDiscount] = useState(stay.totals.discount);
  const [rooms, setRooms] = useState(stay.rooms.map((row) => ({
    roomId: row.id, adults: row.adults, children: row.children,
  })));
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<StayEditPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const request = useRef<{ body: string; id: string } | null>(null);

  const body: StayEditInput = {
    expectedUpdatedAt: stay.updatedAt, mode,
    guestName: name.trim(), guestPhone: phone.trim(), guestEmail: email.trim(),
    sourceChannel: source.trim(), notes: notes.trim(),
    billingName: billingName.trim(), billingTaxCode: taxCode.trim(),
    billingAddress: address.trim(), reason: reason.trim(),
    ...(mode === 'RESERVATION' && {
      arrivalAt: inputToIso(arrival) ?? '',
      departureAt: inputToIso(departure) ?? '',
      discountAmount: discount.trim() || '0', rooms,
    }),
  };
  const bodyKey = JSON.stringify(body);
  useEffect(() => { setPreview(null); }, [bodyKey]);

  function validate() {
    let message = '';
    if (body.guestName.length < 2) message = 'Nhập tên khách từ 2 ký tự.';
    else if (!/^[+\d ().-]{5,20}$/.test(body.guestPhone) ||
      !/\d/.test(body.guestPhone)) message = 'Số điện thoại không hợp lệ.';
    else if (body.sourceChannel.length < 2) message = 'Nhập nguồn đặt phòng.';
    else if (body.reason.length < 3) message = 'Nhập lý do sửa từ 3 ký tự.';
    else if (mode === 'RESERVATION') {
      if (!body.arrivalAt || !body.departureAt)
        message = 'Nhập đầy đủ ngày giờ nhận và trả phòng.';
      else if (new Date(body.departureAt) <= new Date(body.arrivalAt))
        message = 'Giờ trả phòng phải sau giờ nhận phòng.';
      else if (!/^\d{1,12}(\.\d{1,2})?$/.test(body.discountAmount ?? ''))
        message = 'Giảm giá phải là số không âm, tối đa 2 chữ số lẻ.';
      else if (rooms.some((row) => !Number.isInteger(row.adults) ||
        row.adults < 1 || !Number.isInteger(row.children) || row.children < 0))
        message = 'Nhập số khách hợp lệ cho từng phòng.';
    }
    if (message) notifyPopup(message, { kind: 'warning' });
    return !message;
  }

  async function checkPreview() {
    if (lock.current || !validate()) return;
    lock.current = true; setBusy(true);
    try { setPreview(await previewFrontDeskEdit(stay.id, body)); }
    catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { lock.current = false; setBusy(false); }
  }

  async function save() {
    if (lock.current || !validate()) return;
    lock.current = true; setBusy(true);
    try {
      const checked = await previewFrontDeskEdit(stay.id, body);
      setPreview(checked);
      const message = mode === 'RESERVATION'
        ? 'Lưu lịch mới với tiền phòng ' + money(checked.total) +
          '? Đã thu ' + money(checked.roomPaid) +
          ', còn thu ' + money(checked.roomDue) + '.'
        : 'Lưu thông tin liên hệ, ghi chú và hóa đơn của khách?';
      if (!await confirmPopup(message, {
        title: 'Xác nhận sửa booking', confirmLabel: 'Lưu thay đổi',
      })) return;
      const values = {
        ...body,
        ...(mode === 'RESERVATION' && { expectedTotal: checked.total }),
      };
      const result = await editFrontDeskBooking(stay.id, {
        ...values, requestId: requestId(request, values),
      });
      notifyPopup(result.message, { kind: 'success' });
      onSaved(result.booking);
    } catch (error) {
      setPreview(null); notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally { lock.current = false; setBusy(false); }
  }

  return <PopupDialog title={'Sửa booking · ' + stay.code}
    onClose={onClose} busy={busy}>
    <form className="fd-reservation-dialog" onSubmit={(event) => {
      event.preventDefault(); void save();
    }}>
      <div className="fd-reservation-intro">
        <span className="fd-eyebrow">CẬP NHẬT ĐẶT PHÒNG</span>
        <h3>{stay.guest.name}</h3>
        <p>Giữ các phòng và đơn giá đã thỏa thuận.
          Hồ sơ khách lưu trú vẫn được lưu riêng.</p>
      </div>
      {canReschedule && <div className="fd-edit-mode">
        <button type="button" disabled={busy}
          className={mode === 'RESERVATION' ? 'active' : ''}
          onClick={() => setMode('RESERVATION')}>Lịch & thông tin khách</button>
        <button type="button" disabled={busy}
          className={mode === 'CONTACT' ? 'active' : ''}
          onClick={() => setMode('CONTACT')}>Chỉ thông tin khách</button>
      </div>}
      <section className="fd-form-section">
        <h3>Người đặt phòng & liên hệ</h3>
        <div className="fd-fields">
          <label>Tên khách *<input value={name} maxLength={120}
            disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
          <label>Điện thoại *<input value={phone} type="tel" maxLength={20}
            disabled={busy} onChange={(event) => setPhone(event.target.value)} /></label>
          <label>Email<input value={email} type="email" maxLength={255}
            disabled={busy} onChange={(event) => setEmail(event.target.value)} /></label>
          <label>Nguồn đặt phòng *<input value={source} maxLength={60}
            disabled={busy} onChange={(event) => setSource(event.target.value)} /></label>
        </div>
      </section>
      {mode === 'RESERVATION' && <section className="fd-form-section">
        <h3>Lịch lưu trú · {STAY_UNIT_LABELS[stay.pricingUnit]}</h3>
        <div className="fd-fields">
          <label>Nhận phòng<input type="datetime-local" value={arrival}
            disabled={busy} onChange={(event) => setArrival(event.target.value)} /></label>
          <label>Trả phòng<input type="datetime-local" value={departure}
            disabled={busy} onChange={(event) => setDeparture(event.target.value)} /></label>
        </div>
        <div className="fd-room-lines-scroll"><table className="fd-room-lines">
          <thead><tr><th>Phòng / đơn giá đã chốt</th>
            <th>Người lớn</th><th>Trẻ em</th></tr></thead>
          <tbody>{stay.rooms.map((room, index) => <tr key={room.id}>
            <td><b>Phòng {room.number} · {room.type}</b>
              <small>{money(room.unitPrice)} / kỳ</small></td>
            <td><input type="number" min={1} max={20} step={1}
              value={rooms[index].adults} disabled={busy}
              onChange={(event) => setRooms((rows) => rows.map((row, i) =>
                i === index ? { ...row, adults: Number(event.target.value) } : row))} /></td>
            <td><input type="number" min={0} max={20} step={1}
              value={rooms[index].children} disabled={busy}
              onChange={(event) => setRooms((rows) => rows.map((row, i) =>
                i === index ? { ...row, children: Number(event.target.value) } : row))} /></td>
          </tr>)}</tbody>
        </table></div>
        <label>Giảm giá tiền phòng (VNĐ)<input type="number" min={0}
          step="0.01" value={discount} disabled={busy}
          onChange={(event) => setDiscount(event.target.value)} /></label>
        <p className="fd-field-note">Kiểm tra lại phòng trống trước khi lưu.
          Booking có phụ thu đã chốt cần xử lý phụ thu trước khi đổi lịch.</p>
      </section>}
      <section className="fd-form-section">
        <h3>Ghi chú & thông tin hóa đơn</h3>
        <label>Ghi chú<textarea value={notes} rows={2} maxLength={2000}
          disabled={busy} onChange={(event) => setNotes(event.target.value)} /></label>
        <div className="fd-fields">
          <label>Tên người / công ty<input value={billingName} maxLength={180}
            disabled={busy} onChange={(event) => setBillingName(event.target.value)} /></label>
          <label>Mã số thuế<input value={taxCode} maxLength={30}
            disabled={busy} onChange={(event) => setTaxCode(event.target.value)} /></label>
          <label className="fd-wide">Địa chỉ hóa đơn<input value={address}
            maxLength={255} disabled={busy}
            onChange={(event) => setAddress(event.target.value)} /></label>
        </div>
        <label>Lý do sửa *<textarea value={reason} rows={2} maxLength={500}
          disabled={busy} onChange={(event) => setReason(event.target.value)}
          placeholder="Ví dụ: Khách đề nghị dời ngày nhận phòng" /></label>
      </section>
      {preview && <div className="fd-edit-preview" aria-live="polite">
        <div><span>Giá phòng trước sửa</span><b>{money(preview.previousTotal)}</b></div>
        <div><span>Giá phòng sau sửa</span><strong>{money(preview.total)}</strong></div>
        <div><span>Tạm ứng đã thu</span><b>{money(preview.roomPaid)}</b></div>
        <div><span>Còn thu tiền phòng</span><b>{money(preview.roomDue)}</b></div>
      </div>}
      <footer className="fd-dialog-footer">
        <button type="button" className="fd-button" disabled={busy}
          onClick={onClose}>Đóng</button>
        <div>
          {mode === 'RESERVATION' && <button type="button" className="fd-outline"
            disabled={busy} onClick={() => void checkPreview()}>Kiểm tra lịch & giá</button>}
          <button type="submit" className="fd-primary" disabled={busy}>
            {busy ? 'Đang xử lý...' : 'Lưu thay đổi'}</button>
        </div>
      </footer>
    </form>
  </PopupDialog>;
}

const REFUND_METHODS: Record<ReceiptMethod, string> = {
  CASH: 'Đã trả tiền mặt cho khách',
  BANK_TRANSFER: 'Đã chuyển khoản hoàn cho khách',
  CARD: 'Đã hoàn qua máy POS',
};

export function CancelRefundDialog({ stay, mode, onClose, onSaved }: DialogProps & {
  mode: 'CANCEL' | 'REFUND';
}) {
  const cancelling = mode === 'CANCEL';
  const amount = stay.totals.roomPaid;
  const hasMoney = Number(amount) > 0;
  const [refundNow, setRefundNow] = useState(!cancelling);
  const [method, setMethod] = useState<ReceiptMethod>('CASH');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState(cancelling ? '' :
    stay.cancellationReason || 'Hoàn tạm ứng booking đã hủy');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  const blocked = Boolean(stay.refundBlockedReason);

  async function submit() {
    if (lock.current) return;
    if (reason.trim().length < 3) {
      notifyPopup('Nhập lý do từ 3 ký tự.', { kind: 'warning' }); return;
    }
    if (refundNow && (!hasMoney || blocked)) {
      notifyPopup(stay.refundBlockedReason || 'Booking không còn tiền cần hoàn.',
        { kind: 'warning' }); return;
    }
    if (refundNow && method !== 'CASH' && !reference.trim()) {
      notifyPopup('Nhập mã giao dịch hoặc chứng từ hoàn tiền.', { kind: 'warning' });
      return;
    }
    lock.current = true; setBusy(true);
    try {
      const confirmation = refundNow
        ? 'Xác nhận đã hoàn đủ ' + money(amount) +
          ' cho khách? Đây là ghi nhận tiền thực tế đã trả.'
        : 'Hủy booking ' + stay.code + ' và giải phóng lịch phòng?' +
          (hasMoney ? ' ' + money(amount) + ' tạm ứng sẽ còn chờ hoàn.' : '');
      if (!await confirmPopup(confirmation, {
        title: cancelling ? 'Xác nhận hủy booking' : 'Xác nhận hoàn tiền',
        confirmLabel: refundNow ? 'Đã trả tiền cho khách' : 'Hủy booking',
        danger: cancelling,
      })) return;
      const financial = refundNow ? {
        expectedAmount: amount, method, reference: reference.trim(),
      } : {};
      const values = {
        expectedUpdatedAt: stay.updatedAt, reason: reason.trim(),
        ...(cancelling && { refundNow }), ...financial,
      };
      const id = requestId(request, values);
      const result = cancelling
        ? await cancelFrontDeskBooking(stay.id, {
          expectedUpdatedAt: stay.updatedAt, reason: reason.trim(),
          requestId: id, refundNow, ...financial,
        })
        : await refundFrontDeskDeposit(stay.id, {
          expectedUpdatedAt: stay.updatedAt, reason: reason.trim(), requestId: id,
          expectedAmount: amount, method, reference: reference.trim(),
        });
      notifyPopup(result.message, { kind: 'success' }); onSaved(result.booking);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { lock.current = false; setBusy(false); }
  }

  return <PopupDialog
    title={(cancelling ? 'Hủy booking · ' : 'Hoàn tạm ứng · ') + stay.code}
    busy={busy} onClose={onClose}>
    <form className="fd-reservation-dialog" onSubmit={(event) => {
      event.preventDefault(); void submit();
    }}>
      <div className="fd-reservation-intro">
        <span className="fd-eyebrow">{cancelling ? 'HỦY GIỮ PHÒNG' : 'PHIẾU HOÀN TIỀN'}</span>
        <h3>{stay.guest.name}</h3>
        <p>Phòng {stay.rooms.map((room) => room.number).join(', ')} · {stay.code}</p>
      </div>
      <div className="fd-refund-amount"><span>Tạm ứng tiền phòng còn giữ</span>
        <strong>{money(amount)}</strong></div>
      <p className="fd-field-note">Hoàn toàn bộ tạm ứng còn lại của booking đã hủy.
        Sản phẩm và phụ thu đã thanh toán vẫn nằm trong bảng kê.
        Tiền phòng của lượt đặt đã hủy không còn phải thu.</p>
      <label>Lý do {cancelling ? 'hủy' : 'hoàn tiền'} *
        <textarea value={reason} rows={3} maxLength={500} disabled={busy}
          placeholder="Nhập đề nghị của khách và lý do xử lý"
          onChange={(event) => setReason(event.target.value)} />
      </label>
      {cancelling && hasMoney && <label className="fd-refund-choice">
        <input type="checkbox" checked={refundNow} disabled={busy || blocked}
          onChange={(event) => setRefundNow(event.target.checked)} />
        <span>Tôi đã hoàn đủ tạm ứng cho khách</span>
      </label>}
      {blocked && <p className="fd-refund-help">{stay.refundBlockedReason}</p>}
      {refundNow && <section className="fd-form-section">
        <h3>Thông tin tiền đã hoàn</h3>
        <div className="fd-fields">
          <label>Hình thức đã trả<select value={method} disabled={busy}
            onChange={(event) => setMethod(event.target.value as ReceiptMethod)}>
            {Object.entries(REFUND_METHODS).map(([value, label]) =>
              <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Mã giao dịch / chứng từ{method !== 'CASH' && ' *'}
            <input value={reference} disabled={busy} maxLength={150}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Mã chuyển khoản hoặc phiếu hoàn POS" /></label>
        </div>
        <p className="fd-field-note">Xác nhận sau khi khách đã nhận tiền.
          Thao tác này lưu phiếu hoàn, không tự chuyển tiền qua ngân hàng.</p>
      </section>}
      <footer className="fd-dialog-footer">
        <button type="button" className="fd-button" disabled={busy}
          onClick={onClose}>Đóng</button>
        <button type="submit" disabled={busy || (!cancelling && blocked)}
          className={cancelling ? 'fd-danger' : 'fd-primary'}>
          {busy ? 'Đang xử lý...' : cancelling
            ? refundNow ? 'Hủy & ghi nhận hoàn tiền' : 'Hủy booking'
            : 'Ghi nhận đã hoàn đủ'}
        </button>
      </footer>
    </form>
  </PopupDialog>;
}