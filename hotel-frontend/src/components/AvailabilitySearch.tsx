import { usePopupMessage } from './RealtimeToast';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { searchAvailability } from '../services/availability.service';
import { useAuthStore } from '../stores/auth.store';
import type {
  AvailabilityResponse,
  BookingDraft,
} from '../types/availability.types';
import './AvailabilitySearch.css';

interface AvailabilitySearchProps {
  hotelId: string;
}

function getToday(): string {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function addDays(dateString: string, numberOfDays: number): string {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + numberOfDays);

  return date.toISOString().slice(0, 10);
}

// Format only the display. API requests and date comparisons keep YYYY-MM-DD.
function formatDateVN(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

function VietnameseDateInput({ id, value, min, onChange }: {
  id: string;
  value: string;
  min: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="availability-date-control">
      <span className="availability-date-display" aria-hidden="true">
        {value ? formatDateVN(value) : 'dd/mm/yyyy'}
      </span>
      <svg className="availability-date-icon" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"
        strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M7 3v4m10-4v4M3 10h18" />
      </svg>
      <input
        id={id}
        type="date"
        lang="vi-VN"
        min={min}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onClick={(event) => {
          // Keep native calendar support, including mobile browsers.
          try { event.currentTarget.showPicker?.(); } catch { /* native fallback */ }
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          try {
            if (event.currentTarget.showPicker) {
              event.currentTarget.showPicker();
              event.preventDefault();
            }
          } catch { /* native keyboard handling */ }
        }}
        required
      />
    </div>
  );
}

function formatCurrency(value: string | number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
  }).format(Number(value));
}

