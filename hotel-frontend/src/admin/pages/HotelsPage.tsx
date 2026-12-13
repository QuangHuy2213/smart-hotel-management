import { CancellationPolicyEditor } from '../../components/CancellationPolicyPanel';
import { confirmPopup, PopupDialog, usePopupMessage } from '../../components/RealtimeToast';
import { useAuthStore } from '../../stores/auth.store';
import HotelCreateForm from '../components/HotelCreateForm';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import HotelEditForm from '../components/HotelEditForm';
import { getAdminApiError } from '../services/admin.service';
import {
  activateAdminHotel,
  createAdminHotel,
  type CreateHotelInput,
  deactivateAdminHotel,
  getAdminHotels,
  getHotelStatusLabel,
  getHotelModules,
  getHotelProducts,
  saveHotelProduct,
  deactivateHotelProduct,
  type HotelProduct,
  type HotelProductList,
  toggleHotelModule,
  HOTEL_MODULE_LABELS,
  type HotelModuleCode,
  type HotelModuleList,
  HOTEL_STATUS_LABELS,
  updateAdminHotel,
  type AdminHotel,
  type AdminHotelListResponse,
  type HotelEditValues,
  type HotelStatus,
} from '../services/hotel-admin.service';
import './HotelsPage.css';

const PAGE_SIZE = 10;

export default function HotelsPage() {
  const user = useAuthStore((state) => state.user);
  if (!user || (user.role !== 'ADMIN' && user.role !== 'STAFF')) {
    return <p role="alert">Bạn không có quyền quản lý khách sạn.</p>;
  }
  return (
    <HotelsContent key={`${user.id}:${user.role}`} canOperate={user.role === 'STAFF'} />
  );
}

