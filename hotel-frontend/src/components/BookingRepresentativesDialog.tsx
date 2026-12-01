import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  getBookingRepresentatives,
  updateBookingRepresentatives,
  type BookingRepresentatives,
  type BookingRoomRepresentative,
} from '../services/booking.service';
import { getAdminApiError } from '../admin/services/admin.service';
import { useAuthStore } from '../stores/auth.store';
import { notifyPopup, PopupDialog } from './RealtimeToast';
import '../styles/guest-experience.css';

interface Props {
  bookingId: string;
  disabled?: boolean;
  onChanged?: () => void;
}

export default function BookingRepresentativesDialog({
  bookingId,
  disabled = false,
  onChanged,
}: Props) {
  const role = useAuthStore((state) => state.user?.role);
  const customerMode = role === 'CUSTOMER';
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<BookingRepresentatives | null>(null);
  const [rooms, setRooms] = useState<BookingRoomRepresentative[]>([]);
  const [primary, setPrimary] = useState('');
  const saveLock = useRef(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    void getBookingRepresentatives(bookingId, customerMode, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setData(response);
        setRooms(response.rooms);
        setPrimary(response.primaryDetailId ?? response.rooms[0]?.detailId ?? '');
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, bookingId, customerMode, reload]);

  const editable = data && (
    customerMode
      ? ['PENDING_PAYMENT', 'CONFIRMED'].includes(data.status)
      : role === 'STAFF' &&
      ['PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN'].includes(data.status)
  );

  function change(index: number, key: keyof BookingRoomRepresentative, value: string) {
    setRooms((previous) => previous.map((room, current) =>
      current === index ? { ...room, [key]: value } : room,
    ));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || !editable || disabled || saveLock.current) return;
    if (!primary || rooms.some((room) => room.guestName.trim().length < 2)) {
      notifyPopup('Nhập tên đại diện từng phòng và chọn người liên hệ chung.', {
        kind: 'warning',
      });
      return;
    }
    saveLock.current = true;
    setSaving(true);
    try {
      const response = await updateBookingRepresentatives(bookingId, customerMode, {
        expectedUpdatedAt: data.updatedAt,
        primaryDetailId: primary,
        rooms: rooms.map((room) => ({
          detailId: room.detailId,
          guestName: room.guestName.trim(),
          guestEmail: room.guestEmail.trim(),
          guestPhone: room.guestPhone.trim(),
          specialRequest: room.specialRequest?.trim() ?? '',
        })),
      });
      notifyPopup(response.message, { kind: 'success' });
      setOpen(false);
      onChanged?.();
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  return <>
    <button type="button" disabled={disabled} onClick={() => setOpen(true)}>
      Phòng & người đại diện
    </button>
    {open && <PopupDialog
      title={data ? `Người đại diện · ${data.code}` : 'Người đại diện các phòng'}
      onClose={() => setOpen(false)}
      busy={saving}
    >
      {loading ? <p role="status">Đang tải danh sách phòng...</p> : !data ? (
        <button type="button" onClick={() => setReload((value) => value + 1)}>
          Tải lại
        </button>
      ) : <form onSubmit={(event) => void save(event)}>
        <p className="gx-info">
          Mỗi phòng có người đại diện riêng. Chọn một người làm đầu mối
          liên hệ chung; tài khoản sở hữu đơn đặt phòng được giữ nguyên.
        </p>
        {rooms.map((room, index) => <fieldset
          key={room.detailId}
          className="booking-room-guest"
          disabled={!editable || saving || disabled}
        >
          <legend>Phòng {room.roomNumber} · {room.roomTypeName}</legend>
          <label className="booking-room-primary">
            <input type="radio" name={`primary-${bookingId}`}
              value={room.detailId} checked={primary === room.detailId}
              onChange={() => setPrimary(room.detailId)} />
            Đại diện liên hệ chung của đơn
          </label>
          <div className="booking-room-guest-grid">
            <label>Họ và tên
              <input required minLength={2} maxLength={120}
                value={room.guestName}
                onChange={(event) => change(index, 'guestName', event.target.value)} />
            </label>
            <label>Email
              <input type="email" required={customerMode} maxLength={255}
                value={room.guestEmail}
                onChange={(event) => change(index, 'guestEmail', event.target.value)} />
            </label>
            <label>Số điện thoại
              <input type="tel" required pattern="\+?[0-9]{9,15}"
                maxLength={16} value={room.guestPhone}
                onChange={(event) => change(index, 'guestPhone', event.target.value)} />
            </label>
            <label className="booking-room-guest-wide">Yêu cầu của phòng
              <textarea rows={2} maxLength={1000} value={room.specialRequest ?? ''}
                onChange={(event) => change(index, 'specialRequest', event.target.value)} />
            </label>
          </div>
        </fieldset>)}
        {!editable && <p>Đơn hiện ở chế độ xem thông tin người đại diện.</p>}
        <footer className="sh-popup-actions">
          <button type="button" disabled={saving}
            onClick={() => setReload((value) => value + 1)}>Tải lại</button>
          <button type="button" disabled={saving} onClick={() => setOpen(false)}>
            Đóng
          </button>
          {editable && <button type="submit" className="sh-button-primary"
            disabled={saving || disabled}>
            {saving ? 'Đang lưu...' : 'Lưu người đại diện'}
          </button>}
        </footer>
      </form>}
    </PopupDialog>}
  </>;
}