import { listPublicDestinations, DESTINATION_CATEGORIES, type PublicDestination } from '../services/destination.service';
import VietnamDateField from '../components/VietnamDateField';
import VoynestaLogo from '../components/VoynestaLogo';
import FavoriteButton from '../components/FavoriteButton';
import { useAuthStore } from '../stores/auth.store';
import { getHotelOffers, type PublicHotelVoucher } from '../services/vouchers.service';
import RecommendedHotels from '../components/RecommendedHotels';
import { CompareHotelButton } from '../components/HotelCompare';
import { notifyPopup, PopupDialog, usePopupFeedback, usePopupMessage } from '../components/RealtimeToast';

import { type FormEvent, useEffect, useMemo, useState } from 'react';

import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import http from '../api/http';

import { getHotels } from '../services/hotel.service';
import { trackHotelSearch } from '../services/recommendation-tracking.service';

import type { HotelSummary, PaginationMeta } from '../types/hotel.types';

import './HomePage.css';
import './DestinationHome.css';
import './HomeTripDate.css';
import '../styles/hotel-cards.css';

/* ==================== TYPES ==================== */

interface LocationOption {
  code: string;
  name: string;
}

interface HotelFilters {
  search: string;
  provinceCode: string;
  districtCode: string;
  starRating: number | '';
}

interface UrlState {
  filters: HotelFilters;
  page: number;
}

const PAGE_SIZE = 8;

const INITIAL_FILTERS: HotelFilters = {
  search: '',
  provinceCode: '',
  districtCode: '',
  starRating: '',
};

const INITIAL_META: PaginationMeta = {
  page: 1,
  limit: PAGE_SIZE,
  total: 0,
  totalPages: 0,
};

const HOME_IMAGES = {
  hero:
    "https://lh3.googleusercontent.com/aida-public/AB6AXuCVgvlvfPb2DHEEYIPZu6KE4bJ-VMG-xKj" +
    "yU8J1ErgRdb6U-dX86KR-bzKElYLXHwz7P11KKnfvhg7YqRTo_JJMcZIQSpcMum5ehpVvSsvk-j4bRirIDTIE" +
    "37U9HyQbLezBXSQRnmUwbqInCpRsAg0pf2YdS0qeszMMxpisQaEp3fly-nZWmw_-Xs78eZmQFSHf498xH_0EO" +
    "yO3UkQyF4wzPpAkdTlzUBtmU1bCjJH3LcaU7ZPXAwRO",
};

const ICON_PATHS = {
  calendar: 'M4 5h16v16H4V5Z M8 3v4 M16 3v4 M4 10h16',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
  ticket: 'M3 7h18v4a2 2 0 0 0 0 4v4H3v-4a2 2 0 0 0 0-4V7Z M9 7v12 M14 10h3 M14 15h3',
  search: 'm21 21-4.5-4.5 M19 10.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  arrow: 'M4 12h16 m-6-6 6 6-6 6',
  map: 'm3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2V5Z M9 3v16 M15 5v16',
  shield: 'M12 3 3 7v6c0 5 9 9 9 9s9-4 9-9V7l-9-4Z m-4 10 3 3 5-6',
  card: 'M3 4h18v16H3V4Z M3 9h18 M7 15h4',
  message: 'M4 4h16v12H9l-5 4V4Z M8 8h8 M8 12h5',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2',
  building: 'M4 21V5h11v16 M15 10h5v11 M2 21h20 M8 9h3 M8 13h3 M8 17h3',
  filter: 'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  list: 'M9 5h12 M9 12h12 M9 19h12 M3 5h1 M3 12h1 M3 19h1',
  spark: 'm12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3 3-7Z',
  chevron: 'm9 5 7 7-7 7',
  pause: 'M8 5v14 M16 5v14',
  play: 'm8 5 11 7-11 7V5Z',
} as const;

function HomeIcon({ name, className = '' }: {
  name: keyof typeof ICON_PATHS;
  className?: string;
}) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}

/* ==================== HELPERS ==================== */

function formatCurrency(value: string | null): string {
  if (value === null || value === '') {
    return 'Liên hệ';
  }

  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return 'Liên hệ';
  }

  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(amount);
}

function getErrorMessage(error: unknown): string {
  if (error !== null && typeof error === 'object' && 'response' in error) {
    const response = error.response;

    if (response !== null && typeof response === 'object' && 'data' in response) {
      const data = response.data;

      if (data !== null && typeof data === 'object' && 'message' in data) {
        const message = data.message;

        if (typeof message === 'string') {
          return message;
        }

        if (Array.isArray(message)) {
          return message.join(', ');
        }
      }
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Đã xảy ra lỗi. Vui lòng thử lại.';
}

/*
 * Hỗ trợ những cấu trúc dữ liệu
 * địa phương đang được sử dụng.
 */
function parseLocations(response: unknown): LocationOption[] {
  function findArray(value: unknown, depth = 0): unknown[] | null {
    if (Array.isArray(value)) {
      return value;
    }

    if (depth >= 6 || value === null || typeof value !== 'object') {
      return null;
    }

    const record = value as Record<string, unknown>;

    for (const key of [
      'districts',
      'provinces',
      'locations',
      'items',
      'results',
      'records',
      'data',
      'payload',
    ]) {
      if (!(key in record)) {
        continue;
      }

      const found = findArray(record[key], depth + 1);

      if (found !== null) {
        return found;
      }
    }

    return null;
  }

  const items = findArray(response);

  if (items === null) {
    console.error('[VOYNESTA] Location response:', response);

    throw new Error('Dữ liệu địa phương không đúng định dạng.');
  }

  return items.map((item: unknown) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Thông tin địa phương không hợp lệ.');
    }

    const record = item as Record<string, unknown>;

    const code = record.code ?? record.districtCode ?? record.provinceCode;

    const name = record.name ?? record.districtName ?? record.provinceName;

    if (
      (typeof code !== 'string' && typeof code !== 'number') ||
      typeof name !== 'string'
    ) {
      throw new Error('Mã hoặc tên địa phương không hợp lệ.');
    }

    return {
      code: String(code),
      name,
    };
  });
}

