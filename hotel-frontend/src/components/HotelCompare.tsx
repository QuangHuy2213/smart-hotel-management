import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { confirmPopup, notifyPopup } from './RealtimeToast';
import '../styles/guest-experience.css';

export interface CompareSelection {
  id: string;
  slug: string;
  name: string;
  imageUrl: string | null;
}
const KEY = 'smart-hotel:compare:v1';
const listeners = new Set<() => void>();
function read(): CompareSelection[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (item): item is CompareSelection =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          /^[a-f0-9-]{36}$/i.test(item.id) &&
          typeof item.name === 'string' &&
          typeof item.slug === 'string' &&
          (item.imageUrl === null || typeof item.imageUrl === 'string'),
      )
      .slice(0, 4);
  } catch {
    return [];
  }
}
let snapshot = read();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function write(value: CompareSelection[]) {
  snapshot = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    /* Current tab still works when storage is full. */
  }
  listeners.forEach((listener) => listener());
}
window.addEventListener('storage', (event) => {
  if (event.key === KEY || event.key === null) {
    snapshot = read();
    listeners.forEach((listener) => listener());
  }
});
export function useCompareHotels() {
  return useSyncExternalStore(subscribe, () => snapshot);
}
export function removeCompareHotel(id: string) {
  write(snapshot.filter((hotel) => hotel.id !== id));
}
export function CompareHotelButton({
  hotel,
}: {
  hotel: {
    id: string;
    slug: string;
    name: string;
    thumbnail?: { url: string } | null;
    images?: { url: string }[];
  };
}) {
  const selected = useCompareHotels();
  const active = selected.some((item) => item.id === hotel.id);
  return (
    <button
      type="button"
      className={`gx-compare-button ${active ? 'gx-compare-button--active' : ''}`}
      aria-pressed={active}
      onClick={() => {
        if (active) {
          removeCompareHotel(hotel.id);
          return;
        }
        if (snapshot.length >= 4) {
          notifyPopup('So sánh tối đa 4 khách sạn. Bỏ một khách sạn để chọn thêm.', {
            kind: 'warning',
          });
          return;
        }
        write([
          ...snapshot,
          {
            id: hotel.id,
            slug: hotel.slug,
            name: hotel.name,
            imageUrl: hotel.thumbnail?.url ?? hotel.images?.[0]?.url ?? null,
          },
        ]);
      }}
    >
      {active ? '✓ Đã chọn so sánh' : '⇄ So sánh'}
    </button>
  );
}
export function HotelCompareBar() {
  const hotels = useCompareHotels();
  const location = useLocation();
  const barRef = useRef<HTMLElement>(null);
  const visible = hotels.length > 0 && location.pathname !== '/compare';
  useEffect(() => {
    if (!visible || !barRef.current) return;
    const bar = barRef.current;
    const measure = () => {
      document.documentElement.style.setProperty('--voy-compare-height', `${Math.ceil(bar.getBoundingClientRect().height)}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      document.documentElement.style.removeProperty('--voy-compare-height');
    };
  }, [visible]);
  if (!visible) return null;
  return (
    <aside ref={barRef} className="gx-compare-bar" aria-label="Khách sạn đã chọn so sánh">
      <div className="gx-compare-bar-title">
        <strong>So sánh khách sạn</strong>
        <span>{hotels.length}/4 đã chọn</span>
      </div>
      <div className="gx-compare-picks">
        {hotels.map((hotel) => (
          <div key={hotel.id}>
            {hotel.imageUrl && <img src={hotel.imageUrl} alt="" />}
            <span>{hotel.name}</span>
            <button
              type="button"
              aria-label={`Bỏ ${hotel.name}`}
              onClick={() => removeCompareHotel(hotel.id)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <div className="gx-actions">
        <Link
          className="gx-link-button gx-primary"
          to={`/compare?ids=${hotels.map((h) => h.id).join(',')}`}
        >
          So sánh ngay →
        </Link>
        <button
          type="button"
          onClick={async () => {
            if (await confirmPopup('Bỏ tất cả khách sạn đã chọn so sánh?')) write([]);
          }}
        >
          Bỏ chọn
        </button>
      </div>
    </aside>
  );
}