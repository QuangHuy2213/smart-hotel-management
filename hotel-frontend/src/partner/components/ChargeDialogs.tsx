import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  confirmPopup, notifyPopup, PopupDialog,
} from '../../components/RealtimeToast';
import {
  formatBookingMoney, getAdminApiError,
} from '../../admin/services/admin.service';
import {
  addStayCharge, CHARGE_LABELS, CHARGE_UNITS, displayStayTime,
  getChargeOptions, getHotelChargePolicy, saveHotelChargePolicy, voidStayCharge,
  type ChargeKind, type ChargeOptions, type ConfiguredChargeKind,
  type FrontDeskStay, type HotelChargePolicy, type StayCharge,
} from '../services/front-desk.service';

const kinds = Object.keys(CHARGE_UNITS) as ConfiguredChargeKind[];
const money = (value: string | number | null) =>
  formatBookingMoney(value === null ? null : String(value));
const validPrice = (value: string) =>
  /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) >= 1;

export function HotelChargePolicyDialog({ hotelId, hotelName, onClose }: {
  hotelId: string; hotelName: string; onClose: () => void;
}) {
  const [policy, setPolicy] = useState<HotelChargePolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [grace, setGrace] = useState('30');
  const [rates, setRates] = useState<Record<ConfiguredChargeKind, string>>({
    EARLY_CHECK_IN: '', LATE_CHECK_OUT: '', EXTRA_ADULT: '', EXTRA_CHILD: '', EXTRA_BED: '',
  });
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getHotelChargePolicy(hotelId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setPolicy(data); setGrace(String(data.graceMinutes));
        setRates(Object.fromEntries(kinds.map((kind) =>
          [kind, data.rates[kind] ?? ''])) as typeof rates);
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) notifyPopup(getAdminApiError(error), { kind: 'error' });
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [hotelId, reload]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!policy || lock.current) return;
    if (!/^\d+$/.test(grace) || Number(grace) > 120 ||
      kinds.some((kind) => rates[kind].trim() && !validPrice(rates[kind].trim()))) {
      notifyPopup('Nhập mức phí từ 1 VNĐ, tối đa 2 số lẻ; thời gian miễn phí từ 0 đến 120 phút.',
        { kind: 'warning' }); return;
    }
    if (!await confirmPopup(`Lưu mức phụ thu cho ${hotelName}? Các khoản đã ghi giữ nguyên giá cũ.`,
      { title: 'Cấu hình mức phụ thu', confirmLabel: 'Lưu cấu hình' })) return;
    lock.current = true; setBusy(true);
    try {
      const result = await saveHotelChargePolicy(hotelId, {
        revision: policy.revision, graceMinutes: Number(grace),
        rates: Object.fromEntries(kinds.map((kind) =>
          [kind, rates[kind].trim() || null])) as HotelChargePolicy['rates'],
      });
      notifyPopup(result.message, { kind: 'success' }); onClose();
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { lock.current = false; setBusy(false); }
  }

  return <PopupDialog title="Cấu hình phụ thu khách sạn" onClose={onClose} busy={busy}>
    <form className="fd-charge-form" onSubmit={(event) => void save(event)}>
      <div className="fd-charge-intro"><span className="fd-eyebrow">MỨC PHÍ · VNĐ</span>
        <h3>{hotelName}</h3><p>Để trống để tắt loại phí. Phí chỉ được ghi vào booking
          khi nhân viên xác nhận với khách.</p></div>
      {loading ? <div className="fd-progress" role="status">Đang tải cấu hình...</div>
        : !policy ? <p>Chưa tải được cấu hình. Nhấn “Tải lại” để thử lại.</p>
        : <div className="fd-charge-rate-grid">
          {kinds.map((kind) => <label key={kind}>{CHARGE_LABELS[kind]}
            <span>{CHARGE_UNITS[kind]}</span>
            <input type="number" value={rates[kind]} min="1" step="0.01"
              disabled={busy} placeholder="Chưa áp dụng — nhập mức phí"
              onChange={(event) => setRates((current) => ({
                ...current, [kind]: event.target.value,
              }))} />
          </label>)}
          <label>Miễn phí sớm / muộn<span>Số phút trước khi tính phụ thu theo giờ</span>
            <input type="number" min="0" max="120" step="1" required
              disabled={busy} value={grace} onChange={(event) => setGrace(event.target.value)} />
          </label>
        </div>}
      <p className="fd-field-note">Nhận sớm và trả muộn tính số giờ sau thời gian miễn phí,
        làm tròn lên. Phí thêm khách và giường tính theo số lượng × số đêm.
        Phụ thu không thay đổi sức chứa phòng hoặc lịch đặt.</p>
      <footer className="sh-popup-actions">
        <button type="button" disabled={busy || loading}
          onClick={() => setReload((value) => value + 1)}>Tải lại</button>
        <button type="button" disabled={busy} onClick={onClose}>Đóng</button>
        <button type="submit" disabled={busy || loading || !policy}
          className="sh-button-primary">{busy ? 'Đang lưu...' : 'Lưu mức phụ thu'}</button>
      </footer>
    </form>
  </PopupDialog>;
}

