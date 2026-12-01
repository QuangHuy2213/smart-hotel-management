import { usePopupFeedback, usePopupMessage } from '../../components/RealtimeToast';
import { useAuthStore } from '../../stores/auth.store';
import { type FormEvent, useState } from 'react';

import type {
  AdminHotel,
  HotelEditValues,
} from '../services/hotel-admin.service';

interface HotelEditFormProps {
  hotel: AdminHotel;
  saving: boolean;
  error: string;

  onCancel: () => void;

  onSubmit: (changes: Partial<HotelEditValues>) => Promise<void>;
}

export default function HotelEditForm({
  hotel,
  saving,
  error,
  onCancel,
  onSubmit,
}: HotelEditFormProps) {
  usePopupFeedback(error);
  const [name, setName] = useState(hotel.name);

  const [description, setDescription] = useState(hotel.description);

  const [addressLine, setAddressLine] = useState(hotel.addressLine);

  const [starRating, setStarRating] = useState(hotel.starRating);
  const [latitude, setLatitude] = useState(hotel.latitude == null ? '' : String(hotel.latitude));
  const [longitude, setLongitude] = useState(hotel.longitude == null ? '' : String(hotel.longitude));

  const [, setValidation] = usePopupMessage('error');

  const canOperate = useAuthStore((state) => state.user?.role === 'STAFF');

  /* ============ SUBMIT ============ */

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!canOperate || saving) {
      return;
    }

    const nextName = name.trim();

    const nextDescription = description.trim();

    const nextAddress = addressLine.trim();

    if (nextName.length < 2 || nextName.length > 180) {
      setValidation('Tên khách sạn phải có ít nhất 2 ký tự.');

      return;
    }

    if (!Number.isInteger(starRating) || starRating < 0 || starRating > 5) {
      setValidation('Hạng sao phải là số nguyên từ 0 đến 5.');

      return;
    }

    if (
      nextAddress !== hotel.addressLine &&
      (nextAddress.length < 5 || nextAddress.length > 255)
    ) {
      setValidation('Địa chỉ mới cần có từ 5 đến 255 ký tự.');

      return;
    }

    const changes: Partial<HotelEditValues> = {};
    if (latitude.trim() || longitude.trim() || hotel.latitude != null || hotel.longitude != null) {
      if (!latitude.trim() || !longitude.trim() || !Number.isFinite(Number(latitude)) ||
        !Number.isFinite(Number(longitude)) || Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180) {
        setValidation('Nhập đủ vĩ độ và kinh độ hợp lệ để hiển thị khách sạn trên bản đồ.'); return;
      }
      if (Number(latitude) !== hotel.latitude || Number(longitude) !== hotel.longitude) {
        changes.latitude = Number(latitude); changes.longitude = Number(longitude);
      }
    }

    if (nextName !== hotel.name) {
      changes.name = nextName;
    }

    if (nextDescription !== hotel.description) {
      changes.description = nextDescription;
    }

    if (starRating !== hotel.starRating) {
      changes.starRating = starRating;
    }

    if (nextAddress !== hotel.addressLine) {
      changes.addressLine = nextAddress;
    }

    if (Object.keys(changes).length === 0) {
      setValidation('Bạn chưa thay đổi thông tin nào.');

      return;
    }

    setValidation('');

    await onSubmit(changes);
  }

  /* ============ RENDER ============ */

  if (!canOperate) return null;

  return (
    <div
      className="admin-hotels-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving) {
          onCancel();
        }
      }}
    >
      <section
        className="admin-hotels-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-hotel-edit-title"
      >
        {/* HEADER */}

        <div className="admin-hotels-modal-heading">
          <div>
            <p>CHỈNH SỬA KHÁCH SẠN</p>

            <h2 id="admin-hotel-edit-title">{hotel.name}</h2>
          </div>

          <button
            type="button"
            className="admin-hotels-close"
            onClick={onCancel}
            disabled={saving}
            aria-label="Đóng biểu mẫu chỉnh sửa"
          >
            ×
          </button>
        </div>

        <p className="admin-hotels-modal-note">
          Cập nhật thông tin khách sạn. Dùng nút ở danh sách để thay đổi trạng
          thái hoạt động.
        </p>

        {/* FORM */}

        <form
          className="admin-hotels-edit-form"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          {/* NAME */}

          <label>
            Tên khách sạn
            <span>*</span>
            <input
              autoFocus
              type="text"
              maxLength={180}
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={saving}
              required
            />
          </label>

          {/* ADDRESS */}

          <label>
            Địa chỉ
            <input
              type="text"
              maxLength={255}
              value={addressLine}
              onChange={(event) => setAddressLine(event.target.value)}
              disabled={saving}
              placeholder="Địa chỉ khách sạn"
            />
          </label>

          <label>Vĩ độ bản đồ<input type="number" step="any" value={latitude} disabled={saving}
            placeholder="Ví dụ: 10.77" onChange={(event) => setLatitude(event.target.value)} /></label>
          <label>Kinh độ bản đồ<input type="number" step="any" value={longitude} disabled={saving}
            placeholder="Ví dụ: 106.70" onChange={(event) => setLongitude(event.target.value)} /></label>

          {/* STAR RATING */}

          <label>
            Hạng sao
            <select
              value={starRating}
              onChange={(event) => setStarRating(Number(event.target.value))}
              disabled={saving}
            >
              <option value={0}>Chưa xếp hạng</option>

              {[1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  {value} sao
                </option>
              ))}
            </select>
          </label>

          {/* DESCRIPTION */}

          <label>
            Mô tả
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              disabled={saving}
              rows={5}
              placeholder="Giới thiệu khách sạn"
            />
          </label>

          {/* ERROR */}

          

          {/* ACTIONS */}

          <div className="admin-hotels-form-actions">
            <button
              type="button"
              className="admin-hotels-btn admin-hotels-btn--ghost"
              onClick={onCancel}
              disabled={saving}
            >
              Hủy
            </button>

            <button
              type="submit"
              className="admin-hotels-btn admin-hotels-btn--primary"
              disabled={saving}
            >
              {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}