export default function AvailabilitySearch({ hotelId }: AvailabilitySearchProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const accessToken = useAuthStore((state) => state.accessToken);

  const today = getToday();
  const search = new URLSearchParams(location.search);
  const requestedIn = search.get('checkIn') ?? '';
  const requestedOut = search.get('checkOut') ?? '';
  const validDate = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(new Date(value + 'T00:00:00Z').getTime()) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  const initialIn =
    validDate(requestedIn) && requestedIn >= today ? requestedIn : addDays(today, 1);
  const initialOut =
    validDate(requestedOut) && requestedOut > initialIn
      ? requestedOut
      : addDays(initialIn, 1);
  const requestedAdults = Number(search.get('adults') ?? 2);
  const requestedChildren = Number(search.get('children') ?? 0);
  // Tìm tồn kho và giá cho một phòng; chọn số lượng từng hạng ở kết quả.
  const roomCount = 1;
  const [selectionCounts, setSelectionCounts] = useState<Record<string, number>>({});
  function changeSelection(id: string, delta: number, available: number) {
    setSelectionCounts((previous) => {
      const current = previous[id] ?? 0;
      const total = Object.values(previous).reduce((sum, count) => sum + count, 0);
      const limit = Math.min(available, 10 - total + current);
      return { ...previous, [id]: Math.max(0, Math.min(limit, current + delta)) };
    });
  }


  const [checkIn, setCheckIn] = useState<string>(initialIn);

  const [checkOut, setCheckOut] = useState<string>(initialOut);

  const [adults, setAdults] = useState<number>(
    Number.isInteger(requestedAdults) && requestedAdults >= 1 && requestedAdults <= 20
      ? requestedAdults
      : 2,
  );

  const [children, setChildren] = useState<number>(
    Number.isInteger(requestedChildren) &&
      requestedChildren >= 0 &&
      requestedChildren <= 20
      ? requestedChildren
      : 0,
  );

  const [result, setResult] = useState<AvailabilityResponse | null>(null);

  const [loading, setLoading] = useState<boolean>(false);

  const [, setError] = usePopupMessage('error');

  const criteriaKey = JSON.stringify({
    hotelId,
    checkIn,
    checkOut,
    adults,
    children,
    roomCount,
  });
  const latestCriteria = useRef(criteriaKey);
  latestCriteria.current = criteriaKey;
  useEffect(() => {
    setResult(null);
    setSelectionCounts({});
  }, [criteriaKey]);
  useEffect(() => {
    if (location.hash !== '#availability-search') return;
    const frame = window.requestAnimationFrame(() =>
      document
        .getElementById('availability-search')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
    return () => window.cancelAnimationFrame(frame);
  }, [hotelId, location.hash]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    setError('');
    setResult(null);
    setSelectionCounts({});

    if (!checkIn || !checkOut) {
      setError('Vui lòng chọn ngày nhận và trả phòng.');
      return;
    }

    if (checkIn < today) {
      setError('Ngày nhận phòng không được ở quá khứ.');
      return;
    }

    if (checkOut <= checkIn) {
      setError('Ngày trả phòng phải sau ngày nhận phòng.');
      return;
    }

    try {
      setLoading(true);

      const response = await searchAvailability({
        hotelId,
        checkIn,
        checkOut,
        adults,
        children,
        roomCount,
      });

      if (latestCriteria.current === criteriaKey) setResult(response);
    } catch (requestError: unknown) {
      if (latestCriteria.current !== criteriaKey) return;
      const errorResponse = requestError as {
        response?: {
          data?: {
            message?: string | string[];
          };
        };
      };

      const message = errorResponse.response?.data?.message;

      if (Array.isArray(message)) {
        setError(message.join(', '));
      } else {
        setError(message ?? 'Không thể tìm phòng trống. Vui lòng thử lại.');
      }
    } finally {
      setLoading(false);
    }
  }

  const selections = (result?.data ?? []).flatMap((roomType) => {
    const count = selectionCounts[roomType.id] ?? 0;
    return count > 0 ? [{ roomType, roomCount: count }] : [];
  });
  const selectedCount = selections.reduce((total, item) => total + item.roomCount, 0);
  const selectedTotal = selections.reduce((total, item) =>
    total + Math.round(Number(item.roomType.estimatedSubtotal) * 100) * item.roomCount,
  0) / 100;

  function handleContinue(): void {
    if (!result || selections.length === 0 || selectedCount > 10) {
      setError('Vui lòng chọn từ 1 đến 10 phòng để tiếp tục.');
      return;
    }

    const bookingDraft: BookingDraft = {
      hotel: result.hotel,
      roomType: selections[0].roomType,
      selections,
      criteria: { ...result.criteria, roomCount: selectedCount },
    };

    sessionStorage.setItem('bookingDraft', JSON.stringify(bookingDraft));

    if (!accessToken) {
      navigate('/login', {
        state: {
          from: '/booking/checkout',
          message: 'Vui lòng đăng nhập để tiếp tục đặt phòng.',
          previousPath: location.pathname,
        },
      });

      return;
    }

    navigate('/booking/checkout');
  }

  return (
    <section className="availability-section" id="availability-search">
      <div className="availability-heading">
        <div>
          <span className="availability-label">Đặt phòng</span>

          <h2>Tìm phòng phù hợp</h2>

          <p>Chọn lịch ở và số khách mỗi phòng, sau đó chọn số lượng từng hạng phòng. Tối đa 10 phòng trong một đơn.</p>
        </div>
      </div>

      <form className="availability-form" onSubmit={handleSubmit}>
        <div className="availability-field">
          <label htmlFor="checkIn">Ngày nhận phòng</label>

          <VietnameseDateInput
            id="checkIn"
            min={today}
            value={checkIn}
            onChange={(value) => {
              setCheckIn(value);
              if (value && (!checkOut || checkOut <= value)) {
                setCheckOut(addDays(value, 1));
              }
            }}
          />
        </div>

        <div className="availability-field">
          <label htmlFor="checkOut">Ngày trả phòng</label>

          <VietnameseDateInput
            id="checkOut"
            min={checkIn ? addDays(checkIn, 1) : addDays(today, 1)}
            value={checkOut}
            onChange={setCheckOut}
          />
        </div>

        <div className="availability-field">
          <label htmlFor="adults">Người lớn / phòng</label>

          <input
            id="adults"
            type="number"
            min={1}
            max={20}
            value={adults}
            onChange={(event) => setAdults(Number(event.target.value))}
            required
          />
        </div>

        <div className="availability-field">
          <label htmlFor="children">Trẻ em / phòng</label>

          <input
            id="children"
            type="number"
            min={0}
            max={20}
            value={children}
            onChange={(event) => setChildren(Number(event.target.value))}
          />
        </div>

        <button className="availability-submit-button" type="submit" disabled={loading}>
          {loading ? 'Đang tìm phòng...' : 'Kiểm tra phòng trống'}
        </button>
      </form>

      {result && (
        <div className="availability-results">
          <div className="availability-summary">
            <div>
              <strong>{result.data.length} hạng phòng</strong> phù hợp
            </div>

            <span>
              {result.criteria.nights} đêm · Mỗi phòng: {result.criteria.adults} người lớn
              {result.criteria.children > 0
                ? ` · ${result.criteria.children} trẻ em`
                : ''}
            </span>
          </div>

          {result.data.length === 0 ? (
            <div className="availability-empty">
              Không còn phòng phù hợp với yêu cầu của bạn. Hãy thử ngày hoặc số lượng
              khách khác.
            </div>
          ) : (
            <div className="available-room-list">
              {result.data.map((roomType) => {
                const thumbnail = roomType.images[0];

                return (
                  <article className="available-room-card" key={roomType.id}>
                    <div className="available-room-image">
                      {thumbnail ? (
                        <img
                          src={thumbnail.url}
                          alt={thumbnail.altText ?? roomType.name}
                          loading="lazy"
                        />
                      ) : (
                        <div className="room-image-placeholder">Chưa có hình ảnh</div>
                      )}
                    </div>

                    <div className="available-room-content">
                      <div className="available-room-main">
                        <h3>{roomType.name}</h3>

                        {roomType.description && <p>{roomType.description}</p>}

                        <div className="room-information">
                          <span>{roomType.maxAdults} người lớn</span>

                          <span>{roomType.maxChildren} trẻ em</span>

                          <span>{roomType.bedCount} giường</span>

                          {roomType.areaSqm && <span>{roomType.areaSqm} m²</span>}
                        </div>

                        {roomType.amenities.length > 0 && (
                          <div className="room-amenities">
                            {roomType.amenities.slice(0, 5).map((amenity) => (
                              <span key={amenity.id}>{amenity.name}</span>
                            ))}
                          </div>
                        )}

                        <div className="available-room-count">
                          Còn {roomType.availableRoomCount} phòng
                        </div>
                      </div>

                      <div className="available-room-price">
                        <span>Giá trung bình / đêm / phòng</span>

                        <strong>
                          {formatCurrency(
                            roomType.averageNightlyPrice ?? roomType.basePrice,
                          )}
                        </strong>

                        <small>
                          Tổng {result.criteria.nights} đêm ×{' '}
                          {result.criteria.roomCount ?? 1} phòng
                        </small>

                        <b>{formatCurrency(roomType.estimatedSubtotal)}</b>

                        {roomType.nightlyPrices && (
                          <details className="night-price-breakdown">
                            <summary>Xem giá từng đêm</summary>
                            {roomType.nightlyPrices.map((night) => (
                              <p key={night.date}>
                                {formatDateVN(night.date)}:{' '}
                                <strong>{formatCurrency(night.price)}</strong> / phòng
                              </p>
                            ))}
                          </details>
                        )}
                        <div className="room-selection-control">
                          <span>SỐ LƯỢNG PHÒNG</span>
                          <div className="room-quantity-stepper" role="group"
                            aria-label={`Số phòng ${roomType.name}`}>
                            <button type="button" aria-label={`Giảm phòng ${roomType.name}`}
                              disabled={!(selectionCounts[roomType.id] ?? 0)}
                              onClick={() => changeSelection(roomType.id, -1,
                                roomType.availableRoomCount)}>−</button>
                            <output aria-live="polite">{selectionCounts[roomType.id] ?? 0}</output>
                            <button type="button" aria-label={`Thêm phòng ${roomType.name}`}
                              disabled={selectedCount >= 10 ||
                                (selectionCounts[roomType.id] ?? 0) >= roomType.availableRoomCount}
                              onClick={() => changeSelection(roomType.id, 1,
                                roomType.availableRoomCount)}>+</button>
                          </div>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {selections.length > 0 && (
            <section className="room-selection-basket" aria-label="Phòng đã chọn">
              <div>
                <h3>Phòng đã chọn</h3>
                <p>Cùng khách sạn và lịch lưu trú · Thanh toán chung một đơn</p>
              </div>
              <ul>
                {selections.map((item) => (
                  <li key={item.roomType.id}>
                    <span>{item.roomType.name} × {item.roomCount} phòng</span>
                    <strong>{formatCurrency(
                      Math.round(Number(item.roomType.estimatedSubtotal) * 100) *
                      item.roomCount / 100,
                    )}</strong>
                    <button
                      type="button"
                      aria-label={`Bỏ chọn ${item.roomType.name}`}
                      onClick={() => setSelectionCounts((previous) => ({
                        ...previous, [item.roomType.id]: 0,
                      }))}
                    >Bỏ chọn</button>
                  </li>
                ))}
              </ul>
              <div className="room-selection-basket-total">
                <span>{selectedCount} phòng · {result.criteria.nights} đêm</span>
                <strong>{formatCurrency(selectedTotal)}</strong>
              </div>
              <small>Giá dự kiến trước mã giảm giá. Giá và phòng trống được kiểm tra lại khi giữ phòng.</small>
              <button type="button" onClick={handleContinue}>
                Tiếp tục đặt {selectedCount} phòng →
              </button>
            </section>
          )}
        </div>
      )}
    </section>
  );
}