export function StayChargesPanel({ stay, blocked, onSaved, onBusyChange }: {
  stay: FrontDeskStay; blocked: boolean;
  onSaved: (stay: FrontDeskStay) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<StayCharge | null>(null);
  const operating = ['CONFIRMED', 'CHECKED_IN'].includes(stay.status);
  useEffect(() => {
    onBusyChange(adding || voiding !== null);
    return () => onBusyChange(false);
  }, [adding, voiding, onBusyChange]);
  return <section className="fd-form-section fd-charge-panel">
    <div className="fd-charge-panel-head"><div><h3>Phụ thu & nâng hạng</h3>
      <p>Các khoản phát sinh được giữ giá tại thời điểm ghi nhận.</p></div>
      {operating && <button type="button" className="fd-primary" disabled={blocked}
        onClick={() => setAdding(true)}>＋ Thêm phụ thu</button>}
    </div>
    <div className="fd-charge-totals"><div><span>Phụ thu hiệu lực</span>
      <b>{money(stay.totals.chargeTotal)}</b></div><div><span>Đã thu sau hoàn tiền</span>
      <b>{money(stay.totals.chargePaid)}</b></div><div><span>Còn phải thu</span>
      <strong>{money(stay.totals.chargeDue)}</strong></div></div>
    {!stay.charges.length ? <div className="fd-empty">Chưa phát sinh khoản phụ thu.</div>
      : <div className="fd-charge-list">{stay.charges.map((row) =>
        <article key={row.id} className={`fd-charge-item${row.voidedAt ? ' is-void' : ''}`}>
          <div className="fd-charge-item-main"><span className="fd-charge-kind">
            {CHARGE_LABELS[row.kind]}</span><h4>{row.name}</h4>
            <p>{row.roomNumber ? `Phòng ${row.roomNumber} · ` : ''}
              {row.quantity} {row.unit} × {money(row.unitPrice)}</p>
            <p>{row.reason}</p><small>{displayStayTime(row.createdAt)} · {row.createdBy}</small>
            {row.voidedAt && <p className="fd-charge-void-note">Đã hủy: {row.voidReason}</p>}
          </div>
          <div className="fd-charge-item-actions"><strong>{money(row.amount)}</strong>
            <span>{row.voidedAt ? 'Đã hủy' : row.paymentId ? 'Đã ghi phiếu thu' : 'Chưa thu'}</span>
            {operating && !row.voidedAt && !row.paymentId && <button type="button"
              className="fd-text-button fd-charge-danger" disabled={blocked}
              onClick={() => setVoiding(row)}>Hủy khoản phụ thu</button>}
          </div>
        </article>)}</div>}
    <p className="fd-field-note">Khoản đã thu cần xử lý hoàn tiền riêng.
      Khi đã trả phòng, bảng kê chỉ cho xem.</p>
    {adding && <AddChargeDialog stay={stay} onClose={() => setAdding(false)}
      onSaved={(saved) => { setAdding(false); onSaved(saved); }} />}
    {voiding && <VoidChargeDialog stay={stay} charge={voiding}
      onClose={() => setVoiding(null)}
      onSaved={(saved) => { setVoiding(null); onSaved(saved); }} />}
  </section>;
}

function AddChargeDialog({ stay, onClose, onSaved }: {
  stay: FrontDeskStay; onClose: () => void; onSaved: (stay: FrontDeskStay) => void;
}) {
  const [options, setOptions] = useState<ChargeOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [kind, setKind] = useState<Exclude<ChargeKind, 'ROOM_UPGRADE'>>('OTHER');
  const [roomId, setRoomId] = useState(stay.rooms.length === 1 ? stay.rooms[0].id : '');
  const [quantity, setQuantity] = useState('1');
  const [otherPrice, setOtherPrice] = useState('');
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('lần');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); setLoading(true);
    void getChargeOptions(stay.id, controller.signal).then((data) => {
      if (!controller.signal.aborted) setOptions(data);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) notifyPopup(getAdminApiError(error), { kind: 'error' });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [stay.id, reload]);
  const price = kind === 'OTHER' ? otherPrice : options?.policy.rates[kind] ?? '';
  const count = Number(quantity);
  const amount = validPrice(price) && Number.isInteger(count) && count > 0
    ? Number(price) * count : null;
  const perHour = kind === 'EARLY_CHECK_IN' || kind === 'LATE_CHECK_OUT';
  const suggestion = perHour ? options?.suggestions[kind] : undefined;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !options || loading) return;
    if (!validPrice(price) || !Number.isInteger(count) || count < 1 || count > 10000 ||
      reason.trim().length < 3 || (perHour && !roomId) ||
      (kind === 'OTHER' && (name.trim().length < 2 || !unit.trim()))) {
      notifyPopup('Điền đủ tên, số lượng, đơn giá, phòng áp dụng và lý do.', { kind: 'warning' });
      return;
    }
    if (!await confirmPopup(`Thêm ${kind === 'OTHER' ? name.trim() : CHARGE_LABELS[kind]}: ` +
      `${money(amount)} vào booking ${stay.code}?`, { confirmLabel: 'Ghi nhận phụ thu' })) return;
    lock.current = true; setBusy(true);
    const body = { kind, quantity: count, unitPrice: price, reason: reason.trim(),
      ...(roomId && { roomId }), ...(kind === 'OTHER' && { name: name.trim(), unit: unit.trim() }) };
    const key = JSON.stringify(body);
    if (!request.current || request.current.body !== key)
      request.current = { body: key, id: crypto.randomUUID() };
    try {
      const result = await addStayCharge(stay.id, { ...body, requestId: request.current.id });
      notifyPopup(result.message, { kind: 'success' }); onSaved(result.booking);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { lock.current = false; setBusy(false); }
  }
  return <PopupDialog title="Ghi nhận phụ thu" onClose={onClose} busy={busy}>
    <form className="fd-charge-form" onSubmit={(event) => void save(event)}>
      <div className="fd-receipt-context"><b>{stay.guest.name}</b><span>{stay.code}</span></div>
      {loading && <p role="status">Đang tải mức phụ thu...</p>}
      <div className="fd-charge-rate-grid">
        <label>Loại phụ thu<select value={kind} disabled={busy || loading}
          onChange={(event) => { setKind(event.target.value as typeof kind); setQuantity('1'); }}>
          {kinds.map((value) => <option key={value} value={value}
            disabled={!options?.policy.rates[value]}>{CHARGE_LABELS[value]}
            {!options?.policy.rates[value] ? ' — chưa cấu hình' : ''}</option>)}
          <option value="OTHER">Phụ thu khác — nhập mức phí riêng</option>
        </select></label>
        <label>Phòng áp dụng<select value={roomId} required={perHour} disabled={busy}
          onChange={(event) => setRoomId(event.target.value)}>
          <option value="">{perHour ? 'Chọn phòng' : 'Toàn booking'}</option>
          {stay.rooms.map((room) => <option key={room.id} value={room.id}>
            {room.number} · {room.type}</option>)}
        </select></label>
        {kind === 'OTHER' && <>
          <label>Tên khoản thu<input value={name} required minLength={2} maxLength={180}
            disabled={busy} placeholder="Ví dụ: phí làm mất thẻ phòng"
            onChange={(event) => setName(event.target.value)} /></label>
          <label>Đơn vị tính<input value={unit} required maxLength={30} disabled={busy}
            onChange={(event) => setUnit(event.target.value)} /></label>
        </>}
        <label>Số lượng {kind !== 'OTHER' && `(${CHARGE_UNITS[kind]})`}
          <input type="number" min="1" max="10000" step="1" required value={quantity}
            disabled={busy} onChange={(event) => setQuantity(event.target.value)} /></label>
        <label>Đơn giá (VNĐ)<input type="number" min="1" step="0.01" value={price}
          readOnly={kind !== 'OTHER'} disabled={busy || loading} required
          placeholder="Nhập giá tiền" onChange={(event) => setOtherPrice(event.target.value)} /></label>
      </div>
      {options && perHour && <div className="fd-charge-suggestion">
        <span>Giờ dự kiến: {displayStayTime(kind === 'EARLY_CHECK_IN'
          ? options.configuredArrivalAt : options.configuredDepartureAt)}.
          Miễn phí {options.policy.graceMinutes} phút.</span>
        <button type="button" disabled={busy || !suggestion}
          onClick={() => setQuantity(String(suggestion))}>
          Dùng gợi ý {suggestion ?? 0} giờ</button>
        <small>Nhận sớm dựa trên giờ check-in thực tế hoặc hiện tại;
          trả muộn dựa trên thời điểm hiện tại. Có thể nhập số giờ đã thỏa thuận.</small>
      </div>}
      {['EXTRA_ADULT', 'EXTRA_CHILD', 'EXTRA_BED'].includes(kind) &&
        <p className="fd-field-note">Nhập tổng số lượng × số đêm.
          Ví dụ 2 giường trong 3 đêm → số lượng 6.</p>}
      <label>Lý do / thỏa thuận với khách<textarea value={reason} rows={3} required
        minLength={3} maxLength={500} disabled={busy}
        placeholder="Ghi nội dung đã thống nhất với khách"
        onChange={(event) => setReason(event.target.value)} /></label>
      <div className="fd-charge-preview"><span>Thành tiền phụ thu</span>
        <strong>{amount === null ? 'Chưa nhập đủ dữ liệu' : money(amount)}</strong></div>
      <p className="fd-field-note">Khoản này chưa thanh toán. Thu tiền tại mục phiếu thu.
        Phí trả muộn không thay cho gia hạn khi phát sinh kỳ tiền phòng mới.</p>
      <footer className="sh-popup-actions">
        <button type="button" disabled={busy || loading}
          onClick={() => setReload((value) => value + 1)}>Tải lại mức phí</button>
        <button type="button" disabled={busy} onClick={onClose}>Hủy</button>
        <button type="submit" className="sh-button-primary" disabled={busy || loading || !options}>
          {busy ? 'Đang ghi...' : 'Ghi nhận phụ thu'}</button>
      </footer>
    </form>
  </PopupDialog>;
}

