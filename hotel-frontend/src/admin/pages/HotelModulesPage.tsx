import { managementPath } from '../../services/management-navigation';
import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import PmsHighlights from '../../partner/components/PmsHighlights';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { getAdminApiError } from '../services/admin.service';
import {
  getAdminHotels,
  getHotelModules,
  toggleHotelModule,
  HOTEL_MODULE_LABELS,
  type AdminHotel,
  type HotelModuleCode,
  type HotelModuleList,
} from '../services/hotel-admin.service';
import './FinancePage.css';
import './HotelModulesPage.css';

export default function HotelModulesPage() {
  const user = useAuthStore((state) => state.user);
  if (!user || !['ADMIN', 'STAFF'].includes(user.role)) {
    return <p role="alert">Bạn không có quyền xem dịch vụ khách sạn.</p>;
  }
  return <ModuleView key={`${user.id}:${user.role}`} canOperate={user.role === 'STAFF'} />;
}

function ModuleView({ canOperate }: { canOperate: boolean }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [list, setList] = useState<HotelModuleList | null>(null);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [moduleLoading, setModuleLoading] = useState(false);
  const [working, setWorking] = useState<HotelModuleCode | null>(null);
  const [hotelError, setHotelError] = usePopupMessage('error');
  const [, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setHotelError('');
    setHotels([]);
    void getAdminHotels({
      page, limit: 20, search: search || undefined,
    }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setHotels(result.data);
        const last = Math.max(1, result.meta.totalPages);
        setPages(last);
        if (page > last) setPage(last);
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setHotelError(getAdminApiError(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, search, reload]);

  useEffect(() => {
    const controller = new AbortController();
    setList(null);
    setError('');
    setModuleLoading(Boolean(hotelId));
    if (hotelId) {
      void getHotelModules(hotelId, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setList(data);
        })
        .catch((e: unknown) => {
          if (!controller.signal.aborted) setError(getAdminApiError(e));
        })
        .finally(() => {
          if (!controller.signal.aborted) setModuleLoading(false);
        });
    }
    return () => controller.abort();
  }, [hotelId, reload]);

  async function toggle(code: HotelModuleCode, enabled: boolean) {
    if (!canOperate || working || moduleLoading || list?.hotel.id !== hotelId) return;
    if (!enabled && !(await confirmPopup(`Tắt dịch vụ "${HOTEL_MODULE_LABELS[code]}"?`))) return;
    setWorking(code);
    setError('');
    setNotice('');
    try {
      const result = await toggleHotelModule(hotelId, code, enabled);
      setList(result);
      setNotice(result.message);
    } catch (e) {
      setList(null);
      setError(getAdminApiError(e));
    } finally {
      setWorking(null);
    }
  }

  const current = list?.hotel.id === hotelId ? list : null;

  return (
    <main className="finance-page pms-page pms-modules">
      <header className="finance-heading">
        <div>
          <h1>Dịch vụ khách sạn</h1>
          <span>{canOperate ? 'Bật hoặc tắt dịch vụ tại khách sạn của bạn.' : 'Giám sát cấu hình dịch vụ các khách sạn.'}</span>
        </div>
        <button disabled={Boolean(working) || loading || moduleLoading} onClick={() => {
          setNotice('');
          setReload((value) => value + 1);
        }}>Làm mới</button>
      </header>
      <form className="finance-filters" onSubmit={(e) => {
        e.preventDefault();
        setPage(1);
        setSearch(input.trim());
        setReload((value) => value + 1);
      }}>
        <label>Tìm khách sạn
          <input maxLength={180} value={input} disabled={Boolean(working)}
            onChange={(e) => setInput(e.target.value)} />
        </label>
        <button type="submit" disabled={Boolean(working) || loading}>Tìm kiếm</button>
        <label>Khách sạn
          <select value={hotelId} disabled={Boolean(working) || loading} onChange={(e) => {
            setHotelId(e.target.value);
            setHotelName(hotels.find((hotel) => hotel.id === e.target.value)?.name ?? '');
            setNotice('');
          }}>
            <option value="">Chọn khách sạn</option>
            {hotelId && !hotels.some((hotel) => hotel.id === hotelId) && (
              <option value={hotelId}>{hotelName || 'Khách sạn đã chọn'}</option>
            )}
            {hotels.map((hotel) => <option key={hotel.id} value={hotel.id}>{hotel.name}</option>)}
          </select>
        </label>
      </form>
      
      <nav className="finance-pagination" aria-label="Phân trang chọn khách sạn">
        <button disabled={loading || Boolean(working) || page <= 1} onClick={() => setPage(page - 1)}>Trang trước</button>
        <span>Trang {page} / {pages}</span>
        <button disabled={loading || Boolean(working) || page >= pages} onClick={() => setPage(page + 1)}>Trang sau</button>
      </nav>
      {current && <PmsHighlights busy={moduleLoading} label="Trạng thái tiện ích" items={[
        { label: 'Tiện ích có cấu hình', value: current.data.length, detail: current.hotel.name },
        { label: 'Đã bật', value: current.data.filter(x => x.isEnabled).length, detail: 'Theo dữ liệu khách sạn', tone: 'blue' },
        { label: 'Đã tắt', value: current.data.filter(x => !x.isEnabled).length, detail: 'Theo dữ liệu khách sạn', tone: 'amber' },
        { label: 'Tỉ lệ kích hoạt', value: `${current.data.length ? Math.round(current.data.filter(x => x.isEnabled).length * 100 / current.data.length) : 0}%`, detail: 'Theo danh sách có cấu hình' },
      ]} />}
      {!loading && !hotelError && !hotels.length && (
        <p>Không có khách sạn phù hợp. <Link to={managementPath('hotels')}>Mở quản lý khách sạn</Link></p>
      )}
      
      
      {moduleLoading && <p role="status">Đang tải dịch vụ...</p>}
      {!moduleLoading && current && (
        <>
          <h2>{current.hotel.name}</h2>
          <div className="hotel-module-grid">
            {current.data.map((item) => (
              <article className="hotel-module-card" key={item.code}>
                <h3>{HOTEL_MODULE_LABELS[item.code]}</h3>
                <span className={item.isEnabled ? 'hotel-module-on' : 'hotel-module-off'}>
                  {item.isEnabled ? 'Đang bật' : 'Đang tắt'}
                </span>
                {canOperate && <button
                  disabled={Boolean(working)}
                  onClick={() => { void toggle(item.code, !item.isEnabled); }}
                >{working === item.code ? 'Đang lưu...' : item.isEnabled ? 'Tắt dịch vụ' : 'Bật dịch vụ'}</button>}
              </article>
            ))}
          </div>
        </>
      )}
      {!hotelId && <p>Chọn khách sạn để xem các dịch vụ.</p>}
      <p className="finance-note">
        Tắt dịch vụ không xóa dữ liệu và lịch sử đã có.
      </p>
    </main>
  );
}