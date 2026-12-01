import { type FormEvent, useEffect, useState } from 'react';
import http from '../../api/http';
import { useAuthStore } from '../../stores/auth.store';
import { confirmPopup, notifyPopup, PopupDialog } from '../../components/RealtimeToast';
import { getAdminApiError } from '../services/admin.service';

interface Guest {
  fullName: string; dateOfBirth?: string; gender?: string; nationality?: string;
  documentType?: string; documentNumber?: string; phone?: string; address?: string;
}
interface RosterRoom {
  id: string;
  adults: number;
  children: number;
  guestProfiles: Guest[];
  guestProfilesNeedReview: boolean;
  isPrimaryContact: boolean;
  room: { roomNumber: string };
}
interface Roster {
  updatedAt: string;
  details: RosterRoom[];
  guests: Guest[]; billingName: string | null; billingTaxCode: string | null;
  billingAddress: string | null; adults: number; children: number; status: string;
}
const emptyGuest = (): Guest => ({ fullName: '', gender: 'UNSPECIFIED', nationality: 'Việt Nam', documentType: 'CCCD' });

export default function BookingGuestsPanel({ bookingId, blocked }: { bookingId: string; blocked: boolean }) {
  const role = useAuthStore((state) => state.user?.role);
  const [open, setOpen] = useState(false);
  const [roster, setRoster] = useState<Roster | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [detailId, setDetailId] = useState('');
  const selectedRoom = roster?.details.find((room) => room.id === detailId);
  const capacity = selectedRoom ? selectedRoom.adults + selectedRoom.children : 0;
  const [billingName, setBillingName] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [address, setAddress] = useState('');
  const editable = role === 'STAFF' && ['CONFIRMED', 'CHECKED_IN'].includes(roster?.status ?? '');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController(); setLoading(true); setRoster(null);
    void http.get<Roster>(`/management/bookings/${encodeURIComponent(bookingId)}/guests`, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setRoster(data);
        if (data.details.some((detail) => detail.guestProfilesNeedReview))
          notifyPopup('Danh sách khách của đơn cũ được phân bổ tạm theo sức chứa. Vui lòng kiểm tra và lưu lại theo từng phòng.', { kind: 'warning' });
        const room = data.details.find((detail) => detail.isPrimaryContact) ?? data.details[0];
        setDetailId(room?.id ?? ''); setGuests(room?.guestProfiles ?? []);
        setBillingName(data.billingName ?? '');
        setTaxCode(data.billingTaxCode ?? ''); setAddress(data.billingAddress ?? '');
      }).catch((caught: unknown) => {
        if (!controller.signal.aborted) notifyPopup(getAdminApiError(caught), { kind: 'error' });
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, bookingId]);
  async function selectRoom(id: string) {
    if (JSON.stringify(guests) !== JSON.stringify(selectedRoom?.guestProfiles ?? []) &&
      !await confirmPopup('Bỏ thay đổi chưa lưu để chuyển sang phòng khác?')) return;
    setDetailId(id);
    setGuests(roster?.details.find((room) => room.id === id)?.guestProfiles ?? []);
  }
  function change(index: number, key: keyof Guest, value: string) {
    setGuests((items) => items.map((guest, current) => current === index ? { ...guest, [key]: value } : guest));
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!editable || saving || blocked) return;
    if (guests.some((guest) => guest.fullName.trim().length < 2)) {
      notifyPopup('Hãy nhập họ tên đầy đủ cho từng khách.', { kind: 'warning' }); return;
    }
    setSaving(true);
    try {
      await http.put(`/management/bookings/${encodeURIComponent(bookingId)}/guests`, {
        detailId,
        expectedUpdatedAt: roster?.updatedAt,
        guests: guests.map((guest) => Object.fromEntries(Object.entries(guest).filter(([key, value]) =>
          ['fullName', 'dateOfBirth', 'gender', 'nationality', 'documentType', 'documentNumber', 'phone', 'address'].includes(key) && value !== '',
        ))),
        billingName, billingTaxCode: taxCode, billingAddress: address,
      });
      notifyPopup('Đã lưu khách lưu trú và thông tin hóa đơn.', { kind: 'success' }); setOpen(false);
    } catch (caught: unknown) { notifyPopup(getAdminApiError(caught), { kind: 'error' }); }
    finally { setSaving(false); }
  }
  return <>
    <button type="button" disabled={blocked} onClick={() => setOpen(true)}>Khách lưu trú & thông tin hóa đơn</button>
    {open && <PopupDialog title="Khách lưu trú & thông tin hóa đơn" busy={saving} onClose={() => setOpen(false)}>
      {loading ? <p role="status">Đang tải thông tin...</p> : roster && <form onSubmit={(event) => void save(event)}>
        <label className="booking-room-primary">Phòng lưu trú
          <select value={detailId} disabled={saving}
            onChange={(event) => void selectRoom(event.target.value)}>
            {roster.details.map((room) => <option key={room.id} value={room.id}>
              Phòng {room.room.roomNumber} · {room.adults} người lớn, {room.children} trẻ em
              {room.guestProfilesNeedReview ? ' · Cần rà soát' : ''}
            </option>)}
          </select>
        </label>
        <div className="guest-roster-heading"><p>Đã khai báo {guests.length}/{capacity} khách trong phòng</p>
          {editable && <button type="button" disabled={saving || guests.length >= Math.min(40, capacity)}
            onClick={() => setGuests((items) => [...items, emptyGuest()])}>+ Thêm khách</button>}</div>
        {guests.map((guest, index) => <fieldset className="guest-profile-card" key={index} disabled={!editable || saving}>
          <legend>Khách {index + 1}</legend><div className="inventory-form-grid">
            <label>Họ tên<input value={guest.fullName} maxLength={120} required onChange={(event) => change(index, 'fullName', event.target.value)} /></label>
            <label>Ngày sinh<input type="date" value={guest.dateOfBirth ?? ''} onChange={(event) => change(index, 'dateOfBirth', event.target.value)} /></label>
            <label>Giới tính<select value={guest.gender ?? 'UNSPECIFIED'} onChange={(event) => change(index, 'gender', event.target.value)}>
              <option value="UNSPECIFIED">Chưa xác định</option><option value="MALE">Nam</option><option value="FEMALE">Nữ</option><option value="OTHER">Khác</option>
            </select></label>
            <label>Quốc tịch<input value={guest.nationality ?? ''} maxLength={80} onChange={(event) => change(index, 'nationality', event.target.value)} /></label>
            <label>Loại giấy tờ<select value={guest.documentType ?? 'CCCD'} onChange={(event) => change(index, 'documentType', event.target.value)}>
              <option value="CCCD">Căn cước</option><option value="PASSPORT">Hộ chiếu</option><option value="OTHER">Khác</option>
            </select></label>
            <label>Số giấy tờ<input value={guest.documentNumber ?? ''} maxLength={30} onChange={(event) => change(index, 'documentNumber', event.target.value)} /></label>
            <label>Điện thoại<input value={guest.phone ?? ''} maxLength={20} onChange={(event) => change(index, 'phone', event.target.value)} /></label>
            <label>Địa chỉ<input value={guest.address ?? ''} maxLength={255} onChange={(event) => change(index, 'address', event.target.value)} /></label>
          </div>{editable && <button type="button" onClick={() => setGuests((items) => items.filter((_, i) => i !== index))}>Bỏ khách này</button>}
        </fieldset>)}
        {guests.length === 0 && <p>Chưa nhập danh sách khách lưu trú.</p>}
        <fieldset className="guest-profile-card" disabled={!editable || saving}><legend>Thông tin người nhận hóa đơn</legend>
          <div className="inventory-form-grid"><label>Tên cá nhân / doanh nghiệp<input value={billingName} maxLength={180}
            onChange={(event) => setBillingName(event.target.value)} /></label>
            <label>Mã số thuế<input value={taxCode} maxLength={30} onChange={(event) => setTaxCode(event.target.value)} /></label>
            <label className="wide">Địa chỉ hóa đơn<input value={address} maxLength={255} onChange={(event) => setAddress(event.target.value)} /></label>
          </div></fieldset>
        <footer className="sh-popup-actions"><button type="button" disabled={saving} onClick={() => setOpen(false)}>Đóng</button>
          {editable && <button type="submit" disabled={saving || blocked} className="sh-button-primary">{saving ? 'Đang lưu...' : 'Lưu thông tin'}</button>}</footer>
      </form>}
    </PopupDialog>}
  </>;
}