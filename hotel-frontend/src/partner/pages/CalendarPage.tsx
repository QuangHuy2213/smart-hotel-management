import { useAuthStore } from '../../stores/auth.store';
import SearchableHotelSelect from '../../components/SearchableHotelSelect';
import './CalendarPage.css';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import http from '../../api/http';
import { getAdminHotels, type AdminHotel } from '../../admin/services/hotel-admin.service';
import { getAdminApiError } from '../../admin/services/admin.service';
import { notifyPopup } from '../../components/RealtimeToast';
import { displayStayTime } from '../services/front-desk.service';

interface CalendarData {
  rooms: { id: string; roomNumber: string; floor: number | null; status: string;
    isActive: boolean; roomType: { name: string } }[];
  bookings: { detailId: string; roomId: string; id: string; code: string;
    guestName: string; checkIn: string; checkOut: string; status: string;
    arrivalAt: string; departureAt: string; transferred: boolean }[];
}
function localToday() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function addDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export default function CalendarPage() {
  const actorId = useAuthStore((state) => state.user?.id);
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  useEffect(() => {
    if (actorId && hotelId && hotels.some((hotel) => hotel.id === hotelId)) {
      localStorage.setItem(`front-desk-hotel:${actorId}`, hotelId);
    }
  }, [actorId, hotelId, hotels]);
  const [from, setFrom] = useState(localToday);
  const [days, setDays] = useState(14);
  const [data, setData] = useState<CalendarData | null>(null);
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const [floor, setFloor] = useState('');
  const [keyword, setKeyword] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      const first = await getAdminHotels({ page: 1, limit: 50 }, controller.signal);
      const rows = [...first.data];
      for (let page = 2; page <= first.meta.totalPages; page++) {
        rows.push(...(await getAdminHotels({ page, limit: 50 }, controller.signal)).data);
      }
      if (!controller.signal.aborted) { setHotels(rows); setHotelId(rows.find((hotel) => hotel.id === localStorage.getItem(`front-desk-hotel:${actorId}`))?.id ?? rows[0]?.id ?? ''); }
    })().catch((caught: unknown) => {
      if (!controller.signal.aborted) notifyPopup(getAdminApiError(caught), { kind: 'error' });
    });
    return () => controller.abort();
  }, [actorId]);
  useEffect(() => {
    if (!hotelId || !from) return;
    const controller = new AbortController(); setLoading(true); setData(null);
    void http.get<CalendarData>('/management/bookings/calendar', {
      params: { hotelId, from, to: addDays(from, days) }, signal: controller.signal,
    }).then(({ data }) => { if (!controller.signal.aborted) setData(data); })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) notifyPopup(getAdminApiError(caught), { kind: 'error' });
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [hotelId, from, days, reload]);
  useEffect(() => {
    const refresh = () => setReload((value) => value + 1);
    window.addEventListener('realtime:booking-room-transferred', refresh);
    return () => window.removeEventListener('realtime:booking-room-transferred', refresh);
  }, []);
  const dates = Array.from({ length: days }, (_, index) => addDays(from || localToday(), index));
  const rooms = data?.rooms.filter((room) =>
    (!floor || String(room.floor ?? '') === floor) &&
    `${room.roomNumber} ${room.roomType.name}`.toLocaleLowerCase('vi-VN')
      .includes(keyword.trim().toLocaleLowerCase('vi-VN'))
  ) ?? [];
  const visibleRoomIds = new Set(rooms.map((room) => room.id));
  const visibleBookings = (data?.bookings ?? []).filter((row) =>
    visibleRoomIds.has(row.roomId) &&
    row.checkIn.slice(0, 10) < addDays(from, days) && row.checkOut.slice(0, 10) > from
  );
  const bookedCells = rooms.reduce((sum, room) => sum + dates.filter((date) =>
    room.isActive && visibleBookings.some((row) => row.roomId === room.id &&
      row.checkIn.slice(0, 10) <= date && row.checkOut.slice(0, 10) > date)
  ).length, 0);
  return <main className="hotel-work-page pms-page pms-calendar">
    <header className="hotel-work-heading"><div><p>LỄ TÂN / ĐẶT PHÒNG</p>
      <h1>Lịch đặt phòng dạng lưới</h1><span>Lịch sử phòng cũ và phòng hiện tại được hiển thị theo ngày lưu trú.</span></div>
      <button type="button" disabled={loading} onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button></header>
    <div className="pms-stats" aria-label="Thống kê lịch phòng">
      <article className="pms-stat"><small>Phòng phù hợp</small><strong>{rooms.length}</strong><span>Khách sạn và tầng đang chọn</span></article>
      <article className="pms-stat pms-stat--blue"><small>Lượt đặt phòng</small><strong>{new Set(visibleBookings.map(row => row.detailId)).size}</strong><span>Trong {days} ngày</span></article>
      <article className="pms-stat pms-stat--amber"><small>Ô lịch có đặt</small><strong>{bookedCells}</strong><span>Phòng hoạt động × ngày</span></article>
      <article className="pms-stat"><small>Tỉ lệ ô có đặt</small><strong>{rooms.some(r => r.isActive) ? Math.round(bookedCells / (rooms.filter(r => r.isActive).length * days) * 100) : 0}%</strong><span>Trong lưới hiện tại</span></article>
    </div>
    <div className="hotel-work-toolbar">
      <label>Khách sạn<SearchableHotelSelect value={hotelId} onChange={(event) => { setHotelId(event.target.value); setFloor(''); }}>
        {hotels.map((hotel) => <option key={hotel.id} value={hotel.id}>{hotel.name}</option>)}
      </SearchableHotelSelect></label>
      <label>Từ ngày<input type="date" value={from} required onChange={(event) => {
        if (event.target.value) setFrom(event.target.value);
      }} /></label>
      <label>Số ngày<select value={days} onChange={(event) => setDays(Number(event.target.value))}>
        {[7, 14, 21, 31].map((value) => <option key={value} value={value}>{value} ngày</option>)}
      </select></label>
      <label>Tầng<select value={floor} onChange={(event) => setFloor(event.target.value)}>
        <option value="">Tất cả tầng</option>
        {[...new Set(data?.rooms.map((room) => room.floor).filter((value) => value !== null))].map((value) =>
          <option key={value} value={String(value)}>Tầng {value}</option>)}
      </select></label>
      <label>Tìm phòng<input type="search" value={keyword} placeholder="Số / hạng phòng" onChange={(event) => setKeyword(event.target.value)} /></label>
      <button type="button" onClick={() => setFrom(addDays(from, -days))}>← Trước {days} ngày</button>
      <button type="button" onClick={() => setFrom(localToday())}>Hôm nay</button>
      <button type="button" onClick={() => setFrom(addDays(from, days))}>Sau {days} ngày →</button>
    </div>
    <div className="calendar-legend"><span className="confirmed">Đã đặt</span>
      <span className="checked_in">Đang ở</span><span className="pending_payment">Đang giữ phòng</span>
      <span className="checked_out">Đã trả phòng</span></div>
    {loading ? <p role="status">Đang tải lịch...</p> : <div className="hotel-calendar-scroll">
      <table className="hotel-calendar"><thead><tr><th>Phòng / Hạng phòng</th>
        {dates.map((date) => <th key={date}>{date.slice(8)}/{date.slice(5, 7)}<small>
          {new Date(`${date}T00:00:00Z`).toLocaleDateString('vi-VN', { weekday: 'short', timeZone: 'UTC' })}
        </small></th>)}</tr></thead>
        <tbody>{rooms.map((room) => <tr key={room.id}><th><strong>{room.roomNumber}</strong>
          <small>{room.roomType.name} · Tầng {room.floor ?? '—'}</small>
          {!room.isActive && <small>Ngừng hoạt động</small>}</th>
          {dates.map((date) => {
            const reservations = data?.bookings.filter((row) => row.roomId === room.id &&
              row.checkIn.slice(0, 10) <= date && row.checkOut.slice(0, 10) > date) ?? [];
            return <td key={date} className={!room.isActive ? 'disabled' : ''}>
              {reservations.map((row) => <Link key={row.detailId}
                className={`calendar-booking ${row.status.toLowerCase()}`}
                title={`${row.code} · ${displayStayTime(row.arrivalAt)} → ${displayStayTime(row.departureAt)}`}
                to={`/partner/rooms?bookingId=${encodeURIComponent(row.id)}`}>
                <strong>{row.guestName}</strong>
                <small>{row.code}{row.transferred && ' · Đã chuyển'}</small></Link>)}
            </td>;
          })}</tr>)}</tbody>
      </table>{data && rooms.length === 0 && <p className="hotel-work-empty">Chưa có phòng phù hợp.</p>}
    </div>}
  </main>;
}