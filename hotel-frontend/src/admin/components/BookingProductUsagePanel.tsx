import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import { savePendingVnpayPayment } from '../../services/vnpay-result.service';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './BookingProductUsagePanel.css';
import { useAuthStore } from '../../stores/auth.store';
import {
  formatBookingMoney,
  getAdminApiError,
  getBookingProducts,
  getMyBookingProducts,
  collectBookingProductCash,
  createProductVnpay,
  reconcileProductVnpay,
  recordBookingProduct,
  voidBookingProduct,
  type BookingProductUsage,
  type BookingProductsResponse,
} from '../services/admin.service';

interface Props {
  bookingId: string;
  blocked: boolean;
  customerMode?: boolean;
  onChanged?: () => void;
  onBusyChange?: (busy: boolean) => void;
}

interface GroupedUsageRow {
  key: string;
  productName: string;
  unit: string;
  unitPrice: string;
  quantity: number;
  amount: number;
  voided: boolean;
  rows: BookingProductUsage[];
}

function usageStatusLabel(row: Pick<BookingProductUsage, 'voidedAt' | 'payment'>) {
  if (row.voidedAt) return 'Đã hủy';
  if (row.payment?.status === 'SUCCESS') return 'Đã thanh toán';
  if (row.payment?.status === 'PENDING') return 'Đang chờ VNPay';
  if (row.payment?.status === 'REFUNDED') return 'Đã hoàn tiền';
  if (row.payment?.status === 'PARTIALLY_REFUNDED') return 'Hoàn tiền một phần';
  return 'Chưa thanh toán';
}

function groupUsageRows(rows: BookingProductUsage[]): GroupedUsageRow[] {
  const grouped = new Map<string, GroupedUsageRow>();
  for (const row of rows) {
    const key = JSON.stringify([row.productId, row.productName, row.unit, Number(row.unitPrice), row.voidedAt ? 'VOIDED' : usageStatusLabel(row)]);
    const existing = grouped.get(key);
    if (existing) {
      existing.quantity += row.quantity;
      existing.amount += Number(row.amount);
      existing.rows.push(row);
      continue;
    }
    grouped.set(key, {
      key,
      productName: row.productName,
      unit: row.unit,
      unitPrice: row.unitPrice,
      quantity: row.quantity,
      amount: Number(row.amount),
      voided: Boolean(row.voidedAt),
      rows: [row],
    });
  }
  return Array.from(grouped.values());
}