/*
 * URL là nguồn dữ liệu chính cho
 * bộ lọc đã áp dụng và trang hiện tại.
 */
function readUrlState(params: URLSearchParams): UrlState {
  const rawStar = params.get('starRating');

  const parsedStar = rawStar === null || rawStar === '' ? NaN : Number(rawStar);

  const starRating =
    Number.isInteger(parsedStar) && parsedStar >= 1 && parsedStar <= 5 ? parsedStar : '';

  const rawPage = Number(params.get('page') ?? '1');

  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 ? rawPage : 1;

  const provinceCode = params.get('provinceCode') ?? '';

  return {
    filters: {
      search: params.get('search')?.trim() ?? '',
      provinceCode,
      districtCode: provinceCode ? (params.get('districtCode') ?? '') : '',
      starRating,
    },
    page,
  };
}

function createFilterParams(filters: HotelFilters): URLSearchParams {
  const params = new URLSearchParams();

  if (filters.search.trim()) {
    params.set('search', filters.search.trim());
  }

  if (filters.provinceCode) {
    params.set('provinceCode', filters.provinceCode);
  }

  if (filters.provinceCode && filters.districtCode) {
    params.set('districtCode', filters.districtCode);
  }

  if (filters.starRating !== '') {
    params.set('starRating', String(filters.starRating));
  }

  return params;
}


interface HomeOffer {
  offer: PublicHotelVoucher;
  hotel: HotelSummary;
}

