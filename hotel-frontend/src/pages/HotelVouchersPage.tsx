import VietnamDateField from '../components/VietnamDateField';
import SearchableHotelSelect from '../components/SearchableHotelSelect';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useAuthStore } from '../stores/auth.store';
import { getAdminHotels, type AdminHotel } from '../admin/services/hotel-admin.service';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import {
  createVoucher,
  disableVoucher,
  deleteVoucher,
  listVouchers,
  updateVoucher,
  voucherDateInput,
  voucherMoney,
  voucherState,
  voucherTime,
  type HotelVoucher,
  type VoucherList,
  type VoucherTerms,
  type VoucherType,
} from '../services/vouchers.service';
import './HotelVouchersPage.css';

interface FormValues {
  code: string;
  title: string;
  discountType: VoucherType;
  discountValue: string;
  minSubtotal: string;
  maxDiscount: string;
  minNights: string;
  startsAt: string;
  endsAt: string;
  usageLimit: string;
  perUserLimit: string;
  isActive: boolean;
}
function initialValues(row: HotelVoucher | null): FormValues {
  return row
    ? {
        code: row.code,
        title: row.title,
        discountType: row.discountType,
        discountValue: row.discountValue,
        minSubtotal: row.minSubtotal,
        maxDiscount: row.maxDiscount ?? '',
        minNights: String(row.minNights),
        startsAt: voucherDateInput(row.startsAt),
        endsAt: voucherDateInput(row.endsAt),
        usageLimit: String(row.usageLimit),
        perUserLimit: String(row.perUserLimit),
        isActive: row.isActive,
      }
    : {
        code: '',
        title: '',
        discountType: 'PERCENT',
        discountValue: '',
        minSubtotal: '',
        maxDiscount: '',
        minNights: '1',
        startsAt: voucherDateInput(new Date().toISOString()),
        endsAt: '',
        usageLimit: '',
        perUserLimit: '1',
        isActive: true,
      };
}

