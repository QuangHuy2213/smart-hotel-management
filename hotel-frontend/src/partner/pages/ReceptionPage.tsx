import SearchableHotelSelect from '../../components/SearchableHotelSelect';
import BookingRepresentativesDialog from '../../components/BookingRepresentativesDialog';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { StaffBookingLookupDialog } from '../../components/BookingQrDialog';
import {
  confirmPopup,
  notifyPopup,
  PopupDialog,
} from '../../components/RealtimeToast';
import { useAuthStore } from '../../stores/auth.store';
import {
  BOOKING_STATUS_LABELS,
  formatBookingMoney,
  getAdminApiError,
  performBookingAction,
} from '../../admin/services/admin.service';
import {
  getAdminHotels,
  type AdminHotel,
} from '../../admin/services/hotel-admin.service';
import { changeAdminRoomStatus } from '../../admin/services/room-admin.service';
import BookingProductUsagePanel from '../../admin/components/BookingProductUsagePanel';
import BookingGuestsPanel from '../../admin/components/BookingGuestsPanel';
import { HotelChargePolicyDialog, StayChargesPanel } from '../components/ChargeDialogs';
import {
  CancelRefundDialog, EditStayDialog,
} from '../components/StayReservationDialogs';
import {
  changeFrontDeskStay,
  collectFrontDeskReceipt,
  createDirectBooking,
  displayStayTime,
  getFrontDeskStay,
  getCashbook,
  exportCashbookCsv,
  CASHBOOK_METHOD_LABELS,
  CASHBOOK_PURPOSE_LABELS,
  getDeskBookingList,
  getTransferOptions,
  extendFrontDeskStay,
  getRoomBoard,
  inputToIso,
  quoteStay,
  RECEIPT_METHOD_LABELS,
  searchStayGuests,
  STAY_UNIT_LABELS,
  transferStayRoom,
  vietnamInput,
  type DirectBookingInput,
  type CashbookQuery,
  type CashbookReport,
  type DeskBookingList,
  type DeskBookingQuery,
  type DeskDateMode,
  type FrontDeskRoom,
  type FrontDeskStay,
  type GuestHistory,
  type ReceiptMethod,
  type RoomBoard,
  type RoomSelection,
  type StayGuest,
  type StayQuote,
  type StayQuoteInput,
  type StayUnit,
  type TransferOptions,
} from '../services/front-desk.service';
import './ReceptionPage.css';

type RoomState = 'READY' | 'RESERVED' | 'OCCUPIED' | 'CLEANING' | 'BLOCKED';
const STATES: { value: RoomState; label: string; mark: string }[] = [
  { value: 'READY', label: 'Phòng trống', mark: '⌂' },
  { value: 'RESERVED', label: 'Đã đặt / giữ chỗ', mark: '◷' },
  { value: 'OCCUPIED', label: 'Đang lưu trú', mark: '●' },
  { value: 'CLEANING', label: 'Chờ dọn', mark: '✦' },
  { value: 'BLOCKED', label: 'Ngừng phục vụ', mark: '⊘' },
];
const TIME_ZONE = 'Giờ Việt Nam (UTC+7)';
function roomState(room: FrontDeskRoom): RoomState {
  if (!room.isActive || !room.roomType.isActive ||
    ['MAINTENANCE', 'OUT_OF_SERVICE'].includes(room.status)) return 'BLOCKED';
  if (room.status === 'OCCUPIED' || room.stays.some((stay) => stay.status === 'CHECKED_IN'))
    return 'OCCUPIED';
  if (room.blockingTasks?.some(task => task.kind === 'MAINTENANCE')) return 'BLOCKED';
  if (room.status === 'CLEANING' || room.blockingTasks?.length) return 'CLEANING';
  if (room.stays.length) return 'RESERVED';
  return 'READY';
}
function activeStay(room: FrontDeskRoom) {
  return room.stays.find((stay) => stay.status === 'CHECKED_IN') ?? room.stays[0];
}
function money(value: string | number | null | undefined) {
  return formatBookingMoney(value == null ? '0' : String(value));
}
function tomorrowCheckout() {
  const today = vietnamInput(new Date()).slice(0, 10);
  const next = new Date(`${today}T12:00:00+07:00`);
  next.setTime(next.getTime() + 86400000);
  return vietnamInput(next);
}
function nextRequest(
  ref: { current: { body: string; id: string } | null }, body: unknown,
) {
  const fingerprint = JSON.stringify(body);
  if (!ref.current || ref.current.body !== fingerprint)
    ref.current = { body: fingerprint, id: crypto.randomUUID() };
  return ref.current.id;
}

