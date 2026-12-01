import { Link } from 'react-router-dom';
import { managementPath } from '../../services/management-navigation';
import {
  PopupDialog,
  confirmPopup,
  notifyPopup,
  usePopupMessage,
} from '../../components/RealtimeToast';
import { useAuthStore } from '../../stores/auth.store';
import { type FormEvent, useEffect, useState } from 'react';

import RoomTypeForm from '../components/RoomTypeForm';

import { getAdminApiError } from '../services/admin.service';

import {
  getAdminHotels,
  type AdminHotelListResponse,
} from '../services/hotel-admin.service';

import {
  getRateCalendar,
  changeNightRates,
  type RateCalendar,
  activateRoomType,
  BED_TYPE_LABELS,
  createRoomType,
  deactivateRoomType,
  getHotelRoomTypes,
  updateRoomType,
  type AdminRoomType,
  type RoomTypeValues,
} from '../services/room-type-admin.service';

import './RoomTypesPage.css';

/* ==================== CONSTANTS ==================== */

const HOTEL_PAGE_SIZE = 20;

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

/* ==================== COMPONENT ==================== */

export default function RoomTypesPage() {
  const canOperate = useAuthStore((state) => state.user?.role === 'STAFF');
  const [rateType, setRateType] = useState<AdminRoomType | null>(null);
  const [viewMode, setViewMode] = useState<'CARDS' | 'TABLE'>('CARDS');
  /* ---------- HOTELS ---------- */

  const [hotels, setHotels] = useState<AdminHotelListResponse | null>(null);

  const [hotelPage, setHotelPage] = useState(1);

  const [hotelSearchInput, setHotelSearchInput] = useState('');

  const [hotelSearch, setHotelSearch] = useState('');

  const [hotelLoading, setHotelLoading] = useState(true);

  const [, setHotelError] = usePopupMessage('error');

  const [selectedHotelId, setSelectedHotelId] = useState('');

  const [selectedHotelName, setSelectedHotelName] = useState('');

  /* ---------- ROOM TYPES ---------- */

  const [roomTypes, setRoomTypes] = useState<AdminRoomType[]>([]);

  const [loading, setLoading] = useState(false);

  const [error, setError] = usePopupMessage('error');

  const [reload, setReload] = useState(0);

  const [nameFilter, setNameFilter] = useState('');

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');

  /* ---------- FORM ---------- */

  const [showForm, setShowForm] = useState(false);

  const [editing, setEditing] = useState<AdminRoomType | null>(null);

  const [saving, setSaving] = useState(false);

  const [formError, setFormError] = usePopupMessage('error');

  /* ---------- ACTIONS ---------- */

  const [changingId, setChangingId] = useState<string | null>(null);

  const [, setActionError] = usePopupMessage('error');

  const [, setNotice] = usePopupMessage('success');

  /* ==================== LOAD HOTELS ==================== */

  useEffect(() => {
    const controller = new AbortController();

    setHotelLoading(true);
    setHotelError('');

    void getAdminHotels(
      {
        page: hotelPage,
        limit: HOTEL_PAGE_SIZE,

        search: hotelSearch || undefined,
      },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) {
          return;
        }

        setHotels(result);

        if (hotelPage > 1 && result.meta.totalPages < hotelPage) {
          setHotelPage(Math.max(1, result.meta.totalPages));
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        setHotels(null);

        setHotelError(getAdminApiError(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setHotelLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [hotelPage, hotelSearch]);

  /* ==================== LOAD ROOM TYPES ==================== */

  useEffect(() => {
    if (!selectedHotelId) {
      setRoomTypes([]);
      setLoading(false);
      setError('');

      return;
    }

    const controller = new AbortController();

    setLoading(true);
    setError('');

    void getHotelRoomTypes(selectedHotelId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setRoomTypes(result);
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) {
          return;
        }

        setRoomTypes([]);

        setError(getAdminApiError(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [selectedHotelId, reload]);

  /* ==================== HOTEL HANDLERS ==================== */

  function handleHotelSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setHotelPage(1);

    setHotelSearch(hotelSearchInput.trim());
  }

  function selectHotel(hotelId: string) {
    if (saving || changingId !== null) {
      return;
    }

    const hotel = hotels?.data.find((item) => item.id === hotelId);

    setSelectedHotelId(hotelId);

    setSelectedHotelName(hotel?.name ?? '');

    setRoomTypes([]);

    setShowForm(false);
    setEditing(null);

    setNameFilter('');
    setStatusFilter('ALL');

    setError('');
    setActionError('');
    setNotice('');
    setFormError('');
  }

  /* ==================== FORM HANDLERS ==================== */

  function openCreateForm() {
    if (!canOperate) return;
    setEditing(null);
    setFormError('');
    setShowForm(true);
  }

  function openEditForm(roomType: AdminRoomType) {
    if (!canOperate) return;
    setEditing(roomType);
    setFormError('');
    setShowForm(true);
  }

  function closeForm() {
    if (saving) {
      return;
    }

    setShowForm(false);
    setEditing(null);
    setFormError('');
  }

  async function saveRoomType(values: RoomTypeValues): Promise<void> {
    if (!canOperate || !selectedHotelId || saving) {
      return;
    }

    setSaving(true);
    setFormError('');
    setActionError('');
    setNotice('');

    try {
      if (editing) {
        /*
         * Chỉ gửi những trường
         * thực sự được thay đổi.
         */
        const changes: Partial<RoomTypeValues> = {};

        if (values.name !== editing.name) {
          changes.name = values.name;
        }

        if (values.description !== editing.description) {
          changes.description = values.description;
        }

        if (values.basePrice !== editing.basePrice) {
          changes.basePrice = values.basePrice;
        }

        for (const key of ['hourlyPrice', 'dailyPrice', 'monthlyPrice'] as const) {
          if ((values[key] ?? null) !== (editing[key] ?? null)) {
            changes[key] = values[key] ?? null;
          }
        }
        if (
          values.amenityIds !== undefined &&
          JSON.stringify([...values.amenityIds].sort()) !==
            JSON.stringify((editing.amenities ?? []).map((item) => item.id).sort())
        ) {
          changes.amenityIds = values.amenityIds;
        }
        if (
          values.images !== undefined &&
          JSON.stringify(values.images) !==
            JSON.stringify(
              (editing.images ?? []).map((image, index) => ({
                url: image.url,
                altText: image.altText ?? '',
                sortOrder: image.sortOrder ?? index,
              })),
            )
        ) {
          changes.images = values.images;
        }

        if (values.maxAdults !== editing.maxAdults) {
          changes.maxAdults = values.maxAdults;
        }

        if (values.maxChildren !== editing.maxChildren) {
          changes.maxChildren = values.maxChildren;
        }

        if (values.bedType !== editing.bedType) {
          changes.bedType = values.bedType;
        }

        if (values.bedCount !== editing.bedCount) {
          changes.bedCount = values.bedCount;
        }

        if (values.areaSqm !== undefined && values.areaSqm !== editing.areaSqm) {
          changes.areaSqm = values.areaSqm;
        }

        if (Object.keys(changes).length === 0) {
          setFormError('Bạn chưa thay đổi thông tin nào.');
          return;
        }

        await updateRoomType(editing.id, changes);

        setNotice(`Đã cập nhật hạng phòng "${values.name}".`);
      } else {
        await createRoomType(selectedHotelId, values);

        setNotice(`Đã tạo hạng phòng "${values.name}".`);
      }

      setShowForm(false);
      setEditing(null);

      setReload((current) => current + 1);
    } catch (caught: unknown) {
      setFormError(getAdminApiError(caught));
    } finally {
      setSaving(false);
    }
  }

  /* ==================== STATUS HANDLERS ==================== */

  async function changeStatus(roomType: AdminRoomType) {
    if (!canOperate || changingId !== null || saving) {
      return;
    }

    const nextAction = roomType.isActive ? 'ngừng hoạt động' : 'kích hoạt';

    const confirmed = await confirmPopup(
      `Bạn có chắc muốn ${nextAction} hạng phòng "${roomType.name}"?`,
    );

    if (!confirmed) {
      return;
    }

    setChangingId(roomType.id);
    setActionError('');
    setNotice('');

    try {
      if (roomType.isActive) {
        await deactivateRoomType(roomType.id);
      } else {
        await activateRoomType(roomType.id);
      }

      /*
       * Cập nhật ngay trạng thái
       * trên giao diện.
       */
      setRoomTypes((current) =>
        current.map((item) =>
          item.id === roomType.id
            ? {
                ...item,
                isActive: !roomType.isActive,
              }
            : item,
        ),
      );

      setNotice(`Đã ${nextAction} hạng phòng "${roomType.name}".`);
    } catch (caught: unknown) {
      setActionError(getAdminApiError(caught));
    } finally {
      setChangingId(null);
    }
  }

  /* ==================== FILTER ==================== */

  const filteredRoomTypes = roomTypes.filter((item) => {
    const matchesName = item.name
      .toLocaleLowerCase('vi-VN')
      .includes(nameFilter.trim().toLocaleLowerCase('vi-VN'));

    const matchesStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'ACTIVE' && item.isActive) ||
      (statusFilter === 'INACTIVE' && !item.isActive);

    return matchesName && matchesStatus;
  });

  const activeCount = roomTypes.filter((item) => item.isActive).length;

  const selectedHotelOnPage =
    hotels?.data.some((hotel) => hotel.id === selectedHotelId) ?? false;

  /* ==================== RENDER ==================== */

  return (
    <main className="admin-rt-page pms-page pms-roomtypes">
      {rateType && (
        <NightRateCalendar
          key={rateType.id}
          roomType={rateType}
          canOperate={canOperate}
          onClose={() => setRateType(null)}
        />
      )}
      {/* HEADER */}

      <header className="admin-rt-heading">
        <div>
          <p className="admin-rt-eyebrow">VOYNESTA MANAGEMENT</p>

          <h1>Hạng phòng & cấu hình giá</h1>

          <p>Quản lý giá, sức chứa và thông tin từng loại phòng.</p>
        </div>
      </header>

      <nav className="voy-inventory-tabs" aria-label="Quản lý kho phòng">
        <span aria-current="page">Hạng phòng & bảng giá</span>
        <Link to={managementPath('rooms')}>Danh mục phòng vật lý →</Link>
      </nav>

      {/* HOTEL SELECTOR */}

      <section className="admin-rt-panel">
        <h2>1. Chọn khách sạn</h2>

        <form className="admin-rt-hotel-search" onSubmit={handleHotelSearch}>
          <input
            type="search"
            value={hotelSearchInput}
            onChange={(event) => setHotelSearchInput(event.target.value)}
            placeholder="Tìm tên khách sạn..."
            aria-label="Tìm khách sạn"
          />

          <button type="submit" className="admin-rt-button admin-rt-button--primary">
            Tìm kiếm
          </button>
        </form>

        <label className="admin-rt-field">
          <span>Khách sạn</span>

          <select
            value={selectedHotelId}
            disabled={hotelLoading || saving || changingId !== null}
            onChange={(event) => selectHotel(event.target.value)}
          >
            <option value="">
              {hotelLoading ? 'Đang tải khách sạn...' : 'Chọn khách sạn'}
            </option>

            {selectedHotelId && !selectedHotelOnPage && (
              <option value={selectedHotelId}>{selectedHotelName}</option>
            )}

            {hotels?.data.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </select>
        </label>

        <div className="admin-rt-pagination">
          <button
            type="button"
            className="admin-rt-button"
            disabled={hotelLoading || hotelPage <= 1}
            onClick={() => setHotelPage((current) => current - 1)}
          >
            Trước
          </button>

          <span>
            Trang {hotels?.meta.page ?? hotelPage}
            {' / '}
            {hotels?.meta.totalPages ?? '—'}
          </span>

          <button
            type="button"
            className="admin-rt-button"
            disabled={hotelLoading || !hotels || hotelPage >= hotels.meta.totalPages}
            onClick={() => setHotelPage((current) => current + 1)}
          >
            Sau
          </button>
        </div>
      </section>

      {/* ROOM TYPE CONTENT */}

      {selectedHotelId && (
        <section className="admin-rt-panel">
          {/* SECTION HEADER */}

          <div className="admin-rt-section-heading">
            <div>
              <h2>2. Danh sách hạng phòng</h2>

              <p>{selectedHotelName}</p>
            </div>

            <button
              type="button"
              className="admin-rt-button"
              onClick={() => setReload((current) => current + 1)}
              disabled={loading}
            >
              Làm mới
            </button>
          </div>

          {/* SUMMARY */}

          {!loading && !error && (
            <div className="admin-rt-stats">
              <div>
                <span>Tổng hạng phòng</span>

                <strong>{roomTypes.length}</strong>
              </div>

              <div>
                <span>Đang hoạt động</span>

                <strong>{activeCount}</strong>
              </div>
            </div>
          )}

          {/* TOOLBAR */}

          <div className="admin-rt-toolbar">
            <input
              type="search"
              value={nameFilter}
              onChange={(event) => setNameFilter(event.target.value)}
              placeholder="Tìm hạng phòng..."
              aria-label="Tìm hạng phòng"
            />

            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
              aria-label="Lọc trạng thái"
            >
              <option value="ALL">Tất cả trạng thái</option>

              <option value="ACTIVE">Đang hoạt động</option>

              <option value="INACTIVE">Ngừng hoạt động</option>
            </select>

            {canOperate && (
              <button
                type="button"
                className="admin-rt-button admin-rt-button--primary"
                onClick={openCreateForm}
                disabled={loading || saving || changingId !== null}
              >
                + Thêm hạng phòng
              </button>
            )}
          </div>

          {/* FORM */}

          {canOperate && showForm && (
            <PopupDialog
              title={editing ? 'Chỉnh sửa hạng phòng' : 'Thêm hạng phòng'}
              busy={saving}
              onClose={closeForm}
            >
              <RoomTypeForm
                key={editing?.id ?? `new-${selectedHotelId}`}
                hotelName={selectedHotelName}
                initial={editing}
                saving={saving}
                error={formError}
                onCancel={closeForm}
                onSave={saveRoomType}
              />
            </PopupDialog>
          )}

          {/* MESSAGES */}

          {loading && (
            <p className="admin-rt-message" role="status">
              Đang tải hạng phòng...
            </p>
          )}

          {/* EMPTY */}

          {!loading && !error && filteredRoomTypes.length === 0 && (
            <p className="admin-rt-message">Không có hạng phòng phù hợp.</p>
          )}

          <div className="voy-inventory-view" role="group" aria-label="Cách hiển thị hạng phòng">
            <span>{filteredRoomTypes.length} hạng phòng khớp bộ lọc</span>
            <button type="button" aria-pressed={viewMode === 'CARDS'}
              onClick={() => setViewMode('CARDS')}>▦ Thẻ hạng phòng</button>
            <button type="button" aria-pressed={viewMode === 'TABLE'}
              onClick={() => setViewMode('TABLE')}>☷ Bảng chi tiết</button>
          </div>

          {!loading && !error && viewMode === 'CARDS' && filteredRoomTypes.length > 0 && (
            <div className="voy-inventory-cards">
              {filteredRoomTypes.map((item) => <article className="voy-inventory-card" key={item.id}>
                <div className="voy-inventory-photo">
                  {item.images?.[0]?.url
                    ? <img src={item.images[0].url} alt={item.images[0].altText || item.name} loading="lazy" />
                    : <div className="voy-inventory-photo-fallback"><span aria-hidden="true">⌂</span><p>{item.name}</p></div>}
                  <span className={item.isActive ? 'voy-inventory-state' : 'voy-inventory-state voy-inventory-state--off'}>
                    {item.isActive ? 'Đang mở bán' : 'Ngừng hoạt động'}</span>
                </div>
                <div className="voy-inventory-card-body">
                  <h3>{item.name}</h3>
                  <p className="voy-inventory-price">{new Intl.NumberFormat('vi-VN', {
                    style: 'currency', currency: 'VND', maximumFractionDigits: 0,
                  }).format(item.basePrice)} <small>/ đêm</small></p>
                  <dl className="voy-inventory-specs">
                    <div><dt>Người lớn / trẻ em</dt><dd>{item.maxAdults} / {item.maxChildren}</dd></div>
                    <div><dt>Diện tích</dt><dd>{item.areaSqm === null ? 'Chưa cập nhật' : `${item.areaSqm} m²`}</dd></div>
                    <div><dt>Loại giường</dt><dd>{BED_TYPE_LABELS[item.bedType]}</dd></div>
                    <div><dt>Số giường</dt><dd>{item.bedCount}</dd></div>
                  </dl>
                  {Boolean(item.amenities?.length) && <div className="voy-inventory-amenities">
                    {item.amenities!.slice(0, 4).map((amenity) => <span key={amenity.id}>{amenity.name}</span>)}
                  </div>}
                  {item.description && <p className="voy-inventory-description">{item.description}</p>}
                  <div className="voy-inventory-card-actions">
                    <button type="button" disabled={saving || changingId !== null}
                      onClick={() => setRateType(item)}>Lịch giá</button>
                    {canOperate && <>
                      <button type="button" className="voy-inventory-primary" disabled={saving || changingId !== null}
                        onClick={() => openEditForm(item)}>Chỉnh sửa</button>
                      <button type="button" disabled={saving || changingId !== null}
                        onClick={() => void changeStatus(item)}>
                        {changingId === item.id ? 'Đang lưu…' : item.isActive ? 'Tạm ngưng' : 'Kích hoạt'}</button>
                    </>}
                  </div>
                </div>
              </article>)}
            </div>
          )}

          {/* TABLE */}

          {!loading && !error && viewMode === 'TABLE' && filteredRoomTypes.length > 0 && (
            <div className="admin-rt-table-wrap">
              <table className="admin-rt-table">
                <thead>
                  <tr>
                    <th>Hạng phòng</th>

                    <th>Giá lưu trú</th>

                    <th>Sức chứa</th>

                    <th>Giường</th>

                    <th>Diện tích</th>

                    <th>Trạng thái</th>

                    <th>Thao tác</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredRoomTypes.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.name}</strong>

                        {item.description && (
                          <small className="admin-rt-description">
                            {item.description}
                          </small>
                        )}
                      </td>

                      <td>
                        {new Intl.NumberFormat('vi-VN', {
                          style: 'currency',
                          currency: 'VND',
                          maximumFractionDigits: 0,
                        }).format(item.basePrice)}{' '}
                        / đêm
                        {item.hourlyPrice != null && (
                          <small className="admin-rt-secondary">
                            {new Intl.NumberFormat('vi-VN').format(item.hourlyPrice)} VNĐ
                            / giờ
                          </small>
                        )}
                        {item.dailyPrice != null && (
                          <small className="admin-rt-secondary">
                            {new Intl.NumberFormat('vi-VN').format(item.dailyPrice)} VNĐ /
                            24 giờ
                          </small>
                        )}
                        {item.monthlyPrice != null && (
                          <small className="admin-rt-secondary">
                            {new Intl.NumberFormat('vi-VN').format(item.monthlyPrice)} VNĐ
                            / 30 ngày
                          </small>
                        )}
                      </td>

                      <td>
                        {item.maxAdults} người lớn
                        <small className="admin-rt-secondary">
                          {item.maxChildren} trẻ em
                        </small>
                      </td>

                      <td>
                        {BED_TYPE_LABELS[item.bedType]}

                        <small className="admin-rt-secondary">
                          Số lượng: {item.bedCount}
                        </small>
                      </td>

                      <td>{item.areaSqm === null ? '—' : `${item.areaSqm} m²`}</td>

                      <td>
                        <span
                          className={
                            item.isActive
                              ? 'admin-rt-status admin-rt-status--active'
                              : 'admin-rt-status admin-rt-status--inactive'
                          }
                        >
                          {item.isActive ? 'Hoạt động' : 'Đã ngừng'}
                        </span>
                      </td>

                      <td>
                        <button
                          type="button"
                          className="admin-rt-button"
                          disabled={saving || changingId !== null}
                          onClick={() => setRateType(item)}
                        >
                          Lịch giá online
                        </button>
                        {canOperate ? (
                          <div className="admin-rt-actions">
                            <button
                              type="button"
                              className="admin-rt-button"
                              disabled={saving || changingId !== null}
                              onClick={() => openEditForm(item)}
                            >
                              Sửa
                            </button>

                            <button
                              type="button"
                              className={
                                item.isActive
                                  ? 'admin-rt-button admin-rt-button--danger'
                                  : 'admin-rt-button admin-rt-button--success'
                              }
                              disabled={saving || changingId !== null}
                              onClick={() => {
                                void changeStatus(item);
                              }}
                            >
                              {changingId === item.id
                                ? 'Đang xử lý...'
                                : item.isActive
                                  ? 'Ngừng hoạt động'
                                  : 'Kích hoạt'}
                            </button>
                          </div>
                        ) : (
                          <span>Chỉ xem</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
const RATE_WEEKDAYS = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 0, label: 'CN' },
];
function NightRateCalendar({
  roomType,
  canOperate,
  onClose,
}: {
  roomType: AdminRoomType;
  canOperate: boolean;
  onClose: () => void;
}) {
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [calendar, setCalendar] = useState<RateCalendar | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [price, setPrice] = useState('');
  const [weekdays, setWeekdays] = useState([0, 1, 2, 3, 4, 5, 6]);
  const validMonth =
    /^\d{4}-\d{2}$/.test(month) &&
    Number(month.slice(5)) >= 1 &&
    Number(month.slice(5)) <= 12;
  const first = validMonth ? `${month}-01` : `${today.slice(0, 7)}-01`;
  const last = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);
  const busy = loading || saving;
  const money = (value: string) =>
    new Intl.NumberFormat('vi-VN', {
      style: 'currency',
      currency: 'VND',
      maximumFractionDigits: 2,
    }).format(Number(value));

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setCalendar(null);
    void getRateCalendar(roomType.id, first, last, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCalendar(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [roomType.id, first, last, reload]);

  async function save(operation: 'SET' | 'RESET') {
    if (busy || !calendar || !canOperate) return;
    const start = new Date(`${from}T00:00:00Z`),
      end = new Date(`${to}T00:00:00Z`);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start.toISOString().slice(0, 10) !== from ||
      end.toISOString().slice(0, 10) !== to ||
      from < today ||
      end < start ||
      end.getTime() - start.getTime() >= 366 * 86400000 ||
      !weekdays.length
    ) {
      notifyPopup(
        'Chọn ngày từ hôm nay, tối đa 366 ngày, và ít nhất một thứ trong tuần.',
        { kind: 'warning' },
      );
      return;
    }
    if (
      operation === 'SET' &&
      (!/^\d{1,12}(\.\d{1,2})?$/.test(price) || Number(price) <= 0)
    ) {
      notifyPopup('Nhập giá phòng lớn hơn 0, tối đa 2 số lẻ.', { kind: 'warning' });
      return;
    }
    if (
      !(await confirmPopup(
        `${operation === 'SET' ? `Đặt giá ${money(price)}` : 'Khôi phục giá cơ bản'} từ ${from} đến ${to}, cho các thứ đã chọn? Booking đã giữ giá sẽ giữ nguyên.`,
        {
          title: 'Cập nhật lịch giá online',
          confirmLabel: operation === 'SET' ? 'Lưu giá' : 'Khôi phục',
        },
      ))
    )
      return;
    setSaving(true);
    try {
      const result = await changeNightRates(roomType.id, {
        from,
        to,
        weekdays,
        operation,
        ...(operation === 'SET' && { price }),
        expectedVersion: calendar.roomType.calendarVersion,
      });
      notifyPopup(`${result.message} · ${result.changedDays} ngày.`, { kind: 'success' });
      setReload((value) => value + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      setSaving(false);
    }
  }

  const padding = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  return (
    <PopupDialog
      title={`Lịch giá online · ${roomType.name}`}
      busy={saving}
      onClose={onClose}
    >
      <div className="night-rate-panel">
        <div className="night-rate-heading">
          <label>
            Tháng xem
            <input
              type="month"
              value={month}
              disabled={saving}
              onChange={(event) => setMonth(event.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => setReload((value) => value + 1)}
          >
            ↻ Làm mới lịch
          </button>
        </div>
        <p className="night-rate-note">
          Giá cơ bản:{' '}
          <strong>
            {calendar ? money(calendar.roomType.basePrice) : '—'} / đêm / phòng
          </strong>
          . Ngày không cấu hình dùng giá cơ bản. Giá theo ngày dùng cho đặt phòng trên
          website.
        </p>
        <div className="night-rate-legend">
          <span>◼ Giá theo ngày</span>
          <span>□ Giá cơ bản</span>
        </div>
        {loading ? (
          <p className="night-rate-empty" role="status">
            Đang tải lịch giá...
          </p>
        ) : !calendar ? (
          <p className="night-rate-empty">
            Chưa tải được lịch. Nhấn Làm mới lịch để thử lại.
          </p>
        ) : (
          <div className="night-rate-grid" aria-label="Lịch giá theo ngày">
            {RATE_WEEKDAYS.map((day) => (
              <strong className="night-rate-weekday" key={day.value}>
                {day.label}
              </strong>
            ))}
            {Array.from({ length: padding }, (_, index) => (
              <span aria-hidden="true" key={`pad-${index}`} />
            ))}
            {calendar.data.map((day) => (
              <button
                type="button"
                key={day.date}
                className={`night-rate-day ${day.overridden ? 'night-rate-day--custom' : ''} ${day.date === today ? 'night-rate-day--today' : ''}`}
                title={`${day.date}: ${money(day.price)} · ${day.overridden ? 'Giá theo ngày' : 'Giá cơ bản'}`}
                disabled={busy}
                onClick={() => {
                  if (!canOperate || day.date < today || !roomType.isActive) {
                    notifyPopup(
                      `${day.date}: ${money(day.price)} / đêm / phòng · ${day.overridden ? 'Giá theo ngày' : 'Giá cơ bản'}.`,
                      { title: 'Chi tiết lịch giá' },
                    );
                    return;
                  }
                  setFrom(day.date);
                  setTo(day.date);
                  setPrice(day.overridden ? day.price : '');
                  setWeekdays([0, 1, 2, 3, 4, 5, 6]);
                }}
              >
                <span>{Number(day.date.slice(8))}</span>
                <strong>
                  {new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(
                    Number(day.price),
                  )}
                </strong>
              </button>
            ))}
          </div>
        )}
        {canOperate ? (
          <form
            className="night-rate-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void save('SET');
            }}
          >
            <h3>Đặt giá theo khoảng ngày</h3>
            <p className="night-rate-note">
              Chọn ngày trên lịch để sửa nhanh, hoặc chọn khoảng và các thứ. Booking cũ
              không bị tính lại giá.
            </p>
            <div className="night-rate-fields">
              <label>
                Từ ngày
                <input
                  type="date"
                  min={today}
                  value={from}
                  disabled={busy}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label>
                Đến ngày
                <input
                  type="date"
                  min={from || today}
                  value={to}
                  disabled={busy}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
              <label className="night-rate-wide">
                Giá mỗi đêm / phòng (VNĐ)
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={price}
                  placeholder="Để trống và tự nhập giá"
                  disabled={busy || !roomType.isActive}
                  onChange={(event) => setPrice(event.target.value)}
                />
              </label>
            </div>
            <div className="night-rate-select-weekdays">
              {RATE_WEEKDAYS.map((day) => (
                <button
                  type="button"
                  key={day.value}
                  aria-pressed={weekdays.includes(day.value)}
                  disabled={busy}
                  onClick={() =>
                    setWeekdays((current) =>
                      current.includes(day.value)
                        ? current.filter((value) => value !== day.value)
                        : [...current, day.value],
                    )
                  }
                >
                  {day.label}
                </button>
              ))}
            </div>
            <p className="gx-note">
              Giá ngày thường, cuối tuần, ngày lễ và mùa cao điểm đều dùng chung lịch này.
              Chọn khoảng ngày của mùa/lễ, chọn tất cả các thứ rồi nhập mức giá. Booking
              đã giữ phòng vẫn giữ giá đã chốt.
            </p>
            <div className="night-rate-presets">
              <button
                type="button"
                disabled={busy}
                onClick={() => setWeekdays([0, 1, 2, 3, 4, 5, 6])}
              >
                Cả giai đoạn / ngày lễ
              </button>
              <button type="button" disabled={busy} onClick={() => setWeekdays([6, 0])}>
                Cuối tuần (T7, CN)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setWeekdays([1, 2, 3, 4, 5])}
              >
                Thứ 2–6
              </button>
            </div>
            <div className="night-rate-actions">
              <button
                type="button"
                disabled={busy || !calendar || !roomType.isActive}
                onClick={() => void save('RESET')}
              >
                Khôi phục giá cơ bản
              </button>
              <button
                type="submit"
                className="night-rate-primary"
                disabled={busy || !calendar || !roomType.isActive}
              >
                {saving ? 'Đang lưu...' : 'Lưu lịch giá'}
              </button>
            </div>
            {!roomType.isActive && (
              <p className="night-rate-note">
                Bật hạng phòng trước khi cập nhật lịch giá.
              </p>
            )}
          </form>
        ) : (
          <p className="night-rate-note">
            ADMIN xem lịch giá để giám sát. STAFF của khách sạn quản lý giá.
          </p>
        )}
      </div>
    </PopupDialog>
  );
}