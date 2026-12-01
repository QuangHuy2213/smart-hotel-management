import RoomProfileFields, { useRoomProfile } from '../components/RoomProfileFields';
import { managementPath } from '../../services/management-navigation';
import {
  useEffect, useMemo, useRef, useState, type FormEvent,
} from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import {
  confirmPopup, notifyPopup, PopupDialog,
} from '../../components/RealtimeToast';
import RoomEditForm from '../components/RoomEditForm';
import {
  BOOKING_STATUS_LABELS, formatBookingDate,
  formatBookingMoney, getAdminApiError,
} from '../services/admin.service';
import { BED_TYPE_LABELS } from '../services/room-type-admin.service';
import {
  getAdminHotels, type AdminHotel, type AdminHotelListResponse,
} from '../services/hotel-admin.service';
import {
  changeAdminRoomStatus, createAdminRoom, deactivateAdminRoom,
  EDITABLE_ROOM_STATUSES, getAdminRooms, getAdminRoomTypes, getAdminRoomDetails,
  ROOM_STATUS_LABELS, updateAdminRoom,
  type AdminRoom, type AdminRoomType, type AdminRoomDetails,
  type RoomEditValues, type RoomStatus,
} from '../services/room-admin.service';
import './RoomsPage.css';

const statuses = Object.keys(ROOM_STATUS_LABELS) as RoomStatus[];
const roomCollator = new Intl.Collator('vi-VN', { numeric: true });

async function loadInventory(hotelId: string, signal: AbortSignal) {
  const rooms = new Map<string, AdminRoom>();
  let page = 1;
  let totalPages = 1;
  do {
    if (signal.aborted) throw new Error('Đã hủy tải dữ liệu.');
    const result = await getAdminRooms({ hotelId, page, limit: 100 }, signal);
    result.data.forEach((room) => rooms.set(room.id, room));
    totalPages = result.meta.totalPages;
    page += 1;
  } while (page <= totalPages);
  return [...rooms.values()].sort((a, b) =>
    roomCollator.compare(a.roomNumber, b.roomNumber),
  );
}

function csvCell(value: unknown) {
  let text = String(value ?? '');
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
}

export default function RoomsPage() {
  const user = useAuthStore((state) => state.user);
  if (!user || !['ADMIN', 'STAFF'].includes(user.role)) return null;
  return <RoomInventory key={`${user.id}:${user.role}`}
    canOperate={user.role === 'STAFF'} />;
}

