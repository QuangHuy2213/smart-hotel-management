
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import { removeCompareHotel, useCompareHotels } from '../components/HotelCompare';
import { notifyPopup } from '../components/RealtimeToast';
import { searchAvailability } from '../services/availability.service';
import {
  experienceMoney as money,
  getCancellationPolicy,
  type CancellationPolicy,
} from '../services/experience.service';
import { getHotelDetail } from '../services/hotel.service';
import type { HotelDetail } from '../types/hotel.types';
import '../styles/guest-experience.css';
import '../styles/customer-page-heading.css';

interface CompareEntry {
  hotel: HotelDetail;
  policy: CancellationPolicy | null;
}
interface CompareQuote {
  amount: string | null;
  rooms: number;
  message: string;
}
export default function HotelComparePage() {
  const selected = useCompareHotels();
  const location = useLocation();
  const navigate = useNavigate();
  const raw = new URLSearchParams(location.search).get('ids');
  const idsKey = [
    ...new Set(
      (raw === null ? selected.map((h) => h.id) : raw.split(',')).filter((id) =>
        /^[a-f0-9-]{36}$/i.test(id),
      ),
    ),
  ]
    .slice(0, 4)
    .join(',');
  const [entries, setEntries] = useState<CompareEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [different, setDifferent] = useState(false);
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [adults, setAdults] = useState('2');
  const [children, setChildren] = useState('0');
  const [quotes, setQuotes] = useState<Record<string, CompareQuote>>({});
  const [quoteDates, setQuoteDates] = useState('');
  const [quoting, setQuoting] = useState(false);
  const quoteVersion = useRef(0);
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setEntries([]);
    setQuotes({});
    setQuoteDates('');
    setQuoting(false);
    quoteVersion.current++;
    const ids = idsKey ? idsKey.split(',') : [];
    void Promise.allSettled(
      ids.map(async (id) => {
        const hotel = await getHotelDetail(id, controller.signal);
        const policy = await getCancellationPolicy(id, controller.signal).catch(
          () => null,
        );
        return { hotel, policy: policy?.policy ?? null };
      }),
    ).then((results) => {
      if (controller.signal.aborted) return;
      const values: CompareEntry[] = [];
      for (const result of results)
        if (result.status === 'fulfilled') values.push(result.value);
      setEntries(values);
      setLoading(false);
      if (values.length < ids.length)
        notifyPopup(
          'Một số khách sạn không còn công khai hoặc chưa tải được. Bảng hiển thị các khách sạn tải thành công.',
          { kind: 'warning' },
        );
    });
    return () => {
      controller.abort();
      quoteVersion.current++;
    };
  }, [idsKey]);
  async function priceByDate(event: FormEvent) {
    event.preventDefault();
    const adultCount = Number(adults),
      childCount = Number(children);
    const first = new Date(`${checkIn}T00:00:00Z`),
      last = new Date(`${checkOut}T00:00:00Z`);
    if (
      checkIn < today ||
      !Number.isFinite(first.getTime()) ||
      !Number.isFinite(last.getTime()) ||
      first.toISOString().slice(0, 10) !== checkIn ||
      last.toISOString().slice(0, 10) !== checkOut ||
      last <= first ||
      (last.getTime() - first.getTime()) / 86400000 > 30 ||
      !Number.isInteger(adultCount) ||
      adultCount < 1 ||
      !Number.isInteger(childCount) ||
      childCount < 0
    ) {
      notifyPopup('Chọn ngày lưu trú hợp lệ, tối đa 30 đêm và số khách phù hợp.', {
        kind: 'warning',
      });
      return;
    }
    const version = ++quoteVersion.current;
    setQuoting(true);
    setQuotes({});
    const values = await Promise.all(
      entries.map(async ({ hotel }) => {
        try {
          const result = await searchAvailability({
            hotelId: hotel.id,
            checkIn,
            checkOut,
            adults: adultCount,
            children: childCount,
            roomCount: 1,
          });
          const cheapest = [...result.data].sort(
            (a, b) => Number(a.estimatedSubtotal) - Number(b.estimatedSubtotal),
          )[0];
          return [
            hotel.id,
            {
              amount: cheapest?.estimatedSubtotal ?? null,
              rooms: result.data.reduce((sum, room) => sum + room.availableRoomCount, 0),
              message: cheapest
                ? `${result.criteria.nights} đêm · 1 phòng · chưa áp dụng mã ưu đãi`
                : 'Không còn phòng phù hợp với lịch và số khách',
            },
          ] as const;
        } catch (error: unknown) {
          return [
            hotel.id,
            { amount: null, rooms: 0, message: getAdminApiError(error) },
          ] as const;
        }
      }),
    );
    if (version !== quoteVersion.current) return;
    setQuotes(Object.fromEntries(values));
    setQuoteDates(`${checkIn} → ${checkOut}`);
    setQuoting(false);
  }
  function remove(id: string) {
    removeCompareHotel(id);
    const next = idsKey.split(',').filter((item) => item !== id);
    navigate(`/compare?ids=${next.join(',')}`, { replace: true });
  }
  const minPrice = (hotel: HotelDetail) =>
    hotel.roomTypes.length
      ? money(Math.min(...hotel.roomTypes.map((r) => Number(r.basePrice))))
      : 'Chưa có giá';
  const policyText = (policy: CancellationPolicy | null) =>
    policy?.enabled
      ? `Hoàn 100% trước ${policy.freeBeforeHours} giờ; ${policy.partialRefundPercent}% trước ${policy.partialBeforeHours} giờ; sau đó không hoàn theo chính sách.`
      : policy?.description || 'Trao đổi điều kiện với khách sạn';
  const rows: { label: string; values: string[] }[] = [
    {
      label: quoteDates ? `Giá theo ngày · ${quoteDates}` : 'Giá cơ bản tham khảo / đêm',
      values: entries.map(({ hotel }) =>
        quoteDates
          ? quotes[hotel.id]?.amount
            ? money(quotes[hotel.id]!.amount!)
            : (quotes[hotel.id]?.message ?? 'Chưa có kết quả')
          : minPrice(hotel),
      ),
    },
    {
      label: 'Xếp hạng khách sạn',
      values: entries.map(({ hotel }) => `${hotel.starRating} sao`),
    },
    {
      label: 'Đánh giá của khách',
      values: entries.map(
        ({ hotel }) =>
          `${Number(hotel.averageRating).toFixed(1)} / 5 · ${hotel.reviewCount} đánh giá`,
      ),
    },
    {
      label: 'Khu vực',
      values: entries.map(({ hotel }) =>
        [hotel.district?.name, hotel.province.name].filter(Boolean).join(', '),
      ),
    },
    { label: 'Địa chỉ', values: entries.map(({ hotel }) => hotel.addressLine) },
    {
      label: 'Tiện ích',
      values: entries.map(
        ({ hotel }) =>
          hotel.amenities
            .map((a) => a.name)
            .sort()
            .join(' · ') || 'Đang cập nhật',
      ),
    },
    {
      label: 'Hạng phòng',
      values: entries.map(
        ({ hotel }) =>
          hotel.roomTypes.map((type) => type.name).join(' · ') || 'Đang cập nhật',
      ),
    },
    {
      label: 'Giờ nhận / trả phòng',
      values: entries.map(
        ({ hotel }) =>
          `${new Date(hotel.checkInTime).toISOString().slice(11, 16)} / ${new Date(hotel.checkOutTime).toISOString().slice(11, 16)}`,
      ),
    },
    {
      label: 'Điều kiện hủy hiện tại',
      values: entries.map(({ policy }) => policyText(policy)),
    },
  ];
  return (
    <main className="gx-page gx-page--customer gx-compare-page voy-customer-page voy-compare-page">
      <nav className="voy-breadcrumb vn-page-breadcrumb" aria-label="Đường dẫn">
        <Link to="/">Trang chủ</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">So sánh khách sạn</span>
      </nav>
      <header className="gx-heading vn-page-heading">
        <div>
          <h1>So sánh khách sạn</h1>
          <p>
            Đặt cạnh nhau tối đa 4 khách sạn theo giá, vị trí, tiện ích và điều kiện lưu
            trú.
          </p>
        </div>
        <Link className="gx-link-button" to="/">
          ＋ Chọn thêm khách sạn
        </Link>
      </header>
      <div className="voy-guide-strip voy-guide-strip--compact" role="note">
        <span className="voy-guide-icon" aria-hidden="true">⇄</span>
        <div><strong>So sánh để quyết định dễ hơn</strong>
          <p>Đặt cùng ngày lưu trú, số khách và đối chiếu điều kiện trước khi chọn phòng.</p>
        </div>
        <span className="voy-guide-count">{entries.length}/4 khách sạn</span>
      </div>
      {loading ? (
        <p className="gx-empty" role="status">
          Đang lấy thông tin mới nhất...
        </p>
      ) : entries.length < 2 ? (
        <div className="gx-empty">
          <span className="gx-empty-symbol">⇄</span>
          <h2>Chọn ít nhất 2 khách sạn để so sánh</h2>
          <p>Nhấn nút “So sánh” trên thẻ khách sạn hoặc trang chi tiết.</p>
          <Link to="/" className="gx-link-button gx-primary">
            Khám phá khách sạn
          </Link>
        </div>
      ) : (
        <>
          <form
            className="gx-card gx-compare-search"
            onSubmit={(e) => void priceByDate(e)}
          >
            <div>
              <h2>So sánh giá theo chuyến đi</h2>
              <p className="gx-note">
                Giá được tìm cho 1 phòng với cùng lịch và số khách.
              </p>
            </div>
            <label>
              Nhận phòng
              <input
                type="date"
                required
                min={today}
                value={checkIn}
                disabled={quoting}
                onChange={(e) => setCheckIn(e.target.value)}
              />
            </label>
            <label>
              Trả phòng
              <input
                type="date"
                required
                min={checkIn || today}
                value={checkOut}
                disabled={quoting}
                onChange={(e) => setCheckOut(e.target.value)}
              />
            </label>
            <label>
              Người lớn
              <input
                type="number"
                required
                min="1"
                max="20"
                step="1"
                value={adults}
                disabled={quoting}
                onChange={(e) => setAdults(e.target.value)}
              />
            </label>
            <label>
              Trẻ em
              <input
                type="number"
                required
                min="0"
                max="20"
                step="1"
                value={children}
                disabled={quoting}
                onChange={(e) => setChildren(e.target.value)}
              />
            </label>
            <button className="gx-primary" disabled={quoting}>
              {quoting ? 'Đang tìm giá...' : 'Tìm giá cùng lịch'}
            </button>
          </form>
          <div className="gx-section-heading">
            <label className="gx-check">
              <input
                type="checkbox"
                checked={different}
                onChange={(e) => setDifferent(e.target.checked)}
              />
              <span>Chỉ hiện thông tin khác nhau</span>
            </label>
            <small className="gx-note">
              {entries.length} khách sạn · giá và phòng có thể thay đổi trước khi giữ chỗ
            </small>
          </div>
          <div className="gx-compare-scroll">
            <table className="gx-compare-table">
              <thead>
                <tr>
                  <th scope="col">Thông tin lưu trú</th>
                  {entries.map(({ hotel }) => (
                    <th scope="col" key={hotel.id}>
                      <div className="gx-compare-hotel">
                        <button
                          type="button"
                          className="gx-compare-remove"
                          aria-label={`Bỏ ${hotel.name}`}
                          onClick={() => remove(hotel.id)}
                        >
                          ×
                        </button>
                        {hotel.images[0] ? (
                          <img src={hotel.images[0].url} alt={hotel.name} />
                        ) : (
                          <div className="gx-product-placeholder">SH</div>
                        )}
                        <Link to={`/hotels/${encodeURIComponent(hotel.slug)}`}>
                          {hotel.name}
                        </Link>
                        <span>{hotel.province.name}</span>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows
                  .filter((row) => !different || new Set(row.values).size > 1)
                  .map((row) => (
                    <tr key={row.label}>
                      <th scope="row">{row.label}</th>
                      {row.values.map((value, index) => (
                        <td key={entries[index]!.hotel.id}>{value}</td>
                      ))}
                    </tr>
                  ))}
                <tr>
                  <th scope="row">Vị trí & đặt phòng</th>
                  {entries.map(({ hotel }) => (
                    <td key={hotel.id}>
                      <div className="gx-compare-cell-actions">
                        {hotel.latitude && hotel.longitude && (
                          <a
                            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${hotel.latitude},${hotel.longitude}`)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Xem bản đồ ↗
                          </a>
                        )}
                        <Link
                          className="gx-link-button gx-primary"
                          to={`/hotels/${encodeURIComponent(hotel.slug)}#availability-search`}
                        >
                          Xem phòng phù hợp →
                        </Link>
                      </div>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="gx-note">
            Giá cơ bản là mức tham khảo. Kết quả theo ngày lấy từ lịch giá hiện tại, chưa
            giữ phòng và chưa áp dụng mã giảm giá. Chính sách được chốt lại khi tạo lượt
            giữ phòng.
          </p>
        </>
      )}
    </main>
  );
}
