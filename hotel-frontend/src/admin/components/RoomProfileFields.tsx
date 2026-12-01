import { useState } from 'react';
import { notifyPopup } from '../../components/RealtimeToast';
import type { RoomProfile } from '../services/room-admin.service';

export function useRoomProfile(initial: RoomProfile = {}) {
  const [displayName, setDisplayName] = useState(initial.displayName ?? '');
  const [zone, setZone] = useState(initial.zone ?? '');
  const [notes, setNotes] = useState(initial.notes ?? '');
  const [inServiceDate, setInServiceDate] = useState(initial.inServiceDate ?? '');
  const [images, setImages] = useState(initial.imageUrls?.join('\n') ?? '');
  function values(): RoomProfile | null {
    const urls = images.split('\n').map((url) => url.trim()).filter(Boolean);
    if (urls.length > 10 || new Set(urls).size !== urls.length || urls.some((url) => {
      try { return !['http:', 'https:'].includes(new URL(url).protocol); }
      catch { return true; }
    })) {
      notifyPopup('Nhập tối đa 10 URL ảnh HTTP/HTTPS khác nhau, mỗi dòng một ảnh.', { kind: 'warning' });
      return null;
    }
    return {
      displayName: displayName.trim(), zone: zone.trim(), notes: notes.trim(),
      inServiceDate: inServiceDate || null, imageUrls: urls,
    };
  }
  function reset() {
    setDisplayName(''); setZone(''); setNotes(''); setInServiceDate(''); setImages('');
  }
  return { displayName, setDisplayName, zone, setZone, notes, setNotes,
    inServiceDate, setInServiceDate, images, setImages, values, reset };
}

export default function RoomProfileFields({ profile, disabled }: {
  profile: ReturnType<typeof useRoomProfile>; disabled: boolean;
}) {
  return <section className="room-profile-fields">
    <div className="admin-rooms-form-grid">
      <label>Tên hiển thị<input maxLength={100} disabled={disabled}
        placeholder="Ví dụ: Phòng 301 · Hướng biển" value={profile.displayName}
        onChange={(event) => profile.setDisplayName(event.target.value)} /></label>
      <label>Khu vực / tòa nhà<input maxLength={80} disabled={disabled}
        placeholder="Ví dụ: Tòa A" value={profile.zone}
        onChange={(event) => profile.setZone(event.target.value)} /></label>
      <label>Ngày đưa vào sử dụng<input type="date" disabled={disabled}
        value={profile.inServiceDate}
        onChange={(event) => profile.setInServiceDate(event.target.value)} /></label>
    </div>
    <label>Ghi chú phòng<textarea rows={3} maxLength={2000} disabled={disabled}
      value={profile.notes} placeholder="Trang thiết bị riêng, lưu ý vệ sinh, bảo trì..."
      onChange={(event) => profile.setNotes(event.target.value)} /></label>
    <label>Ảnh phòng · URL, mỗi dòng một ảnh<textarea rows={3} disabled={disabled}
      value={profile.images} placeholder="https://.../room-301.jpg"
      onChange={(event) => profile.setImages(event.target.value)} /></label>
  </section>;
}