function RoomInventory({ canOperate }: { canOperate: boolean }) {
  const [hotels, setHotels] = useState<AdminHotelListResponse | null>(null);
  const [hotelPage, setHotelPage] = useState(1);
  const [hotelSearch, setHotelSearch] = useState('');
  const [hotelInput, setHotelInput] = useState('');
  const [hotelLoading, setHotelLoading] = useState(true);
  const [hotelRetry, setHotelRetry] = useState(0);
  const [hotel, setHotel] = useState<AdminHotel | null>(null);
  const [rooms, setRooms] = useState<AdminRoom[]>([]);
  const [roomTypes, setRoomTypes] = useState<AdminRoomType[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [updatedAt, setUpdatedAt] = useState('');
  const [reload, setReload] = useState(0);
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<RoomStatus | 'ALL' | 'INACTIVE'>('ALL');
  const [floor, setFloor] = useState('ALL');
  const [roomTypeId, setRoomTypeId] = useState('');
  const [detailId, setDetailId] = useState('');
  const [editing, setEditing] = useState<AdminRoom | null>(null);
  const newProfile = useRoomProfile();
  const [showCreate, setShowCreate] = useState(false);
  const [newNumber, setNewNumber] = useState('');
  const [newFloor, setNewFloor] = useState('');
  const [newType, setNewType] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const detail = rooms.find((room) => room.id === detailId);
  const activeTypes = roomTypes.filter((type) => type.isActive);
  const typeName = (room: AdminRoom) => roomTypes.find((type) =>
    type.id === room.roomTypeId,
  )?.name ?? room.roomTypeName;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setHotelLoading(true);
    void getAdminHotels({
      page: hotelPage, limit: 20, search: hotelSearch || undefined,
    }, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setHotels(result);
      setHotel((current) => current ?? result.data[0] ?? null);
      if (result.meta.totalPages > 0 && hotelPage > result.meta.totalPages) {
        setHotelPage(result.meta.totalPages);
      }
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) {
        setHotels(null);
        notifyPopup(getAdminApiError(error), { kind: 'error' });
      }
    }).finally(() => {
      if (!controller.signal.aborted) setHotelLoading(false);
    });
    return () => controller.abort();
  }, [hotelPage, hotelSearch, hotelRetry]);

  useEffect(() => {
    if (!hotel) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    setRooms([]);
    setRoomTypes([]);
    setUpdatedAt('');
    async function load() {
      const [inventory, types] = await Promise.allSettled([
        loadInventory(hotel!.id, controller.signal),
        getAdminRoomTypes(hotel!.id, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      if (inventory.status === 'fulfilled') {
        setRooms(inventory.value);
        setUpdatedAt(new Date().toLocaleTimeString('vi-VN', {
          timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
        }));
      } else {
        setLoadFailed(true);
        notifyPopup(getAdminApiError(inventory.reason), { kind: 'error' });
      }
      if (types.status === 'fulfilled') setRoomTypes(types.value);
      else notifyPopup(getAdminApiError(types.reason), { kind: 'error' });
      setLoading(false);
    }
    void load();
    return () => controller.abort();
  }, [hotel, reload]);

  useEffect(() => {
    if (!hotel || busy) return;
    const names = [
      'realtime:booking-checked-in', 'realtime:booking-checked-out',
      'realtime:booking-cancelled',
    ];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setReload((value) => value + 1), 400);
    };
    names.forEach((name) => window.addEventListener(name, refresh));
    return () => {
      if (timer) clearTimeout(timer);
      names.forEach((name) => window.removeEventListener(name, refresh));
    };
  }, [hotel, busy]);

  const visibleRooms = useMemo(() => rooms.filter((room) => {
    const keyword = search.trim().toLocaleLowerCase('vi-VN');
    const matchingStatus = status === 'ALL' || (status === 'INACTIVE'
      ? !room.isActive : room.isActive && room.status === status);
    return matchingStatus &&
      (floor === 'ALL' || String(room.floor ?? 'UNASSIGNED') === floor) &&
      (!roomTypeId || room.roomTypeId === roomTypeId) &&
      (!keyword || `${room.roomNumber} ${room.roomTypeName}`
        .toLocaleLowerCase('vi-VN').includes(keyword));
  }), [rooms, search, status, floor, roomTypeId]);
  const floors = [...new Set(rooms.map((room) => room.floor))].sort((a, b) =>
    a === null ? 1 : b === null ? -1 : a - b,
  );
  const active = rooms.filter((room) => room.isActive);
  const occupied = active.filter((room) => room.status === 'OCCUPIED').length;
  const occupancy = active.length ? Math.round(occupied * 100 / active.length) : 0;

  function chooseHotel(id: string) {
    if (busy) return;
    const next = hotels?.data.find((item) => item.id === id);
    if (!next) return;
    setHotel(next);
    setRooms([]);
    setSearch(''); setStatus('ALL'); setFloor('ALL'); setRoomTypeId('');
    setDetailId(''); setEditing(null); setShowCreate(false);
  }

  async function mutate(message: string, action: () => Promise<void>) {
    if (!canOperate || busy || loading) return;
    setBusy(true);
    try {
      await action();
      if (!mounted.current) return;
      notifyPopup(message, { kind: 'success' });
      setEditing(null); setDetailId(''); setShowCreate(false);
      setReload((value) => value + 1);
    } catch (error: unknown) {
      if (mounted.current) notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function changeStatus(room: AdminRoom, next: RoomStatus) {
    if (!canOperate || busy || room.status === next ||
      !room.isActive || room.status === 'OCCUPIED') return;
    if (!EDITABLE_ROOM_STATUSES.includes(next)) return;
    if (!await confirmPopup(
      `Chuyển phòng ${room.roomNumber} sang “${ROOM_STATUS_LABELS[next]}”?`,
    )) return;
    await mutate('Đã cập nhật trạng thái phòng.', () =>
      changeAdminRoomStatus(room.id, next),
    );
  }

  async function toggleActive(room: AdminRoom) {
    if (!canOperate || busy || room.status === 'OCCUPIED') return;
    const label = room.isActive ? 'Ngừng hoạt động' : 'Kích hoạt';
    if (!await confirmPopup(`${label} phòng ${room.roomNumber}?`, {
      danger: room.isActive,
    })) return;
    await mutate(`${label} thành công.`, () => room.isActive
      ? deactivateAdminRoom(room.id)
      : updateAdminRoom(room.id, { isActive: true }));
  }

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!hotel || !canOperate || busy) return;
    const number = newNumber.trim();
    const level = Number(newFloor);
    if (!number || number.length > 30 || !newFloor.trim() ||
      !Number.isInteger(level) || level < -10 || level > 200 ||
      !activeTypes.some((type) => type.id === newType)) {
      notifyPopup('Nhập số phòng, chọn hạng phòng và tầng từ -10 đến 200.', {
        kind: 'warning',
      });
      return;
    }
    const profileValues = newProfile.values();
    if (!profileValues) return;
    await mutate(`Đã tạo phòng ${number}.`, () => createAdminRoom({
      hotelId: hotel.id, roomTypeId: newType,
      roomNumber: number, floor: level,
      status: 'AVAILABLE', isActive: true, ...profileValues,
    }));
  }

  function exportRooms() {
    if (!visibleRooms.length) return;
    const rows: unknown[][] = [
      ['Khách sạn', 'Số phòng', 'Hạng phòng', 'Tầng', 'Trạng thái', 'Hoạt động'],
      ...visibleRooms.map((room) => [
        hotel?.name, room.roomNumber, typeName(room), room.floor,
        ROOM_STATUS_LABELS[room.status], room.isActive ? 'Có' : 'Không',
      ]),
    ];
    const csv = '\uFEFF' + rows.map((row) => row.map(csvCell).join(','))
      .join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], {
      type: 'text/csv;charset=utf-8;',
    }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `phong-${hotel?.slug || 'khach-san'}.csv`;
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notifyPopup(`Đã tạo CSV gồm ${visibleRooms.length} phòng đang lọc.`, {
      kind: 'success',
    });
  }

  return (
    <main className="admin-rooms-page pms-page pms-rooms">
      <header className="admin-rooms-heading">
        <div><p className="admin-rooms-eyebrow">KHÔNG GIAN VẬN HÀNH</p>
          <h1>Sơ đồ & quản lý phòng</h1>
          <p>Trạng thái phòng hiện tại, sắp xếp theo tầng.</p></div>
        <Link className="room-board-link" to={managementPath('bookings')}>Quản lý đặt phòng →</Link>
      </header>
      <section className="admin-rooms-panel room-board-selector">
        <form onSubmit={(event) => {
          event.preventDefault(); setHotelPage(1);
          setHotelSearch(hotelInput.trim()); setHotelRetry((value) => value + 1);
        }}>
          <label><span>Tìm khách sạn</span>
            <input type="search" value={hotelInput} disabled={busy}
              placeholder="Tên khách sạn..."
              onChange={(event) => setHotelInput(event.target.value)} /></label>
          <button type="submit" disabled={busy || hotelLoading}>Tìm</button>
        </form>
        <label><span>Khách sạn đang xem</span>
          <select value={hotel?.id ?? ''} disabled={hotelLoading || busy}
            onChange={(event) => chooseHotel(event.target.value)}>
            <option value="">Chọn khách sạn</option>
            {hotel && !hotels?.data.some((item) => item.id === hotel.id) &&
              <option value={hotel.id}>{hotel.name}</option>}
            {hotels?.data.map((item) =>
              <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <div className="room-board-hotel-pages">
          <button type="button" disabled={busy || hotelLoading || hotelPage === 1}
            onClick={() => setHotelPage((value) => value - 1)}>←</button>
          <span>{hotelPage} / {hotels?.meta.totalPages || 1}</span>
          <button type="button" disabled={busy || hotelLoading || !hotels ||
            hotelPage >= hotels.meta.totalPages}
            onClick={() => setHotelPage((value) => value + 1)}>→</button>
        </div>
      </section>
      {!hotel && !hotelLoading && <div className="room-board-empty">
        <h2>Chưa có khách sạn để hiển thị</h2>
        <p>Chọn hoặc tạo khách sạn trong phạm vi bạn được cấp quyền.</p>
        <Link to={managementPath('hotels')}>Mở quản lý khách sạn</Link>
      </div>}
      {hotel && <>
        <section className="room-board-summary" aria-label="Thống kê phòng">
          <article><span>Tổng phòng</span><strong>{loading ? '…' : loadFailed ? '—' : rooms.length}</strong>
            <small>{hotel.name}</small></article>
          <article><span>Công suất hiện tại</span><strong>{loading ? '…' : loadFailed ? '—' : `${occupancy}%`}</strong>
            <small>{loading || loadFailed ? 'Phòng hoạt động đang sử dụng'
              : `${occupied} / ${active.length} phòng hoạt động đang sử dụng`}</small></article>
          <article><span>Phòng trống</span><strong>{loading ? '…' : loadFailed ? '—' :
            active.filter((room) => room.status === 'AVAILABLE').length}</strong>
            <small>Trạng thái phòng hiện tại</small></article>
          <article><span>Cần dọn dẹp</span><strong>{loading ? '…' : loadFailed ? '—' :
            active.filter((room) => room.status === 'CLEANING').length}</strong>
            <small>Chờ sẵn sàng đón khách</small></article>
        </section>
        <section className="admin-rooms-panel room-board-workspace">
          <div className="room-board-toolbar">
            <input type="search" aria-label="Tìm phòng"
              placeholder="Tìm số phòng, hạng phòng..." value={search}
              onChange={(event) => setSearch(event.target.value)} />
            <div className="room-board-view" aria-label="Chế độ hiển thị">
              <button type="button" aria-pressed={view === 'grid'}
                onClick={() => setView('grid')}>▦ Sơ đồ</button>
              <button type="button" aria-pressed={view === 'table'}
                onClick={() => setView('table')}>☷ Danh sách</button>
            </div>
            <button type="button" disabled={loading || busy}
              onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button>
            <button type="button" disabled={loading || !visibleRooms.length}
              onClick={exportRooms}>Xuất CSV</button>
            {canOperate && <button type="button" className="admin-rooms-primary"
              disabled={loading || busy || !activeTypes.length}
              onClick={() => {
                setNewNumber(''); setNewFloor('');
                setNewType(activeTypes[0]?.id ?? ''); newProfile.reset(); setShowCreate(true);
              }}>+ Thêm phòng</button>}
          </div>
          <div className="room-board-filters">
            <select aria-label="Lọc tầng" value={floor}
              onChange={(event) => setFloor(event.target.value)}>
              <option value="ALL">Tất cả tầng</option>
              {floors.map((level) => <option key={level ?? 'UNASSIGNED'}
                value={String(level ?? 'UNASSIGNED')}>
                {level === null ? 'Chưa phân tầng' : `Tầng ${level}`}
              </option>)}
            </select>
            <select aria-label="Lọc hạng phòng" value={roomTypeId}
              onChange={(event) => setRoomTypeId(event.target.value)}>
              <option value="">Tất cả hạng phòng</option>
              {roomTypes.map((type) => <option key={type.id} value={type.id}>
                {type.name}
              </option>)}
            </select>
            <button type="button" onClick={() => {
              setSearch(''); setStatus('ALL'); setFloor('ALL'); setRoomTypeId('');
            }}>Xóa bộ lọc</button>
          </div>
          <div className="room-board-status-filters">
            <button type="button" aria-pressed={status === 'ALL'}
              onClick={() => setStatus('ALL')}>Tất cả ({rooms.length})</button>
            {statuses.map((item) => <button key={item} type="button"
              aria-pressed={status === item} className={`room-chip--${item.toLowerCase()}`}
              onClick={() => setStatus(item)}>
              <i aria-hidden="true" />{ROOM_STATUS_LABELS[item]}
              {' '}({active.filter((room) => room.status === item).length})
            </button>)}
            <button type="button" aria-pressed={status === 'INACTIVE'}
              onClick={() => setStatus('INACTIVE')}>
              Đã tắt ({rooms.length - active.length})
            </button>
          </div>
          {loading ? <div className="room-board-empty" role="status">Đang tải sơ đồ phòng...</div>
            : loadFailed ? <div className="room-board-empty">
              <p>Chưa tải được sơ đồ phòng.</p>
              <button type="button" onClick={() => setReload((value) => value + 1)}>Thử lại</button>
            </div>
            : !visibleRooms.length ? <div className="room-board-empty">Không có phòng phù hợp bộ lọc.</div>
            : view === 'grid' ? floors.map((level) => {
              const group = visibleRooms.filter((room) => room.floor === level);
              if (!group.length) return null;
              return <section key={level ?? 'UNASSIGNED'} className="room-board-floor">
                <h2>{level === null ? 'Chưa phân tầng' : `Tầng ${level}`}
                  <span>{group.length} phòng</span></h2>
                <div className="room-board-grid">{group.map((room) =>
                  <button key={room.id} type="button"
                    className={`room-board-card room-board-card--${room.isActive
                      ? room.status.toLowerCase() : 'inactive'}`}
                    onClick={() => setDetailId(room.id)}>
                    <span className="room-board-card-state"><i aria-hidden="true" />
                      {room.isActive ? ROOM_STATUS_LABELS[room.status] : 'Đã tắt'}</span>
                    <strong>{room.roomNumber}</strong><span>{typeName(room)}</span>
                    <span className="room-board-card-price">
                      {formatBookingMoney(roomTypes.find((type) =>
                        type.id === room.roomTypeId,
                      )?.basePrice ?? null)} / đêm
                    </span>
                    <small>{roomTypes.find((type) => type.id === room.roomTypeId)?.maxAdults ?? '—'} người lớn · Xem chi tiết →</small>
                  </button>,
                )}</div>
              </section>;
            }) : <div className="room-board-table-wrap">
              <table className="room-board-table"><thead><tr>
                <th>Phòng</th><th>Hạng phòng</th><th>Tầng</th>
                <th>Trạng thái</th><th>Hoạt động</th><th />
              </tr></thead><tbody>{visibleRooms.map((room) => <tr key={room.id}>
                <td><strong>{room.roomNumber}</strong></td><td>{typeName(room)}</td>
                <td>{room.floor ?? '—'}</td><td>{ROOM_STATUS_LABELS[room.status]}</td>
                <td>{room.isActive ? 'Đang hoạt động' : 'Đã tắt'}</td>
                <td><button type="button" onClick={() => setDetailId(room.id)}>Chi tiết</button></td>
              </tr>)}</tbody></table>
            </div>}
          {!loading && !loadFailed && <p className="room-board-updated">
            {visibleRooms.length} / {rooms.length} phòng · Cập nhật {updatedAt}
            {' '}· Phòng trống theo ngày lưu trú được kiểm tra khi đặt phòng.
          </p>}
        </section>
      </>}
      {detail && <PopupDialog title={`Phòng ${detail.roomNumber}`}
        busy={busy} onClose={() => setDetailId('')}>
        <RoomInspection
          key={detail.id}
          room={detail}
          hotelName={hotel?.name ?? ''}
          supplement={roomTypes.find((type) => type.id === detail.roomTypeId)}
          canOperate={canOperate}
          busy={busy}
          onStatus={changeStatus}
          onActive={toggleActive}
          onEdit={(room) => { setDetailId(''); setEditing(room); }}
        />
      </PopupDialog>}
      {editing && <PopupDialog title={`Chỉnh sửa phòng ${editing.roomNumber}`}
        busy={busy} onClose={() => setEditing(null)}>
        <RoomEditForm room={editing} roomTypes={roomTypes} saving={busy}
          error="" onCancel={() => setEditing(null)}
          onSave={async (values: RoomEditValues) => {
            await mutate('Đã lưu thông tin phòng.', () =>
              updateAdminRoom(editing.id, values),
            );
          }} />
      </PopupDialog>}
      {showCreate && <PopupDialog title="Thêm phòng" busy={busy}
        onClose={() => setShowCreate(false)}>
        <form className="room-board-create" onSubmit={(event) => void createRoom(event)}>
          <label>Số phòng<input value={newNumber} maxLength={30}
            disabled={busy} required placeholder="Ví dụ: 301"
            onChange={(event) => setNewNumber(event.target.value)} /></label>
          <label>Hạng phòng<select value={newType} disabled={busy} required
            onChange={(event) => setNewType(event.target.value)}>
            {activeTypes.map((type) => <option key={type.id} value={type.id}>
              {type.name}</option>)}
          </select></label>
          <label>Tầng<input type="number" value={newFloor} min={-10} max={200}
            disabled={busy} required placeholder="Ví dụ: 3"
            onChange={(event) => setNewFloor(event.target.value)} /></label>
          <RoomProfileFields profile={newProfile} disabled={busy} />
          <RoomTypePreview type={roomTypes.find((type) => type.id === newType)} />
          <footer className="sh-popup-actions">
            <button type="button" disabled={busy}
              onClick={() => setShowCreate(false)}>Hủy</button>
            <button type="submit" className="sh-button-primary" disabled={busy}>
              {busy ? 'Đang lưu...' : 'Tạo phòng'}</button>
          </footer>
        </form>
      </PopupDialog>}
    </main>
  );
}


function bedLabel(value: string | null | undefined): string {
  return value && Object.hasOwn(BED_TYPE_LABELS, value)
    ? BED_TYPE_LABELS[value as keyof typeof BED_TYPE_LABELS] : value || '—';
}

function RoomTypePreview({ type }: { type?: AdminRoomType }) {
  if (!type) return null;
  return <section className="room-inspection-preview">
    <strong>Thông số từ hạng phòng {type.name}</strong>
    <div>
      <span>Giá/đêm: {formatBookingMoney(type.basePrice ?? null)}</span>
      <span>{type.maxAdults ?? '—'} người lớn · {type.maxChildren ?? '—'} trẻ em</span>
      <span>{bedLabel(type.bedType)} · {type.bedCount ?? '—'} giường</span>
      <span>Diện tích: {type.areaSqm ?? '—'} m²</span>
    </div>
    <small>Giá, sức chứa và tiện ích được cấu hình tại hạng phòng.</small>
  </section>;
}

function RoomInspection({
  room, hotelName, supplement, canOperate, busy, onStatus, onActive, onEdit,
}: {
  room: AdminRoom;
  hotelName: string;
  supplement?: AdminRoomType;
  canOperate: boolean;
  busy: boolean;
  onStatus: (room: AdminRoom, status: RoomStatus) => Promise<void>;
  onActive: (room: AdminRoom) => Promise<void>;
  onEdit: (room: AdminRoom) => void;
}) {
  const [data, setData] = useState<AdminRoomDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [tab, setTab] = useState<'INFO' | 'HISTORY'>('INFO');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    setData(null);
    void getAdminRoomDetails(room.id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setFailed(true);
        notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [room.id, retry]);

  if (loading) return <div className="room-inspection-loading" role="status">
    Đang tải giá, thông số và lịch sử đặt phòng...
  </div>;
  if (failed || !data) return <div className="room-inspection-loading">
    <p>Chưa tải được thông tin đầy đủ của phòng.</p>
    <button type="button" onClick={() => setRetry((value) => value + 1)}>Thử lại</button>
  </div>;

  const type = data.roomType;
  const images = supplement?.id === type.id ? supplement.images ?? [] : [];
  const amenities = supplement?.id === type.id ? supplement.amenities ?? [] : [];
  const recentStays = data.bookings.filter((booking) => booking.status === 'CHECKED_IN');
  const dateTime = (value: string | null) => {
    if (!value || Number.isNaN(new Date(value).getTime())) return '—';
    return new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
  };

  return <div className="room-inspection">
    <div className="room-inspection-hero">
      <div>
        <span>{data.hotelName || hotelName}</span>
        <h3>{type.name}</h3>
        <p>{data.floor === null ? 'Chưa phân tầng' : `Tầng ${data.floor}`}</p>
      </div>
      <span className={`room-inspection-status room-inspection-status--${
        data.isActive ? data.status.toLowerCase() : 'inactive'
      }`}>{data.isActive ? ROOM_STATUS_LABELS[data.status] : 'Ngừng hoạt động'}</span>
    </div>

    <div className="room-inspection-stats">
      <article><span>Giá cơ bản / đêm</span>
        <strong>{formatBookingMoney(type.basePrice ?? null)}</strong></article>
      <article><span>Sức chứa</span>
        <strong>{type.maxAdults ?? '—'} người lớn</strong>
        <small>{type.maxChildren ?? '—'} trẻ em</small></article>
      <article><span>Giường</span><strong>{bedLabel(type.bedType)}</strong>
        <small>{type.bedCount ?? '—'} giường</small></article>
      <article><span>Diện tích</span><strong>{type.areaSqm ?? '—'} m²</strong>
        <small>Thông số hạng phòng</small></article>
    </div>

    <div className="room-inspection-tabs" aria-label="Nội dung chi tiết">
      <button type="button" aria-pressed={tab === 'INFO'}
        onClick={() => setTab('INFO')}>Thông tin phòng</button>
      <button type="button" aria-pressed={tab === 'HISTORY'}
        onClick={() => setTab('HISTORY')}>Đặt phòng gần đây ({data.bookings.length})</button>
    </div>

    {tab === 'INFO' ? <div className="room-inspection-content">
      {recentStays.length > 0 && <section className="room-inspection-stay">
        <h4>Booking đang lưu trú trong dữ liệu gần đây</h4>
        {recentStays.map((booking) => <div key={booking.bookingDetailId}>
          <strong>{booking.guestName}</strong>
          <span>{booking.code} · {formatBookingDate(booking.checkIn)} → {formatBookingDate(booking.checkOut)}</span>
          <span>{booking.adults ?? '—'} người lớn · {booking.children ?? '—'} trẻ em</span>
        </div>)}
      </section>}
      <section><h4>Mô tả</h4>
        <p className="room-inspection-description">{type.description?.trim() || 'Chưa có mô tả cho hạng phòng này.'}</p>
      </section>
      <section><h4>Tiện ích của hạng phòng</h4>
        {amenities.length ? <div className="room-inspection-amenities">
          {amenities.map((amenity) => <span key={amenity.id}>✓ {amenity.name}</span>)}
        </div> : <p>Chưa có dữ liệu tiện ích từ API hạng phòng.</p>}
      </section>
      {!!data.imageUrls?.length && <section><h4>Ảnh phòng</h4>
        <div className="room-inspection-images">{data.imageUrls.map((url, index) =>
          <img key={`${url}:${index}`} src={url} alt={`Phòng ${data.roomNumber}`}
            loading="lazy" referrerPolicy="no-referrer" />)}</div></section>}
      {images.length > 0 && <section><h4>Ảnh hạng phòng</h4>
        <div className="room-inspection-images">{images.map((image, index) =>
          <img key={`${image.url}:${index}`} src={image.url}
            alt={image.altText} loading="lazy" referrerPolicy="no-referrer" />,
        )}</div>
      </section>}
      <section><h4>Thông tin quản lý</h4>
        <dl className="room-inspection-meta">
          <dt>Số phòng</dt><dd>{data.roomNumber}</dd>
          <dt>Tên hiển thị</dt><dd>{data.displayName || '—'}</dd>
          <dt>Khu vực</dt><dd>{data.zone || '—'}</dd>
          <dt>Đưa vào sử dụng</dt><dd>{data.inServiceDate || '—'}</dd>
          <dt>Ghi chú</dt><dd>{data.notes || '—'}</dd>
          <dt>Tầng</dt><dd>{data.floor ?? 'Chưa phân tầng'}</dd>
          <dt>Phòng hoạt động</dt><dd>{data.isActive ? 'Có' : 'Không'}</dd>
          <dt>Hạng phòng hoạt động</dt><dd>{type.isActive ? 'Có' : 'Không'}</dd>
          <dt>Ngày tạo</dt><dd>{dateTime(data.createdAt)}</dd>
          <dt>Cập nhật gần nhất</dt><dd>{dateTime(data.updatedAt)}</dd>
        </dl>
      </section>
    </div> : <section className="room-inspection-content">
      <p>Tối đa 10 booking gần nhất do API trả về. Tiền phòng là giá đã chốt tại thời điểm đặt.</p>
      {!data.bookings.length ? <div className="room-inspection-loading">Chưa có lịch sử đặt phòng.</div>
        : <div className="room-inspection-history">{data.bookings.map((booking) =>
          <article key={booking.bookingDetailId}>
            <header><strong>{booking.code}</strong>
              <span>{BOOKING_STATUS_LABELS[booking.status] ?? booking.status}</span></header>
            <h4>{booking.guestName}</h4>
            <p>{formatBookingDate(booking.checkIn)} → {formatBookingDate(booking.checkOut)}</p>
            <p>{booking.adults ?? '—'} người lớn · {booking.children ?? '—'} trẻ em</p>
            <footer><span>{formatBookingMoney(booking.pricePerNight)} / đêm</span>
              <strong>Tiền phòng: {formatBookingMoney(booking.subtotal)}</strong></footer>
          </article>,
        )}</div>}
      <Link to={managementPath('bookings')} className="room-inspection-link">Mở quản lý đặt phòng →</Link>
    </section>}

    <div className="room-inspection-footer">
      {canOperate ? <>
        <label>Trạng thái vận hành
          <select value={data.status}
            disabled={busy || !data.isActive || data.status === 'OCCUPIED'}
            onChange={(event) => void onStatus(data, event.target.value as RoomStatus)}>
            {data.status === 'OCCUPIED' && <option value="OCCUPIED">Đang sử dụng</option>}
            {EDITABLE_ROOM_STATUSES.map((status) => <option key={status} value={status}>
              {ROOM_STATUS_LABELS[status]}
            </option>)}
          </select>
        </label>
        <div className="sh-popup-actions">
          <button type="button" disabled={busy || data.status === 'OCCUPIED'}
            onClick={() => void onActive(data)}>
            {data.isActive ? 'Ngừng hoạt động' : 'Kích hoạt'}
          </button>
          <button type="button" className="sh-button-primary" disabled={busy}
            onClick={() => onEdit(data)}>Chỉnh sửa phòng</button>
        </div>
      </> : <p>ADMIN đang xem thông tin giám sát.</p>}
      <p>Giá, sức chứa, giường, diện tích, mô tả và tiện ích dùng chung theo hạng phòng.</p>
      <Link to={managementPath('room-types')} className="room-inspection-link">
        {canOperate ? 'Mở quản lý hạng phòng để chỉnh các thuộc tính →' : 'Xem hạng phòng →'}
      </Link>
    </div>
  </div>;
}