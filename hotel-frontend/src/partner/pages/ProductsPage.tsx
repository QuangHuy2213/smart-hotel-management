import { useAuthStore } from '../../stores/auth.store';
import SearchableHotelSelect from '../../components/SearchableHotelSelect';
import PmsHighlights from '../components/PmsHighlights';
import '../../styles/business-suite.css';
import './ProductsPage.css';
import { Link } from 'react-router-dom';
import { type FormEvent, useEffect, useState } from 'react';
import {
  getAdminHotels, getHotelProducts, saveHotelProduct, deactivateHotelProduct,
  previewHotelDemoProducts, addHotelDemoProducts,
  type AdminHotel, type HotelProduct, type HotelProductList, type HotelDemoProducts,
} from '../../admin/services/hotel-admin.service';
import { formatBookingMoney, getAdminApiError } from '../../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../../components/RealtimeToast';

export default function ProductsPage() {
  const actorId = useAuthStore((state) => state.user?.id);
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  useEffect(() => {
    if (actorId && hotelId && hotels.some((hotel) => hotel.id === hotelId)) {
      localStorage.setItem(`front-desk-hotel:${actorId}`, hotelId);
    }
  }, [actorId, hotelId, hotels]);
  const [list, setList] = useState<HotelProductList | null>(null);
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [search, setSearch] = useState('');
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<HotelProduct | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [demoPreview, setDemoPreview] = useState<HotelDemoProducts | null>(null);
  async function previewDemo() {
    if (!hotelId || busy) return;
    setBusy(true);
    try { setDemoPreview(await previewHotelDemoProducts(hotelId)); }
    catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { setBusy(false); }
  }
  async function applyDemo() {
    if (busy || !demoPreview || demoPreview.hotel.id !== hotelId) return;
    setBusy(true);
    try {
      const result = await addHotelDemoProducts(hotelId);
      notifyPopup(`Đã thêm ${result.created} sản phẩm; bỏ qua ${result.skipped} sản phẩm đã có.`, {kind:'success'});
      setDemoPreview(null); setPage(1); setKeyword(''); setSearch(''); setReload(n => n + 1);
    } catch (error) { notifyPopup(getAdminApiError(error), { kind: 'error' }); }
    finally { setBusy(false); }
  }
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
    if (!hotelId) return;
    const controller = new AbortController(); setLoading(true); setList(null);
    void getHotelProducts(hotelId, page, controller.signal, search).then((result) => {
      if (!controller.signal.aborted) setList(result);
    }).catch((caught: unknown) => {
      if (!controller.signal.aborted) notifyPopup(getAdminApiError(caught), { kind: 'error' });
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [hotelId, page, search, reload]);
  async function deactivate(product: HotelProduct) {
    if (busy || !await confirmPopup(`Ngừng bán “${product.name}”? Lịch sử sử dụng được giữ nguyên.`)) return;
    setBusy(true);
    try {
      await deactivateHotelProduct(hotelId, product.id);
      notifyPopup('Đã ngừng bán sản phẩm.', { kind: 'success' });
      setReload((value) => value + 1);
    } catch (caught: unknown) { notifyPopup(getAdminApiError(caught), { kind: 'error' }); }
    finally { setBusy(false); }
  }
  return <main className="hotel-work-page voy-products-page pms-page pms-products">
    <header className="hotel-work-heading"><div><p>DANH MỤC / HÀNG HÓA</p>
      <h1>Sản phẩm & dịch vụ</h1><span>Quản lý giá bán, đơn vị tính, tồn kho và thông tin sản phẩm.</span></div>
      <div className="gx-actions">
        <button type="button" disabled={!hotelId || loading || busy || !list?.isEnabled} onClick={() => void previewDemo()}>
          Thêm 10 sản phẩm mẫu
        </button>
        <button className="sh-button-primary" type="button" disabled={!hotelId || loading || busy || !list?.isEnabled}
          onClick={() => { setEditing(null); setFormOpen(true); }}>+ Thêm sản phẩm</button>
      </div></header>
    <form className="hotel-work-toolbar" onSubmit={(event) => {
      event.preventDefault(); setPage(1); setSearch(keyword.trim()); setReload((value) => value + 1);
    }}>
      <label>Khách sạn<SearchableHotelSelect value={hotelId} disabled={busy}
        onChange={(event) => { setHotelId(event.target.value); setPage(1); setFormOpen(false); }}>
        {hotels.map((hotel) => <option key={hotel.id} value={hotel.id}>{hotel.name}</option>)}
      </SearchableHotelSelect></label>
      <label>Tìm sản phẩm<input value={keyword} placeholder="Tên hoặc mã vạch"
        onChange={(event) => setKeyword(event.target.value)} /></label>
      <button type="submit" disabled={busy}>Tìm kiếm</button>
      <button type="button" disabled={busy || loading} onClick={() => setReload((value) => value + 1)}>↻ Làm mới</button>
    </form>
    {list && <PmsHighlights busy={loading} label="Danh mục sản phẩm"
      items={[
        { label: 'Sản phẩm theo bộ lọc', value: list.meta.total, detail: 'Tổng từ API' },
        { label: 'Đang bán', value: list.data.filter(p => p.isActive).length, detail: 'Trong trang hiện tại', tone: 'blue' },
        { label: 'Cần bổ sung hàng', value: list.data.filter(p => p.stock <= (p.minimumStock ?? 0)).length, detail: 'Theo ngưỡng tồn kho', tone: 'red' },
        { label: 'Quản lý kho dịch vụ', value: list.isEnabled ? 'Đang bật' : 'Đã tắt', detail: 'Cấu hình khách sạn', tone: 'amber' },
      ]} />}
    {list && !list.isEnabled && <p className="hotel-work-empty">
      Khách sạn chưa bật dịch vụ sản phẩm. <Link to="/partner/hotel-modules">Mở tiện ích khách sạn để bật</Link>.
    </p>}
    {list && <div className="hotel-work-summary"><span><b>{list.meta.total}</b> sản phẩm</span>
      <span>Dịch vụ sản phẩm: <b>{list.isEnabled ? 'Đang bật' : 'Chưa bật'}</b></span>
      <span><b>{list.data.filter((row) => row.stock <= (row.minimumStock ?? 0)).length}</b> cần bổ sung trên trang này</span></div>}
    <div className="pms-products-body">
    {!loading && list?.isEnabled && list.data.some((product) => product.stock <= (product.minimumStock ?? 0)) &&
      <section className="voy-stock-alert" aria-label="Sản phẩm cần bổ sung">
        <div><span>CẢNH BÁO TỒN KHO</span><h2>Cần bổ sung trên trang này</h2>
          <p>Theo tồn kho và mức tối thiểu đã cấu hình cho từng sản phẩm.</p></div>
        <div className="voy-stock-alert-items">
          {list.data.filter((product) => product.stock <= (product.minimumStock ?? 0)).slice(0, 4)
            .map((product) => <button type="button" key={product.id} disabled={busy}
              onClick={() => { setEditing(product); setFormOpen(true); }}>
              <strong>{product.name}</strong><span>Còn {product.stock} {product.unit}</span>
            </button>)}
        </div>
      </section>}
    {loading ? <p role="status">Đang tải sản phẩm...</p> : <div className="hotel-work-table-scroll">
      <table className="hotel-work-table"><thead><tr><th>Sản phẩm</th><th>Nhóm</th><th>Đơn vị</th>
        <th>Giá bán</th><th>Giá vốn</th><th>Tồn kho</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
        <tbody>{list?.data.map((product) => <tr key={product.id}>
          <td><div className="product-name-cell">{product.imageUrl && <img src={product.imageUrl}
            alt={product.name} loading="lazy" referrerPolicy="no-referrer" />}<div><strong>{product.name}</strong>
            <small>{product.barcode || 'Không dùng mã vạch'}</small></div></div></td>
          <td>{product.category || 'Chưa phân nhóm'}</td><td>{product.unit}</td>
          <td>{formatBookingMoney(product.price)}</td><td>{formatBookingMoney(product.costPrice ?? '0')}</td>
          <td><b className={product.stock <= (product.minimumStock ?? 0) ? 'stock-low' : ''}>{product.stock}</b>
            <small>Tối thiểu: {product.minimumStock ?? 0}</small></td>
          <td>{product.isActive ? 'Đang bán' : 'Ngừng bán'}</td>
          <td><button type="button" disabled={busy} onClick={() => {
            setEditing(product); setFormOpen(true);
          }}>Chỉnh sửa</button>{product.isActive && <button type="button" disabled={busy}
            onClick={() => void deactivate(product)}>Ngừng bán</button>}</td>
        </tr>)}</tbody></table>
      {list?.data.length === 0 && <p className="hotel-work-empty">Chưa có sản phẩm phù hợp.</p>}
    </div>}
    </div>
    {list && <footer className="hotel-work-pagination"><span>Trang {page}/{Math.max(1, list.meta.totalPages)}</span>
      <button type="button" disabled={busy || loading || page <= 1} onClick={() => setPage((value) => value - 1)}>← Trước</button>
      <button type="button" disabled={busy || loading || page >= list.meta.totalPages}
        onClick={() => setPage((value) => value + 1)}>Sau →</button></footer>}
    {demoPreview && <PopupDialog title="Thêm sản phẩm mẫu" busy={busy} onClose={() => setDemoPreview(null)}>
      <p><strong>{demoPreview.hotel.name}</strong> · {demoPreview.items.filter(item => !item.exists).length} sản phẩm chưa có.</p>
      <p>Chỉ xác nhận nếu đây là khách sạn sử dụng để demo. Sản phẩm mẫu sẽ được lưu và mở bán trong danh mục thật của khách sạn được chọn. Không sửa sản phẩm hiện có.</p>
      <div className="hotel-work-table-scroll"><table className="hotel-work-table"><thead><tr><th>Sản phẩm</th><th>Giá bán</th><th>Tồn kho</th><th>Thao tác</th></tr></thead>
        <tbody>{demoPreview.items.map(item => <tr key={item.name}><td>{item.name}</td><td>{formatBookingMoney(String(item.price))} / {item.unit}</td>
          <td>{item.stock}</td><td>{item.exists ? 'Bỏ qua' : 'Thêm mới'}</td></tr>)}</tbody></table></div>
      <div className="gx-actions"><button disabled={busy} onClick={() => setDemoPreview(null)}>Hủy</button>
        <button className="sh-button-primary" disabled={busy || demoPreview.items.every(item => item.exists)}
          onClick={() => void applyDemo()}>{busy ? 'Đang thêm...' : 'Xác nhận thêm sản phẩm mẫu'}</button></div>
    </PopupDialog>}
    {formOpen && <PopupDialog title={editing ? 'Chỉnh sửa sản phẩm' : 'Thêm sản phẩm'}
      busy={busy} onClose={() => setFormOpen(false)}>
      <ProductForm key={editing?.id ?? 'new'} initial={editing} busy={busy}
        onCancel={() => setFormOpen(false)} onSave={async (values) => {
          setBusy(true);
          try {
            await saveHotelProduct(hotelId, values, editing?.id);
            setFormOpen(false); setReload((value) => value + 1);
            notifyPopup('Đã lưu sản phẩm.', { kind: 'success' });
          } catch (caught: unknown) { notifyPopup(getAdminApiError(caught), { kind: 'error' }); }
          finally { setBusy(false); }
        }} />
    </PopupDialog>}
  </main>;
}

function ProductForm({ initial, busy, onCancel, onSave }: {
  initial: HotelProduct | null; busy: boolean; onCancel: () => void;
  onSave: (values: Parameters<typeof saveHotelProduct>[1]) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [unit, setUnit] = useState(initial?.unit ?? 'cái');
  const [category, setCategory] = useState(initial?.category ?? '');
  const [barcode, setBarcode] = useState(initial?.barcode ?? '');
  const [price, setPrice] = useState(initial?.price ?? '');
  const [cost, setCost] = useState(initial?.costPrice ?? '');
  const [stock, setStock] = useState(initial ? String(initial.stock) : '');
  const [minimum, setMinimum] = useState(initial ? String(initial.minimumStock ?? 0) : '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [imageUrl, setImageUrl] = useState(initial?.imageUrl ?? '');
  const [isActive, setIsActive] = useState(initial?.isActive ?? true);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const sale = Number(price), buy = cost.trim() ? Number(cost) : 0;
    const quantity = Number(stock), min = minimum.trim() ? Number(minimum) : 0;
    if (name.trim().length < 2 || !unit.trim() || !price.trim() || sale < 0.01 || sale > 1e9 ||
      !Number.isFinite(sale) || !/^\d+(\.\d{1,2})?$/.test(price) || buy < 0 || buy > 1e9 ||
      (cost.trim() && !/^\d+(\.\d{1,2})?$/.test(cost)) || !stock.trim() ||
      !Number.isInteger(quantity) || quantity < 0 || quantity > 1e6 || !Number.isInteger(min) || min < 0 || min > 1e6) {
      notifyPopup('Nhập tên, đơn vị, giá bán hợp lệ và tồn kho là số nguyên không âm.', { kind: 'warning' }); return;
    }
    if (imageUrl.trim()) {
      try { if (!['http:', 'https:'].includes(new URL(imageUrl).protocol)) throw new Error(); }
      catch { notifyPopup('URL ảnh phải dùng HTTP hoặc HTTPS.', { kind: 'warning' }); return; }
    }
    await onSave({ name: name.trim(), unit: unit.trim(), category: category.trim(), barcode: barcode.trim(),
      price: sale, costPrice: buy, stock: quantity, minimumStock: min,
      description: description.trim(), imageUrl: imageUrl.trim(), isActive });
  }
  return <form className="inventory-form-grid" onSubmit={(event) => void submit(event)} noValidate>
    <label>Tên sản phẩm<input value={name} maxLength={150} disabled={busy} required
      onChange={(event) => setName(event.target.value)} /></label>
    <label>Nhóm sản phẩm<input value={category} maxLength={80} disabled={busy}
      placeholder="Minibar, ăn uống, giặt ủi..." onChange={(event) => setCategory(event.target.value)} /></label>
    <label>Đơn vị tính<input value={unit} maxLength={30} disabled={busy}
      onChange={(event) => setUnit(event.target.value)} /></label>
    <label>Mã vạch (không bắt buộc)<input value={barcode} maxLength={80} disabled={busy}
      onChange={(event) => setBarcode(event.target.value)} /></label>
    <label>Giá bán (VNĐ)<input type="number" value={price} placeholder="Tự nhập giá bán" min="0.01" step="0.01"
      disabled={busy} onChange={(event) => setPrice(event.target.value)} /></label>
    <label>Giá vốn (VNĐ)<input type="number" value={cost} placeholder="Không bắt buộc" min="0" step="0.01"
      disabled={busy} onChange={(event) => setCost(event.target.value)} /></label>
    <label>Tồn kho<input type="number" value={stock} min="0" step="1" disabled={busy}
      onChange={(event) => setStock(event.target.value)} /></label>
    <label>Tồn kho tối thiểu<input type="number" value={minimum} min="0" step="1" disabled={busy}
      onChange={(event) => setMinimum(event.target.value)} /></label>
    <label className="wide">Ảnh sản phẩm (URL)<input value={imageUrl} disabled={busy}
      onChange={(event) => setImageUrl(event.target.value)} /></label>
    <label className="wide">Mô tả<textarea value={description} rows={3} maxLength={2000} disabled={busy}
      onChange={(event) => setDescription(event.target.value)} /></label>
    <label className="inventory-checkbox wide"><input type="checkbox" checked={isActive} disabled={busy}
      onChange={(event) => setIsActive(event.target.checked)} /> Cho phép bán / sử dụng</label>
    <footer className="sh-popup-actions wide"><button type="button" disabled={busy} onClick={onCancel}>Hủy</button>
      <button type="submit" disabled={busy} className="sh-button-primary">{busy ? 'Đang lưu...' : 'Lưu sản phẩm'}</button></footer>
  </form>;
}