export default function ReceptionPage() {
  const userId = useAuthStore((state) => state.user?.id);
  const [params, setParams] = useSearchParams();
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  const [board, setBoard] = useState<RoomBoard | null>(null);
  const [date, setDate] = useState(vietnamInput(new Date()).slice(0, 10));
  const [search, setSearch] = useState('');
  const [floor, setFloor] = useState('ALL');
  const [typeId, setTypeId] = useState('ALL');
  const [filter, setFilter] = useState<RoomState | 'ALL'>('ALL');
  const [view, setView] = useState<'GRID' | 'TIMELINE' | 'LIST'>('GRID');
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [cashbookOpen, setCashbookOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [selectedStay, setSelectedStay] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState<string | null>(null);
  const cleanLock = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setHotels([]); setHotelId(''); setBoard(null);
    async function loadHotels() {
      try {
        const all: AdminHotel[] = [];
        let page = 1;
        while (!controller.signal.aborted) {
          const response = await getAdminHotels({ page, limit: 50 }, controller.signal);
          all.push(...response.data);
          if (page >= response.meta.totalPages) break;
          page++;
        }
        if (controller.signal.aborted) return;
        setHotels(all);
        const stored = localStorage.getItem(`front-desk-hotel:${userId}`);
        setHotelId(all.find((hotel) => hotel.id === stored)?.id ?? all[0]?.id ?? '');
        if (!all.length) setLoading(false);
      } catch (error) {
        if (!controller.signal.aborted) {
          notifyPopup(getAdminApiError(error), { kind: 'error' }); setLoading(false);
        }
      }
    }
    void loadHotels();
    return () => controller.abort();
  }, [userId]);

  useEffect(() => {
    if (!hotelId) return;
    localStorage.setItem(`front-desk-hotel:${userId}`, hotelId);
    if (view === 'LIST') { setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true); setBoard(null);
    const from = new Date(`${date}T00:00:00+07:00`);
    const to = new Date(from.getTime() + 86400000);
    void getRoomBoard(hotelId, from.toISOString(), to.toISOString(), controller.signal)
      .then((data) => { if (!controller.signal.aborted) setBoard(data); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [hotelId, date, reload, userId, view]);

  useEffect(() => {
    setFloor('ALL'); setTypeId('ALL'); setPolicyOpen(false);
    setCashbookOpen(false);
    setBookingOpen(false); setSelectedRoom(null);
  }, [hotelId]);

  useEffect(() => {
    if (!hotelId) return;
    const next = new URLSearchParams(params);
    let changed = false;
    if (params.get('create') === '1') {
      if (view === 'LIST') { setBoard(null); setView('GRID'); }
      setBookingOpen(true); setSelectedRoom(null);
      next.delete('create'); changed = true;
    }
    if (changed) setParams(next, { replace: true });
  }, [hotelId, params, setParams, view]);

  const requestedBookingId = params.get('bookingId');
  const requestedHotelId = params.get('hotelId');
  useEffect(() => {
    if (!requestedBookingId || !hotels.length) return;
    const controller = new AbortController();
    void getFrontDeskStay(requestedBookingId, controller.signal)
      .then((stay) => {
        if (controller.signal.aborted) return;
        if (!hotels.some((hotel) => hotel.id === stay.hotelId)) {
          throw new Error('Bạn không có quyền quản lý khách sạn của đơn này.');
        }
        setHotelId(stay.hotelId);
        setDate(vietnamInput(new Date(stay.arrivalAt)).slice(0, 10));
        setSelectedStay(stay.id);
        setReload((value) => value + 1);
      })
      .catch((error: unknown) => { if (!controller.signal.aborted) notifyPopup(getAdminApiError(error), { kind: 'error' }); })
      .finally(() => {
        if (!controller.signal.aborted) setParams((current) => {
          const next = new URLSearchParams(current); next.delete('bookingId'); next.delete('hotelId'); return next;
        }, { replace: true });
      });
    return () => controller.abort();
  }, [requestedBookingId, hotels, setParams]);

  useEffect(() => {
    if (!requestedHotelId || requestedBookingId || !hotels.length) return;
    if (hotels.some((hotel) => hotel.id === requestedHotelId)) {
      setSelectedStay(null); setHotelId(requestedHotelId);
    }
    setParams((current) => { const next = new URLSearchParams(current); next.delete('hotelId'); return next; }, { replace: true });
  }, [requestedHotelId, requestedBookingId, hotels, setParams]);

  useEffect(() => {
    if (!hotelId) return;
    const refresh = () => setReload((value) => value + 1);
    const events = ['realtime:booking-confirmed', 'realtime:booking-cancelled',
      'realtime:booking-checked-in', 'realtime:booking-checked-out',
      'realtime:booking-room-transferred', 'realtime:payment-success'];
    events.forEach((event) => window.addEventListener(event, refresh));
    const timer = window.setInterval(refresh, 60000);
    return () => {
      events.forEach((event) => window.removeEventListener(event, refresh));
      window.clearInterval(timer);
    };
  }, [hotelId]);

  const rooms = board?.rooms ?? [];
  const floors = [...new Set(rooms.map((room) => String(room.floor ?? 'NONE')))];
  const types = [...new Map(rooms.map((room) => [room.roomType.id, room.roomType.name])).entries()];
  const counts = Object.fromEntries(STATES.map((state) =>
    [state.value, rooms.filter((room) => roomState(room) === state.value).length],
  ));
  const filtered = rooms.filter((room) => {
    const text = [room.number, room.name, room.zone, room.roomType.name,
    ...room.stays.flatMap((stay) => [stay.code, stay.guest.name, stay.guest.phone])]
      .join(' ').toLocaleLowerCase('vi-VN');
    return (floor === 'ALL' || String(room.floor ?? 'NONE') === floor) &&
      (typeId === 'ALL' || room.roomType.id === typeId) &&
      (filter === 'ALL' || roomState(room) === filter) &&
      text.includes(search.trim().toLocaleLowerCase('vi-VN'));
  });
  const grouped = [...new Set(filtered.map((room) => room.floor))].map((level) => ({
    floor: level, rooms: filtered.filter((room) => room.floor === level),
  }));
  const hotel = hotels.find((item) => item.id === hotelId);

  function openBooking(roomId: string | null = null) {
    if (view === 'LIST') { setBoard(null); setView('GRID'); }
    setSelectedRoom(roomId); setBookingOpen(true);
  }
  async function finishCleaning(room: FrontDeskRoom) {
    if (cleanLock.current) return;
    if (!await confirmPopup(`Phòng ${room.number} đã được dọn sạch và sẵn sàng nhận khách?`, {
      confirmLabel: 'Xác nhận đã dọn',
    })) return;
    cleanLock.current = true; setCleaning(room.id);
    try {
      await changeAdminRoomStatus(room.id, 'AVAILABLE');
      notifyPopup(`Phòng ${room.number} đã sẵn sàng.`, { kind: 'success' });
      setReload((value) => value + 1);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
      setReload(value => value + 1);
    }
    finally { cleanLock.current = false; setCleaning(null); }
  }

  return <main className="fd-page pms-page pms-reception">
    <header className="fd-hero">
      <div className="fd-hero-copy">
        
        <h1>Lễ tân & sơ đồ phòng</h1>
        <p>Đặt tại quầy, nhận khách và thanh toán trong một không gian làm việc.</p>
      </div>
      <div className="fd-hero-actions">
        <span className="fd-live"><i /> {TIME_ZONE}</span>
        <button type="button" className="partner-quick-lookup" disabled={Boolean(requestedBookingId)} onClick={() => setLookupOpen(true)}>
          Tra cứu mã booking / QR
        </button>
        <details className="management-tools-menu"
          onClick={(event) => {
            if (event.target instanceof Element &&
              event.target.closest('button')) event.currentTarget.open = false;
          }}>
          <summary>Công cụ khác ···</summary>
        <div className="fd-hero-tools">
          <button type="button" className="fd-policy-trigger" disabled={!hotelId}
            onClick={() => setCashbookOpen(true)}>▤ Sổ thu / hoàn tiền</button>
          <button type="button" className="fd-policy-trigger" disabled={!hotelId}
            onClick={() => setPolicyOpen(true)}>⚙ Cấu hình phụ thu</button>
        </div>
        </details>
        <button type="button" className="fd-primary fd-primary-white"
          disabled={!hotelId || hotel?.status !== 'ACTIVE' ||
            (view !== 'LIST' && !board)} onClick={() => openBooking()}>
          <b>＋</b> Đặt / nhận phòng nhanh
        </button>
      </div>
    </header>

    <section className="fd-toolbar" aria-label="Bộ lọc sơ đồ phòng">
      <label className="fd-hotel-select">Khách sạn
        <SearchableHotelSelect value={hotelId} disabled={Boolean(requestedBookingId)} onChange={(event) => { setSelectedStay(null); setHotelId(event.target.value); }}>
          {!hotels.length && <option value="">Chưa có khách sạn được cấp quyền</option>}
          {hotels.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </SearchableHotelSelect>
      </label>
      {view !== 'LIST' && <label>Ngày xem<input type="date" value={date}
        onChange={(event) => { if (event.target.value) setDate(event.target.value); }} /></label>}
      {view !== 'LIST' && <label className="fd-search">Tìm phòng / khách / mã booking
        <input value={search} onChange={(event) => setSearch(event.target.value)}
          placeholder="Ví dụ: P.101, Nguyễn An, FD..." />
      </label>}
      <button type="button" className="fd-button" disabled={loading}
        onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button>
    </section>

    <div className="fd-workspace-switch">
      <span>Không gian làm việc của lễ tân</span>
      <div className="fd-view-switch" aria-label="Chế độ làm việc">
        <button type="button" className={view === 'GRID' ? 'active' : ''}
          onClick={() => setView('GRID')}>▦ Sơ đồ phòng</button>
        <button type="button" className={view === 'TIMELINE' ? 'active' : ''}
          onClick={() => setView('TIMELINE')}>▥ Theo giờ</button>
        <button type="button" className={view === 'LIST' ? 'active' : ''}
          onClick={() => setView('LIST')}>▤ Danh sách booking</button>
      </div>
    </div>

    {view === 'LIST' ? <DeskReservationList key={hotelId}
      hotelId={hotelId} hotelName={hotel?.name ?? ''} reload={reload}
      onOpen={setSelectedStay} /> : <div className="fd-content-layout">
      <aside className="fd-filters">
        <details className="management-room-filters">
          <summary>Bộ lọc phòng
            <span>Tầng, hạng phòng và trạng thái</span>
          </summary>
          <div className="management-room-filter-fields">
        <label>Tầng / lầu<select value={floor} onChange={(event) => setFloor(event.target.value)}>
          <option value="ALL">Tất cả tầng</option>
          {floors.map((item) => <option key={item} value={item}>
            {item === 'NONE' ? 'Chưa phân tầng' : `Tầng ${item}`}</option>)}
        </select></label>
        <label>Hạng phòng<select value={typeId} onChange={(event) => setTypeId(event.target.value)}>
          <option value="ALL">Tất cả hạng phòng</option>
          {types.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <h3>Trạng thái</h3>
        <button className={`fd-filter ${filter === 'ALL' ? 'selected' : ''}`}
          type="button" onClick={() => setFilter('ALL')}>Tất cả phòng <b>{rooms.length}</b></button>
        {STATES.map((state) => <button key={state.value} type="button"
          className={`fd-filter ${filter === state.value ? 'selected' : ''}`}
          onClick={() => setFilter(state.value)}>
          <span><i className={`fd-dot fd-dot--${state.value.toLowerCase()}`} />{state.label}</span>
          <b>{counts[state.value] ?? 0}</b>
        </button>)}
        <div className="fd-filter-help"><b>Quản lý phòng vật lý</b>
          <p>Thêm phòng, sửa thông tin, phân tầng và cấu hình trạng thái.</p>
          <Link to="/partner/inventory/rooms">Mở danh mục phòng →</Link>
        </div>
          </div>
        </details>
      </aside>

      <section className="fd-board">
        <div className="fd-board-heading">
          <div><h2>{hotel?.name ?? 'Sơ đồ phòng'}</h2>
            <span>{filtered.length} / {rooms.length} phòng · {board
              ? `Cập nhật ${displayStayTime(board.generatedAt)}` : 'Đang tải dữ liệu'}</span></div>
        </div>
        <div className="fd-summary-strip">
          {STATES.slice(0, 4).map((state) => <button type="button" key={state.value}
            onClick={() => setFilter(filter === state.value ? 'ALL' : state.value)}>
            <i className={`fd-dot fd-dot--${state.value.toLowerCase()}`} />
            {state.label}<strong>{counts[state.value] ?? 0}</strong>
          </button>)}
        </div>
        {loading ? <div className="fd-empty" role="status">Đang tải sơ đồ phòng...</div>
          : !board ? <div className="fd-empty">Chọn khách sạn để xem phòng hoặc nhấn Làm mới.</div>
            : !filtered.length ? <div className="fd-empty">Không có phòng phù hợp bộ lọc.</div>
              : view === 'TIMELINE' ? <div className="fd-timeline-scroll">
                <div className="fd-timeline">
                  <div className="fd-timeline-head"><b>Phòng</b><div>
                    {[0, 4, 8, 12, 16, 20, 24].map((hour) => <span key={hour}>{hour}:00</span>)}
                  </div></div>
                  {filtered.map((room) => <div className="fd-timeline-row" key={room.id}>
                    <button type="button" onClick={() => {
                      const stay = activeStay(room);
                      if (stay) setSelectedStay(stay.id); else if (room.available) openBooking(room.id);
                    }}>{room.number}<small>{room.roomType.name}</small></button>
                    <div className={`fd-time-track fd-time-track--${roomState(room).toLowerCase()}`}>
                      {room.occupancy.map((segment) => {
                        const start = new Date(board.from).getTime();
                        const span = new Date(board.to).getTime() - start;
                        const left = Math.max(0, (new Date(segment.from).getTime() - start) / span * 100);
                        const right = Math.min(100, (new Date(segment.to).getTime() - start) / span * 100);
                        return <button key={segment.id} type="button"
                          className={`fd-time-stay fd-time-stay--${segment.status.toLowerCase()}${segment.current ? '' : ' fd-time-stay--history'}`}
                          style={{ left: `${Math.min(99, left)}%`, width: `${Math.max(1, right - left)}%` }}
                          onClick={() => setSelectedStay(segment.bookingId)}
                          title={`${segment.guestName} · ${segment.code} · ${displayStayTime(segment.from)} → ${displayStayTime(segment.to)}`}>
                          {segment.guestName}{!segment.current && ' · Đã chuyển'}</button>;
                      })}
                    </div>
                  </div>)}
                </div>
              </div> : grouped.map((group) => <section key={String(group.floor)} className="fd-floor-group">
                <h3>{group.floor == null ? 'Chưa phân tầng' : `Tầng ${group.floor}`}
                  <span>{group.rooms.length} phòng</span></h3>
                <div className="fd-room-grid">
                  {group.rooms.map((room) => {
                    const state = roomState(room);
                    const stay = activeStay(room);
                    return <article key={room.id} className={`fd-room-card fd-room-card--${state.toLowerCase()}`}>
                      <div className="fd-room-card-head">
                        <strong>{room.number}</strong>
                        <span>{STATES.find((item) => item.value === state)?.label}</span>
                      </div>
                      <div className="fd-room-name">{room.name || room.roomType.name}</div>
                      {room.name && <small>{room.roomType.name}</small>}
                      <div className="fd-room-main">
                        {stay ? <>
                          <b>{stay.guest.name || 'Khách giữ chỗ'}</b>
                          <span>{stay.code} · {stay.origin === 'FRONT_DESK' ? 'Tại quầy' : 'Website'}</span>
                          <span>Nhận: {displayStayTime(stay.arrivalAt)}</span>
                          <span>Trả: {displayStayTime(stay.departureAt)}</span>
                          <em>Còn thu: {money(stay.totals.due)}</em>
                        </> : <>
                          <span className="fd-room-symbol" aria-hidden="true">{STATES.find((item) => item.value === state)?.mark}</span>
                          <b>{state === 'READY' ? money(room.roomType.basePrice) :
                            state === 'CLEANING' ? 'Cần dọn phòng' : 'Chưa sẵn sàng'}</b>
                          <span>{state === 'READY' ? 'mỗi đêm · giá hạng phòng' : 'Cập nhật trạng thái trước khi nhận khách'}</span>
                        </>}
                      </div>
                      <footer className="fd-room-footer">
                        <span>{room.roomType.maxAdults} người lớn · {room.roomType.bedCount} giường</span>
                        {stay ? <button type="button" onClick={() => setSelectedStay(stay.id)}>Chi tiết →</button>
                          : state === 'READY' ? <button type="button" disabled={hotel?.status !== 'ACTIVE' || !room.available}
                            onClick={() => openBooking(room.id)}>＋ Đặt / nhận</button>
                            : state === 'CLEANING' && !room.blockingTasks?.length ? <button type="button" disabled={cleaning !== null}
                              onClick={() => void finishCleaning(room)}>
                              {cleaning === room.id ? 'Đang lưu...' : 'Đã dọn xong'}</button>
                              : room.blockingTasks?.length ? <Link to={`/partner/room-operations?hotelId=${encodeURIComponent(hotelId)}&room=${encodeURIComponent(room.number)}`}>Xử lý công việc →</Link>
                              : <Link to="/partner/inventory/rooms">Quản lý →</Link>}
                      </footer>
                    </article>;
                  })}
                </div>
              </section>)}
      </section>
    </div>}

    {bookingOpen && board && <QuickBookingDialog
      hotelId={hotelId} hotelName={hotel?.name ?? ''} rooms={rooms}
      initialRoomId={selectedRoom}
      onClose={() => setBookingOpen(false)}
      onSaved={(stay) => {
        setBookingOpen(false); setSelectedStay(stay.id);
        setDate(stay.arrivalAt ? vietnamInput(new Date(stay.arrivalAt)).slice(0, 10) : date);
        setReload((value) => value + 1);
      }}
    />}
    {policyOpen && hotelId && <HotelChargePolicyDialog
      key={hotelId} hotelId={hotelId} hotelName={hotel?.name ?? 'Khách sạn'}
      onClose={() => setPolicyOpen(false)} />}
    {cashbookOpen && hotelId && <CashbookDialog key={hotelId}
      hotelId={hotelId} hotelName={hotel?.name ?? 'Khách sạn'}
      onClose={() => setCashbookOpen(false)}
      onOpen={(id) => { setCashbookOpen(false); setSelectedStay(id); }} />}
    {lookupOpen && <StaffBookingLookupDialog onClose={() => setLookupOpen(false)}
      onOpen={(id) => { setLookupOpen(false); setParams((current) => {
        const next = new URLSearchParams(current); next.delete('hotelId'); next.set('bookingId', id); return next;
      }); }} />}
    {selectedStay && <StayDialog key={selectedStay} id={selectedStay}
      onClose={() => setSelectedStay(null)}
      onChanged={() => setReload((value) => value + 1)} />}
  </main>;
}

function CashbookDialog({ hotelId, hotelName, onClose, onOpen }: {
  hotelId: string; hotelName: string;
  onClose: () => void; onOpen: (id: string) => void;
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const today = vietnamInput(new Date()).slice(0, 10);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [range, setRange] = useState({ from: today, to: today });
  const [flow, setFlow] = useState<CashbookQuery['flow']>('ALL');
  const [method, setMethod] = useState<CashbookQuery['method']>('ALL');
  const [purpose, setPurpose] = useState<CashbookQuery['purpose']>('ALL');
  const [operatorId, setOperatorId] = useState('');
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [result, setResult] = useState<{ key: string; value: CashbookReport } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const query = useMemo<CashbookQuery>(() => ({
    hotelId, ...range, flow, method, purpose,
    ...(operatorId && { operatorId }), ...(term && { search: term }),
  }), [hotelId, range, flow, method, purpose, operatorId, term]);
  const key = JSON.stringify(query);
  const report = result?.key === key ? result.value : null;

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(search.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setFailed(false); setPage(1);
    void getCashbook(query, controller.signal).then((value) => {
      if (!controller.signal.aborted) setResult({ key, value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFailed(true); setResult(null);
        notifyPopup(getAdminApiError(error), { kind: 'error' });
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query, key, reload]);

  function applyRange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const start = new Date(from + 'T00:00:00Z');
    const end = new Date(to + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) ||
      !Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) ||
      start.toISOString().slice(0, 10) !== from || end.toISOString().slice(0, 10) !== to ||
      end < start || end.getTime() - start.getTime() > 30 * 86400000) {
      notifyPopup('Chọn khoảng ngày hợp lệ, tối đa 31 ngày gồm hai đầu.',
        { kind: 'warning' }); return;
    }
    setRange({ from, to });
  }

  function quickRange(days: number, yesterday = false) {
    const ending = new Date(Date.now() - (yesterday ? 86400000 : 0));
    const last = vietnamInput(ending).slice(0, 10);
    const first = vietnamInput(new Date(ending.getTime() - (days - 1) * 86400000))
      .slice(0, 10);
    setFrom(first); setTo(last); setRange({ from: first, to: last });
  }

  function reset() {
    setFlow('ALL'); setMethod('ALL'); setPurpose('ALL');
    setOperatorId(''); setSearch(''); setTerm(''); quickRange(1);
  }

  function download() {
    if (!report || loading) return;
    try {
      exportCashbookCsv(report);
      notifyPopup(`Đã tạo CSV gồm ${report.rows.length} khoản thu / hoàn theo bộ lọc.`,
        { kind: 'success' });
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
  }

  const pages = Math.max(1, Math.ceil((report?.rows.length ?? 0) / limit));
  const rows = report?.rows.slice((page - 1) * limit, page * limit) ?? [];
  const cash = report?.byMethod.find((row) => row.method === 'CASH');
  const cards = report ? [
    {
      label: 'Tổng tiền thu', value: report.summary.received,
      hint: report.summary.receiptCount + ' khoản thu thành công', kind: 'received'
    },
    {
      label: 'Tổng tiền hoàn', value: report.summary.refunded,
      hint: report.summary.refundCount + ' khoản hoàn thành công', kind: 'refunded'
    },
    {
      label: 'Thu ròng trong kỳ', value: report.summary.net,
      hint: 'Tiền thu trừ tiền hoàn theo bộ lọc', kind: 'net'
    },
    {
      label: 'Tiền mặt ròng', value: cash?.net ?? '0',
      hint: 'Thu tiền mặt trừ hoàn tiền mặt', kind: 'cash'
    },
  ] : [];

  return <PopupDialog title="Sổ thu / hoàn tiền" onClose={onClose}>
    <div className="fd-cashbook">
      <header className="fd-cashbook-heading">
        <div>
          <h2>{hotelName}</h2><p>Khoản thu và khoản hoàn đã thành công, theo giờ Việt Nam.</p>
        </div>
        <div><button type="button" className="fd-outline" disabled={loading}
          onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button>
          <button type="button" className="fd-primary"
            disabled={loading || !report || !report.rows.length} onClick={download}>
            ↓ Xuất CSV / Excel</button></div>
      </header>

      <form className="fd-cashbook-date" noValidate onSubmit={applyRange}>
        <label>Từ ngày<input type="date" value={from}
          onChange={(event) => setFrom(event.target.value)} /></label>
        <label>Đến ngày<input type="date" value={to}
          onChange={(event) => setTo(event.target.value)} /></label>
        <button type="submit" className="fd-primary">Áp dụng ngày</button>
        <div className="fd-cashbook-quick">
          <button type="button" onClick={() => quickRange(1)}>Hôm nay</button>
          <button type="button" onClick={() => quickRange(1, true)}>Hôm qua</button>
          <button type="button" onClick={() => quickRange(7)}>7 ngày gần đây</button>
          <button type="button" onClick={reset}>Xóa bộ lọc</button>
        </div>
      </form>

      <div className="fd-cashbook-filters">
        <label>Thu / hoàn<select value={flow}
          onChange={(event) => setFlow(event.target.value as CashbookQuery['flow'])}>
          <option value="ALL">Tất cả</option><option value="RECEIPT">Tiền thu</option>
          <option value="REFUND">Tiền hoàn</option></select></label>
        <label>Hình thức<select value={method}
          onChange={(event) => setMethod(event.target.value as CashbookQuery['method'])}>
          <option value="ALL">Tất cả hình thức</option>
          {Object.entries(CASHBOOK_METHOD_LABELS).map(([value, label]) =>
            <option value={value} key={value}>{label}</option>)}
        </select></label>
        <label>Nội dung<select value={purpose}
          onChange={(event) => setPurpose(event.target.value as CashbookQuery['purpose'])}>
          <option value="ALL">Tất cả nội dung</option>
          {Object.entries(CASHBOOK_PURPOSE_LABELS).map(([value, label]) =>
            <option value={value} key={value}>{label}</option>)}
        </select></label>
        <label>Người thực hiện<select value={operatorId}
          onChange={(event) => setOperatorId(event.target.value)}>
          <option value="">Tất cả / tự động / chưa lưu</option>
          {userId && <option value={userId}>Tôi thực hiện</option>}
          {operatorId && operatorId !== userId &&
            !(report?.operators ?? result?.value.operators ?? [])
              .some((row) => row.id === operatorId) &&
            <option value={operatorId}>Nhân viên đã chọn · không có giao dịch kỳ này</option>}
          {(report?.operators ?? result?.value.operators ?? [])
            .filter((row) => row.id !== userId).map((row) =>
              <option value={row.id} key={row.id}>{row.name}</option>)}
        </select></label>
        <label className="fd-cashbook-search">Tìm kiếm<input type="search" maxLength={120}
          placeholder="Mã booking, khách, mã tham chiếu" value={search}
          onChange={(event) => setSearch(event.target.value)} /></label>
      </div>

      <p className="fd-cashbook-scope">Đang áp dụng: {range.from} → {range.to}
        {' · '}Thu theo ngày thu, hoàn theo ngày hoàn.
        {report && ' · Cập nhật ' + displayStayTime(report.generatedAt)}</p>

      {loading || (!report && !failed) ? <div className="fd-empty" role="status">
        Đang tổng hợp sổ thu / hoàn tiền...</div> : !report ? <div className="fd-empty">
          <p>Chưa tải được báo cáo. Có thể thu hẹp khoảng ngày rồi thử lại.</p>
          <button className="fd-outline" type="button"
            onClick={() => setReload((value) => value + 1)}>Thử lại</button></div> : <>
        <section className="fd-cashbook-metrics" aria-label="Tổng tiền theo bộ lọc">
          {cards.map((card) => <article key={card.kind}
            className={'fd-cashbook-metric fd-cashbook-metric--' + card.kind}>
            <span>{card.label}</span><strong>{money(card.value)}</strong>
            <small>{card.hint}</small></article>)}
        </section>

        {report.summary.unknownRefundCount > 0 && <button type="button"
          className="fd-cashbook-unknown" onClick={() => notifyPopup(
            'Khoản hoàn cũ chưa có audit về hình thức thực trả được tính vào tổng hoàn. ' +
            'Hãy đối chiếu chứng từ trước khi phân bổ vào tiền mặt, chuyển khoản hoặc POS.',
            { kind: 'warning' })}>
          ⓘ {report.summary.unknownRefundCount} khoản hoàn chưa rõ hình thức · Xem lưu ý
        </button>}

        <div className="fd-cashbook-breakdowns">
          <section><h3>Theo hình thức</h3><div className="fd-cashbook-table-scroll">
            <table className="fd-cashbook-totals"><thead><tr>
              <th>Hình thức</th><th>Thu</th><th>Hoàn</th><th>Thu ròng</th>
            </tr></thead><tbody>{report.byMethod.map((row) => <tr key={row.method}>
              <td>{CASHBOOK_METHOD_LABELS[row.method]}</td><td>{money(row.received)}</td>
              <td>{money(row.refunded)}</td><td><b>{money(row.net)}</b></td>
            </tr>)}</tbody></table></div></section>
          <section><h3>Theo nội dung</h3><div className="fd-cashbook-table-scroll">
            <table className="fd-cashbook-totals"><thead><tr>
              <th>Nội dung</th><th>Thu</th><th>Hoàn</th><th>Thu ròng</th>
            </tr></thead><tbody>{report.byPurpose.map((row) => <tr key={row.purpose}>
              <td>{CASHBOOK_PURPOSE_LABELS[row.purpose]}</td><td>{money(row.received)}</td>
              <td>{money(row.refunded)}</td><td><b>{money(row.net)}</b></td>
            </tr>)}</tbody></table></div></section>
        </div>

        <section className="fd-cashbook-details"><h3>Chi tiết · {report.rows.length} khoản</h3>
          {!report.rows.length ? <div className="fd-empty">
            Không có khoản thu / hoàn thành công khớp bộ lọc.</div>
            : <div className="fd-cashbook-table-scroll"><table className="fd-cashbook-table">
              <thead><tr><th>Thời gian</th><th>Booking / khách</th><th>Nội dung</th>
                <th>Hình thức / người thực hiện</th><th>Số tiền</th><th>Tham chiếu</th>
              </tr></thead><tbody>{rows.map((row) => <tr key={row.id}>
                <td><span className={'fd-cashbook-flow fd-cashbook-flow--' +
                  row.flow.toLowerCase()}>{row.flow === 'RECEIPT' ? 'Thu' : 'Hoàn'}</span>
                  <small>{displayStayTime(row.at)}</small></td>
                <td><button type="button" className="fd-list-code"
                  onClick={() => onOpen(row.bookingId)}>{row.bookingCode}</button>
                  <small>{row.guestName}</small></td>
                <td>{CASHBOOK_PURPOSE_LABELS[row.purpose]}<small>{row.note || '—'}</small></td>
                <td>{CASHBOOK_METHOD_LABELS[row.method]}<small>{row.operatorName}</small></td>
                <td className={'fd-cashbook-amount fd-cashbook-amount--' + row.flow.toLowerCase()}>
                  {row.flow === 'REFUND' ? '− ' : '+ '}{money(row.amount)}</td>
                <td className="fd-cashbook-reference">{row.reference}</td>
              </tr>)}</tbody></table></div>}
          <footer className="fd-list-pagination"><label>Số dòng<select value={limit}
            onChange={(event) => { setLimit(Number(event.target.value)); setPage(1); }}>
            {[20, 50, 100].map((value) => <option value={value} key={value}>{value} / trang</option>)}
          </select></label><span>Trang {page} / {pages} · CSV xuất toàn bộ kết quả đang lọc</span>
            <div><button type="button" className="fd-button" disabled={page <= 1}
              onClick={() => setPage((value) => value - 1)}>← Trước</button>
              <button type="button" className="fd-button" disabled={page >= pages}
                onClick={() => setPage((value) => value + 1)}>Sau →</button></div>
          </footer>
        </section>
      </>}
      <footer className="fd-cashbook-footer">Mỗi dòng là một khoản thu / hoàn.
        Một lần thu gộp tiền phòng, dịch vụ và phụ thu sẽ có các dòng theo nội dung tương ứng.
      </footer>
    </div>
  </PopupDialog>;
}

function DeskReservationList({ hotelId, hotelName, reload, onOpen }: {
  hotelId: string;
  hotelName: string;
  reload: number;
  onOpen: (id: string) => void;
}) {
  const today = vietnamInput(new Date()).slice(0, 10);
  const [search, setSearch] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [status, setStatus] = useState('ALL');
  const [origin, setOrigin] = useState<DeskBookingQuery['origin']>('FRONT_DESK');
  const [dateMode, setDateMode] = useState<DeskDateMode>('ALL');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [range, setRange] = useState<{
    dateMode: DeskDateMode; from?: string; to?: string;
  }>({ dateMode: 'ALL' });
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [result, setResult] = useState<{ key: string; value: DeskBookingList } | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const query = useMemo<DeskBookingQuery>(() => ({
    hotelId, page, limit, origin, ...range,
    ...(searchQuery && { search: searchQuery }),
    ...(status !== 'ALL' && { status }),
  }), [hotelId, page, limit, origin, range, searchQuery, status]);
  const key = JSON.stringify(query);
  const data = result?.key === key ? result.value : null;
  const waiting = hotelId && !data && !failed;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(search.trim()); setPage(1);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!hotelId) { setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true); setFailed(false);
    void getDeskBookingList(query, controller.signal).then((value) => {
      if (controller.signal.aborted) return;
      const lastPage = Math.max(1, value.meta.totalPages);
      if (page > lastPage) { setPage(lastPage); return; }
      setResult({ key, value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setFailed(true); setResult(null);
        notifyPopup(getAdminApiError(error), { kind: 'error' });
      }
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [hotelId, query, key, page, reload, retry]);

  function applyRange() {
    if (dateMode === 'ALL') {
      setRange({ dateMode: 'ALL' }); setPage(1); return;
    }
    const start = new Date(from + 'T00:00:00+07:00').getTime();
    const end = new Date(to + 'T00:00:00+07:00').getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start ||
      end - start > 366 * 86400000) {
      notifyPopup('Chọn khoảng ngày hợp lệ, tối đa 367 ngày gồm hai đầu.',
        { kind: 'warning' }); return;
    }
    setRange({ dateMode, from, to }); setPage(1);
  }

  function quickRange(days: number) {
    const end = vietnamInput(new Date(Date.now() + (days - 1) * 86400000))
      .slice(0, 10);
    setDateMode('ARRIVAL'); setFrom(today); setTo(end); setPage(1);
    setRange({ dateMode: 'ARRIVAL', from: today, to: end });
  }

  function reset() {
    setSearch(''); setSearchQuery(''); setStatus('ALL');
    setOrigin('FRONT_DESK'); setDateMode('ALL');
    setFrom(today); setTo(today); setRange({ dateMode: 'ALL' }); setPage(1);
  }

  const dateLabels: Record<DeskDateMode, string> = {
    ALL: 'Toàn bộ lịch', ARRIVAL: 'Ngày nhận dự kiến',
    DEPARTURE: 'Ngày trả dự kiến', STAY: 'Khoảng lưu trú', CREATED: 'Ngày tạo',
  };
  const fromRow = data?.meta.total ? (page - 1) * limit + 1 : 0;
  const toRow = data ? (page - 1) * limit + data.data.length : 0;

  return <section className="fd-reservation-list" aria-label="Danh sách booking lễ tân">
    <header className="fd-list-heading">
      <div>
        <h2>{hotelName || 'Danh sách booking'}</h2>
        <p>Tra cứu booking, khoản còn thu và tạm ứng của booking đã hủy.</p>
      </div>
      <div className="fd-list-counter"><strong>
        {data ? new Intl.NumberFormat('vi-VN').format(data.meta.total) : '—'}
      </strong><span>booking khớp bộ lọc</span></div>
    </header>

    <div className="fd-list-filters">
      <label className="fd-list-search">Tìm booking / khách / phòng
        <input type="search" value={search} maxLength={120}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Mã booking, tên, điện thoại, email hoặc số phòng" />
      </label>
      <label>Nguồn đặt<select value={origin}
        onChange={(event) => {
          setOrigin(event.target.value as DeskBookingQuery['origin']); setPage(1);
        }}>
        <option value="FRONT_DESK">Đặt tại quầy</option>
        <option value="ONLINE">Đặt online</option>
        <option value="ALL">Tất cả nguồn</option>
      </select></label>
      <label>Trạng thái<select value={status}
        onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        <option value="ALL">Tất cả trạng thái</option>
        {Object.entries(BOOKING_STATUS_LABELS).map(([value, label]) =>
          <option value={value} key={value}>{label}</option>)}
      </select></label>
    </div>

    <div className="fd-list-date-filter">
      <label>Lọc theo<select value={dateMode}
        onChange={(event) => setDateMode(event.target.value as DeskDateMode)}>
        {Object.entries(dateLabels).map(([value, label]) =>
          <option value={value} key={value}>{label}</option>)}
      </select></label>
      <label>Từ ngày<input type="date" value={from} disabled={dateMode === 'ALL'}
        onChange={(event) => setFrom(event.target.value)} /></label>
      <label>Đến ngày<input type="date" value={to} disabled={dateMode === 'ALL'}
        onChange={(event) => setTo(event.target.value)} /></label>
      <button type="button" className="fd-outline" onClick={applyRange}>
        Áp dụng ngày</button>
      <div className="fd-list-quick-dates">
        <button type="button" onClick={() => quickRange(1)}>Nhận hôm nay</button>
        <button type="button" onClick={() => quickRange(7)}>Nhận trong 7 ngày</button>
        <button type="button" onClick={reset}>Xóa bộ lọc</button>
      </div>
    </div>

    <div className="fd-list-status-tabs" aria-label="Lọc nhanh trạng thái">
      {[
        ['ALL', 'Tất cả'], ['CONFIRMED', 'Chờ nhận phòng'],
        ['CHECKED_IN', 'Đang lưu trú'], ['CHECKED_OUT', 'Đã trả phòng'],
        ['CANCELLED', 'Đã hủy'],
      ].map(([value, label]) => <button key={value} type="button"
        className={status === value ? 'active' : ''}
        onClick={() => { setStatus(value); setPage(1); }}>{label}</button>)}
    </div>

    <div className="fd-list-applied">
      <span>{dateLabels[range.dateMode]}{range.dateMode !== 'ALL' &&
        ' · ' + range.from + ' → ' + range.to} · Booking mới tạo trước</span>
      {data && <span>Cập nhật {displayStayTime(data.generatedAt)}</span>}
    </div>

    {loading || waiting ? <div className="fd-empty" role="status">
      Đang tải danh sách booking...</div>
      : !hotelId ? <div className="fd-empty">Chọn khách sạn để tra cứu booking.</div>
        : failed || !data ? <div className="fd-empty">
          <p>Chưa tải được danh sách booking.</p>
          <button type="button" className="fd-outline"
            onClick={() => setRetry((value) => value + 1)}>Thử lại</button>
        </div> : !data.data.length ? <div className="fd-empty">
          <h3>Không có booking khớp bộ lọc</h3>
          <p>Thử bỏ trạng thái, mở rộng khoảng ngày hoặc đổi nguồn đặt.</p>
          <button type="button" className="fd-outline" onClick={reset}>
            Xóa bộ lọc</button>
        </div> : <div className="fd-reservation-table-scroll">
          <table className="fd-reservation-table">
            <thead><tr><th>Booking / nguồn</th><th>Khách hàng</th>
              <th>Phòng</th><th>Lịch dự kiến</th><th>Trạng thái</th>
              <th>Thanh toán</th><th>Xử lý</th></tr></thead>
            <tbody>{data.data.map((row) => <tr key={row.id}>
              <td><button type="button" className="fd-list-code"
                onClick={() => onOpen(row.id)}>{row.code}</button>
                <small>{row.origin === 'FRONT_DESK' ? 'Tại quầy' : 'Online'}
                  {' · '}{row.sourceChannel}</small></td>
              <td><b>{row.guest.name}</b><small>{row.guest.phone || 'Chưa có điện thoại'}</small>
                <small>{row.guest.email}</small></td>
              <td><b>{row.rooms.map((room) => room.number).join(', ') || '—'}</b>
                <small>{[...new Set(row.rooms.map((room) => room.type))].join(', ')}</small></td>
              <td><span>Nhận: {displayStayTime(row.arrivalAt)}</span>
                <span>Trả: {displayStayTime(row.departureAt)}</span>
                <small>{row.billedUnits} {STAY_UNIT_LABELS[row.pricingUnit].toLowerCase()}</small></td>
              <td><span className={'fd-stay-badge fd-stay-badge--' + row.status.toLowerCase()}>
                {BOOKING_STATUS_LABELS[row.status] ?? row.status}</span>
                {row.hasPendingPayment && <small className="fd-list-pending">
                  Thanh toán đang xử lý</small>}</td>
              <td className="fd-list-money"><span>Tổng: <b>{money(row.totals.total)}</b></span>
                <small>Đã thu ròng: {money(row.totals.paid)}</small>
                {Number(row.totals.due) > 0 && <strong className="fd-list-due">
                  Còn thu: {money(row.totals.due)}</strong>}
                {Number(row.totals.credit) > 0 && <strong className="fd-list-credit">
                  Chờ hoàn: {money(row.totals.credit)}</strong>}
                {Number(row.totals.refunded) > 0 && <small>
                  Đã hoàn: {money(row.totals.refunded)}</small>}</td>
              <td><div className="fd-list-row-actions">
                <button type="button" className="fd-outline"
                  onClick={() => onOpen(row.id)}>{Number(row.totals.credit) > 0 &&
                    row.origin === 'FRONT_DESK' ? 'Mở hoàn tạm ứng' : 'Mở chi tiết'}</button>
                <Link to={'/invoices/' + encodeURIComponent(row.id)}>Bảng kê / hóa đơn</Link>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>}

    <footer className="fd-list-pagination">
      <label>Số dòng<select value={limit} onChange={(event) => {
        setLimit(Number(event.target.value)); setPage(1);
      }}>{[20, 50, 100].map((value) => <option value={value} key={value}>
        {value} / trang</option>)}</select></label>
      <span>{data ? 'Hiển thị ' + fromRow + '–' + toRow +
        ' / ' + data.meta.total + ' booking' : '—'}</span>
      <div>
        <button type="button" className="fd-button"
          disabled={loading || !data || page <= 1}
          onClick={() => setPage((value) => value - 1)}>← Trước</button>
        <b>{data ? page + ' / ' + Math.max(1, data.meta.totalPages) : '—'}</b>
        <button type="button" className="fd-button"
          disabled={loading || !data || page >= data.meta.totalPages}
          onClick={() => setPage((value) => value + 1)}>Sau →</button>
      </div>
    </footer>
  </section>;
}

function QuickBookingDialog({
  hotelId, hotelName, rooms, initialRoomId, onClose, onSaved,
}: {
  hotelId: string;
  hotelName: string;
  rooms: FrontDeskRoom[];
  initialRoomId: string | null;
  onClose: () => void;
  onSaved: (stay: FrontDeskStay) => void;
}) {
  const [arrival, setArrival] = useState(vietnamInput(new Date()));
  const [departure, setDeparture] = useState(tomorrowCheckout());
  const [unit, setUnit] = useState<StayUnit>('NIGHT');
  const [selections, setSelections] = useState<RoomSelection[]>([
    { roomId: initialRoomId ?? '', adults: 1, children: 0 },
  ]);
  const [guest, setGuest] = useState<StayGuest>({
    fullName: '', phone: '', nationality: 'Việt Nam', documentType: 'CCCD',
  });
  const [email, setEmail] = useState('');
  const [source, setSource] = useState('Khách đến trực tiếp');
  const [notes, setNotes] = useState('');
  const [discount, setDiscount] = useState('');
  const [deposit, setDeposit] = useState('');
  const [method, setMethod] = useState<ReceiptMethod>('CASH');
  const [billingName, setBillingName] = useState('');
  const [taxCode, setTaxCode] = useState('');
  const [billingAddress, setBillingAddress] = useState('');
  const [quote, setQuote] = useState<StayQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [history, setHistory] = useState<GuestHistory[]>([]);
  const [searching, setSearching] = useState(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  const writeLock = useRef(false);
  const quoteFailure = useRef('');
  const selectable = rooms.filter((room) => room.isActive && room.roomType.isActive &&
    !['MAINTENANCE', 'OUT_OF_SERVICE'].includes(room.status));
  const input = useMemo<StayQuoteInput | null>(() => {
    if (selections.some((row) => !row.roomId) || !arrival || !departure) return null;
    try {
      return {
        hotelId, arrivalAt: inputToIso(arrival), departureAt: inputToIso(departure),
        pricingUnit: unit, rooms: selections, discountAmount: discount || '0'
      };
    } catch { return null; }
  }, [hotelId, arrival, departure, unit, selections, discount]);

  useEffect(() => {
    const controller = new AbortController();
    setQuote(null); quoteFailure.current = '';
    if (!input) { setQuoting(false); return; }
    setQuoting(true);
    const timer = window.setTimeout(() => {
      void quoteStay(input, controller.signal)
        .then((result) => { if (!controller.signal.aborted) setQuote(result); })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) quoteFailure.current = getAdminApiError(error);
        })
        .finally(() => { if (!controller.signal.aborted) setQuoting(false); });
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [input]);

  useEffect(() => {
    const controller = new AbortController();
    setHistory([]);
    if (historySearch.trim().length < 2) { setSearching(false); return; }
    setSearching(true);
    const timer = window.setTimeout(() => {
      void searchStayGuests(hotelId, historySearch.trim(), controller.signal)
        .then((rows) => { if (!controller.signal.aborted) setHistory(rows); })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) notifyPopup(getAdminApiError(error), { kind: 'error' });
        }).finally(() => { if (!controller.signal.aborted) setSearching(false); });
    }, 350);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [historySearch, hotelId]);

  function updateGuest<K extends keyof StayGuest>(key: K, value: StayGuest[K]) {
    setGuest((current) => ({ ...current, [key]: value }));
  }
  function updateRoom(index: number, changes: Partial<RoomSelection>) {
    setSelections((current) => current.map((row, i) => i === index ? { ...row, ...changes } : row));
  }
  function chooseGuest(row: GuestHistory) {
    const profile = row.guestProfiles?.find((person) =>
      person.fullName.trim() === row.guestName.trim() &&
      (!person.phone || person.phone.trim() === row.guestPhone.trim()),
    );
    const allowed = new Set([
      'fullName', 'dateOfBirth', 'gender', 'nationality',
      'documentType', 'documentNumber', 'phone', 'address',
    ]);
    const saved = profile ? Object.fromEntries(
      Object.entries(profile).filter(([key]) => allowed.has(key)),
    ) as Partial<StayGuest> : {};
    setGuest({ ...saved, fullName: row.guestName, phone: row.guestPhone });
    setEmail(row.guestEmail); setBillingName(row.billingName ?? '');
    setTaxCode(row.billingTaxCode ?? ''); setBillingAddress(row.billingAddress ?? '');
    setHistorySearch(''); setHistory([]);
    notifyPopup('Đã điền thông tin khách từ lịch sử khách sạn.', { kind: 'info' });
  }
  async function checkQuote() {
    if (!input || busy) {
      notifyPopup('Hãy chọn phòng và nhập ngày giờ lưu trú.', { kind: 'warning' }); return;
    }
    setQuoting(true);
    try {
      setQuote(await quoteStay(input));
      notifyPopup('Phòng còn trống và bảng giá đã được cập nhật.', { kind: 'success' });
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { setQuoting(false); }
  }
  async function submit(action: 'RESERVE' | 'CHECK_IN') {
    if (writeLock.current) return;
    const warn = (message: string) => notifyPopup(message, { kind: 'warning' });
    if (!input || !guest.fullName.trim() || !guest.phone?.trim()) {
      warn('Nhập tên, điện thoại khách, chọn phòng và ngày giờ lưu trú.'); return;
    }
    if (deposit && !/^\d+(\.\d{1,2})?$/.test(deposit)) {
      warn('Số tiền tạm ứng không hợp lệ.'); return;
    }
    writeLock.current = true; setBusy(true);
    try {
      const finalQuote = await quoteStay(input);
      setQuote(finalQuote);
      if (Number(deposit || 0) > Number(finalQuote.total)) {
        warn('Tạm ứng không được vượt tổng tiền phòng.'); return;
      }
      if (Number(deposit || 0) > 0 && !await confirmPopup(
        `Xác nhận đã nhận ${money(deposit)} bằng ${RECEIPT_METHOD_LABELS[method].toLowerCase()}?`,
        { title: 'Ghi nhận tạm ứng', confirmLabel: 'Đã nhận tiền' },
      )) return;
      const cleanGuest = Object.fromEntries(Object.entries(guest)
        .filter(([, value]) => value !== undefined && value !== '')) as unknown as StayGuest;
      const body = {
        ...input, action, guest: cleanGuest,
        ...(email.trim() && { guestEmail: email.trim() }),
        sourceChannel: source, notes: notes.trim(),
        billingName: billingName.trim(), billingTaxCode: taxCode.trim(),
        billingAddress: billingAddress.trim(),
        depositAmount: deposit || '0', depositMethod: method,
      };
      const values: DirectBookingInput = { ...body, requestId: nextRequest(request, body) };
      const result = await createDirectBooking(values);
      notifyPopup(result.message, { kind: 'success' });
      onSaved(result.booking);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { writeLock.current = false; setBusy(false); }
  }

  return <PopupDialog title="Đặt phòng trực tiếp tại quầy" onClose={onClose} busy={busy}>
    <div className="fd-booking-dialog voy-desk-booking">
      <nav className="voy-desk-steps" aria-label="Các mục đặt phòng tại quầy">
        {['Thời gian lưu trú', 'Chọn phòng', 'Thông tin khách', 'Ghi chú & thanh toán']
          .map((label, index) => <button type="button" key={label}
            onClick={() => document.getElementById(`voy-desk-section-${index + 1}`)
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            <b>{index + 1}</b><span>{label}</span></button>)}
      </nav>
      <form onSubmit={(event) => { event.preventDefault(); void submit('RESERVE'); }}>
        <div className="fd-dialog-body" tabIndex={0} role="region"
          aria-label="Thông tin đặt phòng có thể cuộn">
          <div className="fd-dialog-main">
            <div className="fd-context-bar"><span>⌂ {hotelName}</span><span>{TIME_ZONE}</span></div>
            <section className="fd-form-section" id="voy-desk-section-1">
              <div className="fd-section-title"><b>01</b><h3>Thời gian lưu trú & số khách</h3></div>
              <div className="fd-fields fd-fields-three">
                <label>Hình thức lưu trú<select value={unit} disabled={busy}
                  onChange={(event) => setUnit(event.target.value as StayUnit)}>
                  {Object.entries(STAY_UNIT_LABELS).map(([value, label]) =>
                    <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label>Nhận phòng<input type="datetime-local" value={arrival} disabled={busy}
                  onChange={(event) => setArrival(event.target.value)} /></label>
                <label>Trả phòng<input type="datetime-local" value={departure} disabled={busy}
                  onChange={(event) => setDeparture(event.target.value)} /></label>
              </div>
            </section>
            <section className="fd-form-section" id="voy-desk-section-2">
              <div className="fd-section-title"><b>02</b><h3>Chọn phòng lưu trú</h3>
                <span>{selections.filter((row) => row.roomId).length} phòng đã chọn</span></div>
              <p className="fd-field-note">Chọn nhanh bên dưới hoặc dùng danh sách để xem toàn bộ phòng.
                Lịch trống và giá được kiểm tra theo thời gian lưu trú.</p>
              <div className="voy-desk-room-picker">
                {selectable.slice(0, 8).map((room) => {
                  const picked = selections.some((row) => row.roomId === room.id);
                  return <button type="button" key={room.id}
                    className={picked ? 'selected' : ''} aria-pressed={picked}
                    disabled={busy || (!picked && selections.filter((row) => row.roomId).length >= 10)}
                    onClick={() => setSelections((previous) => {
                      const existing = previous.findIndex((row) => row.roomId === room.id);
                      if (existing >= 0) return previous.length === 1
                        ? [{ ...previous[0], roomId: '' }]
                        : previous.filter((_, index) => index !== existing);
                      const empty = previous.findIndex((row) => !row.roomId);
                      if (empty >= 0) return previous.map((row, index) =>
                        index === empty ? { ...row, roomId: room.id } : row);
                      return previous.length < 10
                        ? [...previous, { roomId: room.id, adults: 1, children: 0 }] : previous;
                    })}>
                    <div><strong>Phòng {room.number}</strong><span>{picked ? '✓ Đã chọn' : '＋ Chọn phòng'}</span></div>
                    <b>{room.roomType.name}</b>
                    <small>{room.floor !== null ? `Tầng ${room.floor} · ` : ''}
                      {room.roomType.maxAdults} người lớn · {room.roomType.maxChildren} trẻ em</small>
                    <small>{room.roomType.bedCount} giường · {room.name || room.zone || 'Thông tin khách sạn'}</small>
                    <footer>Giá cơ bản / đêm<strong>{money(room.roomType.basePrice)}</strong></footer>
                  </button>;
                })}
              </div>
              <div className="fd-room-lines-scroll"><table className="fd-room-lines">
                <thead><tr><th>Phòng / hạng phòng</th><th>Người lớn</th><th>Trẻ em</th>
                  <th>Đơn giá</th><th>Thành tiền</th><th /></tr></thead>
                <tbody>{selections.map((row, index) => {
                  const line = quote?.lines.find((item) => item.roomId === row.roomId);
                  const selected = selectable.find((item) => item.id === row.roomId);
                  return <tr key={index}>
                    <td><select value={row.roomId} disabled={busy}
                      onChange={(event) => updateRoom(index, { roomId: event.target.value })}>
                      <option value="">Chọn phòng</option>
                      {selectable.map((room) => <option value={room.id} key={room.id}
                        disabled={selections.some((item, i) => i !== index && item.roomId === room.id)}>
                        {room.number} · {room.roomType.name}</option>)}
                    </select>{selected && <small>Sức chứa: {selected.roomType.maxAdults} người lớn,
                      {' '}{selected.roomType.maxChildren} trẻ em</small>}</td>
                    <td><input type="number" min={1} max={20} value={row.adults} disabled={busy}
                      onChange={(event) => updateRoom(index, { adults: Number(event.target.value) })} /></td>
                    <td><input type="number" min={0} max={20} value={row.children} disabled={busy}
                      onChange={(event) => updateRoom(index, { children: Number(event.target.value) })} /></td>
                    <td>{line ? money(line.unitPrice) : '—'}</td>
                    <td><b>{line ? money(line.amount) : '—'}</b></td>
                    <td><button type="button" className="fd-remove" aria-label={`Bỏ phòng dòng ${index + 1}`}
                      disabled={busy || selections.length === 1}
                      onClick={() => setSelections((rows) => rows.filter((_, i) => i !== index))}>×</button></td>
                  </tr>;
                })}</tbody>
              </table></div>
              <div className="fd-room-lines-actions">
                <button type="button" className="fd-text-button" disabled={busy || selections.length >= 10}
                  onClick={() => setSelections((rows) => [...rows, { roomId: '', adults: 1, children: 0 }])}>
                  ＋ Thêm phòng</button>
                <button type="button" className="fd-text-button" disabled={busy || quoting}
                  onClick={() => void checkQuote()}>↻ Kiểm tra phòng & cập nhật giá</button>
              </div>
              <p className="fd-field-note">Giá lấy từ hạng phòng. Giá giờ/ngày/tháng cần được cấu hình ở mục Hạng phòng & giá.</p>
            </section>
            <section className="fd-form-section" id="voy-desk-section-3">
              <div className="fd-section-title"><b>03</b><h3>Khách hàng</h3>
                <span>{selections.reduce((sum, row) => sum + row.adults + row.children, 0)} khách lưu trú</span></div>
              <label className="fd-history-search">Tìm khách đã từng lưu trú
                <input value={historySearch} disabled={busy}
                  onChange={(event) => setHistorySearch(event.target.value)}
                  placeholder="Nhập tên hoặc số điện thoại (ít nhất 2 ký tự)" />
              </label>
              {searching && <small role="status">Đang tìm trong lịch sử khách sạn...</small>}
              {history.length > 0 && <div className="fd-guest-results">
                {history.map((row, index) => <button type="button" key={index}
                  onClick={() => chooseGuest(row)} disabled={busy}>
                  <b>{row.guestName}</b><span>{row.guestPhone}</span>
                </button>)}
              </div>}
              <div className="fd-fields">
                <label>Tên khách *<input value={guest.fullName} maxLength={120} disabled={busy}
                  onChange={(event) => updateGuest('fullName', event.target.value)} placeholder="Họ và tên khách" /></label>
                <label>Điện thoại *<input type="tel" value={guest.phone ?? ''} maxLength={20} disabled={busy}
                  onChange={(event) => updateGuest('phone', event.target.value)} placeholder="Số điện thoại liên hệ" /></label>
                <label>Email<input type="email" value={email} disabled={busy}
                  onChange={(event) => setEmail(event.target.value)} placeholder="Không bắt buộc" /></label>
                <label>Nguồn đặt phòng<select value={source} disabled={busy}
                  onChange={(event) => setSource(event.target.value)}>
                  {['Khách đến trực tiếp', 'Điện thoại', 'Đối tác / đại lý', 'Khách đoàn'].map((item) =>
                    <option key={item}>{item}</option>)}
                </select></label>
              </div>
              <details className="fd-extra-fields"><summary>Giấy tờ, quốc tịch & thông tin lưu trú</summary>
                <div className="fd-fields">
                  <label>Loại giấy tờ<select value={guest.documentType ?? 'CCCD'} disabled={busy}
                    onChange={(event) => updateGuest('documentType', event.target.value as StayGuest['documentType'])}>
                    <option value="CCCD">CCCD</option><option value="PASSPORT">Hộ chiếu</option>
                    <option value="OTHER">Giấy tờ khác</option>
                  </select></label>
                  <label>Số giấy tờ<input value={guest.documentNumber ?? ''} maxLength={30} disabled={busy}
                    onChange={(event) => updateGuest('documentNumber', event.target.value)} /></label>
                  <label>Ngày sinh<input type="date" value={guest.dateOfBirth ?? ''} disabled={busy}
                    onChange={(event) => updateGuest('dateOfBirth', event.target.value)} /></label>
                  <label>Giới tính<select value={guest.gender ?? 'UNSPECIFIED'} disabled={busy}
                    onChange={(event) => updateGuest('gender', event.target.value as StayGuest['gender'])}>
                    <option value="UNSPECIFIED">Chưa khai báo</option><option value="MALE">Nam</option>
                    <option value="FEMALE">Nữ</option><option value="OTHER">Khác</option>
                  </select></label>
                  <label>Quốc tịch<input value={guest.nationality ?? ''} maxLength={80} disabled={busy}
                    onChange={(event) => updateGuest('nationality', event.target.value)} /></label>
                  <label>Địa chỉ<input value={guest.address ?? ''} maxLength={255} disabled={busy}
                    onChange={(event) => updateGuest('address', event.target.value)} /></label>
                </div>
              </details>
            </section>
            <section className="fd-form-section" id="voy-desk-section-4">
              <div className="fd-section-title"><b>04</b><h3>Ghi chú & thông tin hóa đơn</h3></div>
              <label>Ghi chú<textarea rows={2} value={notes} disabled={busy} maxLength={2000}
                onChange={(event) => setNotes(event.target.value)} placeholder="Yêu cầu riêng, khách đoàn, giờ đến dự kiến..." /></label>
              <details className="fd-extra-fields"><summary>Thông tin xuất hóa đơn / công ty</summary>
                <div className="fd-fields">
                  <label>Tên người / công ty<input value={billingName} maxLength={180} disabled={busy}
                    onChange={(event) => setBillingName(event.target.value)} /></label>
                  <label>Mã số thuế<input value={taxCode} maxLength={30} disabled={busy}
                    onChange={(event) => setTaxCode(event.target.value)} /></label>
                  <label className="fd-wide">Địa chỉ hóa đơn<input value={billingAddress} maxLength={255} disabled={busy}
                    onChange={(event) => setBillingAddress(event.target.value)} /></label>
                </div>
              </details>
            </section>
          </div>
          <aside className="fd-payment-summary voy-desk-summary">
            <h3>{selections.length} phòng · {quote
              ? `${quote.billedUnits} ${STAY_UNIT_LABELS[unit].toLowerCase()}` : 'Chưa tính giá'}</h3>
            <div className="fd-summary-line"><span>Tổng tiền phòng</span><b>{quote ? money(quote.subtotal) : '—'}</b></div>
            <label>Giảm giá (VNĐ)<input type="number" min={0} step="1" value={discount} disabled={busy}
              onChange={(event) => setDiscount(event.target.value)} placeholder="Nhập nếu có" /></label>
            <div className="fd-grand-total"><span>Khách cần trả</span><strong>{quote ? money(quote.total) : '—'}</strong></div>
            <label>Tạm ứng / trả trước (VNĐ)<input type="number" min={0} step="1000" value={deposit} disabled={busy}
              onChange={(event) => setDeposit(event.target.value)} placeholder="Để trống nếu chưa thu" /></label>
            <label>Hình thức đã nhận tiền<select value={method} disabled={busy}
              onChange={(event) => setMethod(event.target.value as ReceiptMethod)}>
              {Object.entries(RECEIPT_METHOD_LABELS).map(([value, label]) =>
                <option key={value} value={value}>{label}</option>)}
            </select></label>
            <div className="fd-summary-line"><span>Còn lại tiền phòng</span><b>
              {quote ? money(Math.max(0, Number(quote.total) - Number(deposit || 0))) : '—'}
            </b></div>
            <p className="fd-summary-note">Dịch vụ phát sinh được thêm trong chi tiết sau khi nhận phòng.
              Khách tại quầy có thể nhận phòng trước khi thanh toán đủ; trả phòng cần thu đủ số còn lại.</p>
            <div className="fd-quote-state" role="status">{quoting ? 'Đang kiểm tra phòng và giá...'
              : quote ? '✓ Đã kiểm tra giá và khoảng lưu trú'
                : quoteFailure.current ? 'Chưa thể xác nhận. Nhấn Kiểm tra phòng để xem lý do.' : 'Chọn phòng để tính giá.'}</div>
          </aside>
        </div>
        <footer className="fd-dialog-footer">
          <span>Không cần tạo tài khoản cho khách đến trực tiếp.</span>
          <div>
            <button type="button" className="fd-button" disabled={busy} onClick={onClose}>Hủy</button>
            <button type="submit" className="fd-outline" disabled={busy || quoting}>
              {busy ? 'Đang lưu...' : 'Đặt trước'}</button>
            <button type="button" className="fd-primary" disabled={busy || quoting}
              onClick={() => void submit('CHECK_IN')}>
              {busy ? 'Đang lưu...' : 'Nhận phòng ngay'}</button>
          </div>
        </footer>
      </form>
    </div>
  </PopupDialog>;
}

function StayDialog({ id, onClose, onChanged }: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [stay, setStay] = useState<FrontDeskStay | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [childBusy, setChildBusy] = useState(false);
  const [tab, setTab] = useState<'ROOMS' | 'PRODUCTS' | 'CHARGES' | 'PAYMENTS' | 'HISTORY'>('ROOMS');
  const [receipt, setReceipt] = useState<'DEPOSIT' | 'BALANCE' | 'CHARGES' | null>(null);
  const [extending, setExtending] = useState(false);
  const [transferring, setTransferring] = useState<string | null>(null);
  const [reservationDialog, setReservationDialog] = useState<
    'EDIT' | 'CANCEL' | 'REFUND' | null
  >(null);
  const [reload, setReload] = useState(0);
  const writeLock = useRef(false);
  const locked = busy || childBusy || loading || reservationDialog !== null;
  const refresh = useCallback(() => setReload((value) => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getFrontDeskStay(id, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setStay(data); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) notifyPopup(getAdminApiError(error), { kind: 'error' });
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [id, reload]);

  async function action(operation: 'check-in' | 'check-out' | 'payment/cash/complete') {
    if (!stay || locked || writeLock.current) return;
    const label = operation === 'check-in' ? 'nhận phòng'
      : operation === 'check-out' ? 'trả phòng' : 'xác nhận đã thu tiền mặt';
    if (!await confirmPopup(`Xác nhận ${label} cho booking ${stay.code}?`, {
      confirmLabel: 'Xác nhận',
    })) return;
    writeLock.current = true; setBusy(true);
    try {
      if (stay.origin === 'FRONT_DESK' && operation !== 'payment/cash/complete') {
        const result = await changeFrontDeskStay(stay.id, operation);
        setStay(result.booking); notifyPopup(result.message, { kind: 'success' });
      } else {
        await performBookingAction(stay.id, operation);
        setStay(await getFrontDeskStay(stay.id));
        notifyPopup(`Đã ${label}.`, { kind: 'success' });
      }
      onChanged();
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { writeLock.current = false; setBusy(false); }
  }
  const direct = stay?.origin === 'FRONT_DESK';
  const operating = stay && ['CONFIRMED', 'CHECKED_IN'].includes(stay.status);
  const pendingCash = stay?.payments.find((payment) =>
    payment.purpose === 'ROOM_BOOKING' && payment.method === 'CASH' && payment.status === 'PENDING');
  const pending = stay?.payments.some((payment) => payment.status === 'PENDING');
  const pendingProductVnpay = stay?.payments.find((payment) =>
    payment.purpose === 'PRODUCT_USAGE' && payment.method === 'VNPAY' && payment.status === 'PENDING');
  const groupedProducts = useMemo(() => {
    const groups = new Map<string, FrontDeskStay['products'][number]>();
    for (const row of stay?.products ?? []) {
      const key = JSON.stringify([row.name, row.unit, row.unitPrice]);
      const previous = groups.get(key);
      if (previous) {
        previous.quantity += row.quantity;
        previous.amount = String(Number(previous.amount) + Number(row.amount));
      } else groups.set(key, { ...row });
    }
    return [...groups.values()];
  }, [stay?.products]);

  return <PopupDialog title={stay ? `Chi tiết lưu trú · ${stay.code}` : 'Chi tiết lưu trú'}
    onClose={onClose}
    busy={busy || childBusy || receipt !== null || extending ||
      transferring !== null || reservationDialog !== null}>
    <div className="fd-stay-dialog voy-stay-detail">
      {loading && <div className="fd-progress" role="status">Đang cập nhật thông tin lưu trú...</div>}
      {!stay ? <div className="fd-empty"><p>Chưa tải được booking.</p>
        <button className="fd-button" type="button" onClick={refresh} disabled={loading}>Thử lại</button></div>
        : <>
          <div className="fd-stay-scroll" tabIndex={0} role="region" aria-label="Thông tin lưu trú có thể cuộn">
          <div className="fd-stay-heading">
            <div className="fd-customer-avatar">{stay.guest.name.charAt(0).toUpperCase()}</div>
            <div><h2>{stay.guest.name}</h2>
              <p>{[stay.guest.phone, stay.guest.email].filter(Boolean).join(' · ') || 'Chưa có thông tin liên hệ'}</p>
              <span>{stay.origin === 'FRONT_DESK' ? 'Đặt tại quầy' : 'Đặt trên website'}</span>
            </div>
            <div className="fd-stay-heading-right">
              <span className={`fd-stay-badge fd-stay-badge--${stay.status.toLowerCase()}`}>
                {BOOKING_STATUS_LABELS[stay.status] ?? stay.status}</span>
              <button className="fd-text-button" type="button" disabled={locked} onClick={refresh}>↻ Cập nhật</button>
            </div>
          </div>
          <div className="voy-stay-checklist">
            <article><span>Phòng được gán</span><strong>{stay.rooms.map((room) => room.number).join(', ') || 'Chưa gán phòng'}</strong>
              <small>{stay.rooms.length} phòng · {stay.adults} người lớn · {stay.children} trẻ em</small></article>
            <article><span>Nhận phòng</span><strong>{displayStayTime(stay.arrivalAt)}</strong>
              <small>{stay.billedUnits} {STAY_UNIT_LABELS[stay.pricingUnit].toLowerCase()}</small></article>
            <article><span>Trả phòng dự kiến</span><strong>{displayStayTime(stay.departureAt)}</strong></article>
          </div>
          {direct && stay.status === 'CANCELLED' &&
            <section className="fd-cancelled-banner">
              <strong>Booking đã hủy · Lịch phòng đã được giải phóng</strong>
              <p>{stay.cancellationReason}</p>
              <span>{Number(stay.totals.credit) > 0
                ? 'Tạm ứng còn chờ hoàn: ' + money(stay.totals.credit)
                : 'Không còn tạm ứng tiền phòng cần hoàn.'}</span>
            </section>}
          <div className="fd-dialog-body">
            <div className="fd-dialog-main">
              <div className="fd-stay-tabs" role="tablist" aria-label="Thông tin booking">
                {([['ROOMS', 'Phòng & chi phí'], ['PRODUCTS', 'Sản phẩm / dịch vụ'],
                ['CHARGES', 'Phụ thu'], ['PAYMENTS', 'Thu / hoàn tiền'], ['HISTORY', 'Nhật ký']
                ] as const).map(([value, label]) =>
                  <button type="button" role="tab" aria-selected={tab === value} key={value}
                    className={tab === value ? 'active' : ''} disabled={busy || childBusy}
                    onClick={() => setTab(value)}>{label}</button>)}
              </div>
              {tab === 'ROOMS' && <section className="fd-form-section">
                <div className="fd-room-lines-scroll"><table className="fd-room-lines">
                  <thead><tr><th>Phòng / dịch vụ</th><th>Số lượng</th><th>Đơn giá</th><th>Thành tiền</th></tr></thead>
                  <tbody>
                    {stay.rooms.map((room) => <tr key={room.id}>
                      <td><b>Phòng {room.number}</b><small>{room.type}</small>
                        <small>Đại diện: {room.guestName} · {room.guestPhone}
                          {room.isPrimaryContact ? ' · Liên hệ chung' : ''}</small>
                        {stay.status === 'CHECKED_IN' && <button type="button"
                          className="fd-transfer-inline" disabled={locked}
                          onClick={() => setTransferring(room.id)}>⇄ Chuyển phòng</button>}
                      </td>
                      <td>{stay.billedUnits} {STAY_UNIT_LABELS[stay.pricingUnit].toLowerCase()}</td>
                      <td>{money(room.unitPrice)}</td><td><b>{money(room.amount)}</b></td>
                    </tr>)}
                    {stay.charges.filter((row) => !row.voidedAt).map((row) => <tr key={row.id}>
                      <td><b>{row.name}</b><small>{row.roomNumber
                        ? `Phòng ${row.roomNumber}` : 'Phụ thu booking'}</small></td>
                      <td>{row.quantity} {row.unit}</td><td>{money(row.unitPrice)}</td>
                      <td><b>{money(row.amount)}</b></td>
                    </tr>)}
                    {groupedProducts.map((row) => <tr key={row.id}>
                      <td><b>{row.name}</b><small>Dịch vụ phát sinh</small></td>
                      <td>{row.quantity} {row.unit}</td><td>{money(row.unitPrice)}</td><td><b>{money(row.amount)}</b></td>
                    </tr>)}
                  </tbody>
                </table></div>
                <div className="fd-stay-info"><span>{stay.adults} người lớn · {stay.children} trẻ em</span>
                  {stay.createdBy && <span>Nhân viên tạo: {stay.createdBy}</span>}
                  {stay.checkedInAt && <span>Đã nhận: {displayStayTime(stay.checkedInAt)}</span>}
                  {stay.checkedOutAt && <span>Đã trả: {displayStayTime(stay.checkedOutAt)}</span>}
                </div>
                {stay.notes && <div className="fd-stay-notes"><b>Ghi chú</b><p>{stay.notes}</p></div>}
                <BookingRepresentativesDialog bookingId={stay.id}
                  disabled={locked} onChanged={() => { refresh(); onChanged(); }} />
                <BookingGuestsPanel bookingId={stay.id} blocked={locked} />
              </section>}
              {tab === 'PRODUCTS' && <section className="fd-products-tab">
                <BookingProductUsagePanel bookingId={stay.id} blocked={locked}
                  onBusyChange={setChildBusy} onChanged={refresh} />
              </section>}
              {tab === 'CHARGES' && <StayChargesPanel
                stay={stay} blocked={locked} onBusyChange={setChildBusy}
                onSaved={(saved) => { setStay(saved); onChanged(); }} />}
              {tab === 'PAYMENTS' && <section className="fd-form-section">
                {!stay.payments.length ? <div className="fd-empty">Chưa có phiếu thu.</div>
                  : <div className="fd-room-lines-scroll"><table className="fd-room-lines">
                    <thead><tr><th>Thời điểm / người thu</th><th>Hình thức</th><th>Nội dung</th><th>Số tiền</th></tr></thead>
                    <tbody>{stay.payments.map((payment) => <tr key={payment.id}>
                      <td>{payment.paidAt ? displayStayTime(payment.paidAt) : 'Chưa nhận tiền'}
                        <small>{payment.receivedBy ?? 'Hệ thống'}</small></td>
                      <td>{RECEIPT_METHOD_LABELS[payment.method as ReceiptMethod] ?? payment.method}
                        <small>{payment.status}</small></td>
                      <td>{payment.purpose === 'ROOM_BOOKING' ? 'Tiền phòng'
                        : payment.purpose === 'STAY_CHARGE' ? 'Phụ thu / nâng hạng' : 'Sản phẩm / dịch vụ'}
                        {payment.memo && <small>{payment.memo}</small>}</td>
                      <td><b>{money(payment.amount)}</b>
                        {Number(payment.refunded) > 0 && <small className="fd-refund-text">
                          Đã hoàn {money(payment.refunded)}</small>}
                      </td>
                    </tr>)}</tbody>
                  </table></div>}
                {stay.payments.some((row) => row.refunds?.length) && <>
                  <h3>Phiếu hoàn đã ghi nhận</h3>
                  <ol className="fd-transfer-history">
                    {stay.payments.flatMap((row) => (row.refunds ?? []).map((refund) =>
                      <li key={refund.id}>
                        <span className="fd-transfer-mark" aria-hidden="true">↩</span>
                        <div><b>Đã hoàn {money(refund.amount)}</b>
                          <p>{refund.completedAt
                            ? displayStayTime(refund.completedAt) : 'Chưa có thời điểm hoàn'}</p>
                          <p>{refund.reason}</p>
                          <small>Phiếu hoàn: {refund.id}</small>
                        </div>
                      </li>))}
                  </ol>
                </>}
              </section>}
              {tab === 'HISTORY' && <section className="fd-form-section">
                <h3>Quá trình sử dụng phòng</h3>
                <div className="fd-room-lines-scroll"><table className="fd-room-lines">
                  <thead><tr><th>Phòng / hạng phòng</th><th>Từ</th>
                    <th>Đến / dự kiến</th><th>Ghi nhận</th></tr></thead>
                  <tbody>{stay.roomHistory.map((row) => <tr key={row.id}>
                    <td><b>Phòng {row.number}</b><small>{row.type}</small></td>
                    <td>{displayStayTime(row.from)}</td>
                    <td>{displayStayTime(row.to)}</td>
                    <td>{stay.status === 'CANCELLED' ? 'Đặt chỗ đã hủy'
                      : row.current ? stay.status === 'CHECKED_OUT'
                        ? 'Đã trả phòng' : 'Phòng hiện tại' : 'Đã chuyển sang phòng khác'}</td>
                  </tr>)}</tbody>
                </table></div>
                <h3>Nhật ký chuyển phòng</h3>
                {!stay.transfers.length ? <div className="fd-empty">
                  Booking chưa có lần chuyển phòng.</div>
                  : <ol className="fd-transfer-history">
                    {stay.transfers.map((move) => <li key={move.id}>
                      <span className="fd-transfer-mark" aria-hidden="true">⇄</span>
                      <div><b>Phòng {move.fromNumber} → {move.toNumber}</b>
                        <p>{displayStayTime(move.transferredAt)} · {move.actorName}</p>
                        <p>{move.reason}</p>
                        <small>{move.pricePolicy === 'CHARGE_DIFFERENCE'
                          ? `Phụ thu nâng hạng: ${money(move.upgradeAmount)}`
                          : `Giữ giá ${money(move.unitPrice)} / kỳ đã chốt`}</small>
                      </div>
                    </li>)}
                  </ol>}
                <h3>Nhật ký sửa, hủy & hoàn tiền</h3>
                {!stay.actionHistory?.length ? <div className="fd-empty">
                  Chưa có thao tác sửa, hủy hoặc hoàn tiền.</div>
                  : <ol className="fd-transfer-history">
                    {stay.actionHistory.map((row) => <li key={row.id}>
                      <span className="fd-transfer-mark" aria-hidden="true">
                        {row.action === 'FRONT_DESK_REFUNDED' ? '↩' : '◷'}</span>
                      <div><b>{row.action === 'FRONT_DESK_REFUNDED'
                        ? 'Đã hoàn tạm ứng ' + money(row.amount)
                        : row.action === 'FRONT_DESK_BOOKING_CANCELLED'
                          ? 'Hủy booking tại quầy'
                          : row.mode === 'CONTACT' ? 'Sửa thông tin khách'
                            : 'Sửa lịch & thông tin khách'}</b>
                        <p>{displayStayTime(row.at)} · {row.actorName}</p>
                        <p>{row.reason}</p>
                        {row.mode === 'RESERVATION' && <small>
                          {displayStayTime(row.previousArrival ?? '')} →
                          {' '}{displayStayTime(row.arrivalAt ?? '')} · Trả:
                          {' '}{displayStayTime(row.departureAt ?? '')}</small>}
                        {row.method && <small>{row.method === 'CASH' ? 'Tiền mặt'
                          : row.method === 'BANK_TRANSFER' ? 'Chuyển khoản' : 'POS'}
                          {row.reference && ' · Chứng từ: ' + row.reference}</small>}
                      </div>
                    </li>)}
                  </ol>}
              </section>}
            </div>
            <aside className="fd-payment-summary">
              <h3>Tổng thanh toán</h3>
              <div className="fd-summary-line"><span>{stay.status === 'CANCELLED'
                ? 'Giá phòng trước khi hủy' : 'Tiền phòng'}</span>
                <b>{money(stay.totals.subtotal)}</b></div>
              <div className="fd-summary-line"><span>Giảm giá</span><b>− {money(stay.totals.discount)}</b></div>
              <div className="fd-summary-line"><span>Thuế</span><b>{money(stay.totals.tax)}</b></div>
              <div className="fd-summary-line"><span>Sản phẩm / dịch vụ</span><b>{money(stay.totals.productTotal)}</b></div>
              <div className="fd-summary-line"><span>Phụ thu / nâng hạng</span>
                <b>{money(stay.totals.chargeTotal)}</b></div>
              <div className="fd-summary-line fd-summary-total"><span>Tổng thanh toán</span><b>{money(stay.totals.total)}</b></div>
              <div className="fd-summary-line"><span>Đã thu sau hoàn tiền</span><b>{money(stay.totals.paid)}</b></div>
              {Number(stay.totals.refunded) > 0 &&
                <div className="fd-summary-line"><span>Đã hoàn cho khách</span>
                  <b>{money(stay.totals.refunded)}</b></div>}
              <div className="fd-grand-total"><span>Còn phải thu</span><strong>{money(stay.totals.due)}</strong></div>
              {pendingProductVnpay && <div className="fd-product-payment-pending" role="status">
                <strong>Đang chờ xác nhận VNPay</strong>
                <p>Tiền sản phẩm: {money(pendingProductVnpay.amount)}. Không thu tiền mặt trùng giao dịch.</p>
                <button type="button" className="fd-outline" disabled={locked}
                  onClick={() => setTab('PRODUCTS')}>Xem và kiểm tra giao dịch</button>
              </div>}
              {direct && stay.status === 'CANCELLED' && Number(stay.totals.credit) > 0 &&
                <div className="fd-refund-summary">
                  <span>Cần hoàn tạm ứng</span><strong>{money(stay.totals.credit)}</strong>
                  <button type="button" className="fd-outline" disabled={locked}
                    onClick={() => setReservationDialog('REFUND')}>Ghi nhận đã hoàn tiền</button>
                  {stay.refundBlockedReason && <small>{stay.refundBlockedReason}</small>}
                </div>}
              {direct && operating && <div className="fd-receipt-buttons">
                <button type="button" className="fd-outline" disabled={locked || pending || Number(stay.totals.roomDue) <= 0}
                  onClick={() => setReceipt('DEPOSIT')}>＋ Thu tạm ứng tiền phòng</button>
                <button type="button" className="fd-primary" disabled={locked || pending || Number(stay.totals.due) <= 0}
                  onClick={() => setReceipt('BALANCE')}>Thu toàn bộ còn lại</button>
              </div>}
              {operating && Number(stay.totals.chargeDue) > 0 &&
                <button type="button" className="fd-outline" disabled={locked}
                  onClick={() => setReceipt('CHARGES')}>Thu phụ thu còn lại</button>}
              {!direct && pendingCash && operating && <button type="button" className="fd-primary"
                disabled={locked} onClick={() => void action('payment/cash/complete')}>Xác nhận thu tiền mặt</button>}
              {!direct && pending && !pendingCash && <Link className="fd-outline fd-link-button"
                to={`/partner/bookings?bookingId=${stay.id}`} onClick={onClose}>Mở đối soát thanh toán</Link>}
              {direct && operating && <button type="button" className="fd-text-button"
                disabled={locked} onClick={() => setExtending(true)}>◷ Gia hạn thời gian lưu trú</button>}
              {direct && operating && <button type="button" className="fd-outline"
                disabled={locked} onClick={() => setReservationDialog('EDIT')}>
                ✎ {stay.status === 'CONFIRMED' ? 'Sửa lịch / thông tin khách'
                  : 'Sửa thông tin liên hệ'}</button>}
              {direct && stay.status === 'CONFIRMED' &&
                <button type="button" className="fd-danger fd-cancel-trigger"
                  disabled={locked || pending}
                  onClick={() => setReservationDialog('CANCEL')}>Hủy booking tại quầy</button>}
              {stay.status === 'CHECKED_IN' && <button type="button"
                className="fd-outline" disabled={locked || !stay.rooms.length}
                onClick={() => setTransferring(stay.rooms[0]?.id ?? null)}>
                ⇄ Chuyển sang phòng khác</button>}
              <Link className="fd-invoice-link" to={`/invoices/${stay.id}`}>
                ▤ Xem / in chứng từ A4</Link>
              <p className="fd-summary-note">Phiếu thanh toán nội bộ có thể in hoặc lưu PDF.
                Hóa đơn điện tử thuế cần tích hợp nhà cung cấp riêng.</p>
            </aside>
          </div>
          </div>
          <footer className="fd-dialog-footer">
            <span role="status">{stay.status === 'CHECKED_IN'
              ? pending ? 'Cần xác nhận giao dịch đang chờ trước khi trả phòng.'
                : Number(stay.totals.due) > 0 ? `Còn phải thu ${money(stay.totals.due)} trước khi trả phòng.`
                  : 'Đã thu đủ tiền. Có thể hoàn tất trả phòng.'
              : 'Thông tin thanh toán được lưu theo đơn đặt phòng.'}</span>
            <div>
              <button className="fd-button" type="button" disabled={busy || childBusy} onClick={onClose}>Đóng</button>
              {stay.status === 'CONFIRMED' && <button type="button" className="fd-primary"
                disabled={locked || (!direct && (pending || Number(stay.totals.roomDue) > 0))}
                onClick={() => void action('check-in')}>Nhận phòng</button>}
              {stay.status === 'CHECKED_IN' && <button type="button" className="fd-primary"
                disabled={locked || pending || Number(stay.totals.due) > 0}
                onClick={() => void action('check-out')}>Hoàn tất trả phòng</button>}
            </div>
          </footer>
        </>}
    </div>
    {extending && stay && <ExtendStayDialog stay={stay}
      onClose={() => setExtending(false)} onSaved={(saved) => {
        setExtending(false); setStay(saved); onChanged();
      }} />}
    {reservationDialog === 'EDIT' && stay && <EditStayDialog stay={stay}
      onClose={() => setReservationDialog(null)} onSaved={(saved) => {
        setReservationDialog(null); setStay(saved); setTab('HISTORY'); onChanged();
      }} />}
    {(reservationDialog === 'CANCEL' || reservationDialog === 'REFUND') && stay &&
      <CancelRefundDialog stay={stay} mode={reservationDialog}
        onClose={() => setReservationDialog(null)} onSaved={(saved) => {
          setReservationDialog(null); setStay(saved); setTab('PAYMENTS'); onChanged();
        }} />}
    {transferring && stay && <TransferRoomDialog stay={stay} initialRoomId={transferring}
      onClose={() => setTransferring(null)} onSaved={(saved) => {
        setTransferring(null); setStay(saved); setTab('HISTORY'); onChanged();
      }} />}
    {receipt && stay && <ReceiptDialog stay={stay} kind={receipt}
      onClose={() => setReceipt(null)} onSaved={(saved) => {
        setReceipt(null); setStay(saved); onChanged();
      }} />}
  </PopupDialog>;
}

function TransferRoomDialog({ stay, initialRoomId, onClose, onSaved }: {
  stay: FrontDeskStay;
  initialRoomId: string;
  onClose: () => void;
  onSaved: (stay: FrontDeskStay) => void;
}) {
  const [sourceId, setSourceId] = useState(initialRoomId);
  const [options, setOptions] = useState<TransferOptions | null>(null);
  const [pricePolicy, setPricePolicy] = useState<'KEEP_AGREED_PRICE' | 'CHARGE_DIFFERENCE'>('KEEP_AGREED_PRICE');
  const [targetId, setTargetId] = useState('');
  const [search, setSearch] = useState('');
  const [sameTypeOnly, setSameTypeOnly] = useState(true);
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const lock = useRef(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  const source = stay.rooms.find((room) => room.id === sourceId);
  const target = options?.rooms.find((room) => room.id === targetId);

  useEffect(() => {
    const controller = new AbortController();
    setOptions(null); setTargetId(''); setLoading(true);
    void getTransferOptions(stay.id, sourceId, controller.signal)
      .then((data) => { if (!controller.signal.aborted) setOptions(data); })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [stay.id, sourceId, reload]);

  const rooms = (options?.rooms ?? []).filter((room) => {
    const text = [room.number, room.name, room.type, room.zone, room.floor]
      .join(' ').toLocaleLowerCase('vi-VN');
    return (!sameTypeOnly || room.sameType) &&
      text.includes(search.trim().toLocaleLowerCase('vi-VN'));
  });

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || loading || !source) return;
    if (!target || reason.trim().length < 3) {
      notifyPopup('Chọn phòng đích và nhập lý do có ít nhất 3 ký tự.', {
        kind: 'warning',
      });
      return;
    }
    lock.current = true; setBusy(true);
    try {
      const accepted = await confirmPopup(
        `Chuyển khách từ phòng ${source.number} sang ${target.number}? ` +
        (pricePolicy === 'CHARGE_DIFFERENCE'
          ? `Phụ thu nâng hạng ${money(target.upgradeAmount)} cho ${options?.remainingUnits} kỳ còn lại. `
          : `Giữ giá ${money(options?.unitPrice)} đã chốt. `) + 'Phòng cũ sẽ chờ dọn.',
        { title: 'Xác nhận chuyển phòng', confirmLabel: 'Chuyển phòng' },
      );
      if (!accepted) return;
      const body = {
        sourceRoomId: sourceId, targetRoomId: targetId, reason: reason.trim(), pricePolicy,
        ...(pricePolicy === 'CHARGE_DIFFERENCE' && target.targetUnitPrice && {
          expectedTargetPrice: target.targetUnitPrice, expectedUnits: options?.remainingUnits,
        }),
      };
      const result = await transferStayRoom(stay.id, {
        ...body, requestId: nextRequest(request, body),
      });
      notifyPopup(result.message, { kind: 'success' });
      onSaved(result.booking);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false; setBusy(false);
    }
  }

  return <PopupDialog title="Chuyển phòng đang lưu trú" onClose={onClose} busy={busy}>
    <form className="fd-transfer-form" onSubmit={(event) => void save(event)}>
      <div className="fd-transfer-context">
        <div className="fd-customer-avatar">{stay.guest.name.charAt(0).toUpperCase()}</div>
        <div><b>{stay.guest.name}</b><p>{stay.code} · {stay.guest.phone}</p></div>
      </div>
      <div className="fd-transfer-route">
        <label>Phòng hiện tại
          <select value={sourceId} disabled={busy || loading}
            onChange={(event) => setSourceId(event.target.value)}>
            {stay.rooms.map((room) => <option key={room.id} value={room.id}>
              {room.number} · {room.type}
            </option>)}
          </select>
          <small>{source?.adults} người lớn · {source?.children} trẻ em</small>
        </label>
        <span aria-hidden="true">→</span>
        <div><small>PHÒNG ĐÍCH</small><strong>{target?.number ?? 'Chưa chọn'}</strong>
          <p>{target?.type ?? 'Chọn một phòng đã dọn xong'}</p></div>
      </div>
      <div className="fd-transfer-tools">
        <input type="search" value={search} disabled={busy}
          aria-label="Tìm phòng đích" placeholder="Tìm số phòng, hạng, tầng, khu..."
          onChange={(event) => setSearch(event.target.value)} />
        <label className="fd-transfer-checkbox">
          <input type="checkbox" checked={sameTypeOnly} disabled={busy}
            onChange={(event) => {
              setSameTypeOnly(event.target.checked); setTargetId('');
            }} />
          Cùng hạng phòng
        </label>
        <button type="button" className="fd-button" disabled={busy || loading}
          onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button>
      </div>
      {loading ? <div className="fd-progress" role="status">
        Đang tìm phòng phù hợp trong thời gian lưu trú còn lại...</div>
        : !options ? <div className="fd-empty">Chưa tải được phòng đích.</div>
          : !rooms.length ? <div className="fd-empty">
            Không có phòng phù hợp. Có thể bỏ lọc cùng hạng hoặc làm mới danh sách.
          </div> : <div className="fd-transfer-options">
            {rooms.map((room) => <button key={room.id} type="button"
              className={`fd-transfer-option${targetId === room.id ? ' selected' : ''}`}
              aria-pressed={targetId === room.id} disabled={busy}
              onClick={() => setTargetId(room.id)}>
              <span className="fd-transfer-option-top"><b>{room.number}</b>
                <i>{targetId === room.id ? '✓ Đã chọn' : 'Sẵn sàng'}</i></span>
              <strong>{room.type}</strong>
              <span>Tầng {room.floor ?? '—'}{room.zone ? ` · ${room.zone}` : ''}</span>
              <small>Tối đa {room.maxAdults} người lớn · {room.maxChildren} trẻ em</small>
            </button>)}
          </div>}
      <label>Lý do chuyển phòng
        <textarea rows={3} required minLength={3} maxLength={500}
          disabled={busy} value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Ví dụ: khách yêu cầu phòng yên tĩnh, điều hòa cần sửa..." />
      </label>
      <div className="fd-transfer-price">
        <label>Cách tính giá khi chuyển phòng
          <select value={pricePolicy} disabled={busy}
            onChange={(event) => setPricePolicy(event.target.value as typeof pricePolicy)}>
            <option value="KEEP_AGREED_PRICE">Giữ giá đã thỏa thuận</option>
            <option value="CHARGE_DIFFERENCE">Thu chênh lệch nâng hạng</option>
          </select>
        </label>
        <div className="fd-charge-preview">
          <span>Đơn giá hiện tại</span><b>{money(options?.unitPrice)}</b>
          {pricePolicy === 'CHARGE_DIFFERENCE' && <>
            <span>Đơn giá phòng đích / kỳ</span><b>{target?.targetUnitPrice
              ? money(target.targetUnitPrice) : 'Chưa có giá'}</b>
            <span>Số kỳ còn lại (làm tròn lên)</span><b>{options?.remainingUnits ?? '—'}</b>
            <span>Phụ thu nâng hạng</span><strong>{money(target?.upgradeAmount)}</strong>
          </>}
        </div>
        <p>Chênh lệch = phần đơn giá tăng × số kỳ còn lại.
          Chuyển xuống hạng thấp hơn không tự hoàn tiền.
          Đơn giá phòng gốc và phiếu thu trước đó được giữ nguyên.</p>
      </div>
      <footer className="sh-popup-actions">
        <button type="button" disabled={busy} onClick={onClose}>Hủy</button>
        <button type="submit" className="sh-button-primary"
          disabled={busy || loading || !target || reason.trim().length < 3 ||
            (pricePolicy === 'CHARGE_DIFFERENCE' && !target.targetUnitPrice)}>
          {busy ? 'Đang xử lý...' : 'Xác nhận chuyển phòng'}</button>
      </footer>
    </form>
  </PopupDialog>;
}

function ReceiptDialog({ stay, kind, onClose, onSaved }: {
  stay: FrontDeskStay;
  kind: 'DEPOSIT' | 'BALANCE' | 'CHARGES';
  onClose: () => void;
  onSaved: (stay: FrontDeskStay) => void;
}) {
  const [amount, setAmount] = useState(kind === 'BALANCE' ? stay.totals.due
    : kind === 'CHARGES' ? stay.totals.chargeDue : '');
  const [method, setMethod] = useState<ReceiptMethod>('CASH');
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const writeLock = useRef(false);
  const request = useRef<{ body: string; id: string } | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (writeLock.current) return;
    if (!/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      notifyPopup('Nhập số tiền lớn hơn 0.', { kind: 'warning' }); return;
    }
    if (!await confirmPopup(`Xác nhận đã nhận ${money(amount)} cho booking ${stay.code}?`, {
      title: 'Xác nhận tiền đã nhận', confirmLabel: 'Đã nhận tiền',
    })) return;
    writeLock.current = true; setBusy(true);
    const body = { kind, amount, method, memo: memo.trim() };
    try {
      const result = await collectFrontDeskReceipt(stay.id, {
        ...body, requestId: nextRequest(request, body),
      });
      notifyPopup(result.message, { kind: 'success' }); onSaved(result.booking);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { writeLock.current = false; setBusy(false); }
  }
  return <PopupDialog title={kind === 'DEPOSIT' ? 'Thu tạm ứng tiền phòng'
    : kind === 'CHARGES' ? 'Thu phụ thu / nâng hạng' : 'Thu phần còn lại'}
    onClose={onClose} busy={busy}>
    <form className="fd-receipt-form" onSubmit={(event) => void submit(event)}>
      <div className="fd-receipt-context"><b>{stay.guest.name}</b><span>{stay.code}</span></div>
      <p>{kind === 'DEPOSIT' ? `Tiền phòng còn thu: ${money(stay.totals.roomDue)}`
        : kind === 'CHARGES' ? `Phụ thu còn phải thu: ${money(stay.totals.chargeDue)}`
          : `Gồm tiền phòng, dịch vụ và phụ thu: ${money(stay.totals.due)}`}</p>
      <label>Số tiền nhận (VNĐ)<input type="number" min={1} step="0.01" value={amount}
        readOnly={kind !== 'DEPOSIT'} disabled={busy} required
        onChange={(event) => setAmount(event.target.value)} placeholder="Nhập số tiền tạm ứng" /></label>
      <label>Hình thức đã nhận tiền<select value={method} disabled={busy}
        onChange={(event) => setMethod(event.target.value as ReceiptMethod)}>
        {Object.entries(RECEIPT_METHOD_LABELS).map(([value, label]) =>
          <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>Ghi chú phiếu thu<textarea rows={3} value={memo} maxLength={500} disabled={busy}
        onChange={(event) => setMemo(event.target.value)} placeholder="Số tham chiếu chuyển khoản, người nộp tiền..." /></label>
      <p className="fd-field-note">Chỉ xác nhận khi khách sạn đã nhận tiền thực tế.
        Phiếu thu lưu người thu và thời điểm; gửi lại cùng yêu cầu không thu thêm lần nữa.</p>
      <footer className="sh-popup-actions">
        <button type="button" disabled={busy} onClick={onClose}>Hủy</button>
        <button type="submit" className="sh-button-primary" disabled={busy}>
          {busy ? 'Đang ghi nhận...' : 'Xác nhận đã nhận tiền'}</button>
      </footer>
    </form>
  </PopupDialog>;
}

function ExtendStayDialog({ stay, onClose, onSaved }: {
  stay: FrontDeskStay;
  onClose: () => void;
  onSaved: (stay: FrontDeskStay) => void;
}) {
  const [end, setEnd] = useState(vietnamInput(new Date(
    Math.max(new Date(stay.departureAt).getTime(), Date.now()) +
    (stay.pricingUnit === 'HOUR' ? 3600000 : 86400000),
  )));
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    if (!await confirmPopup('Gia hạn sẽ tính lại số kỳ theo đơn giá đã chốt và kiểm tra phòng không trùng booking khác.', {
      confirmLabel: 'Đồng ý gia hạn',
    })) return;
    lock.current = true; setBusy(true);
    try {
      const result = await extendFrontDeskStay(stay.id, inputToIso(end));
      notifyPopup(result.message, { kind: 'success' }); onSaved(result.booking);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { lock.current = false; setBusy(false); }
  }
  return <PopupDialog title="Gia hạn lưu trú" onClose={onClose} busy={busy}>
    <form className="fd-receipt-form" onSubmit={(event) => void save(event)}>
      <div className="fd-receipt-context"><b>{stay.guest.name}</b><span>{stay.code}</span></div>
      <p>Giờ trả hiện tại: {displayStayTime(stay.departureAt)}</p>
      <label>Giờ trả mới · UTC+7<input type="datetime-local" value={end} required disabled={busy}
        onChange={(event) => setEnd(event.target.value)} /></label>
      <p className="fd-field-note">Giữ đơn giá và giảm giá đã chốt. Giờ tính tròn lên theo giờ;
        ngày tính mỗi 24 giờ; tháng tính mỗi 30 ngày; đêm tính theo ngày lưu trú Việt Nam.</p>
      <footer className="sh-popup-actions"><button type="button" disabled={busy} onClick={onClose}>Hủy</button>
        <button type="submit" className="sh-button-primary" disabled={busy}>
          {busy ? 'Đang cập nhật...' : 'Gia hạn & cập nhật giá'}</button></footer>
    </form>
  </PopupDialog>;
}