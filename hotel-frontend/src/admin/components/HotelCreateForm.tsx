import { usePopupFeedback, usePopupMessage } from '../../components/RealtimeToast';
import { type FormEvent, useEffect, useState } from 'react';
import { useAuthStore } from '../../stores/auth.store';
import {
  getDistricts,
  getProvinces,
  type District,
  type Province,
} from '../../services/location.service';
import { getAdminApiError } from '../services/admin.service';
import {
  getMyApprovedPartners,
  type ApprovedPartner,
  type CreateHotelInput,
} from '../services/hotel-admin.service';

interface Props {
  saving: boolean;
  error: string;
  onCancel: () => void;
  onSubmit: (values: CreateHotelInput) => Promise<void>;
}

export default function HotelCreateForm({
  saving,
  error,
  onCancel,
  onSubmit,
}: Props) {
  usePopupFeedback(error);
  const canOperate = useAuthStore((state) => state.user?.role === 'STAFF');
  const [partners, setPartners] = useState<ApprovedPartner[]>([]);
  const [provinces, setProvinces] = useState<Province[]>([]);
  const [districts, setDistricts] = useState<District[]>([]);
  const [partnerId, setPartnerId] = useState('');
  const [provinceCode, setProvinceCode] = useState('');
  const [districtCode, setDistrictCode] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [addressLine, setAddressLine] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [starRating, setStarRating] = useState(0);
  const [checkInTime, setCheckInTime] = useState('14:00');
  const [checkOutTime, setCheckOutTime] = useState('12:00');
  const [loading, setLoading] = useState(true);
  const [districtLoading, setDistrictLoading] = useState(false);
  const [loadError, setLoadError] = usePopupMessage('error');
  const [, setDistrictError] = usePopupMessage('error');
  const [, setValidation] = usePopupMessage('error');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      getMyApprovedPartners(controller.signal),
      getProvinces(controller.signal),
    ])
      .then(([nextPartners, nextProvinces]) => {
        if (controller.signal.aborted) return;
        setPartners(nextPartners);
        setProvinces(nextProvinces);
        setPartnerId((current) =>
          nextPartners.some((item) => item.id === current)
            ? current
            : nextPartners.length === 1
              ? nextPartners[0].id
              : '',
        );
        setLoadError('');
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(getAdminApiError(caught));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!provinceCode) return;
    const controller = new AbortController();
    void getDistricts(provinceCode, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) {
          setDistricts(items);
          setDistrictError('');
        }
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setDistrictError(getAdminApiError(caught));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDistrictLoading(false);
      });
    return () => controller.abort();
  }, [provinceCode, reload]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canOperate || saving || loading || districtLoading) return;

    if (!partners.some((item) => item.id === partnerId)) {
      setValidation('Chọn đối tác đã được duyệt của bạn.');
      return;
    }
    if (
      !provinces.some((item) => item.code === provinceCode) ||
      !districts.some((item) => item.code === districtCode)
    ) {
      setValidation('Vui lòng chọn tỉnh/thành phố và quận/huyện.');
      return;
    }
    if (name.trim().length < 2 || name.trim().length > 180) {
      setValidation('Tên khách sạn phải có từ 2 đến 180 ký tự.');
      return;
    }
    if (addressLine.trim().length < 5) {
      setValidation('Địa chỉ phải có ít nhất 5 ký tự.');
      return;
    }
    if (
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(checkInTime) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(checkOutTime)
    ) {
      setValidation('Giờ nhận/trả phòng phải có định dạng HH:mm.');
      return;
    }
    if ((latitude.trim() || longitude.trim()) && (!latitude.trim() || !longitude.trim() ||
      !Number.isFinite(Number(latitude)) || !Number.isFinite(Number(longitude)) ||
      Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180)) {
      setValidation('Nhập đủ vĩ độ và kinh độ hợp lệ. Có thể bổ sung vị trí sau khi tạo khách sạn.'); return;
    }
    setValidation('');
    await onSubmit({
      partnerId,
      provinceCode,
      districtCode,
      name: name.trim(),
      description: description.trim(),
      addressLine: addressLine.trim(),
      ...(latitude.trim() && longitude.trim() && {
        latitude: Number(latitude), longitude: Number(longitude),
      }),
      starRating,
      checkInTime,
      checkOutTime,
      status: 'DRAFT',
    });
  }

  if (!canOperate) return null;
  const disabled = saving || loading;

  return (
    <div className="admin-hotels-modal-backdrop">
      <section
        className="admin-hotels-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="hotel-create-title"
      >
        <div className="admin-hotels-modal-heading">
          <h2 id="hotel-create-title">Thêm khách sạn</h2>
          <button type="button" disabled={saving} onClick={onCancel}>
            Đóng
          </button>
        </div>

        <p>Khách sạn mới được lưu bản nháp; bạn có thể kích hoạt sau.</p>
        {loading && <p role="status">Đang tải đối tác và địa phương...</p>}
        {loadError && <button type="button" disabled={loading}
          onClick={() => setReload((value) => value + 1)}>Tải lại dữ liệu</button>}
        
        {!loading && !loadError && partners.length === 0 && (
          <p>Bạn chưa có đối tác được duyệt để tạo khách sạn.</p>
        )}

        <form
          className="admin-hotels-edit-form"
          onSubmit={(event) => void submit(event)}
        >
          <label>
            Đối tác
            <select
              value={partnerId}
              disabled={disabled}
              required
              onChange={(event) => setPartnerId(event.target.value)}
            >
              <option value="">Chọn đối tác đã được duyệt</option>
              {partners.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Tên khách sạn
            <input
              value={name}
              required
              maxLength={180}
              disabled={disabled}
              onChange={(event) => setName(event.target.value)}
            />
          </label>

          <label>
            Tỉnh/thành phố
            <select
              value={provinceCode}
              required
              disabled={disabled}
              onChange={(event) => {
                setDistrictCode('');
                setDistricts([]);
                setDistrictLoading(Boolean(event.target.value));
                setDistrictError('');
                setProvinceCode(event.target.value);
              }}
            >
              <option value="">Chọn tỉnh/thành phố</option>
              {provinces.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Quận/huyện
            <select
              value={districtCode}
              required
              disabled={disabled || districtLoading || !provinceCode}
              onChange={(event) => setDistrictCode(event.target.value)}
            >
              <option value="">
                {districtLoading ? 'Đang tải...' : 'Chọn quận/huyện'}
              </option>
              {districts.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>

          <label>
            Địa chỉ
            <input
              value={addressLine}
              required
              minLength={5}
              maxLength={255}
              disabled={disabled}
              onChange={(event) => setAddressLine(event.target.value)}
            />
          </label>

          <label>Vĩ độ bản đồ<input type="number" step="any" value={latitude} disabled={disabled}
            placeholder="Không bắt buộc" onChange={(event) => setLatitude(event.target.value)} /></label>
          <label>Kinh độ bản đồ<input type="number" step="any" value={longitude} disabled={disabled}
            placeholder="Không bắt buộc" onChange={(event) => setLongitude(event.target.value)} /></label>

          <label>
            Hạng sao
            <select
              value={starRating}
              disabled={disabled}
              onChange={(event) => setStarRating(Number(event.target.value))}
            >
              {[0, 1, 2, 3, 4, 5].map((value) => (
                <option key={value} value={value}>
                  {value === 0 ? 'Chưa xếp hạng' : `${value} sao`}
                </option>
              ))}
            </select>
          </label>

          <label>
            Giờ nhận phòng
            <input
              type="time"
              required
              value={checkInTime}
              disabled={disabled}
              onChange={(event) => setCheckInTime(event.target.value)}
            />
          </label>
          <label>
            Giờ trả phòng
            <input
              type="time"
              required
              value={checkOutTime}
              disabled={disabled}
              onChange={(event) => setCheckOutTime(event.target.value)}
            />
          </label>

          <label>
            Mô tả
            <textarea
              value={description}
              rows={4}
              disabled={disabled}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>

          
          <div className="admin-hotels-form-actions">
            <button type="button" disabled={saving} onClick={onCancel}>
              Hủy
            </button>
            <button
              type="submit"
              className="admin-hotels-btn admin-hotels-btn--primary"
              disabled={disabled || districtLoading || partners.length === 0}
            >
              {saving ? 'Đang tạo...' : 'Tạo khách sạn'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}