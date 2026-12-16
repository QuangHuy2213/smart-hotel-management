import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import GoogleMapPanel, { GoogleAttribution } from "../components/GoogleMapPanel";
import FavoriteButton from "../components/FavoriteButton";
import { notifyPopup, PopupDialog } from "../components/RealtimeToast";
import { getAdminApiError } from "../admin/services/admin.service";
import {
  discoverHotels,
  discoveryMoney,
  getDiscoveryOptions,
  meters,
  searchPlaces,
  type DiscoveryHotel,
  type DiscoveryQuery,
  type DiscoveryResult,
  type MapPoint,
  type NearbyPlace,
} from "../services/discovery.service";
import { trackHotelSearch } from "../services/recommendation-tracking.service";
import "../components/HotelDiscovery.css";
import "../styles/customer-page-heading.css";
import "../styles/hotel-cards.css";

const day = (offset = 0) =>
  new Date(Date.now() + 7 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
type Origin = { lat: number; lng: number; name: string; google: boolean };
interface Filters {
  checkIn: string;
  checkOut: string;
  adults: string;
  children: string;
  roomCount: string;
  search: string;
  province: string;
  stars: string;
  rating: string;
  min: string;
  max: string;
  amenities: string[];
  nearCenter: boolean;
}

export default function ExplorePage() {
  const [params] = useSearchParams();
  const [viewMode, setViewMode] = useState<'LIST' | 'MAP' | 'GRID'>('LIST');
  function countParam(name: string, fallback: number, min: number, max: number) {
    const value = params.get(name);
    const parsed = value === null || value.trim() === "" ? NaN : Number(value);
    return Number.isInteger(parsed) && parsed >= min && parsed <= max ? String(parsed) : String(fallback);
  }
  const initial: Filters = {
    checkIn: /^\d{4}-\d{2}-\d{2}$/.test(params.get("checkIn") ?? "")
      ? params.get("checkIn")!
      : day(),
    checkOut: /^\d{4}-\d{2}-\d{2}$/.test(params.get("checkOut") ?? "")
      ? params.get("checkOut")!
      : day(1),
    adults: countParam("adults", 2, 1, 20),
    children: countParam("children", 0, 0, 20),
    roomCount: countParam("roomCount", 1, 1, 10),
    search: params.get("search") ?? "",
    province: params.get("provinceCode") ?? "",
    stars: /^[1-5]$/.test(params.get("starRating") ?? "") ? params.get("starRating")! : "",
    rating: "",
    min: "",
    max: "",
    amenities: [],
    nearCenter: false,
  };
  const [draft, setDraft] = useState(initial);
  const [query, setQuery] = useState<DiscoveryQuery>({
    checkIn: initial.checkIn,
    checkOut: initial.checkOut,
    adults: Number(initial.adults),
    children: Number(initial.children),
    roomCount: Number(initial.roomCount),
    search: initial.search || undefined,
    provinceCode: initial.province || undefined,
    starRating: initial.stars ? Number(initial.stars) : undefined,
    sort: "RECOMMENDED",
    page: 1,
    limit: 12,
  });
  const [origin, setOrigin] = useState<Origin | null>(null);
  const [radius, setRadius] = useState("3");
  const [placeText, setPlaceText] = useState("");
  const [places, setPlaces] = useState<NearbyPlace[]>([]);
  const [finding, setFinding] = useState(false);
  const [options, setOptions] = useState<Awaited<
    ReturnType<typeof getDiscoveryOptions>
  > | null>(null);
  const [result, setResult] = useState<{ key: string; value: DiscoveryResult } | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [compared, setCompared] = useState<DiscoveryHotel[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const placeRequest = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const key = JSON.stringify(query);
  const report = result?.key === key ? result.value : null;
  const rows = report?.data ?? [];

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    void getDiscoveryOptions(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setOptions(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: "error" });
      });
    return () => {
      alive.current = false;
      controller.abort();
      placeRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    void discoverHotels(query, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        const last = Math.max(1, value.meta.totalPages);
        if (query.page > last) {
          setQuery({ ...query, page: last });
          return;
        }
        setResult({ key, value });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setFailed(true);
          setResult(null);
          notifyPopup(getAdminApiError(error), { kind: "error" });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, key, reload]);

  const points = useMemo<MapPoint[]>(
    () => [
      ...(report?.data ?? [])
        .filter((row) => row.lat !== null && row.lng !== null)
        .map((row) => ({
          id: row.id,
          lat: row.lat!,
          lng: row.lng!,
          label: discoveryMoney(row.offer.unitPrice),
          title: row.name,
          kind: "hotel" as const,
        })),
      ...(origin
        ? [
            {
              id: "origin",
              lat: origin.lat,
              lng: origin.lng,
              label: "⌖",
              title: origin.name,
              kind: "center" as const,
            },
          ]
        : []),
    ],
    [report, origin],
  );

  function apply(point = origin) {
    const start = new Date(draft.checkIn + "T00:00:00Z");
    const end = new Date(draft.checkOut + "T00:00:00Z");
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start.toISOString().slice(0, 10) !== draft.checkIn ||
      end.toISOString().slice(0, 10) !== draft.checkOut ||
      draft.checkIn < day() ||
      end <= start ||
      end.getTime() - start.getTime() > 30 * 86400000
    ) {
      notifyPopup("Chọn ngày từ hôm nay, ngày trả sau ngày nhận và tối đa 30 đêm.", {
        kind: "warning",
      });
      return;
    }
    const adults = Number(draft.adults),
      children = Number(draft.children),
      roomCount = Number(draft.roomCount);
    if (
      !Number.isInteger(adults) ||
      adults < 1 ||
      adults > 20 ||
      !Number.isInteger(children) ||
      children < 0 ||
      children > 20 ||
      !Number.isInteger(roomCount) ||
      roomCount < 1 ||
      roomCount > 10
    ) {
      notifyPopup("Nhập số khách mỗi phòng hợp lệ và từ 1 đến 10 phòng cùng hạng.", {
        kind: "warning",
      });
      return;
    }
    if (
      (draft.min && (!Number.isFinite(Number(draft.min)) || Number(draft.min) < 0)) ||
      (draft.max && (!Number.isFinite(Number(draft.max)) || Number(draft.max) < 0)) ||
      (draft.min && draft.max && Number(draft.min) > Number(draft.max))
    ) {
      notifyPopup("Khoảng giá không hợp lệ.", { kind: "warning" });
      return;
    }
    // Chỉ ghi sau khi bộ lọc hợp lệ, không ghi mỗi lần người dùng gõ.
    void trackHotelSearch({
      provinceCode: draft.province || undefined,
      minPrice: draft.min ? Number(draft.min) : undefined,
      maxPrice: draft.max ? Number(draft.max) : undefined,
    });
    setCompared([]);
    setOrigin(point);
    setQuery({
      checkIn: draft.checkIn,
      checkOut: draft.checkOut,
      adults,
      children,
      roomCount,
      search: draft.search.trim() || undefined,
      provinceCode: draft.province || undefined,
      starRating: draft.stars ? Number(draft.stars) : undefined,
      minRating: draft.rating ? Number(draft.rating) : undefined,
      minPrice: draft.min ? Number(draft.min) : undefined,
      maxPrice: draft.max ? Number(draft.max) : undefined,
      amenities: draft.amenities.join(",") || undefined,
      maxCenterKm: draft.nearCenter ? 2 : undefined,
      ...(point && { lat: point.lat, lng: point.lng, radiusKm: Number(radius) }),
      sort: query.sort === "DISTANCE" && !point ? "RECOMMENDED" : query.sort,
      page: 1,
      limit: 12,
    });
  }

  async function findPlace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (placeText.trim().length < 2) {
      notifyPopup("Nhập tên địa danh hoặc địa chỉ có ít nhất 2 ký tự.", {
        kind: "warning",
      });
      return;
    }
    placeRequest.current?.abort();
    const controller = new AbortController();
    placeRequest.current = controller;
    setFinding(true);
    setPlaces([]);
    try {
      const response = await searchPlaces(placeText.trim(), controller.signal);
      if (!controller.signal.aborted) {
        setPlaces(response.data);
        if (!response.data.length)
          notifyPopup("Chưa tìm được địa điểm. Hãy nhập thêm tỉnh/thành.", {
            kind: "info",
          });
      }
    } catch (error) {
      if (!controller.signal.aborted)
        notifyPopup(getAdminApiError(error), { kind: "error" });
    } finally {
      if (!controller.signal.aborted) setFinding(false);
    }
  }

  function locate() {
    if (!navigator.geolocation) {
      notifyPopup("Trình duyệt chưa hỗ trợ định vị. Bạn có thể tìm theo địa danh.", {
        kind: "info",
      });
      return;
    }
    setFinding(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!alive.current) return;
        setFinding(false);
        setPlaces([]);
        apply({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          name: "Vị trí của bạn",
          google: false,
        });
      },
      () => {
        if (!alive.current) return;
        setFinding(false);
        notifyPopup(
          "Chưa lấy được vị trí. Bạn có thể cho phép định vị hoặc nhập địa danh.",
          { kind: "info" },
        );
      },
      { timeout: 10000, maximumAge: 60000 },
    );
  }

  function detailUrl(row: DiscoveryHotel) {
    const search = new URLSearchParams({
      checkIn: query.checkIn,
      checkOut: query.checkOut,
      adults: String(query.adults),
      children: String(query.children),
      roomCount: String(query.roomCount),
    });
    return `/hotels/${encodeURIComponent(row.slug)}?${search}#availability-search`;
  }

  function compare(row: DiscoveryHotel) {
    if (compared.some((item) => item.id === row.id)) {
      setCompared(compared.filter((item) => item.id !== row.id));
      return;
    }
    if (compared.length === 3) {
      notifyPopup("Bạn có thể so sánh tối đa 3 khách sạn.", { kind: "info" });
      return;
    }
    setCompared([...compared, row]);
  }

  return (
    <main className={`hd-explore voy-explore-cards hd-explore--${viewMode.toLowerCase()}`}>
      <nav className="voy-breadcrumb vn-page-breadcrumb" aria-label="Đường dẫn">
        <Link to="/">Trang chủ</Link>
        <span aria-hidden="true">/</span>
        <span aria-current="page">Khám phá bản đồ</span>
      </nav>
      <header className="hd-hero vn-page-heading">
        <div>
          <h1>Tìm khách sạn cho kỳ nghỉ của bạn</h1>
          <p>Chọn vị trí, xem phòng còn trống và tìm khoảng cách đến nơi bạn muốn đến.</p>
        </div>
        <button
          type="button"
          className="hd-button hd-button-white"
          onClick={locate}
          disabled={finding}
        >
          ⌖ Tìm gần tôi
        </button>
      </header>

      <details className="hd-destination-search">
        <summary>⌖ Tìm quanh địa danh hoặc vị trí của bạn</summary>
        <form
          onSubmit={(event) => void findPlace(event)}
          className="hd-place-search"
          noValidate
        >
          <label>
            Tìm quanh địa danh / địa chỉ
            <input
              value={placeText}
              maxLength={120}
              onChange={(event) => setPlaceText(event.target.value)}
              placeholder="Ví dụ: Chợ Bến Thành, TP. Hồ Chí Minh"
            />
          </label>
          <button type="submit" className="hd-button" disabled={finding}>
            {finding ? "Đang tìm..." : "Tìm địa danh"}
          </button>
        </form>
        {places.length > 0 && (
          <div className="hd-place-results">
            {places.map((place) => (
              <button
                type="button"
                key={place.id}
                onClick={() => {
                  setPlaces([]);
                  apply({
                    lat: place.lat,
                    lng: place.lng,
                    name: place.name,
                    google: true,
                  });
                }}
              >
                <b>⌖ {place.name}</b>
                <span>{place.address}</span>
              </button>
            ))}
            <GoogleAttribution places={places} />
          </div>
        )}
        {origin && (
          <div className="hd-origin">
            <span>
              Đang tìm quanh <b>{origin.name}</b>
            </span>
            {origin.google && <GoogleAttribution />}
            <button
              type="button"
              onClick={() => {
                setOrigin(null);
                setCompared([]);
                setQuery({
                  ...query,
                  lat: undefined,
                  lng: undefined,
                  radiusKm: undefined,
                  north: undefined,
                  south: undefined,
                  east: undefined,
                  west: undefined,
                  sort: query.sort === "DISTANCE" ? "RECOMMENDED" : query.sort,
                  page: 1,
                });
              }}
            >
              Bỏ vị trí ×
            </button>
          </div>
        )}
</details>

      <form
        className="hd-search-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <label>
          Nhận phòng
          <input
            type="date"
            min={day()}
            value={draft.checkIn}
            onChange={(event) => setDraft({ ...draft, checkIn: event.target.value })}
          />
        </label>
        <label>
          Trả phòng
          <input
            type="date"
            min={draft.checkIn}
            value={draft.checkOut}
            onChange={(event) => setDraft({ ...draft, checkOut: event.target.value })}
          />
        </label>
        <label>
          Người lớn / phòng
          <input
            type="number"
            min="1"
            max="20"
            value={draft.adults}
            onChange={(event) => setDraft({ ...draft, adults: event.target.value })}
          />
        </label>
        <label>
          Trẻ em / phòng
          <input
            type="number"
            min="0"
            max="20"
            value={draft.children}
            onChange={(event) => setDraft({ ...draft, children: event.target.value })}
          />
        </label>
        <label>
          Số phòng cùng hạng
          <input
            type="number"
            min="1"
            max="10"
            value={draft.roomCount}
            onChange={(event) => setDraft({ ...draft, roomCount: event.target.value })}
          />
        </label>
        <button type="submit" className="hd-button">
          Tìm phòng
        </button>
      </form>

      <div className="hd-workspace">
        <aside className="hd-filters">
          <div>
            <h2>Bộ lọc</h2>
            <button
              type="button"
              onClick={() => {
                setDraft({
                  ...initial,
                  checkIn: day(),
                  checkOut: day(1),
                  search: "",
                  province: "",
                });
                setOrigin(null);
                setPlaces([]);
                setCompared([]);
                setQuery({
                  checkIn: day(),
                  checkOut: day(1),
                  adults: 2,
                  children: 0,
                  roomCount: 1,
                  sort: "RECOMMENDED",
                  page: 1,
                  limit: 12,
                });
              }}
            >
              Đặt lại
            </button>
          </div>
          <label>
            Tên khách sạn / địa chỉ
            <input
              value={draft.search}
              maxLength={120}
              onChange={(event) => setDraft({ ...draft, search: event.target.value })}
            />
          </label>
          <label>
            Tỉnh / thành
            <select
              value={draft.province}
              onChange={(event) => setDraft({ ...draft, province: event.target.value })}
            >
              <option value="">Tất cả tỉnh / thành</option>
              {options?.provinces.map((row) => (
                <option value={row.code} key={row.code}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
          <div className="hd-filter-pair">
            <label>
              Giá từ / đêm
              <input
                type="number"
                min="0"
                value={draft.min}
                placeholder="Không giới hạn"
                onChange={(event) => setDraft({ ...draft, min: event.target.value })}
              />
            </label>
            <label>
              Đến / đêm
              <input
                type="number"
                min="0"
                value={draft.max}
                placeholder="Không giới hạn"
                onChange={(event) => setDraft({ ...draft, max: event.target.value })}
              />
            </label>
          </div>
          <label>
            Hạng sao
            <select
              value={draft.stars}
              onChange={(event) => setDraft({ ...draft, stars: event.target.value })}
            >
              <option value="">Tất cả</option>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  {n} sao
                </option>
              ))}
            </select>
          </label>
          <label>
            Điểm đánh giá
            <select
              value={draft.rating}
              onChange={(event) => setDraft({ ...draft, rating: event.target.value })}
            >
              <option value="">Tất cả</option>
              <option value="4">Từ 4/5</option>
              <option value="4.5">Từ 4,5/5</option>
            </select>
          </label>
          <label>
            Bán kính quanh điểm chọn
            <select value={radius} onChange={(event) => setRadius(event.target.value)}>
              {[0.5, 1, 3, 5, 10, 20, 50].map((n) => (
                <option value={n} key={n}>
                  {n} km
                </option>
              ))}
            </select>
          </label>
          <label className="hd-check">
            <input
              type="checkbox"
              checked={draft.nearCenter}
              onChange={(event) =>
                setDraft({ ...draft, nearCenter: event.target.checked })
              }
            />
            Cách mốc trung tâm tối đa 2 km
          </label>
          <details open>
            <summary>Tiện nghi khách sạn</summary>
            <div className="hd-amenity-filters">
              {options?.amenities.map((row) => (
                <label className="hd-check" key={row.code}>
                  <input
                    type="checkbox"
                    checked={draft.amenities.includes(row.code)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        amenities: event.target.checked
                          ? [...draft.amenities, row.code]
                          : draft.amenities.filter((code) => code !== row.code),
                      })
                    }
                  />
                  {row.name}
                </label>
              ))}
            </div>
          </details>
          <button type="button" className="hd-button" onClick={() => apply()}>
            Áp dụng bộ lọc
          </button>
        </aside>

        <section className="hd-results">
          <div className="hd-result-view" aria-label="Chế độ xem khách sạn">
            <button type="button" aria-pressed={viewMode === 'GRID'}
              onClick={() => setViewMode('GRID')}>▦ Lưới</button>
            <button type="button" aria-pressed={viewMode === 'LIST'}
              onClick={() => setViewMode('LIST')}>▤ Danh sách</button>
            <button type="button" aria-pressed={viewMode === 'MAP'}
              onClick={() => setViewMode('MAP')}>⌖ Bản đồ</button>
          </div>
          <div className="hd-result-heading">
            <div>
              <h2>
                {report
                  ? report.meta.total + " khách sạn phù hợp"
                  : "Tìm nơi lưu trú của bạn"}
              </h2>
              <p>
                {query.checkIn} → {query.checkOut} · {query.roomCount} phòng · Giá ước
                tính theo lịch đã chọn
              </p>
            </div>
            <select
              aria-label="Sắp xếp"
              value={query.sort}
              onChange={(event) => {
                if (event.target.value === "DISTANCE" && !origin) {
                  notifyPopup(
                    "Chọn địa danh hoặc vị trí hiện tại để sắp theo khoảng cách.",
                    { kind: "info" },
                  );
                  return;
                }
                setCompared([]);
                setQuery({
                  ...query,
                  sort: event.target.value as DiscoveryQuery["sort"],
                  page: 1,
                });
              }}
            >
              <option value="RECOMMENDED">Phù hợp nhất</option>
              <option value="PRICE_ASC">Giá tăng dần</option>
              <option value="PRICE_DESC">Giá giảm dần</option>
              <option value="RATING">Đánh giá cao</option>
              <option value="DISTANCE">Gần điểm đã chọn</option>
            </select>
          </div>
          <p className="voy-catalog-note">Ảnh, giá và phòng minh họa phục vụ đồ án; không nhận đặt phòng thật.</p>
          {loading ? (
            <div className="hd-empty" role="status">
              Đang tìm phòng còn trống...
            </div>
          ) : failed ? (
            <div className="hd-empty">
              <h3>Chưa tải được khách sạn</h3>
              <button
                className="hd-button"
                type="button"
                onClick={() => setReload((n) => n + 1)}
              >
                Thử lại
              </button>
            </div>
          ) : !rows.length ? (
            <div className="hd-empty">
              <h3>Chưa có khách sạn phù hợp</h3>
              <p>Thử đổi ngày, mở rộng bán kính hoặc bớt điều kiện lọc.</p>
            </div>
          ) : (
            <div className="voy-discovery-results">{rows.map((row) => (
              <article
                key={row.id}
                id={"explore-" + row.id}
                className={"hd-hotel-card" + (selectedId === row.id ? " selected" : "")}
                onMouseEnter={() => setSelectedId(row.id)}
              >
                <div className="hd-hotel-image">
                  {row.thumbnail ? (
                    <img
                      src={row.thumbnail.url}
                      alt={row.thumbnail.altText || row.name}
                      loading="lazy"
                    />
                  ) : (
                    <span>Chưa có ảnh</span>
                  )}
                  <FavoriteButton hotelId={row.id} />
                </div>
                <div className="hd-hotel-copy">
                  <div className="voy-card-meta">
                    <span className="hd-stars">{row.starRating > 0 ? "★".repeat(Math.min(row.starRating, 5)) : "Khách sạn"}</span>
                  </div>
                  <Link to={detailUrl(row)}>
                    <h3>{row.name}</h3>
                  </Link>
                  <p>⌖ {row.address}</p>
                  {row.reviewCount > 0 && (
                    <div className="hd-rating">
                      <b>{Number(row.rating).toFixed(1)}</b>
                      {row.reviewCount} đánh giá
                    </div>
                  )}
                  {row.distanceMeters !== null && (
                    <small>Cách điểm chọn {meters(row.distanceMeters)} đường thẳng</small>
                  )}
                  {row.center && (
                    <small>
                      {row.center.name}: {meters(row.center.distanceMeters)} đường thẳng
                    </small>
                  )}
                  <div className="hd-tags">
                    {row.amenities.slice(0, 4).map((a) => (
                      <span key={a.code}>{a.name}</span>
                    ))}
                  </div>
                  <strong className="hd-room-offer">{row.offer.name}</strong>
                  <small>
                    Còn {row.offer.availableRoomCount} phòng cùng hạng ·{" "}
                    {row.offer.maxAdults} người lớn / phòng
                  </small>
                </div>
                <div className="hd-hotel-price">
                  <span>Mỗi phòng / đêm</span>
                  <strong>{discoveryMoney(row.offer.unitPrice)}</strong>
                  <small>
                    {report?.criteria.nights} đêm × {query.roomCount} phòng
                  </small>
                  <b>{discoveryMoney(row.offer.subtotal)}</b>
                  <Link className="hd-button" to={detailUrl(row)}>
                    Xem & chọn phòng
                  </Link>
                  <label className="hd-check">
                    <input
                      type="checkbox"
                      checked={compared.some((p) => p.id === row.id)}
                      onChange={() => compare(row)}
                    />
                    So sánh
                  </label>
                </div>
              </article>
            ))}</div>
          )}
          {report && (
            <footer className="hd-pager">
              <button
                type="button"
                disabled={loading || query.page <= 1}
                onClick={() => setQuery({ ...query, page: query.page - 1 })}
              >
                ← Trước
              </button>
              <span>
                Trang {query.page} / {Math.max(1, report.meta.totalPages)}
              </span>
              <button
                type="button"
                disabled={loading || query.page >= report.meta.totalPages}
                onClick={() => setQuery({ ...query, page: query.page + 1 })}
              >
                Sau →
              </button>
            </footer>
          )}
        </section>

        <aside className="hd-map-column">
          <GoogleMapPanel
            points={points}
            selectedId={selectedId}
            onSelect={(id) => {
              setSelectedId(id);
              document
                .getElementById("explore-" + id)
                ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }}
            onSearchArea={(bounds) => {
              setCompared([]);
              setQuery({ ...query, ...bounds, radiusKm: undefined, page: 1 });
            }}
          />
          <p>Bản đồ hiển thị khách sạn có tọa độ trong trang kết quả đang xem.</p>
          <p>
            Giá và phòng trống là dữ liệu tại thời điểm tìm. Bạn sẽ xác nhận lại giá khi
            giữ phòng.
          </p>
        </aside>
      </div>

      {compared.length > 0 && (
        <div className="hd-compare-tray">
          <div>
            <strong>{compared.length} / 3 khách sạn</strong>
            <span>{compared.map((row) => row.name).join(" · ")}</span>
          </div>
          <button type="button" onClick={() => setCompared([])}>
            Bỏ chọn
          </button>
          <button
            type="button"
            className="hd-button"
            disabled={compared.length < 2}
            onClick={() => setCompareOpen(true)}
          >
            So sánh ngay
          </button>
        </div>
      )}
      {compareOpen && (
        <PopupDialog title="So sánh khách sạn" onClose={() => setCompareOpen(false)}>
          <div className="hd-compare">
            <p>
              {query.checkIn} → {query.checkOut} · {query.roomCount} phòng cùng hạng
            </p>
            <div className="hd-compare-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Tiêu chí</th>
                    {compared.map((r) => (
                      <th key={r.id}>{r.name}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[
                    [
                      "Giá / phòng / đêm",
                      ...compared.map((r) => discoveryMoney(r.offer.unitPrice)),
                    ],
                    [
                      "Tổng tiền phòng ước tính",
                      ...compared.map((r) => discoveryMoney(r.offer.subtotal)),
                    ],
                    ["Hạng phòng đang so sánh", ...compared.map((r) => r.offer.name)],
                    [
                      "Còn phòng cùng hạng",
                      ...compared.map((r) => String(r.offer.availableRoomCount)),
                    ],
                    [
                      "Diện tích",
                      ...compared.map((r) =>
                        r.offer.areaSqm ? r.offer.areaSqm + " m²" : "Chưa cập nhật",
                      ),
                    ],
                    ["Hạng sao", ...compared.map((r) => r.starRating + " sao")],
                    [
                      "Đánh giá khách hàng",
                      ...compared.map((r) =>
                        r.reviewCount
                          ? r.rating + "/5 · " + r.reviewCount + " lượt"
                          : "Chưa có đánh giá",
                      ),
                    ],
                    ["Cách điểm chọn", ...compared.map((r) => meters(r.distanceMeters))],
                    [
                      "Cách mốc trung tâm",
                      ...compared.map((r) =>
                        r.center
                          ? r.center.name + ": " + meters(r.center.distanceMeters)
                          : "Chưa cập nhật",
                      ),
                    ],
                    [
                      "Tiện nghi",
                      ...compared.map(
                        (r) =>
                          r.amenities.map((a) => a.name).join(", ") || "Chưa cập nhật",
                      ),
                    ],
                  ].map(([label, ...values]) => (
                    <tr key={label}>
                      <th>{label}</th>
                      {values.map((v, i) => (
                        <td key={compared[i].id}>{v}</td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <th>Chọn khách sạn</th>
                    {compared.map((r) => (
                      <td key={r.id}>
                        <Link className="hd-button" to={detailUrl(r)}>
                          Xem phòng
                        </Link>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
            <small>
              Khoảng cách trong bảng là đường thẳng. Tổng tiền trên là tiền phòng ước tính
              theo hạng đã chọn.
            </small>
          </div>
        </PopupDialog>
      )}
    </main>
  );
}