export default function BookingProductUsagePanel({
  bookingId,
  blocked,
  customerMode = false,
  onChanged,
  onBusyChange,
}: Props) {
  const role = useAuthStore((state) => state.user?.role);
  const [summary, setSummary] = useState<BookingProductsResponse | null>(null);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [, setError] = usePopupMessage('error');
  const [, setNotice] = usePopupMessage('success');
  const [reload, setReload] = useState(0);
  const [queryWait, setQueryWait] = useState(0);
  const writeLock = useRef(false);
  const requestId = useRef<string | null>(null);
  const cashRequestId = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setSummary(null);
    const load = customerMode ? getMyBookingProducts : getBookingProducts;
    void load(bookingId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSummary(result);
      })
      .catch((caught: unknown) => {
        if (!controller.signal.aborted) setError(getAdminApiError(caught));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [bookingId, reload, role, customerMode]);

  useEffect(() => {
    return () => onBusyChange?.(false);
  }, [onBusyChange]);

  useEffect(() => {
    if (queryWait <= 0) return;
    const timer = window.setTimeout(() => {
      setQueryWait((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [queryWait]);

  const canOperate =
    !customerMode && role === 'STAFF' &&
    summary?.booking.status === 'CHECKED_IN';
  const disabled = blocked || saving || loading;
  const selected = summary?.products.find((item) => item.id === productId);
  const groupedUsages = useMemo(() => groupUsageRows(summary?.data ?? []), [summary?.data]);

  function beginWrite() {
    writeLock.current = true;
    setSaving(true);
    onBusyChange?.(true);
    setError('');
    setNotice('');
  }

  function finishWrite() {
    writeLock.current = false;
    setSaving(false);
    onBusyChange?.(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || writeLock.current || !canOperate || !summary?.enabled) {
      return;
    }
    const count = Number(quantity);
    if (
      !selected || quantity.trim() === '' ||
      !Number.isInteger(count) || count < 1 || count > 1000
    ) {
      setError('Chọn sản phẩm và nhập số lượng từ 1 đến 1000.');
      return;
    }
    if (count > selected.stock) {
      setError(`Tồn kho hiện tại chỉ còn ${selected.stock} ${selected.unit}.`);
      return;
    }
    beginWrite();
    try {
      requestId.current ??= crypto.randomUUID();
      const result = await recordBookingProduct(bookingId, {
        productId,
        quantity: count,
        requestId: requestId.current,
      });
      setSummary(result);
      onChanged?.();
      setNotice(result.message ?? 'Đã ghi nhận sản phẩm.');
      requestId.current = null;
      setQuantity('1');
      setProductId('');
    } catch (caught: unknown) {
      // Giữ requestId để gửi lại không trừ tồn kho thêm lần nữa.
      setError(getAdminApiError(caught));
    } finally {
      finishWrite();
    }
  }

  async function handleVoid(id: string, name: string) {
    if (disabled || writeLock.current || !canOperate) return;
    if (!(await confirmPopup(`Hủy dòng “${name}” và hoàn lại tồn kho?`))) return;
    beginWrite();
    try {
      const result = await voidBookingProduct(bookingId, id);
      setSummary(result);
      onChanged?.();
      setNotice(result.message ?? 'Đã hủy dòng sản phẩm.');
    } catch (caught: unknown) {
      setError(getAdminApiError(caught));
    } finally {
      finishWrite();
    }
  }

  async function handleCash() {
    if (disabled || writeLock.current || !canOperate || summary?.pendingPayment) {
      return;
    }
    if (!(await confirmPopup(
      `Đã thu đủ ${formatBookingMoney(summary?.outstandingAmount ?? '0')} tiền sản phẩm?`,
    ))) return;
    beginWrite();
    try {
      cashRequestId.current ??= crypto.randomUUID();
      const result = await collectBookingProductCash(bookingId, cashRequestId.current);
      setSummary(result);
      onChanged?.();
      setNotice(result.message ?? 'Đã xác nhận thu tiền mặt.');
      cashRequestId.current = null;
    } catch (caught: unknown) {
      setError(getAdminApiError(caught));
    } finally {
      finishWrite();
    }
  }

  async function handleOnline() {
    if (
      disabled || writeLock.current || !customerMode || role !== 'CUSTOMER' ||
      summary?.booking.status !== 'CHECKED_IN'
    ) return;
    beginWrite();
    try {
      const result = await createProductVnpay(bookingId);
      savePendingVnpayPayment({
        paymentId: result.payment.id,
        bookingId: result.payment.bookingId,
        bookingCode: result.payment.bookingCode,
        transactionReference: result.payment.transactionReference,
        purpose: 'PRODUCT_USAGE',
      });
      window.location.assign(result.paymentUrl);
    } catch (caught: unknown) {
      setError(getAdminApiError(caught));
    } finally {
      finishWrite();
    }
  }

  async function handleReconcile() {
    const payment = summary?.pendingPayment;
    if (disabled || writeLock.current || !payment || queryWait > 0) return;
    beginWrite();
    setQueryWait(60);
    try {
      const result = await reconcileProductVnpay(payment.id);
      setNotice(result.message);
      const load = customerMode ? getMyBookingProducts : getBookingProducts;
      // Nạp lại số tiền và trạng thái từ DB sau khi đối soát.
      const updated = await load(bookingId);
      setSummary(updated);
      onChanged?.();
    } catch (caught: unknown) {
      setError(getAdminApiError(caught));
    } finally {
      finishWrite();
    }
  }

  return (
    <section className="admin-booking-products usage-panel" aria-label="Sản phẩm sử dụng">
      <div className="admin-booking-products-heading">
        <div>
          <h3>{customerMode ? 'Sản phẩm & dịch vụ đã sử dụng' : 'Sản phẩm khách sử dụng'}</h3>
          <p>Giá được lưu tại thời điểm ghi nhận.</p>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => { setReload((current) => current + 1); onChanged?.(); }}
        >
          Tải lại
        </button>
      </div>

      {loading && <p role="status">Đang tải sản phẩm...</p>}
      
      

      {!loading && summary && (
        <>
          {canOperate && summary.enabled && (
            <form className="admin-booking-products-form" onSubmit={handleSubmit}>
              <label>
                Sản phẩm
                <select
                  value={productId}
                  disabled={disabled}
                  required
                  onChange={(event) => {
                    setProductId(event.target.value);
                    requestId.current = null;
                    setError('');
                  }}
                >
                  <option value="">Chọn sản phẩm</option>
                  {summary.products.map((item) => (
                    <option key={item.id} value={item.id} disabled={item.stock < 1}>
                      {item.name} · {formatBookingMoney(item.price)}
                      {' '}· Còn {item.stock} {item.unit}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Số lượng
                <input
                  type="number"
                  min="1"
                  max={Math.min(1000, selected?.stock ?? 1000)}
                  step="1"
                  value={quantity}
                  disabled={disabled}
                  required
                  onChange={(event) => {
                    setQuantity(event.target.value);
                    requestId.current = null;
                    setError('');
                  }}
                />
              </label>
              <button
                type="submit"
                disabled={disabled || !selected || selected.stock < 1}
              >
                {saving ? 'Đang lưu...' : 'Ghi nhận'}
              </button>
            </form>
          )}

          {role === 'ADMIN' && <p>ADMIN xem lịch sử và tổng tiền sản phẩm.</p>}
          {role === 'STAFF' && !canOperate && (
            <p>Chỉ ghi nhận hoặc hủy sản phẩm khi khách đang lưu trú.</p>
          )}
          {!summary.enabled && (
            <p>Dịch vụ sản phẩm đang tắt. Lịch sử sử dụng vẫn được giữ lại.</p>
          )}
          {canOperate && summary.enabled && summary.products.length === 0 && (
            <p>Khách sạn chưa có sản phẩm đang bán.</p>
          )}

          {summary.data.length === 0 ? (
            <p>Chưa ghi nhận sản phẩm cho booking này.</p>
          ) : (
            <div className="admin-booking-table-scroll">
              <table className="admin-booking-products-table">
                <thead>
                  <tr>
                    <th>Sản phẩm</th>
                    <th>Đơn giá</th>
                    <th>Số lượng</th>
                    <th>Thành tiền</th>
                    <th>Trạng thái</th>
                    {!customerMode && <th>Thao tác</th>}
                  </tr>
                </thead>
                <tbody>
                  {groupedUsages.map((group) => {
                    const voidableRows = group.rows.filter(
                      (row) => !row.voidedAt && (!row.payment || row.payment.status === 'FAILED'),
                    );
                    const status = usageStatusLabel(group.rows[0]);
                    return (
                      <tr
                        key={group.key}
                        className={group.voided ? 'admin-booking-products-voided' : ''}
                      >
                        <td>
                          <div className="admin-booking-product-name">
                            <strong>{group.productName}</strong>
                          </div>
                        </td>
                        <td>{formatBookingMoney(group.unitPrice)}</td>
                        <td>{group.quantity} {group.unit}</td>
                        <td>{formatBookingMoney(String(group.amount))}</td>
                        <td><span className="usage-state" data-state={group.voided ? 'voided' : group.rows[0].payment?.status ?? 'unpaid'}>{status}</span></td>
                        {!customerMode && <td>
                          {canOperate && voidableRows.length === 1 && group.rows.length === 1 ? (
                            <button type="button" disabled={disabled} onClick={() => void handleVoid(voidableRows[0].id, group.productName)}>Hủy dòng</button>
                          ) : canOperate && voidableRows.length > 0 ? (
                            <details className="usage-detail"><summary>Chi tiết ({group.rows.length})</summary>
                              {group.rows.map(row => <div key={row.id} className="usage-detail-row">
                                <span>{row.quantity} {row.unit} · {formatBookingMoney(row.amount)}<small>{new Date(row.createdAt).toLocaleString('vi-VN')}</small></span>
                                {voidableRows.some(v => v.id === row.id) && <button type="button" disabled={disabled} onClick={() => void handleVoid(row.id, row.productName)}>Hủy</button>}
                              </div>)}
                            </details>
                          ) : '—'}
                        </td>}

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="usage-totals"><div className="admin-booking-products-total">
            <span>Tổng tiền sản phẩm</span>
            <strong>{formatBookingMoney(summary.totalAmount)}</strong>
          </div>
          <div className="admin-booking-products-total">
            <span>Đã thanh toán</span>
            <strong>{formatBookingMoney(summary.paidAmount)}</strong>
          </div>
          <div className="admin-booking-products-total">
            <span>Còn phải thanh toán</span>
            <strong>{formatBookingMoney(summary.outstandingAmount)}</strong>
          </div></div>

          {summary.pendingPayment && (
            <div>
              <p role="status">
                Có giao dịch VNPay{' '}
                {formatBookingMoney(summary.pendingPayment.amount)}
                {' '}đang chờ xác nhận. Không thu tiền mặt cho khoản này.
                {summary.pendingPayment.expiresAt &&
                  new Date(summary.pendingPayment.expiresAt).getTime() <=
                    Date.now() && (
                    <span>
                      {' '}Link đã hết hạn. Nhấn kiểm tra giao dịch để lấy
                      kết quả từ VNPay.
                    </span>
                  )}
              </p>
              <button
                type="button"
                disabled={disabled || queryWait > 0}
                onClick={() => void handleReconcile()}
              >
                {saving ? 'Đang xử lý...'
                  : queryWait > 0 ? `Kiểm tra lại sau ${queryWait}s`
                  : 'Kiểm tra giao dịch VNPay'}
              </button>
            </div>
          )}

          {canOperate && Number(summary.outstandingAmount) > 0 && (
            <button
              type="button"
              disabled={disabled || summary.pendingPayment !== null}
              onClick={() => void handleCash()}
            >
              Xác nhận đã thu tiền mặt sản phẩm
            </button>
          )}
          {customerMode && role === 'CUSTOMER' &&
            summary.booking.status === 'CHECKED_IN' &&
            Number(summary.outstandingAmount) > 0 && (
              <button
                type="button"
                disabled={disabled || Number(summary.outstandingAmount) < 5000 || Boolean(
                  summary.pendingPayment?.expiresAt &&
                  new Date(summary.pendingPayment.expiresAt).getTime() <= Date.now(),
                )}
                onClick={() => void handleOnline()}
              >
                {summary.pendingPayment ? 'Tiếp tục thanh toán VNPay'
                  : 'Thanh toán sản phẩm qua VNPay'}
              </button>
            )}
          {customerMode && Number(summary.outstandingAmount) > 0 &&
            Number(summary.outstandingAmount) < 5000 && (
              <p>Khoản dưới 5.000đ vui lòng thanh toán tiền mặt tại khách sạn.</p>
            )}
          <p className="admin-booking-hint">
            Tiền sản phẩm được thanh toán riêng với tiền phòng.
          </p>
        </>
      )}
    </section>
  );
}