import VietnamDateField from './VietnamDateField';
import { vietnamTime } from './vietnam-date';
import SearchableHotelSelect from './SearchableHotelSelect';
import { useEffect, useState, type ReactNode } from 'react';
import { getAdminHotels, type AdminHotel } from '../admin/services/hotel-admin.service';
import { getAdminApiError } from '../admin/services/admin.service';
import { useAuthStore } from '../stores/auth.store';
import { notifyPopup } from './RealtimeToast';
import type { RangeQuery } from '../services/business.service';
import type { PageMeta } from '../services/experience.service';
import '../styles/business-suite.css';
export const businessToday = () =>
  new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
export const defaultBusinessRange = (): RangeQuery => ({
  from: new Date(Date.now() + 7 * 3600000 - 29 * 86400000).toISOString().slice(0, 10),
  to: businessToday(),
});
export const businessMoney = (value: string | number | null) =>
  value === null
    ? '—'
    : new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0,
      }).format(Number(value));
export const businessTime = vietnamTime;
export function useBusinessHotels(reload = 0) {
  const user = useAuthStore((s) => s.user);
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setHotels([]);
    setError(false);
    void (async () => {
      const rows = new Map<string, AdminHotel>();
      let page = 1;
      while (!controller.signal.aborted) {
        const result = await getAdminHotels({ page, limit: 50 }, controller.signal);
        if (controller.signal.aborted) return;
        for (const hotel of result.data) rows.set(hotel.id, hotel);
        if (page >= result.meta.totalPages) break;
        page++;
      }
      if (!controller.signal.aborted) setHotels(Array.from(rows.values()));
    })()
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setError(true);
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [user?.id, user?.role, reload]);
  return { hotels, loading, error };
}
export function BusinessHeading({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="biz-heading">
      <div>
        {eyebrow && <p className="biz-eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="biz-actions">{children}</div>
    </header>
  );
}
export function BusinessHotelSelect({
  value,
  onChange,
  disabled = false,
  all = true,
  required = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  all?: boolean;
  required?: boolean;
}) {
  const { hotels, loading } = useBusinessHotels();
  return (
    <label>
      Khách sạn
      <SearchableHotelSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled || loading}
        required={required}
      >
        <option value="">
          {loading
            ? 'Đang tải khách sạn…'
            : all
              ? 'Tất cả trong phạm vi'
              : 'Chọn khách sạn'}
        </option>
        {value && !hotels.some((hotel) => hotel.id === value) && (
          <option value={value}>Khách sạn đã chọn</option>
        )}
        {hotels.map((hotel) => (
          <option key={hotel.id} value={hotel.id}>
            {hotel.name}
          </option>
        ))}
      </SearchableHotelSelect>
    </label>
  );
}
export function BusinessRangeFields({
  value,
  onChange,
  disabled = false,
}: {
  value: RangeQuery;
  onChange: (value: RangeQuery) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <label>
        Từ ngày
        <VietnamDateField
          required
          value={value.from}
          max={value.to}
          disabled={disabled}
          onChange={(from) => onChange({ ...value, from })}
        />
      </label>
      <label>
        Đến ngày
        <VietnamDateField
          required
          value={value.to}
          min={value.from}
          disabled={disabled}
          onChange={(to) => onChange({ ...value, to })}
        />
      </label>
      <BusinessHotelSelect
        value={value.hotelId ?? ''}
        disabled={disabled}
        onChange={(id) => onChange({ ...value, hotelId: id || undefined })}
      />
    </>
  );
}
export function BusinessPager({
  meta,
  busy,
  onPage,
}: {
  meta: PageMeta | null;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  if (!meta) return null;
  return (
    <nav className="biz-pager" aria-label="Phân trang">
      <span>
        {meta.total.toLocaleString('vi-VN')} kết quả · Trang {meta.page}/
        {Math.max(1, meta.totalPages)}
      </span>
      <div>
        <button disabled={busy || meta.page <= 1} onClick={() => onPage(meta.page - 1)}>
          ← Trước
        </button>
        <button
          disabled={busy || meta.page >= meta.totalPages}
          onClick={() => onPage(meta.page + 1)}
        >
          Sau →
        </button>
      </div>
    </nav>
  );
}
export function BusinessMetric({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <article className="biz-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </article>
  );
}