function todayInVietnam(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function addNight(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return todayInVietnam();
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

const DESTINATION_PHOTO_CREDITS = [
  { url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/aa/Da_Lat_-_Xuan_Huong_Lake.jpg/960px-Da_Lat_-_Xuan_Huong_Lake.jpg', source: 'https://commons.wikimedia.org/wiki/File:Da_Lat_-_Xuan_Huong_Lake.jpg', label: 'Hồ Xuân Hương — P. Hughes', license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
  { url: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0f/Nha_trang_beach.jpg/960px-Nha_trang_beach.jpg', source: 'https://commons.wikimedia.org/wiki/File:Nha_trang_beach.jpg', label: 'Biển Nha Trang — Jeong seolah', license: 'CC0 1.0', licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' },
] as const;

// The catalog is authoritative. No substitution of a different city's photo.
function DestinationPhoto({ destination }: { destination: PublicDestination }) {
  const url = destination.imageUrl?.trim();
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const visible = Boolean(url && failedUrl !== url);
  return <span className="sh-destination-media" data-category={destination.category} aria-hidden="true">
    {!visible && <HomeIcon name="pin" className="sh-destination-placeholder" />}
    {visible && <img key={url} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(url ?? null)} />}
  </span>;
}

function DestinationPhotoCredits({ rows }: { rows: PublicDestination[] }) {
  const credits = DESTINATION_PHOTO_CREDITS.filter(credit => rows.some(row => row.imageUrl === credit.url));
  if (!credits.length) return null;
  return <p className="sh-destination-credits">Nguồn ảnh: {credits.map((credit, index) => <span key={credit.url}>{index > 0 && ' · '}<a href={credit.source} target="_blank" rel="noreferrer">{credit.label}</a> (<a href={credit.licenseUrl} target="_blank" rel="noreferrer">{credit.license}</a>; hiển thị cắt khung)</span>)}</p>;
}

function shortDate(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(new Date(value));
}

function offerDiscount(offer: PublicHotelVoucher): string {
  return offer.discountType === 'PERCENT'
    ? `Giảm ${Number(offer.discountValue)}%`
    : `Giảm ${formatCurrency(offer.discountValue)}`;
}

const BENEFITS: {
  icon: keyof typeof ICON_PATHS;
  title: string;
  text: string;
  action: string;
  path: string;
}[] = [
  { icon: 'building', title: 'Nhận phòng với mã QR',
    text: 'Lưu mã đặt phòng trong tài khoản và xuất trình tại lễ tân để tra cứu thông tin nhanh chóng.',
    action: 'Xem đặt phòng của tôi', path: '/my-bookings' },
  { icon: 'card', title: 'Giá phòng minh bạch',
    text: 'Chọn ngày và hạng phòng để xem giá, điều kiện đặt phòng và tổng tiền trước khi thanh toán.',
    action: 'Tìm phòng phù hợp', path: '/explore' },
  { icon: 'spark', title: 'Tích điểm cho kỳ nghỉ',
    text: 'Theo dõi điểm thưởng và khám phá các quyền lợi áp dụng cho hành trình tiếp theo.',
    action: 'Khám phá điểm thưởng', path: '/my-rewards' },
  { icon: 'message', title: 'Hỗ trợ chuyến đi',
    text: 'Gửi yêu cầu hỗ trợ, trao đổi với khách sạn và theo dõi phản hồi ngay trong tài khoản.',
    action: 'Mở trung tâm hỗ trợ', path: '/my-support' },
];

/* ==================== COMPONENT ==================== */

export function HomePage() {
  const navigate = useNavigate();
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const user = useAuthStore((state) => state.user);
  const motionReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [trip, setTrip] = useState(() => {
    const start = addNight(todayInVietnam());
    return { checkIn: start, checkOut: addNight(start), adults: 2, children: 0, roomCount: 1 };
  });
  const [guestsOpen, setGuestsOpen] = useState(false);
  const [offersOpen, setOffersOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState<'booking' | null>(null);
  const [offers, setOffers] = useState<HomeOffer[]>([]);

  const [searchParams, setSearchParams] = useSearchParams();

  const queryString = searchParams.toString();

  const urlState = useMemo(
    () => readUrlState(new URLSearchParams(queryString)),
    [queryString],
  );

  const { filters: appliedFilters, page } = urlState;

  /* ---------- HOTELS ---------- */

  const [hotels, setHotels] = useState<HotelSummary[]>([]);

  const [meta, setMeta] = useState<PaginationMeta>({
    ...INITIAL_META,
  });

  const [isLoading, setIsLoading] = useState(true);

  const [error, setError] = useState<string | null>(null);
  usePopupFeedback(error ?? '');

  const [reloadKey, setReloadKey] = useState(0);

  /* ---------- FILTERS ---------- */

  const [draftFilters, setDraftFilters] = useState<HotelFilters>(() => ({
    ...urlState.filters,
  }));

  /*
   * Khi nhấn Back/Forward hoặc mở
   * đường dẫn đã lưu, đồng bộ lại
   * các ô tìm kiếm với URL.
   */
  useEffect(() => {
    setDraftFilters({
      ...urlState.filters,
    });
  }, [urlState]);

  /* ---------- LOCATIONS ---------- */

  const [provinces, setProvinces] = useState<LocationOption[]>([]);

  const [districts, setDistricts] = useState<LocationOption[]>([]);

  const [loadingProvinces, setLoadingProvinces] = useState(true);

  const [loadingDistricts, setLoadingDistricts] = useState(false);

  const [provinceError, setProvinceError] = usePopupMessage('error');

  const [districtError, setDistrictError] = usePopupMessage('error');

  const [provinceRetry, setProvinceRetry] = useState(0);

  const [districtRetry, setDistrictRetry] = useState(0);

  /* ==================== LOAD PROVINCES ==================== */

  useEffect(() => {
    const controller = new AbortController();

    async function loadProvinces() {
      setLoadingProvinces(true);
      setProvinceError('');

      try {
        const response = await http.get<unknown>('/locations/provinces', {
          signal: controller.signal,
        });

        if (controller.signal.aborted) {
          return;
        }

        setProvinces(parseLocations(response.data));
      } catch (caughtError: unknown) {
        if (!controller.signal.aborted) {
          setProvinceError(getErrorMessage(caughtError));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingProvinces(false);
        }
      }
    }

    void loadProvinces();

    return () => {
      controller.abort();
    };
  }, [provinceRetry]);

  /* ==================== LOAD DISTRICTS ==================== */

  useEffect(() => {
    const provinceCode = draftFilters.provinceCode;

    if (!provinceCode) {
      setDistricts([]);
      setDistrictError('');
      setLoadingDistricts(false);
      return;
    }

    const controller = new AbortController();

    async function loadDistricts() {
      setDistricts([]);
      setDistrictError('');
      setLoadingDistricts(true);

      try {
        const response = await http.get<unknown>(
          `/locations/provinces/${encodeURIComponent(provinceCode)}/districts`,
          {
            signal: controller.signal,
          },
        );

        if (controller.signal.aborted) {
          return;
        }

        setDistricts(parseLocations(response.data));
      } catch (caughtError: unknown) {
        if (!controller.signal.aborted) {
          setDistrictError(getErrorMessage(caughtError));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingDistricts(false);
        }
      }
    }

    void loadDistricts();

    return () => {
      controller.abort();
    };
  }, [draftFilters.provinceCode, districtRetry]);

  /* ==================== LOAD HOTELS ==================== */

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadHotels() {
      setIsLoading(true);
      setError(null);

      try {
        const query = {
          search: appliedFilters.search || undefined,

          provinceCode: appliedFilters.provinceCode || undefined,

          districtCode: appliedFilters.districtCode || undefined,

          starRating:
            appliedFilters.starRating === '' ? undefined : appliedFilters.starRating,

          page,
          limit: PAGE_SIZE,
        };

        const result = await getHotels(query, controller.signal);

        if (!active) {
          return;
        }

        setHotels(result.data);
        setMeta(result.meta);
      } catch (caughtError: unknown) {
        if (!active) {
          return;
        }

        setHotels([]);
        setMeta({
          ...INITIAL_META,
        });

        setError(getErrorMessage(caughtError));
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }

    void loadHotels();

    return () => {
      active = false;
      controller.abort();
    };
  }, [urlState, reloadKey]);

  /* ==================== HANDLERS ==================== */

  function scrollToResults() {
    document.getElementById('hotel-results')?.scrollIntoView({
      behavior: motionReduced ? 'auto' : 'smooth',
      block: 'start',
    });
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const next = createFilterParams(draftFilters);
    void trackHotelSearch({
      provinceCode: draftFilters.provinceCode || undefined,
    });

    if (next.toString() === queryString) {
      setReloadKey((current) => current + 1);
    } else {
      // URL mới không có page,
      // vì áp dụng lọc sẽ về trang 1.
      setSearchParams(next);
    }

    scrollToResults();
  }

  function resetFilters() {
    setDraftFilters({
      ...INITIAL_FILTERS,
    });

    setDistricts([]);
    setDistrictError('');

    if (!queryString) {
      setReloadKey((current) => current + 1);
    } else {
      setSearchParams(new URLSearchParams());
    }

    scrollToResults();
  }

  function changeProvince(provinceCode: string) {
    setDistricts([]);
    setDistrictError('');

    setDraftFilters((current) => ({
      ...current,
      provinceCode,
      districtCode: '',
    }));
  }

  function changeDistrict(districtCode: string) {
    setDraftFilters((current) => ({
      ...current,
      districtCode,
    }));
  }

  function changeStar(value: string) {
    setDraftFilters((current) => ({
      ...current,
      starRating: value === '' ? '' : Number(value),
    }));
  }

  function changePage(nextPage: number) {
    setSearchParams((currentParams) => {
      const next = new URLSearchParams(currentParams);

      if (nextPage <= 1) {
        next.delete('page');
      } else {
        next.set('page', String(nextPage));
      }

      return next;
    });

    scrollToResults();
  }

  function retryLocations() {
    if (provinceError) {
      setProvinceRetry((current) => current + 1);
    }

    if (districtError) {
      setDistrictRetry((current) => current + 1);
    }
  }

  const hasActiveFilters =
    Boolean(appliedFilters.search) ||
    Boolean(appliedFilters.provinceCode) ||
    Boolean(appliedFilters.districtCode) ||
    appliedFilters.starRating !== '';

  const [destinationRows, setDestinationRows] = useState<PublicDestination[]>([]);
  const [destinationError, setDestinationError] = useState(false);
  const [destinationReload, setDestinationReload] = useState(0);
  const [showAllDestinations, setShowAllDestinations] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setDestinationError(false);
    void listPublicDestinations(controller.signal).then(data => {
      if (!controller.signal.aborted) setDestinationRows(data);
    }).catch(() => {
      if (!controller.signal.aborted) {setDestinationRows([]);setDestinationError(true);}
    });
    return () => controller.abort();
  }, [destinationReload]);
  const destinations = showAllDestinations ? destinationRows : destinationRows.slice(0, 5);

  function exploreDestination(destination: PublicDestination) {
    const nextFilters = { ...INITIAL_FILTERS, provinceCode: destination.provinceCode, districtCode: destination.districtCode ?? '' };
    setDraftFilters(nextFilters);
    const next = createFilterParams(nextFilters);
    if (next.toString() === queryString) setReloadKey((value) => value + 1);
    else setSearchParams(next);
    scrollToResults();
  }

  useEffect(() => {
    const controller = new AbortController();
    setOffers([]);
    const candidates = hotels.slice(0, 4);
    void Promise.allSettled(candidates.map(async (hotel): Promise<HomeOffer[]> => {
      const result = await getHotelOffers(hotel.id, 1, controller.signal);
      const now = Date.now();
      return result.data
        .filter((offer) => offer.available && new Date(offer.startsAt).getTime() <= now
          && new Date(offer.endsAt).getTime() > now)
        .map((offer) => ({ offer, hotel }));
    })).then((results) => {
      if (!controller.signal.aborted) {
        setOffers(results.flatMap((result) =>
          result.status === 'fulfilled' ? result.value : []));
      }
    });
    return () => controller.abort();
  }, [hotels]);

  const featuredOffer = offers[0];

  function updateCheckIn(checkIn: string) {
    setTrip((current) => ({
      ...current, checkIn,
      checkOut: current.checkOut <= checkIn ? addNight(checkIn) : current.checkOut,
    }));
  }

  function tripParams(): URLSearchParams {
    return new URLSearchParams({
      checkIn: trip.checkIn, checkOut: trip.checkOut,
      adults: String(trip.adults), children: String(trip.children),
      roomCount: String(trip.roomCount),
    });
  }

  function searchStay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = new Date(`${trip.checkIn}T00:00:00Z`);
    const end = new Date(`${trip.checkOut}T00:00:00Z`);
    const nights = (end.getTime() - start.getTime()) / 86400000;
    if (!Number.isFinite(nights) || nights < 1 || nights > 30
      || start.toISOString().slice(0, 10) !== trip.checkIn
      || end.toISOString().slice(0, 10) !== trip.checkOut
      || trip.checkIn < todayInVietnam()) {
      notifyPopup('Chọn ngày hợp lệ từ hôm nay, ngày trả sau ngày nhận và tối đa 30 đêm.', {
        kind: 'warning',
      });
      return;
    }
    const params = tripParams();
    if (draftFilters.provinceCode) params.set('provinceCode', draftFilters.provinceCode);
    if (draftFilters.search.trim()) params.set('search', draftFilters.search.trim());
    void trackHotelSearch({
      provinceCode: draftFilters.provinceCode || undefined,
    });
    navigate(`/explore?${params}`);
  }

  function exploreResultsLink(): string {
    const params = tripParams();
    if (appliedFilters.provinceCode) params.set('provinceCode', appliedFilters.provinceCode);
    if (appliedFilters.search) params.set('search', appliedFilters.search);
    if (appliedFilters.starRating !== '') params.set('starRating', String(appliedFilters.starRating));
    return `/explore?${params}`;
  }

  function hotelLink(hotel: HotelSummary): string {
    return `/hotels/${encodeURIComponent(hotel.slug)}?${tripParams()}#availability-search`;
  }

  async function copyOffer(code: string) {
    try {
      if (!navigator.clipboard) throw new Error('Hãy chọn và sao chép mã hiển thị.');
      await navigator.clipboard.writeText(code);
      notifyPopup(`Đã sao chép ${code}. Nhập mã khi đặt phòng tại khách sạn áp dụng.`, {
        kind: 'success',
      });
    } catch (error: unknown) {
      notifyPopup(getErrorMessage(error), { kind: 'info' });
    }
  }

  const firstPage = Math.max(1, Math.min(page - 2, meta.totalPages - 4));
  const visiblePages = Array.from(
    { length: Math.min(5, meta.totalPages) },
    (_, index) => firstPage + index,
  );

  return (
    <div className="home-page home-stitch">
      <main>
        <section className="sh-hero" aria-labelledby="home-heading">
          <img className="sh-hero-photo" src={HOME_IMAGES.hero}
            alt="Không gian nghỉ dưỡng bên bờ biển" fetchPriority="high" />
          <div className="sh-shell sh-hero-content">
            <span className="sh-pill"><HomeIcon name="spark" /> NỀN TẢNG ĐẶT PHÒNG · KHÁM PHÁ VIỆT NAM</span>
            <h1 id="home-heading">Chạm Đến Kỳ Nghỉ Hoàn Hảo – Đặt Phòng<br />{' '}Thông Minh</h1>
            <p>Khám phá khách sạn, chọn nhiều phòng trong một đơn và tận hưởng
              hành trình phù hợp với những điều bạn yêu thích.</p>

            <form className="sh-trip-search" onSubmit={searchStay}>
              <div className="sh-trip-fields">
                <div className="sh-trip-place">
                  <HomeIcon name="pin" />
                  <div>
                    <label htmlFor="home-destination">Điểm đến</label>
                    <select id="home-destination"
                      value={draftFilters.provinceCode}
                      disabled={loadingProvinces || Boolean(provinceError)}
                      onChange={(event) => changeProvince(event.target.value)}>
                      <option value="">{loadingProvinces ? 'Đang tải…' : 'Bạn muốn đi đâu?'}</option>
                      {provinces.map((province) => (
                        <option key={province.code} value={province.code}>{province.name}</option>
                      ))}
                    </select>
                    <input type="search" aria-label="Tên khách sạn hoặc địa chỉ"
                      placeholder="Tên khách sạn, địa chỉ…" maxLength={180}
                      value={draftFilters.search}
                      onChange={(event) => setDraftFilters((value) => ({
                        ...value, search: event.target.value,
                      }))} />
                  </div>
                </div>
                <div className="sh-trip-dates">
                  <HomeIcon name="calendar" />
                  <div className="sh-trip-date-item">
                    <label htmlFor="home-check-in">Nhận phòng</label>
                    <VietnamDateField id="home-check-in" value={trip.checkIn} min={todayInVietnam()}
                      onChange={updateCheckIn} required />
                  </div>
                  <span aria-hidden="true">→</span>
                  <div className="sh-trip-date-item">
                    <label htmlFor="home-check-out">Trả phòng</label>
                    <VietnamDateField id="home-check-out" value={trip.checkOut}
                      min={trip.checkIn ? addNight(trip.checkIn) : todayInVietnam()}
                      onChange={(checkOut) => setTrip((value) => ({ ...value, checkOut }))} required />
                  </div>
                </div>
                <button type="button" className="sh-trip-guests"
                  onClick={() => setGuestsOpen(true)}>
                  <HomeIcon name="users" />
                  <span><small>Khách / phòng</small>
                    <strong>{trip.adults} người lớn{trip.children > 0 ? `, ${trip.children} trẻ em` : ''}</strong>
                    <small>{trip.roomCount} phòng · điều chỉnh khi chọn hạng</small>
                  </span>
                </button>
                <button type="submit" className="sh-button sh-button--teal">
                  <HomeIcon name="search" /> Tìm phòng trống
                </button>
              </div>
              <div className="sh-quick-search">
                <span>Khám phá nhanh:</span>
                {destinationRows.slice(0, 3).map((province) => (
                  <button key={province.id} type="button"
                    onClick={() => exploreDestination(province)}>
                    {province.name}
                  </button>
                ))}
                <Link to="/explore"><HomeIcon name="map" /> Tìm trên bản đồ</Link>
                {(provinceError || districtError) && (
                  <button type="button" onClick={retryLocations}>Tải lại điểm đến</button>
                )}
              </div>
            </form>
          </div>
        </section>

        <section id="home-offers" className="sh-shell sh-offer-strip"
          aria-label="Ưu đãi khách sạn">
          <span className="sh-offer-icon"><HomeIcon name="ticket" /></span>
          <div>
            <span className="sh-eyebrow">{featuredOffer ? 'ƯU ĐÃI ĐANG ÁP DỤNG' : 'THÊM ĐẶC QUYỀN CHO KỲ NGHỈ'}</span>
            {featuredOffer ? (
              <><h2>{featuredOffer.offer.title}</h2>
                <p><strong>{featuredOffer.offer.code}</strong> · {offerDiscount(featuredOffer.offer)}
                  {' '}tại {featuredOffer.hotel.name} · Đến {shortDate(featuredOffer.offer.endsAt)}</p></>
            ) : (
              <><h2>Mỗi điểm đến, thêm một lựa chọn đáng giá.</h2>
                <p>Xem ưu đãi theo khách sạn và điều kiện áp dụng trước khi đặt phòng.</p></>
            )}
          </div>
          {featuredOffer ? (
            <button type="button" className="sh-button sh-button--dark"
              onClick={() => setOffersOpen(true)}>
              Xem & lấy mã <HomeIcon name="arrow" />
            </button>
          ) : <a href="#hotel-results" className="sh-button sh-button--dark">Khám phá khách sạn <HomeIcon name="arrow" /></a>}
        </section>

        {destinationError && <section className="sh-shell sh-section sh-destination-section"><p>Chưa tải được danh mục điểm đến. <button type="button" className="sh-destination-more" onClick={() => setDestinationReload(n => n + 1)}>Thử lại</button></p></section>}
        {destinations.length > 0 && (
          <section className="sh-shell sh-section sh-destination-section" aria-labelledby="destinations-heading">
            <div className="sh-section-heading">
              <div><h2 id="destinations-heading">Điểm đến hàng đầu tại Việt Nam</h2>
                <p>Khám phá những nơi lưu trú phù hợp cho hành trình của bạn.</p></div>
              <Link to="/explore" className="sh-text-link">Khám phá bản đồ <HomeIcon name="arrow" /></Link>
            </div>
            <div id="home-destination-list" className="sh-destinations" data-count={destinations.length}>
              {destinations.map((destination) => (
                <button key={destination.id} type="button" className="sh-destination"
                  aria-label={`Tìm khách sạn tại ${destination.name}`} onClick={() => exploreDestination(destination)}>
                  <DestinationPhoto destination={destination} />
                  <span className="sh-destination-copy">
                    {destination.category !== 'OTHER' && <small>{DESTINATION_CATEGORIES[destination.category]}</small>}
                    <strong>{destination.name}</strong>
                    <span><span className="sh-destination-summary">{destination.summary || 'Khám phá khách sạn'}</span> <HomeIcon name="arrow" /></span>
                  </span>
                </button>
              ))}
            </div>
            {destinationRows.length > 5 && <div className="sh-destination-actions"><button type="button" className="sh-destination-more" aria-controls="home-destination-list" aria-expanded={showAllDestinations} onClick={() => setShowAllDestinations(v => !v)}>{showAllDestinations ? 'Thu gọn điểm đến' : 'Xem tất cả điểm đến'} <HomeIcon name="chevron" /></button></div>}
            <DestinationPhotoCredits rows={destinations} />
          </section>
        )}

        <section id="hotel-results" className="sh-shell sh-section voy-hotel-results"
          aria-labelledby="hotels-heading">
          <div className="sh-section-heading">
            <div><span className="sh-eyebrow"><HomeIcon name="building" /> NƠI Ở CHO HÀNH TRÌNH CỦA BẠN</span>
              <h2 id="hotels-heading">{hasActiveFilters ? 'Kết quả theo lựa chọn của bạn' : 'Khách sạn nổi bật dành cho bạn'}</h2>
              <p>{isLoading ? 'Đang tải những lựa chọn mới…' : `${meta.total.toLocaleString('vi-VN')} khách sạn trong kết quả hiện tại.`}</p>
            </div>
            <div className="sh-list-actions">
              <Link to={exploreResultsLink()} className="voy-sort-link" title="Sắp xếp theo giá, đánh giá và tìm phòng theo ngày">
                <HomeIcon name="filter" /> Lọc &amp; sắp xếp
              </Link>
              <Link to="/recommendations" className="sh-text-link">Gợi ý cho tôi <HomeIcon name="arrow" /></Link>
              <div className="sh-view-switch" aria-label="Cách hiển thị khách sạn">
                <button type="button" aria-label="Hiển thị dạng lưới"
                  aria-pressed={viewMode === 'grid'} onClick={() => setViewMode('grid')}><HomeIcon name="grid" /></button>
                <button type="button" aria-label="Hiển thị dạng danh sách"
                  aria-pressed={viewMode === 'list'} onClick={() => setViewMode('list')}><HomeIcon name="list" /></button>
              </div>
            </div>
          </div>
          <p className="voy-catalog-note">Ảnh, giá và phòng minh họa phục vụ đồ án; không nhận đặt phòng thật.</p>
          <div className="sh-hotel-tabs" aria-label="Chọn nhanh hạng khách sạn">
            <button type="button" aria-pressed={!hasActiveFilters} onClick={resetFilters}>Tất cả nơi ở</button>
            {[5, 4].map((rating) => <button type="button" key={rating}
              aria-pressed={appliedFilters.starRating === rating} onClick={() => {
                const nextFilters = { ...draftFilters, starRating: rating };
                setDraftFilters(nextFilters);
                const next = createFilterParams(nextFilters);
                if (next.toString() === queryString) setReloadKey((value) => value + 1);
                else setSearchParams(next);
              }}>{rating} sao</button>)}
            <Link to="/recommendations">Gợi ý theo sở thích</Link>
          </div>
          <details className="sh-advanced-filters">
            <summary><HomeIcon name="filter" /> Bộ lọc chi tiết {hasActiveFilters && <b>Đang áp dụng</b>}</summary>
          <form className="sh-list-filters" onSubmit={handleSearch}>
            <label><span>Tên / địa chỉ</span>
              <input type="search" placeholder="Tìm khách sạn…" value={draftFilters.search}
                onChange={(event) => setDraftFilters((value) => ({ ...value, search: event.target.value }))} />
            </label>
            <label><span>Điểm đến</span>
              <select value={draftFilters.provinceCode} disabled={loadingProvinces || Boolean(provinceError)}
                onChange={(event) => changeProvince(event.target.value)}>
                <option value="">Tất cả điểm đến</option>
                {provinces.map((province) => <option key={province.code} value={province.code}>{province.name}</option>)}
              </select>
            </label>
            <label><span>Khu vực</span>
              <select value={draftFilters.districtCode}
                disabled={!draftFilters.provinceCode || loadingDistricts || Boolean(districtError)}
                onChange={(event) => changeDistrict(event.target.value)}>
                <option value="">{loadingDistricts ? 'Đang tải…' : 'Tất cả khu vực'}</option>
                {districts.map((district) => <option key={district.code} value={district.code}>{district.name}</option>)}
              </select>
            </label>
            <label><span>Hạng sao</span>
              <select value={draftFilters.starRating} onChange={(event) => changeStar(event.target.value)}>
                <option value="">Tất cả hạng sao</option>
                {[5, 4, 3, 2, 1].map((rating) => <option key={rating} value={rating}>{rating} sao</option>)}
              </select>
            </label>
            <button type="submit" className="sh-button sh-button--teal" disabled={loadingDistricts}>Áp dụng</button>
            {hasActiveFilters && <button type="button" className="sh-filter-clear" onClick={resetFilters}>Xóa lọc</button>}
          </form>
          </details>

          {isLoading ? (
            <div className="sh-hotel-grid" role="status" aria-label="Đang tải khách sạn">
              {Array.from({ length: PAGE_SIZE }, (_, i) => i + 1).map((value) => <div key={value} className="sh-skeleton"><div /><span /><span /><span /></div>)}
            </div>
          ) : error ? (
            <div className="sh-empty"><HomeIcon name="building" /><h3>Chưa tải được khách sạn</h3>
              <p>Bạn có thể tải lại để tiếp tục khám phá.</p>
              <button className="sh-button sh-button--teal" type="button"
                onClick={() => setReloadKey((value) => value + 1)}>Thử lại</button></div>
          ) : !hotels.length ? (
            <div className="sh-empty"><HomeIcon name="search" /><h3>Thử một lựa chọn khác nhé?</h3>
              <p>Chưa có khách sạn phù hợp với bộ lọc hiện tại.</p>
              <button type="button" className="sh-button sh-button--teal" onClick={resetFilters}>Xem tất cả</button></div>
          ) : (
            <div className={`sh-hotel-grid${viewMode === 'list' ? ' sh-hotel-grid--list' : ''}`}>
              {hotels.map((hotel) => (
                <article className="sh-hotel-card" key={hotel.id}>
                  <div className="sh-hotel-image">
                    <Link to={hotelLink(hotel)} aria-label={`Xem ${hotel.name}`}>
                      <span className="sh-hotel-placeholder"><HomeIcon name="building" /> Ảnh đang cập nhật</span>
                      {hotel.thumbnail && <img src={hotel.thumbnail.url}
                        alt={hotel.thumbnail.altText || hotel.name} loading="lazy"
                        onError={(event) => { event.currentTarget.style.opacity = '0'; }} />}
                    </Link>
                    <FavoriteButton hotelId={hotel.id} />
                    {hotel.reviewCount > 0 && <span className="sh-rating"><strong>{Number(hotel.averageRating).toFixed(1)}</strong>
                      <span>{hotel.reviewCount.toLocaleString('vi-VN')} đánh giá</span></span>}
                  </div>
                  <div className="sh-hotel-body">
                    <div className="voy-card-meta">
                      <span className="sh-hotel-stars" aria-label={hotel.starRating > 0 ? `${hotel.starRating} sao` : 'Khách sạn'}>
                        {hotel.starRating > 0 ? '★'.repeat(Math.min(5, hotel.starRating)) : 'Khách sạn'}
                      </span>
                    </div>
                    <h3><Link to={hotelLink(hotel)} title={hotel.name}>{hotel.name}</Link></h3>
                    <p className="sh-hotel-location"><HomeIcon name="pin" />
                      <span>{[hotel.district?.name, hotel.province.name].filter(Boolean).join(', ')}</span>
                    </p>
                    <p className="sh-hotel-description">{hotel.description || hotel.addressLine}</p>
                    <div className="sh-hotel-price">
                      <div><small>Giá từ / phòng / đêm</small><strong>{formatCurrency(hotel.startingPrice)}</strong></div>
                    </div>
                    <div className="voy-card-actions">
                      <Link to={hotelLink(hotel)} className="sh-button sh-button--dark">Xem phòng</Link>
                      <div className="voy-card-compare"><CompareHotelButton hotel={hotel} /></div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
          {!isLoading && !error && meta.totalPages > 1 && (
            <nav className="sh-pagination" aria-label="Phân trang khách sạn">
              <button type="button" disabled={page <= 1} onClick={() => changePage(page - 1)}>← Trước</button>
              {visiblePages.map((value) => <button type="button" key={value}
                aria-current={page === value ? 'page' : undefined}
                onClick={() => changePage(value)}>{value}</button>)}
              <button type="button" disabled={page >= meta.totalPages} onClick={() => changePage(page + 1)}>Sau →</button>
            </nav>
          )}
          <div className="voy-results-more">
            <Link to={exploreResultsLink()} className="sh-button sh-button--teal">Xem tất cả khách sạn &amp; tìm phòng <HomeIcon name="arrow" /></Link>
          </div>
          <p className="sh-footnote">Giá cơ bản tham khảo. Chọn ngày và phòng để xem tình trạng trống, điều kiện và tổng tiền.</p>
        </section>

        <div className="sh-shell sh-recommendations"><RecommendedHotels compact /></div>

        <section className="sh-shell sh-section">
          <div className="sh-experience" aria-labelledby="experience-heading">
            <span className="sh-pill">CÔNG NGHỆ VÌ TRẢI NGHIỆM</span>
            <h2 id="experience-heading">Trải Nghiệm Nghỉ Dưỡng Thông Minh<br />Dành Riêng Cho Bạn</h2>
            <p>Những tính năng hữu ích cho chuyến đi, tập trung trong một trải nghiệm.</p>
            <div className="sh-benefit-grid">
              {BENEFITS.map((item) => <Link to={item.path} key={item.title}>
                <span className="sh-benefit-icon"><HomeIcon name={item.icon} /></span>
                <h3>{item.title}</h3><p>{item.text}</p><span>{item.action} <HomeIcon name="arrow" /></span>
              </Link>)}
            </div>
          </div>
        </section>

        <section className="sh-shell sh-section sh-planning" aria-labelledby="planning-heading">
          <div><span className="sh-eyebrow">HÀNH TRÌNH THẬT ĐƠN GIẢN</span>
            <h2 id="planning-heading">Đặt Phòng Tiện Lợi Chỉ Trong 3 Bước</h2>
            <p>Thông tin rõ ràng, lựa chọn linh hoạt và dễ dàng theo dõi chuyến đi.</p>
            <ol className="sh-steps">
              <li><span>1</span><div><h3>Tìm kiếm & chọn nơi ở</h3><p>Chọn ngày, xem bản đồ và so sánh các khách sạn phù hợp.</p></div></li>
              <li><span>2</span><div><h3>Chọn phòng & thanh toán</h3><p>Đặt nhiều phòng, nhập đại diện và chọn VNPay hoặc thanh toán tại khách sạn.</p></div></li>
              <li><span>3</span><div><h3>Theo dõi đơn & bắt đầu kỳ nghỉ</h3><p>Xem trạng thái, xuất trình mã nhận phòng và gửi yêu cầu dịch vụ khi cần.</p></div></li>
            </ol>
          </div>
          <aside className="sh-membership">
            <span className="sh-membership-icon"><HomeIcon name="ticket" /></span>
            {featuredOffer ? <>
              <span className="sh-eyebrow">ƯU ĐÃI CHO HÀNH TRÌNH MỚI</span>
              <h2>{featuredOffer.offer.maxDiscount
                ? `Tiết kiệm đến ${formatCurrency(featuredOffer.offer.maxDiscount)}` : 'Ưu đãi đang chờ bạn'}</h2>
              <p>{featuredOffer.offer.title} tại {featuredOffer.hotel.name}. Xem điều kiện trước khi áp dụng vào đơn đặt phòng.</p>
              <div className="sh-coupon-code"><HomeIcon name="ticket" /><b>{featuredOffer.offer.code}</b>
                <span>Mã ưu đãi</span></div>
              <button type="button" className="sh-button sh-button--teal" onClick={() => setOffersOpen(true)}>
                Xem điều kiện & lấy mã <HomeIcon name="arrow" /></button>
              <small>Ưu đãi phụ thuộc thời gian, hạn mức và điều kiện từng khách sạn.</small>
            </> : <>

            <span className="sh-eyebrow">DÀNH CHO HÀNH TRÌNH TIẾP THEO</span>
            <h2>Khám phá đặc quyền<br />dành riêng cho bạn.</h2>
            <p>Lưu khách sạn yêu thích, xem gợi ý theo sở thích và theo dõi điểm thưởng ngay trong tài khoản.</p>
            <Link className="sh-button sh-button--teal"
              to={user?.role === 'CUSTOMER' ? '/my-rewards' : user ? '/account' : '/register'}>
              {user?.role === 'CUSTOMER' ? 'Mở ví điểm thưởng' : user ? 'Mở tài khoản của bạn' : 'Tạo tài khoản miễn phí'}
              <HomeIcon name="arrow" />
            </Link>
            <div className="sh-membership-links"><Link to="/recommendations">Gợi ý cho bạn</Link><Link to="/my-favorites">Khách sạn yêu thích</Link></div>
            <small>Quyền lợi và điều kiện được hiển thị tại từng chương trình.</small>
            </>}
          </aside>
        </section>
      </main>

      <footer className="sh-footer">
        <div className="sh-shell sh-footer-grid">
          <div><Link to="/" className="sh-brand"><VoynestaLogo size={40} /> VOYNESTA</Link>
            <p>Your Journey, Your Stay.<br />Đặt phòng dễ dàng – Trải nghiệm mọi hành trình.</p></div>
          <div><h3>Dành cho khách hàng</h3><Link to="/explore">Tìm khách sạn & bản đồ</Link>
            <Link to="/my-bookings">Đơn đặt phòng của tôi</Link><Link to="/my-rewards">Điểm thưởng & ưu đãi</Link>
            <Link to="/my-support">Hỗ trợ chuyến đi</Link></div>
          <div><h3>Dành cho đối tác</h3>
            <Link to="/partner">Cổng quản lý khách sạn</Link>
            <button type="button" onClick={() => setInfoOpen('booking')}>Điều kiện đặt & hủy phòng</button></div>
          <div><h3>Thanh toán & trải nghiệm</h3><div className="sh-payment-tags"><span>VNPay</span><span>Tiền mặt tại khách sạn</span></div>
            <p>Kiểm tra phương thức và điều kiện thanh toán khi đặt phòng.</p>
            <Link to="/compare">So sánh trước khi chọn →</Link></div>
        </div>
        <div className="sh-shell sh-footer-bottom"><span>© {new Date().getFullYear()} VOYNESTA</span>
          <span>Tiếng Việt · VND</span><a href="#home-heading">Về đầu trang ↑</a></div>
      </footer>

      {guestsOpen && <PopupDialog title="Số khách mỗi phòng & số phòng" onClose={() => setGuestsOpen(false)}>
        <div className="sh-guest-popup">
          <p>Số người dùng để kiểm tra sức chứa của mỗi phòng. Bạn có thể chọn nhiều hạng phòng và chỉnh người lưu trú ở bước đặt phòng.</p>
          {([
            ['adults', 'Người lớn / phòng', 1, 20],
            ['children', 'Trẻ em / phòng', 0, 20],
            ['roomCount', 'Số phòng cần tìm', 1, 10],
          ] as const).map(([key, label, min, max]) => (
            <div className="sh-counter" key={key}><span>{label}</span><div>
              <button type="button" aria-label={`Giảm ${label.toLowerCase()}`}
                disabled={trip[key] <= min} onClick={() => setTrip((value) => ({ ...value, [key]: value[key] - 1 }))}>−</button>
              <output aria-live="polite">{trip[key]}</output>
              <button type="button" aria-label={`Tăng ${label.toLowerCase()}`}
                disabled={trip[key] >= max} onClick={() => setTrip((value) => ({ ...value, [key]: value[key] + 1 }))}>+</button>
            </div></div>
          ))}
          <button type="button" className="sh-button sh-button--teal" onClick={() => setGuestsOpen(false)}>Xác nhận lựa chọn</button>
        </div>
      </PopupDialog>}

      {offersOpen && <PopupDialog title="Ưu đãi đang áp dụng" onClose={() => setOffersOpen(false)}>
        <div className="sh-offers-popup">
          <p>Mã áp dụng theo từng khách sạn. Điều kiện và lượt sử dụng được kiểm tra khi giữ phòng.</p>
          {offers.map(({ offer, hotel }) => <article key={`${hotel.id}-${offer.id}`}>
            <span>{hotel.name}</span><h3>{offer.title}</h3><strong>{offerDiscount(offer)}</strong>
            <p>Tiền phòng từ {formatCurrency(offer.minSubtotal)} · Tối thiểu {offer.minNights} đêm<br />
              Đến {shortDate(offer.endsAt)}{offer.maxDiscount ? ` · Giảm tối đa ${formatCurrency(offer.maxDiscount)}` : ''}</p>
            <div><code>{offer.code}</code><button type="button" className="sh-button sh-button--teal"
              onClick={() => void copyOffer(offer.code)}>Sao chép mã</button></div>
            <Link className="sh-text-link" to={hotelLink(hotel)}>Xem khách sạn <HomeIcon name="arrow" /></Link>
          </article>)}
        </div>
      </PopupDialog>}

      {infoOpen && <PopupDialog title="Điều kiện đặt & hủy phòng" onClose={() => setInfoOpen(null)}>
        <div className="sh-guest-popup"><p>Mỗi khách sạn có giờ nhận/trả phòng, chính sách hủy và điều kiện thanh toán riêng.
          Bạn có thể xem chi tiết trên trang khách sạn và phần tóm tắt trước khi xác nhận đặt.</p>
          <p>Với đơn đã tạo, mở Đơn đặt phòng để xem trạng thái thanh toán, gửi yêu cầu hủy/đổi lịch hoặc liên hệ hỗ trợ.</p>
          <Link to="/my-bookings" className="sh-button sh-button--teal">Xem đơn đặt phòng</Link></div>
      </PopupDialog>}
    </div>
  );
}