export default function HotelVouchersPage() {
  const isStaff = useAuthStore((state) => state.user?.role === 'STAFF');
  const [hotels, setHotels] = useState<AdminHotel[]>([]);
  const [hotelId, setHotelId] = useState('');
  const [hotelsLoading, setHotelsLoading] = useState(true);
  const [data, setData] = useState<VoucherList | null>(null);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [state, setState] = useState('');
  const [search, setSearch] = useState('');
  const [keyword, setKeyword] = useState('');
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<{ row: HotelVoucher | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState<FormValues>(() => initialValues(null));
  useEffect(() => {
    const controller = new AbortController();
    setHotelsLoading(true);
    void (async () => {
      const first = await getAdminHotels({ page: 1, limit: 50 }, controller.signal);
      const rows = [...first.data];
      for (let next = 2; next <= first.meta.totalPages; next++) {
        rows.push(
          ...(await getAdminHotels({ page: next, limit: 50 }, controller.signal)).data,
        );
      }
      if (!controller.signal.aborted) {
        setHotels(rows);
        if (isStaff) setHotelId(rows[0]?.id ?? '');
      }
    })()
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setHotelsLoading(false);
      });
    return () => controller.abort();
  }, [isStaff]);
  useEffect(() => {
    setData(null);
    if (hotelsLoading || (isStaff && !hotelId)) return;
    const controller = new AbortController();
    setLoading(true);
    void listVouchers(
      {
        ...(hotelId && { hotelId }),
        page,
        limit: 12,
        ...(state && { state }),
        ...(keyword && { search: keyword }),
      },
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) {
          if (page > Math.max(1, result.meta.totalPages))
            setPage(Math.max(1, result.meta.totalPages));
          else setData(result);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hotelId, isStaff, hotelsLoading, page, state, keyword, reload]);
  function edit(row: HotelVoucher | null) {
    setValues(initialValues(row));
    setDialog({ row });
  }
  async function pause(row: HotelVoucher) {
    if (
      busy ||
      !(await confirmPopup(
        `Tạm ngưng mã ${row.code} cho lượt đặt mới? Booking đã giữ mã vẫn giữ mức giá đã chốt.`,
      ))
    )
      return;
    setBusy(true);
    try {
      const result = await disableVoucher(row.id);
      notifyPopup(result.message, { kind: 'success' });
      setReload((value) => value + 1);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: HotelVoucher) {
    if (busy || !(await confirmPopup(`Xóa mã ${row.code}? Chỉ mã chưa liên kết đặt phòng hoặc đổi điểm mới được xóa.`, { confirmLabel: 'Xóa' }))) return;
    setBusy(true);
    try {
      const result = await deleteVoucher(row.id);
      notifyPopup(result.message, { kind: 'success' });
      setReload(v => v + 1);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally { setBusy(false); }
  }
  async function copy(code: string) {
    try {
      if (!navigator.clipboard)
        throw new Error(
          'Trình duyệt chưa hỗ trợ sao chép tự động; hãy chọn mã và copy thủ công.',
        );
      await navigator.clipboard.writeText(code);
      notifyPopup(`Đã sao chép ${code}`, { kind: 'success' });
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    }
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !dialog || !isStaff) return;
    const numeric = (value: string) => /^\d{1,12}(\.\d{1,2})?$/.test(value);
    const limit = Number(values.usageLimit),
      userLimit = Number(values.perUserLimit),
      nights = Number(values.minNights);
    if (
      !/^[A-Z0-9_-]{4,24}$/.test(values.code.trim().toUpperCase()) ||
      values.title.trim().length < 2
    ) {
      notifyPopup('Nhập tên ưu đãi và mã gồm 4–24 chữ, số, gạch ngang hoặc gạch dưới.', {
        kind: 'warning',
      });
      return;
    }
    if (
      !numeric(values.discountValue) ||
      Number(values.discountValue) <= 0 ||
      (values.discountType === 'PERCENT' && Number(values.discountValue) > 99) ||
      (values.minSubtotal !== '' && !numeric(values.minSubtotal)) ||
      (values.discountType === 'PERCENT' &&
        values.maxDiscount !== '' &&
        (!numeric(values.maxDiscount) || Number(values.maxDiscount) <= 0))
    ) {
      notifyPopup('Nhập mức giảm hợp lệ; giảm phần trăm lớn hơn 0 và tối đa 99%.', {
        kind: 'warning',
      });
      return;
    }
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 1000000 ||
      !Number.isInteger(userLimit) ||
      userLimit < 1 ||
      userLimit > limit ||
      !Number.isInteger(nights) ||
      nights < 1 ||
      nights > 30
    ) {
      notifyPopup('Kiểm tra tổng lượt, lượt mỗi khách và số đêm tối thiểu.', {
        kind: 'warning',
      });
      return;
    }
    const start = new Date(`${values.startsAt}:00+07:00`),
      end = new Date(`${values.endsAt}:00+07:00`);
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      end <= start
    ) {
      notifyPopup('Ngày kết thúc phải sau ngày bắt đầu; nhập giờ Việt Nam.', {
        kind: 'warning',
      });
      return;
    }
    const terms: VoucherTerms = {
      title: values.title.trim(),
      discountType: values.discountType,
      discountValue: values.discountValue,
      minSubtotal: values.minSubtotal || '0',
      maxDiscount:
        values.discountType === 'PERCENT' && values.maxDiscount
          ? values.maxDiscount
          : null,
      minNights: nights,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      usageLimit: limit,
      perUserLimit: userLimit,
      isActive: values.isActive,
    };
    setBusy(true);
    try {
      const result = dialog.row
        ? await updateVoucher(dialog.row.id, { ...terms, revision: dialog.row.revision })
        : await createVoucher({
            ...terms,
            hotelId,
            code: values.code.trim().toUpperCase(),
          });
      notifyPopup(result.message, { kind: 'success' });
      setDialog(null);
      setReload((value) => value + 1);
    } catch (error) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }
  const hotelName =
    hotels.find((hotel) => hotel.id === hotelId)?.name ?? 'Tất cả khách sạn';
  return (
    <main className="hv-page pms-page pms-vouchers">
      <header className="hv-hero">
        <div>
          
          <h1>
            {isStaff ? 'Khuyến mãi & mã giảm giá' : 'Giám sát khuyến mãi khách sạn'}
          </h1>
          <span>
            {isStaff
              ? 'Tạo ưu đãi có hạn mức và theo dõi lượt đặt của khách.'
              : 'Xem điều kiện, lượt sử dụng và mức giảm do từng khách sạn cung cấp.'}
          </span>
        </div>
        <div className="hv-actions">
          <button
            type="button"
            className="hv-secondary"
            disabled={loading || busy}
            onClick={() => setReload((value) => value + 1)}
          >
            ↻ Làm mới
          </button>
          {isStaff && (
            <button
              type="button"
              disabled={!hotelId || busy || hotelsLoading}
              onClick={() => edit(null)}
            >
              ＋ Tạo mã giảm giá
            </button>
          )}
        </div>
      </header>
      <form
        className="hv-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setKeyword(search.trim());
          setPage(1);
        }}
      >
        <label>
          Khách sạn
          <SearchableHotelSelect
            value={hotelId}
            disabled={busy}
            onChange={(event) => {
              setHotelId(event.target.value);
              setPage(1);
            }}
          >
            {!isStaff && <option value="">Tất cả khách sạn</option>}
            {isStaff && !hotels.length && (
              <option value="">Chưa có khách sạn được cấp quyền</option>
            )}
            {hotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </SearchableHotelSelect>
        </label>
        <label>
          Trạng thái
          <select
            value={state}
            onChange={(event) => {
              setState(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Tất cả trạng thái</option>
            <option value="LIVE">Trong thời gian áp dụng</option>
            <option value="UPCOMING">Sắp diễn ra</option>
            <option value="ENDED">Hết hạn</option>
            <option value="INACTIVE">Tạm ngưng</option>
          </select>
        </label>
        <label>
          Tìm mã / tên ưu đãi
          <input
            value={search}
            maxLength={100}
            placeholder="Ví dụ: HE2026"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <button type="submit" disabled={loading}>
          Tìm kiếm
        </button>
      </form>
      <nav className="voy-voucher-tabs" aria-label="Lọc chương trình ưu đãi">
        {([['', 'Tất cả'], ['LIVE', 'Đang áp dụng'], ['UPCOMING', 'Sắp diễn ra'],
          ['ENDED', 'Hết hạn'], ['INACTIVE', 'Tạm ngưng']] as const).map(([value, label]) =>
          <button type="button" key={value} aria-pressed={state === value} disabled={busy}
            onClick={() => { setState(value); setPage(1); }}>{label}</button>)}
      </nav>
      <div className="hv-metrics">
        <article>
          <span>Mã khớp bộ lọc</span>
          <strong>{data?.meta.total ?? '—'}</strong>
        </article>
        <article>
          <span>Còn lượt dùng · trang này</span>
          <strong>
            {data?.data.filter((row) => voucherState(row).tone === 'live').length ?? '—'}
          </strong>
        </article>
        <article>
          <span>Booking xác nhận · trang này</span>
          <strong>
            {data?.data.reduce((sum, row) => sum + row.usedCount, 0) ?? '—'}
          </strong>
        </article>
        <article>
          <span>Lượt đang giữ · trang này</span>
          <strong>
            {data?.data.reduce((sum, row) => sum + row.reservedCount, 0) ?? '—'}
          </strong>
        </article>
      </div>
      <p className="hv-help">
        Mỗi lượt tính theo một booking. Hold chưa thanh toán hết hạn sẽ trả lượt; VNPay
        đang chờ kết quả vẫn tạm giữ lượt để tránh dùng vượt hạn mức.
      </p>
      {loading || hotelsLoading ? (
        <p className="hv-empty" role="status">
          Đang tải ưu đãi...
        </p>
      ) : !data ? (
        <p className="hv-empty">Chưa có dữ liệu. Chọn khách sạn hoặc nhấn Làm mới.</p>
      ) : !data.data.length ? (
        <div className="hv-empty">
          <h2>Chưa có mã khớp bộ lọc</h2>
          <p>
            {isStaff
              ? 'Tạo mã đầu tiên và chia sẻ cho khách nhập ở bước thanh toán.'
              : 'Ưu đãi sẽ hiển thị khi STAFF tạo mã tại khách sạn.'}
          </p>
        </div>
      ) : (
        <section className="hv-grid">
          {data.data.map((row) => {
            const status = voucherState(row);
            return (
              <article key={row.id} className="hv-card">
                <div className="hv-card-top">
                  <span className={`hv-badge hv-${status.tone}`}>{status.label}</span>
                  <span>{row.hotel.name}</span>
                </div>
                <h2>
                  {row.discountType === 'PERCENT'
                    ? `${Number(row.discountValue)}%`
                    : voucherMoney(row.discountValue)}
                  <small>giảm tiền phòng</small>
                </h2>
                <h3>{row.title}</h3>
                <div className="hv-code">
                  <code>{row.code}</code>
                  <button
                    type="button"
                    className="hv-secondary"
                    onClick={() => void copy(row.code)}
                  >
                    Sao chép
                  </button>
                </div>
                <dl className="hv-terms">
                  <div>
                    <dt>Tiền phòng tối thiểu</dt>
                    <dd>{voucherMoney(row.minSubtotal)}</dd>
                  </div>
                  <div>
                    <dt>Giảm tối đa</dt>
                    <dd>
                      {row.maxDiscount ? voucherMoney(row.maxDiscount) : 'Theo mức giảm'}
                    </dd>
                  </div>
                  <div>
                    <dt>Lưu trú tối thiểu</dt>
                    <dd>{row.minNights} đêm</dd>
                  </div>
                  <div>
                    <dt>Mỗi khách</dt>
                    <dd>{row.perUserLimit} lượt</dd>
                  </div>
                  <div>
                    <dt>Hiệu lực từ</dt>
                    <dd>{voucherTime(row.startsAt)}</dd>
                  </div>
                  <div>
                    <dt>Đến</dt>
                    <dd>{voucherTime(row.endsAt)}</dd>
                  </div>
                </dl>
                <div className="hv-quota">
                  <strong>
                    {row.remaining}/{row.usageLimit} lượt còn lại
                  </strong>
                  <span>
                    {row.usedCount} xác nhận · {row.reservedCount} đang giữ
                  </span>
                </div>
                <p className="hv-discount-total">
                  Giảm trên booking xác nhận:{' '}
                  <b>{voucherMoney(row.discountOnConfirmed)}</b>
                </p>
                {isStaff && (
                  <footer>
                    <button
                      type="button"
                      className="hv-secondary"
                      disabled={busy}
                      onClick={() => edit(row)}
                    >
                      Chỉnh sửa / bật lại
                    </button>
                    <button
                      type="button"
                      className="hv-danger"
                      disabled={busy || !row.isActive}
                      onClick={() => void pause(row)}
                    >
                       Tạm ngưng
                     </button>
                     <button type="button" className="hv-danger" disabled={busy || row.usedCount > 0 || row.reservedCount > 0} onClick={() => void remove(row)}>Xóa</button>
                  </footer>
                )}
              </article>
            );
          })}
        </section>
      )}
      {data && data.meta.totalPages > 1 && (
        <nav className="hv-pagination" aria-label="Phân trang ưu đãi">
          <button
            type="button"
            className="hv-secondary"
            disabled={page <= 1 || loading}
            onClick={() => setPage((value) => value - 1)}
          >
            ← Trước
          </button>
          <span>
            Trang {page}/{data.meta.totalPages}
          </span>
          <button
            type="button"
            className="hv-secondary"
            disabled={page >= data.meta.totalPages || loading}
            onClick={() => setPage((value) => value + 1)}
          >
            Sau →
          </button>
        </nav>
      )}
      {dialog && (
        <PopupDialog
          title={dialog.row ? `Sửa ưu đãi ${dialog.row.code}` : 'Tạo mã giảm giá'}
          busy={busy}
          onClose={() => setDialog(null)}
        >
          <form className="hv-form" noValidate onSubmit={(event) => void save(event)}>
            <p className="hv-help">
              {dialog.row?.hotel.name ?? hotelName}. Thời gian nhập theo giờ Việt Nam.
              Thay đổi chỉ dùng cho lượt đặt mới.
            </p>
            <div className="hv-form-grid">
              <label className="hv-wide">
                Tên ưu đãi
                <input
                  value={values.title}
                  maxLength={150}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, title: event.target.value })
                  }
                  placeholder="Ví dụ: Ưu đãi đặt phòng mùa hè"
                />
              </label>
              <label className="hv-wide">
                Mã khách nhập
                <div className="hv-input-action">
                  <input
                    value={values.code}
                    maxLength={24}
                    disabled={busy || Boolean(dialog.row)}
                    onChange={(event) =>
                      setValues({ ...values, code: event.target.value.toUpperCase() })
                    }
                    placeholder="Ví dụ: HE2026"
                  />
                  {!dialog.row && (
                    <button
                      type="button"
                      className="hv-secondary"
                      disabled={busy}
                      onClick={() =>
                        setValues({
                          ...values,
                          code: `SH-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
                        })
                      }
                    >
                      Tạo mã
                    </button>
                  )}
                </div>
              </label>
              <label>
                Hình thức giảm
                <select
                  value={values.discountType}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({
                      ...values,
                      discountType: event.target.value as VoucherType,
                      maxDiscount: '',
                    })
                  }
                >
                  <option value="PERCENT">Phần trăm (%)</option>
                  <option value="FIXED">Số tiền (VNĐ)</option>
                </select>
              </label>
              <label>
                Mức giảm
                <input
                  type="number"
                  step="0.01"
                  value={values.discountValue}
                  disabled={busy}
                  placeholder="Tự nhập mức giảm"
                  onChange={(event) =>
                    setValues({ ...values, discountValue: event.target.value })
                  }
                />
              </label>
              <label>
                Tiền phòng tối thiểu (VNĐ)
                <input
                  type="number"
                  step="0.01"
                  value={values.minSubtotal}
                  disabled={busy}
                  placeholder="Để trống: không yêu cầu"
                  onChange={(event) =>
                    setValues({ ...values, minSubtotal: event.target.value })
                  }
                />
              </label>
              <label>
                Giảm tối đa (VNĐ)
                <input
                  type="number"
                  step="0.01"
                  value={values.maxDiscount}
                  disabled={busy || values.discountType !== 'PERCENT'}
                  placeholder="Không bắt buộc với giảm %"
                  onChange={(event) =>
                    setValues({ ...values, maxDiscount: event.target.value })
                  }
                />
              </label>
              <label>
                Bắt đầu
                <VietnamDateField
                  withTime
                  value={values.startsAt}
                  disabled={busy}
                  onChange={(startsAt) => setValues(old => ({ ...old, startsAt }))}
                />
              </label>
              <label>
                Kết thúc
                <VietnamDateField
                  withTime
                  value={values.endsAt}
                  disabled={busy}
                  onChange={(endsAt) => setValues(old => ({ ...old, endsAt }))}
                />
              </label>
              <label>
                Tổng lượt
                <input
                  type="number"
                  step="1"
                  value={values.usageLimit}
                  disabled={busy}
                  placeholder="Tự nhập tổng lượt"
                  onChange={(event) =>
                    setValues({ ...values, usageLimit: event.target.value })
                  }
                />
              </label>
              <label>
                Lượt mỗi khách
                <input
                  type="number"
                  step="1"
                  value={values.perUserLimit}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, perUserLimit: event.target.value })
                  }
                />
              </label>
              <label>
                Số đêm tối thiểu
                <input
                  type="number"
                  step="1"
                  value={values.minNights}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, minNights: event.target.value })
                  }
                />
              </label>
              <label className="hv-check">
                <input
                  type="checkbox"
                  checked={values.isActive}
                  disabled={busy}
                  onChange={(event) =>
                    setValues({ ...values, isActive: event.target.checked })
                  }
                />
                Cho phép áp dụng
              </label>
            </div>
            <div className="hv-actions hv-form-actions">
              <button
                type="button"
                className="hv-secondary"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                Hủy
              </button>
              <button type="submit" disabled={busy}>
                {busy ? 'Đang lưu...' : dialog.row ? 'Lưu thay đổi' : 'Tạo ưu đãi'}
              </button>
            </div>
          </form>
        </PopupDialog>
      )}
    </main>
  );
}