function HotelsContent({ canOperate }: { canOperate: boolean }) {
  const [policyHotel, setPolicyHotel] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [actionsHotel, setActionsHotel] = useState<AdminHotel | null>(null);

  /* ============ LIST STATE ============ */
  const [list, setList] = useState<AdminHotelListResponse | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<HotelStatus | ''>('');
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);

  /* ============ UI STATE ============ */
  const [loading, setLoading] = useState(true);
  const [error, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');
  const [, setActionError] = usePopupMessage('error');

  /* ============ EDIT STATE ============ */
  const [editing, setEditing] = useState<AdminHotel | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = usePopupMessage('error');
  const [changingId, setChangingId] = useState<string | null>(null);
  const [profileHotel, setProfileHotel] = useState<AdminHotel | null>(null);
  const [servicesHotel, setServicesHotel] = useState<AdminHotel | null>(null);
  const [moduleSaving, setModuleSaving] = useState(false);
  const mutationLock = useRef(false);
  const busy = saving || changingId !== null || moduleSaving;

  /* ============ LOAD HOTELS ============ */

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setList(null);
    setError('');
    void getAdminHotels(
      {
        page,
        limit: PAGE_SIZE,
        search: search || undefined,
        status: status || undefined,
      },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) {
          return;
        }
        setList(result);
        if (page > 1 && result.meta.totalPages < page) {
          setPage(Math.max(1, result.meta.totalPages));
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setList(null);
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
  }, [page, search, status, reload]);

  /* ============ SEARCH ============ */

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = searchInput.trim();
    setPage(1);
    setSearch(next);
    if (next === search && page === 1) {
      setReload((current) => current + 1);
    }
  }

  function resetFilters() {
    const alreadyEmpty = !search && !status && page === 1;
    setSearchInput('');
    setSearch('');
    setStatus('');
    setPage(1);
    if (alreadyEmpty) {
      setReload((current) => current + 1);
    }
  }

  /* ============ UPDATE HOTEL ============ */

  async function saveChanges(changes: Partial<HotelEditValues>) {
    if (!canOperate || !editing || busy || mutationLock.current) {
      return;
    }
    mutationLock.current = true;
    setSaving(true);
    setFormError('');
    try {
      await updateAdminHotel(editing.id, changes);
      setEditing(null);
      setNotice(`Đã cập nhật khách sạn “${editing.name}”.`);
      setReload((current) => current + 1);
    } catch (caught: unknown) {
      setFormError(getAdminApiError(caught));
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  }

  /* ============ CHANGE STATUS ============ */

  async function changeStatus(hotel: AdminHotel) {
    if (!canOperate || busy || mutationLock.current) {
      return;
    }
    const shouldDeactivate = hotel.status === 'ACTIVE';
    const nextLabel = shouldDeactivate ? 'ngừng hoạt động' : 'kích hoạt';
    const confirmed = await confirmPopup(
      `Bạn có chắc muốn ${nextLabel} khách sạn “${hotel.name}”?`,
    );
    if (!confirmed) {
      return;
    }
    mutationLock.current = true;
    setChangingId(hotel.id);
    setNotice('');
    setActionError('');
    try {
      if (shouldDeactivate) {
        await deactivateAdminHotel(hotel.id);
      } else {
        await activateAdminHotel(hotel.id);
      }
      setNotice(`Đã ${nextLabel} khách sạn “${hotel.name}”.`);
      setReload((current) => current + 1);
    } catch (caught: unknown) {
      setActionError(getAdminApiError(caught));
    } finally {
      mutationLock.current = false;
      setChangingId(null);
    }
  }

  async function saveNewHotel(values: CreateHotelInput): Promise<void> {
    if (!canOperate || busy || mutationLock.current) return;
    mutationLock.current = true;
    setSaving(true);
    setFormError('');
    try {
      await createAdminHotel(values);
      setShowCreate(false);
      setNotice(`Đã tạo khách sạn “${values.name}” ở trạng thái bản nháp.`);
      setPage(1);
      setSearch('');
      setSearchInput('');
      setStatus('');
      setReload((current) => current + 1);
    } catch (caught: unknown) {
      setFormError(getAdminApiError(caught));
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  }
  const totalPages = list?.meta.totalPages ?? 0;

  /* ============ RENDER ============ */
  return (
    <main className="admin-hotels-page pms-page pms-hotels">
      {/* HEADER */}
      <header className="admin-hotels-header">
        <div>
          <h1>{canOperate ? 'Hồ sơ khách sạn' : 'Giám sát khách sạn'}</h1>
          <p className="admin-hotels-subtitle">
            {canOperate
              ? 'Cập nhật thông tin và dịch vụ của khách sạn được cấp quyền.'
              : 'Theo dõi khách sạn và trạng thái hoạt động trên nền tảng.'}
          </p>
        </div>
        <div className="management-page-actions">
          <button type="button"
            className="admin-hotels-btn admin-hotels-btn--ghost"
            onClick={() => setReload((current) => current + 1)}
            disabled={loading || busy}>↻ Làm mới</button>
          {canOperate && (
            <button type="button"
              className="admin-hotels-btn admin-hotels-btn--primary"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setServicesHotel(null);
                setFormError('');
                setShowCreate(true);
              }}>+ Thêm khách sạn</button>
          )}
        </div>
      </header>
      {/* OVERVIEW */}
      <div className="management-list-summary">
        <span><strong>{loading ? '…' : (list?.meta.total ?? '—')}</strong>
          {' '}khách sạn phù hợp</span>
        <span>{canOperate ? 'Trong phạm vi được cấp quyền' : 'Toàn nền tảng'}</span>
      </div>
      {/* SUCCESS MESSAGE */}

      {servicesHotel && (canOperate ? (
        <HotelServicesPanel
          key={servicesHotel.id}
          hotel={servicesHotel}
          canOperate={canOperate}
          blocked={saving || changingId !== null}
          onBusyChange={setModuleSaving}
          onClose={() => {
            if (!moduleSaving) setServicesHotel(null);
          }}
        />
      ) : (
        <PopupDialog title={`Dịch vụ · ${servicesHotel.name}`} busy={moduleSaving}
          onClose={() => { if (!moduleSaving) setServicesHotel(null); }}>
          <HotelServicesPanel
          key={servicesHotel.id}
          hotel={servicesHotel}
          canOperate={canOperate}
          blocked={saving || changingId !== null}
          onBusyChange={setModuleSaving}
          onClose={() => {
            if (!moduleSaving) setServicesHotel(null);
          }}
        />
        </PopupDialog>
      ))}

      {/* FILTER */}
      <form className="admin-hotels-filter" onSubmit={applySearch}>
        <label>
          Tìm kiếm
          <input
            type="search"
            value={searchInput}
            placeholder="Tên hoặc địa chỉ khách sạn"
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
        <label>
          Trạng thái
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as HotelStatus | '');
              setPage(1);
            }}
          >
            <option value="">Tất cả trạng thái</option>
            {(Object.entries(HOTEL_STATUS_LABELS) as [HotelStatus, string][]).map(
              ([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ),
            )}
          </select>
        </label>
        <button type="submit" className="admin-hotels-btn admin-hotels-btn--primary">
          Tìm kiếm
        </button>
        <button
          type="button"
          className="admin-hotels-btn admin-hotels-btn--ghost"
          onClick={resetFilters}
        >
          Xóa lọc
        </button>
      </form>
      {/* ACTION ERROR */}

      {/* LOAD ERROR */}

      {/* LOADING */}
      {loading && (
        <div className="admin-hotels-placeholder" role="status">
          Đang tải danh sách khách sạn...
        </div>
      )}
      {/* EMPTY */}
      {!loading && !error && list?.data.length === 0 && (
        <div className="admin-hotels-placeholder">
          Chưa tìm thấy khách sạn phù hợp. Thử thay đổi bộ lọc.
        </div>
      )}
      {/* HOTEL TABLE */}
      {!loading && !error && list && list.data.length > 0 && (
        <div className="admin-hotels-table-scroll">
          <table className="admin-hotels-table">
            <thead>
              <tr>
                <th>Khách sạn</th>
                <th>Khu vực</th>
                <th>Hạng sao</th>
                <th>Trạng thái</th>
                <th>Đánh giá</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((hotel) => (
                <tr key={hotel.id}>
                  {/* HOTEL */}
                  <td>
                    <div className="admin-hotels-identity">
                      {hotel.thumbnailUrl ? (
                        <img src={hotel.thumbnailUrl} alt={hotel.name} loading="lazy" />
                      ) : (
                        <div className="admin-hotels-no-image" aria-hidden="true">
                          SH
                        </div>
                      )}
                      <div>
                        <strong>{hotel.name}</strong>
                        <small>{hotel.addressLine || 'Chưa có địa chỉ'}</small>
                      </div>
                    </div>
                  </td>
                  {/* LOCATION */}
                  <td>
                    {[hotel.districtName, hotel.provinceName]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </td>
                  {/* STAR */}
                  <td>
                    {hotel.starRating > 0 ? `${hotel.starRating} ★` : 'Chưa xếp hạng'}
                  </td>
                  {/* STATUS */}
                  <td>
                    <span
                      className={
                        `admin-hotels-status ` +
                        `admin-hotels-status--${hotel.status.toLowerCase()}`
                      }
                    >
                      {getHotelStatusLabel(hotel.status)}
                    </span>
                  </td>
                  {/* REVIEWS */}
                  <td>
                    {hotel.averageRating === null
                      ? 'Chưa có'
                      : `${hotel.averageRating.toFixed(1)} / 5`}
                    <small className="admin-hotels-review-count">
                      {hotel.reviewCount} đánh giá
                    </small>
                  </td>
                  {/* ACTIONS */}
                  <td>
                    <div className="admin-hotels-row-actions">
                      {canOperate ? (
                        <button type="button"
                          className="admin-hotels-btn admin-hotels-btn--ghost"
                          disabled={busy} onClick={() => {
                            setShowCreate(false);
                            setServicesHotel(null);
                            setEditing(hotel);
                            setFormError('');
                          }}>Sửa hồ sơ</button>
                      ) : (
                        <button type="button" className="admin-hotels-btn admin-hotels-btn--ghost"
                          disabled={busy} onClick={() => setProfileHotel(hotel)}>Chi tiết</button>
                      )}
                      <button type="button"
                        className="admin-hotels-btn admin-hotels-btn--ghost"
                        aria-label={`Thao tác với ${hotel.name}`}
                        disabled={busy} onClick={() => setActionsHotel(hotel)}>⋯</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {profileHotel && !canOperate && (
        <PopupDialog title={`Hồ sơ khách sạn · ${profileHotel.name}`} onClose={() => setProfileHotel(null)}>
          <div className="admin-hotel-profile">
            {profileHotel.thumbnailUrl && <img src={profileHotel.thumbnailUrl} alt={profileHotel.name} />}
            <dl className="admin-hotel-profile-grid">
              <div><dt>Trạng thái</dt><dd>{getHotelStatusLabel(profileHotel.status)}</dd></div>
              <div><dt>Hạng sao</dt><dd>{profileHotel.starRating > 0 ? `${profileHotel.starRating} sao` : 'Chưa xếp hạng'}</dd></div>
              <div><dt>Đánh giá</dt><dd>{profileHotel.averageRating === null ? 'Chưa có' : `${profileHotel.averageRating.toFixed(1)} / 5`} · {profileHotel.reviewCount} lượt</dd></div>
              <div><dt>Khu vực</dt><dd>{[profileHotel.districtName, profileHotel.provinceName].filter(Boolean).join(', ') || '—'}</dd></div>
              <div className="admin-hotel-profile-wide"><dt>Địa chỉ</dt><dd>{profileHotel.addressLine || '—'}</dd></div>
              <div className="admin-hotel-profile-wide"><dt>Mô tả</dt><dd>{profileHotel.description || 'Chưa cập nhật'}</dd></div>
            </dl>
            <div className="admin-hotels-row-actions">
              <button type="button" className="admin-hotels-btn admin-hotels-btn--ghost" onClick={() => { setServicesHotel(profileHotel); setProfileHotel(null); }}>Dịch vụ</button>
              <button type="button" className="admin-hotels-btn admin-hotels-btn--ghost" onClick={() => { setPolicyHotel(profileHotel.id); setProfileHotel(null); }}>Chính sách hủy</button>
              {profileHotel.status === 'ACTIVE' && profileHotel.slug && <Link className="admin-hotels-detail-link" to={`/hotels/${encodeURIComponent(profileHotel.slug)}`}>Xem trang khách hàng ↗</Link>}
            </div>
          </div>
        </PopupDialog>
      )}
      {actionsHotel && (
        <PopupDialog title={actionsHotel.name}
          onClose={() => setActionsHotel(null)} busy={busy}>
          <div className="management-hotel-actions"
            onClick={(event) => {
              if (event.target instanceof Element &&
                event.target.closest('button, a')) setActionsHotel(null);
            }}>
            <p>Chọn thông tin hoặc thao tác cần thực hiện.</p>

                      <button
                        type="button"
                        className="admin-hotels-btn admin-hotels-btn--ghost"
                        disabled={busy}
                        onClick={() => setPolicyHotel(actionsHotel.id)}
                      >
                        Chính sách hủy
                      </button>
                      <button
                        type="button"
                        className="admin-hotels-btn admin-hotels-btn--ghost"
                        disabled={busy}
                        onClick={() => {
                          setShowCreate(false);
                          setEditing(null);
                          setServicesHotel(actionsHotel);
                        }}
                      >
                        Dịch vụ
                      </button>
                      {canOperate && (
                        <button
                          type="button"
                          className="admin-hotels-btn admin-hotels-btn--ghost"
                          disabled={busy}
                          onClick={() => {
                            setShowCreate(false);
                            setServicesHotel(null);
                            setEditing(actionsHotel);
                            setFormError('');
                          }}
                        >
                          Sửa
                        </button>
                      )}
                      {canOperate &&
                        (actionsHotel.status === 'ACTIVE' ||
                          actionsHotel.status === 'INACTIVE' ||
                          actionsHotel.status === 'DRAFT') && (
                          <button
                            type="button"
                            className={
                              actionsHotel.status === 'ACTIVE'
                                ? 'admin-hotels-btn admin-hotels-btn--danger'
                                : 'admin-hotels-btn admin-hotels-btn--success'
                            }
                            onClick={() => {
                              void changeStatus(actionsHotel);
                            }}
                            disabled={busy}
                          >
                            {changingId === actionsHotel.id
                              ? 'Đang xử lý...'
                              : actionsHotel.status === 'ACTIVE'
                                ? 'Ngừng hoạt động'
                                : 'Kích hoạt'}
                          </button>
                        )}
                      {actionsHotel.status === 'ACTIVE' && actionsHotel.slug && (
                        <Link
                          className="admin-hotels-detail-link"
                          to={`/hotels/${encodeURIComponent(actionsHotel.slug)}`}
                        >
                          Xem
                        </Link>
                      )}
                    
          </div>
        </PopupDialog>
      )}
      {/* PAGINATION */}
      {!loading && !error && totalPages > 1 && (
        <nav className="admin-hotels-pagination" aria-label="Phân trang khách sạn">
          <button
            type="button"
            className="admin-hotels-btn admin-hotels-btn--ghost"
            onClick={() => setPage((current) => current - 1)}
            disabled={page <= 1}
          >
            ← Trước
          </button>
          <span>
            Trang {list?.meta.page}
            {' / '}
            {totalPages}
          </span>
          <button
            type="button"
            className="admin-hotels-btn admin-hotels-btn--ghost"
            onClick={() => setPage((current) => current + 1)}
            disabled={page >= totalPages}
          >
            Tiếp →
          </button>
        </nav>
      )}
      {policyHotel && (
        <CancellationPolicyEditor
          hotelId={policyHotel}
          canEdit={canOperate}
          onClose={() => setPolicyHotel(null)}
        />
      )}
      {canOperate && showCreate && (
        <HotelCreateForm
          saving={saving}
          error={formError}
          onCancel={() => {
            if (!saving) setShowCreate(false);
          }}
          onSubmit={saveNewHotel}
        />
      )}
      {/* EDIT FORM */}
      {canOperate && editing && (
        <HotelEditForm
          key={editing.id}
          hotel={editing}
          saving={saving}
          error={formError}
          onCancel={() => {
            if (!saving) {
              setEditing(null);
              setFormError('');
            }
          }}
          onSubmit={saveChanges}
        />
      )}
    </main>
  );
}

interface HotelServicesPanelProps {
  hotel: AdminHotel;
  canOperate: boolean;
  blocked: boolean;
  onClose: () => void;
  onBusyChange: (busy: boolean) => void;
}

function HotelServicesPanel({
  hotel,
  canOperate,
  blocked,
  onClose,
  onBusyChange,
}: HotelServicesPanelProps) {
  const [catalogWorking, setCatalogWorking] = useState(false);
  const [data, setData] = useState<HotelModuleList | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState<HotelModuleCode | null>(null);
  const [, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');
  const [reload, setReload] = useState(0);
  const writeLock = useRef(false);
  const mounted = useRef(false);
  const panelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mounted.current = true;
    const previousFocus = document.activeElement;
    panelRef.current?.focus();
    return () => {
      mounted.current = false;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    setError('');
    setNotice('');

    void getHotelModules(hotel.id, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.hotel.id !== hotel.id) {
          throw new Error('Dữ liệu dịch vụ không đúng khách sạn.');
        }
        setData(result);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setError(getAdminApiError(caught));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [hotel.id, reload]);

  async function changeModule(code: HotelModuleCode, isEnabled: boolean): Promise<void> {
    if (
      !canOperate ||
      blocked ||
      catalogWorking ||
      loading ||
      writeLock.current ||
      !data ||
      data.hotel.id !== hotel.id
    ) {
      return;
    }

    if (
      !isEnabled &&
      !(await confirmPopup(`Tắt dịch vụ “${HOTEL_MODULE_LABELS[code]}”?`))
    ) {
      return;
    }

    writeLock.current = true;
    onBusyChange(true);
    setWorking(code);
    setError('');
    setNotice('');

    try {
      const result = await toggleHotelModule(hotel.id, code, isEnabled);
      if (!mounted.current) return;
      if (result.hotel.id !== hotel.id) {
        throw new Error('Dữ liệu dịch vụ không đúng khách sạn.');
      }
      setData(result);
      setNotice(result.message);
    } catch (caught: unknown) {
      if (mounted.current) {
        setData(null);
        setError(getAdminApiError(caught));
      }
    } finally {
      writeLock.current = false;
      if (mounted.current) {
        setWorking(null);
        onBusyChange(false);
      }
    }
  }

  return (
    <section
      ref={panelRef}
      tabIndex={-1}
      className="admin-hotels-services"
      aria-label={`Dịch vụ của ${hotel.name}`}
    >
      <div className="admin-hotels-services-heading">
        <div>
          {canOperate && <h2>Dịch vụ khách sạn</h2>}
          <p>{data?.hotel.name ?? hotel.name}</p>
        </div>

        <div className="admin-hotels-row-actions">
          <button
            type="button"
            className="admin-hotels-btn admin-hotels-btn--ghost"
            disabled={blocked || catalogWorking || loading || working !== null}
            onClick={() => setReload((value) => value + 1)}
          >
            Làm mới
          </button>
          {canOperate && <button
            type="button"
            className="admin-hotels-btn admin-hotels-btn--ghost"
            disabled={blocked || catalogWorking || working !== null}
            onClick={onClose}
          >
            Đóng
          </button>}
        </div>
      </div>

      {!canOperate && (
        <p className="admin-hotels-services-note">
          ADMIN xem cấu hình. Đối tác khách sạn bật/tắt dịch vụ.
        </p>
      )}

      {loading && <p role="status">Đang tải dịch vụ...</p>}

      {!loading && data && (
        <div className="admin-hotels-services-grid">
          {data.data.map((item) => (
            <article key={item.code} className="admin-hotels-service-card">
              <h3>{HOTEL_MODULE_LABELS[item.code]}</h3>
              <span
                className={
                  'admin-hotels-status ' +
                  (item.isEnabled
                    ? 'admin-hotels-status--active'
                    : 'admin-hotels-status--inactive')
                }
              >
                {item.isEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>

              {canOperate && (
                <button
                  type="button"
                  className={
                    'admin-hotels-btn ' +
                    (item.isEnabled
                      ? 'admin-hotels-btn--danger'
                      : 'admin-hotels-btn--success')
                  }
                  disabled={blocked || catalogWorking || working !== null}
                  onClick={() => {
                    void changeModule(item.code, !item.isEnabled);
                  }}
                >
                  {working === item.code
                    ? 'Đang lưu...'
                    : item.isEnabled
                      ? 'Tắt dịch vụ'
                      : 'Bật dịch vụ'}
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      {data && !loading && (
        <HotelProductsPanel
          hotel={data.hotel}
          canOperate={canOperate}
          blocked={blocked || working !== null}
          enabled={data.data.some((item) => item.code === 'PRODUCTS' && item.isEnabled)}
          onBusyChange={(busy) => {
            setCatalogWorking(busy);
            onBusyChange(busy);
          }}
        />
      )}

      <p className="admin-hotels-services-note">
        Tắt dịch vụ không xóa dữ liệu hoặc lịch sử đã có.
      </p>
    </section>
  );
}

interface ProductFormState {
  id?: string;
  name: string;
  unit: string;
  price: string;
  stock: string;
  isActive: boolean;
}

interface HotelProductsPanelProps {
  hotel: { id: string; name: string };
  canOperate: boolean;
  blocked: boolean;
  enabled: boolean;
  onBusyChange: (busy: boolean) => void;
}

function HotelProductsPanel({
  hotel,
  canOperate,
  blocked,
  enabled,
  onBusyChange,
}: HotelProductsPanelProps) {
  const [list, setList] = useState<HotelProductList | null>(null);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');
  const [form, setForm] = useState<ProductFormState | null>(null);
  const writeLock = useRef(false);
  const mounted = useRef(false);
  const disabled = blocked || working;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setList(null);
    setError('');
    void getHotelProducts(hotel.id, page, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.hotel.id !== hotel.id) {
          throw new Error('Danh mục không đúng khách sạn.');
        }
        if (page > Math.max(1, result.meta.totalPages)) {
          setPage(Math.max(1, result.meta.totalPages));
          return;
        }
        setList(result);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) {
          setError(getAdminApiError(caught));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hotel.id, page, reload]);

  function edit(product?: HotelProduct): void {
    if (!canOperate || disabled) return;
    setError('');
    setNotice('');
    setForm({
      id: product?.id,
      name: product?.name ?? '',
      unit: product?.unit ?? 'cái',
      price: product?.price ?? '',
      stock: String(product?.stock ?? 0),
      isActive: product?.isActive ?? true,
    });
  }

  async function mutate(action: () => Promise<unknown>): Promise<void> {
    if (!canOperate || blocked || writeLock.current) return;
    writeLock.current = true;
    setWorking(true);
    setError('');
    setNotice('');
    onBusyChange(true);
    try {
      await action();
      if (!mounted.current) return;
      setForm(null);
      setNotice('Đã cập nhật danh mục sản phẩm.');
      setReload((value) => value + 1);
    } catch (caught: unknown) {
      if (mounted.current) {
        setList(null);
        setError(getAdminApiError(caught));
      }
    } finally {
      writeLock.current = false;
      if (mounted.current) {
        setWorking(false);
        onBusyChange(false);
      }
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!form || disabled || !canOperate) return;
    const price = Number(form.price);
    const stock = Number(form.stock);
    if (
      !form.price.trim() ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !form.stock.trim() ||
      !Number.isInteger(stock) ||
      stock < 0
    ) {
      setError('Giá phải lớn hơn 0; tồn kho là số nguyên không âm.');
      return;
    }
    await mutate(() =>
      saveHotelProduct(
        hotel.id,
        {
          name: form.name.trim(),
          unit: form.unit.trim(),
          price,
          stock,
          isActive: form.isActive,
        },
        form.id,
      ),
    );
  }

  function patchForm(changes: Partial<ProductFormState>): void {
    setForm((current) => (current ? { ...current, ...changes } : null));
  }

  return (
    <section className="admin-hotels-products">
      <div className="admin-hotels-services-heading">
        <div>
          <h2>Sản phẩm / minibar</h2>
          <p>{hotel.name}</p>
        </div>
        <div className="admin-hotels-row-actions">
          <button
            type="button"
            className="admin-hotels-btn admin-hotels-btn--ghost"
            disabled={disabled || loading}
            onClick={() => setReload((value) => value + 1)}
          >
            Làm mới danh mục
          </button>
          {canOperate && (
            <button
              type="button"
              className="admin-hotels-btn admin-hotels-btn--primary"
              disabled={disabled || loading || !list}
              onClick={() => edit()}
            >
              Thêm sản phẩm
            </button>
          )}
        </div>
      </div>
      <p className="admin-hotels-services-note">
        {enabled
          ? 'Dịch vụ đang bật; sản phẩm đang bán được hiển thị công khai.'
          : 'Dịch vụ đang tắt. Bạn vẫn quản lý danh mục để chuẩn bị mở bán.'}
      </p>

      {canOperate && form && (
        <form
          className="admin-hotels-product-form"
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <h3>{form.id ? 'Sửa sản phẩm' : 'Thêm sản phẩm'}</h3>
          <fieldset disabled={disabled}>
            <div className="admin-hotels-product-fields">
              <label>
                Tên sản phẩm
                <input
                  required
                  minLength={2}
                  maxLength={150}
                  value={form.name}
                  onChange={(e) => patchForm({ name: e.target.value })}
                />
              </label>
              <label>
                Đơn vị
                <input
                  required
                  maxLength={30}
                  value={form.unit}
                  onChange={(e) => patchForm({ unit: e.target.value })}
                />
              </label>
              <label>
                Giá bán (VND)
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]+"
                  placeholder="Ví dụ: 15000"
                  required
                  value={form.price}
                  onChange={(event) => patchForm({ price: event.target.value })}
                />
              </label>
              <label>
                Tồn kho
                <input
                  required
                  type="number"
                  min="0"
                  max="1000000"
                  step="1"
                  value={form.stock}
                  onChange={(e) => patchForm({ stock: e.target.value })}
                />
              </label>
              <label className="admin-hotels-product-check">
                <input
                  type="checkbox"
                  checked={form.isActive}
                  onChange={(e) => patchForm({ isActive: e.target.checked })}
                />
                Đang bán
              </label>
            </div>
            <div className="admin-hotels-row-actions">
              <button
                type="submit"
                className="admin-hotels-btn admin-hotels-btn--primary"
              >
                {working ? 'Đang lưu...' : 'Lưu sản phẩm'}
              </button>
              <button
                type="button"
                className="admin-hotels-btn admin-hotels-btn--ghost"
                onClick={() => setForm(null)}
              >
                Hủy
              </button>
            </div>
          </fieldset>
        </form>
      )}

      {loading ? (
        <p role="status">Đang tải sản phẩm...</p>
      ) : (
        list && (
          <>
            <div className="admin-hotels-table-scroll">
              <table className="admin-hotels-table">
                <thead>
                  <tr>
                    <th>STT</th>
                    <th>Tên / đơn vị</th>
                    <th>Giá bán</th>
                    <th>Tồn kho</th>
                    <th>Trạng thái</th>
                    {canOperate && <th>Thao tác</th>}
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((product, index) => (
                    <tr key={product.id}>
                      <td>{(list.meta.page - 1) * list.meta.limit + index + 1}</td>
                      <td>
                        {product.name} / {product.unit}
                      </td>
                      <td>
                        {new Intl.NumberFormat('vi-VN', {
                          style: 'currency',
                          currency: 'VND',
                        }).format(Number(product.price))}
                      </td>
                      <td>{product.stock}</td>
                      <td>{product.isActive ? 'Đang bán' : 'Ngừng bán'}</td>
                      {canOperate && (
                        <td>
                          <div className="admin-hotels-row-actions">
                            <button
                              type="button"
                              disabled={disabled}
                              className="admin-hotels-btn admin-hotels-btn--ghost"
                              onClick={() => edit(product)}
                            >
                              Sửa
                            </button>
                            {product.isActive && (
                              <button
                                type="button"
                                disabled={disabled}
                                className="admin-hotels-btn admin-hotels-btn--danger"
                                onClick={async () => {
                                  if (await confirmPopup(`Ngừng bán ${product.name}?`)) {
                                    void mutate(() =>
                                      deactivateHotelProduct(hotel.id, product.id),
                                    );
                                  }
                                }}
                              >
                                Ngừng bán
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {list.data.length === 0 && (
                    <tr>
                      <td colSpan={canOperate ? 6 : 5}>Chưa có sản phẩm.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="admin-hotels-row-actions">
              <button
                type="button"
                disabled={disabled || page <= 1}
                className="admin-hotels-btn admin-hotels-btn--ghost"
                onClick={() => setPage((value) => value - 1)}
              >
                Trước
              </button>
              <span>
                Trang {page} / {Math.max(1, list.meta.totalPages)}
              </span>
              <button
                type="button"
                disabled={disabled || page >= list.meta.totalPages}
                className="admin-hotels-btn admin-hotels-btn--ghost"
                onClick={() => setPage((value) => value + 1)}
              >
                Sau
              </button>
            </div>
          </>
        )
      )}
    </section>
  );
}