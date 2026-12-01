import { type FormEvent, useEffect, useState } from 'react';
import http from '../../api/http';
import { useAuthStore } from '../../stores/auth.store';
import { notifyPopup, usePopupFeedback } from '../../components/RealtimeToast';
import { getAdminApiError } from '../services/admin.service';
import {
  BED_TYPE_LABELS, type AdminRoomType, type BedType, type RoomTypeValues,
} from '../services/room-type-admin.service';

interface Props {
  hotelName: string;
  initial: AdminRoomType | null;
  saving: boolean;
  error: string;
  onCancel: () => void;
  onSave: (values: RoomTypeValues) => Promise<void>;
}
interface Amenity { id: string; name: string; category: string }
const tabs = ['Thông tin', 'Giá & sức chứa', 'Tiện nghi', 'Hình ảnh'];

export default function RoomTypeForm(props: Props) {
  const staff = useAuthStore((state) => state.user?.role === 'STAFF');
  return staff ? <EditableRoomTypeForm key={props.initial?.id ?? 'new'} {...props} /> : null;
}

function EditableRoomTypeForm({ hotelName, initial, saving, error, onCancel, onSave }: Props) {
  usePopupFeedback(error);
  const [tab, setTab] = useState(0);
  const [name, setName] = useState(initial?.name ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [price, setPrice] = useState(initial ? String(initial.basePrice) : '');
  const [hourlyPrice, setHourlyPrice] = useState(initial?.hourlyPrice != null ? String(initial.hourlyPrice) : '');
  const [dailyPrice, setDailyPrice] = useState(initial?.dailyPrice != null ? String(initial.dailyPrice) : '');
  const [monthlyPrice, setMonthlyPrice] = useState(initial?.monthlyPrice != null ? String(initial.monthlyPrice) : '');
  const [adults, setAdults] = useState(String(initial?.maxAdults ?? 2));
  const [children, setChildren] = useState(String(initial?.maxChildren ?? 0));
  const [beds, setBeds] = useState(String(initial?.bedCount ?? 1));
  const [bedType, setBedType] = useState<BedType>(initial?.bedType ?? 'DOUBLE');
  const [area, setArea] = useState(initial?.areaSqm != null ? String(initial.areaSqm) : '');
  const [images, setImages] = useState(initial?.images ?? []);
  const [amenities, setAmenities] = useState<Amenity[]>([]);
  const [amenityIds, setAmenityIds] = useState(initial?.amenities?.map((item) => item.id) ?? []);
  const [amenitiesReady, setAmenitiesReady] = useState(false);
  const [working, setWorking] = useState(false);
  const disabled = saving || working;

  useEffect(() => {
    const controller = new AbortController();
    void http.get<Amenity[]>('/amenities', { signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted) { setAmenities(data); setAmenitiesReady(true); }
    }).catch((caught: unknown) => {
      if (!controller.signal.aborted) notifyPopup(getAdminApiError(caught), { kind: 'error' });
    });
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const money = Number(price);
    const capacity = [Number(adults), Number(children), Number(beds)];
    const areaNumber = area.trim() ? Number(area) : undefined;
    const urls = images.filter((item) => item.url.trim());
    const fail = (message: string) => notifyPopup(message, { kind: 'warning' });
    if (name.trim().length < 2 || name.trim().length > 150) {
      setTab(0); fail('Tên hạng phòng phải từ 2 đến 150 ký tự.'); return;
    }
    if (!price.trim() || money < 1 || !Number.isFinite(money) ||
      !/^\d+(\.\d{1,2})?$/.test(price.trim()) ||
      capacity.some((value) => !Number.isInteger(value)) ||
      capacity[0] < 1 || capacity[0] > 20 || capacity[1] < 0 || capacity[1] > 20 ||
      capacity[2] < 1 || capacity[2] > 20) {
      setTab(1); fail('Nhập giá từ 1 VNĐ, người lớn/giường 1–20, trẻ em 0–20.'); return;
    }
    if ([hourlyPrice, dailyPrice, monthlyPrice].some((value) => value.trim() &&
      (!/^\d+(\.\d{1,2})?$/.test(value) || Number(value) < 1 || Number(value) > 999999999999))) {
      setTab(1); fail('Giá giờ/ngày/tháng phải từ 1 VNĐ, tối đa hai số thập phân.'); return;
    }
    if (areaNumber !== undefined && (!Number.isFinite(areaNumber) || areaNumber < 1 ||
      !/^\d+(\.\d{1,2})?$/.test(area.trim()))) {
      setTab(1); fail('Diện tích từ 1 m², tối đa hai số thập phân.'); return;
    }
    if (initial?.areaSqm != null && areaNumber === undefined) {
      setTab(1); fail('Hãy nhập diện tích mới; chưa hỗ trợ xóa diện tích.'); return;
    }
    if (urls.some((item) => {
      try { return !['http:', 'https:'].includes(new URL(item.url.trim()).protocol); }
      catch { return true; }
    })) { setTab(3); fail('URL ảnh phải bắt đầu bằng HTTP hoặc HTTPS.'); return; }
    setWorking(true);
    try {
      await onSave({
        name: name.trim(), description: description.trim(), basePrice: money,
        hourlyPrice: hourlyPrice.trim() ? Number(hourlyPrice) : null,
        dailyPrice: dailyPrice.trim() ? Number(dailyPrice) : null,
        monthlyPrice: monthlyPrice.trim() ? Number(monthlyPrice) : null,
        maxAdults: capacity[0], maxChildren: capacity[1], bedType, bedCount: capacity[2],
        ...(areaNumber !== undefined && { areaSqm: areaNumber }),
        ...(amenitiesReady && { amenityIds }),
        images: urls.map((item, index) => ({ url: item.url.trim(), altText: item.altText?.trim() || name.trim(), sortOrder: index })),
      });
    } catch (caught: unknown) {
      notifyPopup(getAdminApiError(caught), { kind: 'error' });
    } finally { setWorking(false); }
  }

  return <section className="inventory-editor">
    <div className="inventory-editor-title"><h2>{initial ? 'Sửa hạng phòng' : 'Thêm hạng phòng'}</h2>
      <p>{hotelName} · Mã định danh được hệ thống tạo tự động</p></div>
    <div className="inventory-tabs" role="tablist" aria-label="Thông tin hạng phòng">
      {tabs.map((label, index) => <button key={label} type="button" role="tab"
        aria-selected={tab === index} className={tab === index ? 'active' : ''}
        onClick={() => setTab(index)}>{label}</button>)}
    </div>
    <form onSubmit={(event) => void submit(event)} noValidate>
      {tab === 0 && <div className="inventory-form-grid">
        <label className="wide">Tên hạng phòng<input required maxLength={150} value={name}
          disabled={disabled} onChange={(event) => setName(event.target.value)} placeholder="Deluxe Double" /></label>
        <label className="wide">Mô tả<textarea rows={6} value={description}
          disabled={disabled} onChange={(event) => setDescription(event.target.value)} /></label>
      </div>}
      {tab === 1 && <div className="inventory-form-grid">
        <label>Giá mỗi đêm (VNĐ)<input type="number" min={1} step="0.01" required value={price}
          disabled={disabled} onChange={(event) => setPrice(event.target.value)} placeholder="Nhập giá phòng" /></label>
        <label>Giá mỗi giờ (VNĐ)<input type="number" min={1} step="1" value={hourlyPrice}
          disabled={disabled} onChange={(event) => setHourlyPrice(event.target.value)}
          placeholder="Để trống nếu không bán theo giờ" /></label>
        <label>Giá mỗi ngày / 24 giờ (VNĐ)<input type="number" min={1} step="1" value={dailyPrice}
          disabled={disabled} onChange={(event) => setDailyPrice(event.target.value)}
          placeholder="Để trống nếu không bán theo ngày" /></label>
        <label>Giá mỗi tháng / 30 ngày (VNĐ)<input type="number" min={1} step="1" value={monthlyPrice}
          disabled={disabled} onChange={(event) => setMonthlyPrice(event.target.value)}
          placeholder="Để trống nếu không bán theo tháng" /></label>
        <label>Diện tích (m²)<input type="number" min={1} step="0.01" value={area}
          disabled={disabled} onChange={(event) => setArea(event.target.value)} /></label>
        <label>Người lớn tối đa<input type="number" min={1} max={20} value={adults}
          disabled={disabled} onChange={(event) => setAdults(event.target.value)} /></label>
        <label>Trẻ em tối đa<input type="number" min={0} max={20} value={children}
          disabled={disabled} onChange={(event) => setChildren(event.target.value)} /></label>
        <label>Loại giường<select value={bedType} disabled={disabled}
          onChange={(event) => setBedType(event.target.value as BedType)}>
          {Object.entries(BED_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Số giường<input type="number" min={1} max={20} value={beds}
          disabled={disabled} onChange={(event) => setBeds(event.target.value)} /></label>
      </div>}
      {tab === 2 && <div className="inventory-amenities">
        {!amenitiesReady && <p>Chưa tải được tiện nghi. Thông tin tiện nghi hiện có sẽ được giữ nguyên khi lưu.</p>}
        {amenities.map((item) => <label key={item.id}><input type="checkbox"
          disabled={disabled} checked={amenityIds.includes(item.id)} onChange={(event) =>
            setAmenityIds((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} />
          <span>{item.name}<small>{item.category}</small></span></label>)}
      </div>}
      {tab === 3 && <div className="inventory-image-editor">
        <p>Thêm tối đa 10 ảnh qua URL. Ảnh đầu tiên làm ảnh đại diện.</p>
        {images.map((image, index) => <div className="inventory-image-row" key={index}>
          <span>{index + 1}</span><label>URL ảnh<input value={image.url} disabled={disabled}
            placeholder="https://..." onChange={(event) => setImages((items) => items.map((item, i) =>
              i === index ? { ...item, url: event.target.value } : item))} /></label>
          <label>Chú thích<input value={image.altText ?? ''} disabled={disabled} maxLength={255}
            onChange={(event) => setImages((items) => items.map((item, i) =>
              i === index ? { ...item, altText: event.target.value } : item))} /></label>
          <button type="button" disabled={disabled} onClick={() =>
            setImages((items) => items.filter((_, i) => i !== index))}>Xóa</button>
        </div>)}
        <button type="button" disabled={disabled || images.length >= 10}
          onClick={() => setImages((items) => [...items, { url: '', altText: '' }])}>+ Thêm ảnh</button>
      </div>}
      <footer className="sh-popup-actions">
        <button type="button" disabled={disabled} onClick={onCancel}>Hủy</button>
        <button type="submit" className="sh-button-primary" disabled={disabled}>
          {disabled ? 'Đang lưu...' : 'Lưu hạng phòng'}</button>
      </footer>
    </form>
  </section>;
}