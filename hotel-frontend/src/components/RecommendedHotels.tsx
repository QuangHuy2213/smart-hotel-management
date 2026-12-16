import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  getRecommendations,
  saveRecommendationPreference,
  type RecommendationsResponse,
} from '../services/business.service';
import { getProvinces, type Province } from '../services/location.service';
import { getAdminApiError } from '../admin/services/admin.service';
import { useAuthStore } from '../stores/auth.store';
import { businessMoney } from './BusinessShared';
import '../styles/customer-page-heading.css';
import '../styles/hotel-cards.css';
import { notifyPopup } from './RealtimeToast';
export default function RecommendedHotels({ compact = false }: { compact?: boolean }) {
  const user = useAuthStore((s) => s.user);
  const [data, setData] = useState<RecommendationsResponse | null>(null),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ provinceCode: '', minPrice: '', maxPrice: '' });
  const [query, setQuery] = useState<{
    provinceCode?: string;
    minPrice?: number;
    maxPrice?: number;
  }>({});
  const [provinces, setProvinces] = useState<Province[]>([]),
    [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    void getRecommendations({ ...query, limit: compact ? 3 : 9 }, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted && !compact)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [user?.id, user?.role, query, reload, compact]);
  useEffect(() => {
    if (compact) return;
    const controller = new AbortController();
    void getProvinces(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setProvinces(value);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [compact]);
  async function togglePreference() {
    if (busy || !data) return;
    setBusy(true);
    try {
      const result = await saveRecommendationPreference(!data.enabled);
      notifyPopup(result.message, { kind: 'success' });
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const min = draft.minPrice === '' ? undefined : Number(draft.minPrice),
      max = draft.maxPrice === '' ? undefined : Number(draft.maxPrice);
    if (min !== undefined && max !== undefined && max < min) {
      notifyPopup('Giá tối đa cần lớn hơn hoặc bằng giá tối thiểu', { kind: 'warning' });
      return;
    }
    setQuery({
      provinceCode: draft.provinceCode || undefined,
      minPrice: min,
      maxPrice: max,
    });
  }
  if (compact && !loading && !data?.data.length) return null;
  return (
    <section className={`biz-page voy-recommend-cards ${compact ? 'biz-recommend-home' : ''}`}>
      {!compact && (
        <nav className="voy-breadcrumb vn-page-breadcrumb" aria-label="Đường dẫn">
          <Link to="/">Trang chủ</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Gợi ý cho bạn</span>
        </nav>
      )}
      <header className={`biz-heading${compact ? '' : ' vn-page-heading'}`}>
        <div>
          <h1>{compact ? 'Gợi ý cho chuyến đi của bạn' : 'Khách sạn dành cho bạn'}</h1>
          <p>
            {data?.personalized
              ? 'Lựa chọn dựa trên địa điểm, tiện ích và ngân sách bạn đã quan tâm.'
              : 'Khám phá khách sạn đang nhận đặt phòng, được xếp hạng theo chất lượng và mức độ quan tâm.'}
          </p>
        </div>
        <div className="biz-actions">
          {compact ? (
            <Link to="/recommendations" className="biz-button">
              Khám phá thêm →
            </Link>
          ) : (
            <>
              {user?.role === 'CUSTOMER' && (
                <button onClick={() => void togglePreference()} disabled={busy || loading}>
                  {data?.enabled ? 'Tắt cá nhân hóa' : 'Bật cá nhân hóa'}
                </button>
              )}
              <button onClick={() => setReload((v) => v + 1)} disabled={loading}>
                ↻ Làm mới
              </button>
            </>
          )}
        </div>
      </header>
      <p className="voy-catalog-note">Ảnh, giá và phòng minh họa phục vụ đồ án; không nhận đặt phòng thật.</p>
      {!compact && (
        <form className="biz-filters" onSubmit={submit}>
          <label>
            Điểm đến
            <select
              value={draft.provinceCode}
              onChange={(e) => setDraft({ ...draft, provinceCode: e.target.value })}
            >
              <option value="">Tất cả điểm đến</option>
              {provinces.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ngân sách từ / đêm
            <input
              type="number"
              min="0"
              max="1000000000"
              placeholder="Không giới hạn"
              value={draft.minPrice}
              onChange={(e) => setDraft({ ...draft, minPrice: e.target.value })}
            />
          </label>
          <label>
            Đến / đêm
            <input
              type="number"
              min="0"
              max="1000000000"
              placeholder="Không giới hạn"
              value={draft.maxPrice}
              onChange={(e) => setDraft({ ...draft, maxPrice: e.target.value })}
            />
          </label>
          <button type="submit" className="biz-primary" disabled={loading}>
            Tìm lựa chọn phù hợp
          </button>
        </form>
      )}
      {loading ? (
        <div className="biz-recommend-grid" role="status" aria-label="Đang tìm gợi ý">
          {[1, 2, 3].map((n) => (
            <div key={n} className="biz-skeleton" style={{ height: 300 }} />
          ))}
        </div>
      ) : !data?.data.length ? (
        <div className="biz-empty">
          Chưa có lựa chọn phù hợp. Hãy thử khoảng giá hoặc điểm đến khác.
        </div>
      ) : (
        <div className="biz-recommend-grid">
          {data.data.map((hotel) => (
            <article className="biz-hotel-card" key={hotel.id}>
              <Link to={`/hotels/${hotel.slug}`} className="biz-hotel-image">
                {hotel.thumbnailUrl && (
                  <img src={hotel.thumbnailUrl} alt={hotel.name} loading="lazy" />
                )}
                {hotel.reviewCount > 0 && <span className="biz-badge">
                  ★ {Number(hotel.averageRating).toFixed(1)} · {hotel.reviewCount} đánh giá
                </span>}
              </Link>
              <div className="biz-hotel-body">
                <div className="voy-card-meta">
                  <span className="voy-rec-stars">{hotel.starRating > 0 ? '★'.repeat(Math.min(5, hotel.starRating)) : 'Khách sạn'}</span>
                </div>
                <h2>
                  <Link to={`/hotels/${hotel.slug}`}>{hotel.name}</Link>
                </h2>
                <p className="voy-rec-address">{hotel.addressLine || hotel.provinceName}</p>
                <div className="biz-reasons">
                  {hotel.reasons.map((reason) => (
                    <span key={reason}>✓ {reason}</span>
                  ))}
                </div>
                <div className="biz-hotel-footer">
                  <div>
                    <small>Giá cơ bản từ</small>
                    <strong>{businessMoney(hotel.startingPrice)}</strong>
                    <small>/ phòng / đêm</small>
                  </div>
                  <Link className="biz-button biz-primary" to={`/hotels/${hotel.slug}`}>
                    Xem phòng →
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {!compact && data && (
        <p className="biz-note">
          {data.note} · {data.personalized
            ? `Đã ghi nhận ${data.signalCount} tín hiệu sở thích từ lịch sử hiện có.`
            : data.enabled
              ? 'Chưa đủ lịch sử, đang gợi ý theo mức độ phổ biến.'
              : 'Đang hiển thị gợi ý phổ biến (cá nhân hóa đã tắt hoặc chưa đăng nhập).'}
          {' '}Phương pháp: {data.method}. Xét tối đa 300 khách sạn phù hợp bộ lọc.
        </p>
      )}
    </section>
  );
}