function VoidChargeDialog({ stay, charge, onClose, onSaved }: {
  stay: FrontDeskStay; charge: StayCharge; onClose: () => void;
  onSaved: (stay: FrontDeskStay) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || reason.trim().length < 3) return;
    if (!await confirmPopup(`Hủy ${charge.name} trị giá ${money(charge.amount)}?`, {
      title: 'Hủy khoản phụ thu chưa thu', confirmLabel: 'Hủy khoản thu', danger: true,
    })) return;
    lock.current = true; setBusy(true);
    try {
      const result = await voidStayCharge(stay.id, charge.id, reason.trim());
      notifyPopup(result.message, { kind: 'success' }); onSaved(result.booking);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { lock.current = false; setBusy(false); }
  }
  return <PopupDialog title="Hủy khoản phụ thu" onClose={onClose} busy={busy}>
    <form className="fd-charge-form" onSubmit={(event) => void save(event)}>
      <div className="fd-charge-preview"><span>{charge.name}</span><b>{money(charge.amount)}</b></div>
      <label>Lý do hủy<textarea rows={3} value={reason} required minLength={3}
        maxLength={500} disabled={busy} onChange={(event) => setReason(event.target.value)} /></label>
      {charge.kind === 'ROOM_UPGRADE' && <p className="fd-field-note">
        Hủy phí nâng hạng của lần này không đổi đơn giá dùng tính chênh lệch
        cho lần chuyển hoặc gia hạn tiếp theo.</p>}
      <footer className="sh-popup-actions"><button type="button" disabled={busy}
        onClick={onClose}>Đóng</button><button type="submit" className="sh-button-danger"
        disabled={busy || reason.trim().length < 3}>{busy ? 'Đang hủy...' : 'Hủy khoản thu'}</button></footer>
    </form>
  </PopupDialog>;
}