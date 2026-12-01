import RoomProfileFields, { useRoomProfile } from './RoomProfileFields';
import { usePopupFeedback, usePopupMessage } from '../../components/RealtimeToast';
import { type FormEvent, useState } from 'react';
import { formatBookingMoney } from '../services/admin.service';
import { useAuthStore } from '../../stores/auth.store';
import type {
  AdminRoom,
  AdminRoomType,
  RoomEditValues,
} from '../services/room-admin.service';

interface Props {
  room: AdminRoom;
  roomTypes: AdminRoomType[];
  saving: boolean;
  error: string;
  onCancel: () => void;
  onSave: (values: RoomEditValues) => Promise<void>;
}

export default function RoomEditForm({
  room,
  roomTypes,
  saving,
  error,
  onCancel,
  onSave,
}: Props) {
  usePopupFeedback(error);
  const canOperate = useAuthStore((state) => state.user?.role === 'STAFF');
  const profile = useRoomProfile(room);
  const [number, setNumber] = useState(room.roomNumber);
  const [roomTypeId, setRoomTypeId] = useState(room.roomTypeId);
  const [floor, setFloor] = useState(
    room.floor === null ? '' : String(room.floor),
  );
  const [, setValidation] = usePopupMessage('error');
  const selectedType = roomTypes.find((type) => type.id === roomTypeId);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || saving) return;
    const cleanNumber = number.trim();
    if (!cleanNumber || cleanNumber.length > 30) {
      setValidation('Số phòng phải có từ 1 đến 30 ký tự.');
      return;
    }
    if (!roomTypes.some((item) => item.id === roomTypeId)) {
      setValidation('Vui lòng chọn hạng phòng của khách sạn này.');
      return;
    }
    if (
      floor.trim() !== '' &&
      (!Number.isInteger(Number(floor)) ||
        Number(floor) < -10 ||
        Number(floor) > 200)
    ) {
      setValidation('Tầng phải là số nguyên từ -10 đến 200.');
      return;
    }
    if (floor.trim() === '' && room.floor !== null) {
      setValidation('Hãy nhập tầng mới; chưa hỗ trợ xóa tầng.');
      return;
    }
    const profileValues = profile.values();
    if (!profileValues) return;
    const changes: RoomEditValues = { ...profileValues };
    if (cleanNumber !== room.roomNumber) changes.roomNumber = cleanNumber;
    if (roomTypeId !== room.roomTypeId) changes.roomTypeId = roomTypeId;
    if (floor.trim() !== '' && Number(floor) !== room.floor) {
      changes.floor = Number(floor);
    }
    if (Object.keys(changes).length === 0) {
      setValidation('Bạn chưa thay đổi thông tin nào.');
      return;
    }
    setValidation('');
    await onSave(changes);
  }

  if (!canOperate) return null;

  return (
    <section className="admin-rooms-panel">
      <h3>Sửa phòng {room.roomNumber}</h3>
      <form
        className="admin-rooms-create-form"
        onSubmit={(event) => void submit(event)}
      >
        <div className="admin-rooms-form-grid">
          <label className="admin-rooms-field">
            Số phòng
            <input
              value={number}
              maxLength={30}
              required
              disabled={saving}
              onChange={(event) => setNumber(event.target.value)}
            />
          </label>
          <label className="admin-rooms-field">
            Hạng phòng
            <select
              value={roomTypeId}
              disabled={saving || room.status === 'OCCUPIED'}
              required
              onChange={(event) => setRoomTypeId(event.target.value)}
            >
              {roomTypes
                .filter(
                  (item) => item.isActive || item.id === room.roomTypeId,
                )
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.isActive ? '' : ' (đã ngừng)'}
                  </option>
                ))}
            </select>
          </label>
          <label className="admin-rooms-field">
            Tầng
            <input
              type="number"
              min={-10}
              max={200}
              step={1}
              value={floor}
              disabled={saving}
              onChange={(event) => setFloor(event.target.value)}
            />
          </label>
        </div>
        
        <RoomProfileFields profile={profile} disabled={saving} />
        {selectedType && <section className="room-inspection-preview">
          <strong>Thông số của hạng phòng đã chọn</strong>
          <div>
            <span>Giá/đêm: {formatBookingMoney(selectedType.basePrice ?? null)}</span>
            <span>{selectedType.maxAdults ?? '—'} người lớn · {selectedType.maxChildren ?? '—'} trẻ em</span>
            <span>Số giường: {selectedType.bedCount ?? '—'}</span>
            <span>Diện tích: {selectedType.areaSqm ?? '—'} m²</span>
          </div>
          <small>Các thông số này được sửa tại quản lý hạng phòng.</small>
        </section>}
        <div className="admin-rooms-form-actions">
          <button type="button" disabled={saving} onClick={onCancel}>
            Hủy
          </button>
          <button
            type="submit"
            className="admin-rooms-primary"
            disabled={saving}
          >
            {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
          </button>
        </div>
      </form>
    </section>
  );
}