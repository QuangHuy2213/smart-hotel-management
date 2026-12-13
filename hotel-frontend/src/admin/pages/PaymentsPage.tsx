import { BusinessHotelSelect } from '../../components/BusinessShared';
import { confirmPopup, usePopupMessage } from '../../components/RealtimeToast';
import { useAuthStore } from '../../stores/auth.store';

import { type FormEvent, useEffect, useRef, useState } from 'react';

import { createPortal } from 'react-dom';

import {
  BOOKING_STATUS_LABELS,
  formatBookingDate,
  formatBookingMoney,
  getAdminApiError,
  getManagementBooking,
  getManagementBookings,
  mergeManagementBooking,
  performBookingAction,
  type BookingListResponse,
  type ManagementBooking,
} from '../services/admin.service';

import './PaymentsPage.css';

/* ==================== CONSTANTS ==================== */

const PAGE_SIZE = 10;

const BOOKING_FILTERS = [
  ['', 'Tất cả booking'],
  ['CONFIRMED', 'Đã xác nhận'],
  ['CHECKED_IN', 'Đã nhận phòng'],
  ['CHECKED_OUT', 'Đã trả phòng'],
  ['PENDING_PAYMENT', 'Chờ thanh toán'],
  ['CANCELLED', 'Đã hủy'],
  ['EXPIRED', 'Hết hạn'],
];

const PAYMENT_METHODS: Record<string, string> = {
  CASH: 'Tiền mặt',
  VNPAY: 'VNPay',
  CARD: 'Thẻ',
  BANK_TRANSFER: 'Chuyển khoản',
};

const PAYMENT_STATUSES: Record<string, string> = {
  PENDING: 'Chờ thanh toán',
  SUCCESS: 'Thành công',
  FAILED: 'Thất bại',
  REFUNDED: 'Đã hoàn tiền',
  PARTIALLY_REFUNDED: 'Hoàn tiền một phần',
};

/* ==================== HELPERS ==================== */

function paymentMethodLabel(value: string | null): string {
  if (!value) {
    return 'Chưa có dữ liệu';
  }

  return PAYMENT_METHODS[value] ?? value;
}

function paymentStatusLabel(value: string | null): string {
  if (!value) {
    return 'Chưa có dữ liệu';
  }

  return PAYMENT_STATUSES[value] ?? value;
}

function bookingStatusLabel(value: string): string {
  return BOOKING_STATUS_LABELS[value] ?? value;
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  return date.toLocaleString('vi-VN');
}

function needsDetails(booking: ManagementBooking): boolean {
  return (
    booking.guestName === 'Chưa có thông tin' ||
    !booking.guestEmail ||
    !booking.paymentMethod ||
    !booking.paymentStatus
  );
}

/* ==================== COMPONENT ==================== */

export default function PaymentsPage() {
  /* ---------- FILTERS ---------- */

  const [searchInput, setSearchInput] = useState('');

  const [search, setSearch] = useState('');

  const [status, setStatus] = useState('');
  const [hotelFilter, setHotelFilter] = useState('');

  const [page, setPage] = useState(1);

  /* ---------- LIST ---------- */

  const [list, setList] = useState<BookingListResponse | null>(null);

  const [loading, setLoading] = useState(true);

  const [enriching, setEnriching] = useState(false);

  const [error, setError] = usePopupMessage('error');

  const [reload, setReload] = useState(0);

  /* ---------- POPUP ---------- */

  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [detail, setDetail] = useState<ManagementBooking | null>(null);

  const [detailLoading, setDetailLoading] = useState(false);

  const [detailError, setDetailError] = usePopupMessage('error');

  const [detailReload, setDetailReload] = useState(0);

  const [processing, setProcessing] = useState(false);

  const [, setNotice] = usePopupMessage('success');

  const modalRef = useRef<HTMLDivElement>(null);

  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const previousFocusRef = useRef<HTMLElement | null>(null);

  /* ==================== LOAD LIST ==================== */

  useEffect(() => {
    const controller = new AbortController();

    async function loadList() {
      setLoading(true);
      setEnriching(false);
      setError('');

      try {
        const result = await getManagementBookings(
          {
            page,
            limit: PAGE_SIZE,
            search: search || undefined,
            status: status || undefined,
            hotelId: hotelFilter || undefined,
          },
          controller.signal,
        );

        if (controller.signal.aborted) {
          return;
        }

        // Hiển thị kết quả ngay.
        setList(result);
        setLoading(false);

        if (page > 1 && result.meta.totalPages < page) {
          setPage(Math.max(1, result.meta.totalPages));

          return;
        }

        /*
         * Nếu API danh sách không có
         * thông tin khách hoặc thanh toán,
         * bổ sung từ API chi tiết.
         *
         * Chỉ gọi cho những booking
         * đang thiếu thông tin.
         */
        const incomplete = result.data.filter(needsDetails);

        if (incomplete.length === 0) {
          return;
        }

        setEnriching(true);

        // Giới hạn tối đa 3 request
        // chạy đồng thời.
        for (let index = 0; index < incomplete.length; index += 3) {
          if (controller.signal.aborted) {
            return;
          }

          const batch = incomplete.slice(index, index + 3);

          const updates = await Promise.all(
            batch.map(async (booking) => {
              try {
                const extra = await getManagementBooking(
                  booking.id,
                  controller.signal,
                );

                return {
                  id: booking.id,
                  detail: extra,
                };
              } catch {
                // Một booking lỗi không làm
                // hỏng toàn bộ danh sách.
                return null;
              }
            }),
          );

          if (controller.signal.aborted) {
            return;
          }

          setList((current) => {
            if (!current) {
              return current;
            }

            return {
              ...current,

              data: current.data.map((booking) => {
                const update = updates.find(
                  (item) => item?.id === booking.id,
                );

                if (!update) {
                  return booking;
                }

                return mergeManagementBooking(booking, update.detail);
              }),
            };
          });
        }
      } catch (caught: unknown) {
        if (!controller.signal.aborted) {
          setList(null);

          setError(getAdminApiError(caught));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setEnriching(false);
        }
      }
    }

    void loadList();

    return () => {
      controller.abort();
    };
  }, [page, search, status, hotelFilter, reload]);

  /* ==================== LOAD POPUP ==================== */

  useEffect(() => {
    if (!selectedId) {
      setDetailLoading(false);
      setDetailError('');
      return;
    }

    const controller = new AbortController();

    async function loadDetail() {
      setDetailLoading(true);
      setDetailError('');

      try {
        const result = await getManagementBooking(
          selectedId!,
          controller.signal,
        );

        if (controller.signal.aborted) {
          return;
        }

        setDetail((current) =>
          current?.id === result.id
            ? mergeManagementBooking(current, result)
            : result,
        );
      } catch (caught: unknown) {
        if (!controller.signal.aborted) {
          setDetailError(getAdminApiError(caught));
        }
      } finally {
        if (!controller.signal.aborted) {
          setDetailLoading(false);
        }
      }
    }

    void loadDetail();

    return () => {
      controller.abort();
    };
  }, [selectedId, detailReload]);

  /* ==================== POPUP BEHAVIOR ==================== */

  useEffect(() => {
    if (!selectedId) {
      return;
    }

    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = 'hidden';

    const frame = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!processing) {
          setSelectedId(null);
          setDetail(null);

          window.requestAnimationFrame(() => {
            previousFocusRef.current?.focus();
          });
        }

        return;
      }

      if (event.key !== 'Tab') {
        return;
      }

      const focusable = modalRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), ' +
          'a[href], ' +
          'input:not([disabled]), ' +
          '[tabindex]:not([tabindex="-1"])',
      );

      if (!focusable?.length) {
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;

      window.cancelAnimationFrame(frame);

      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedId, processing]);

  /* ==================== HANDLERS ==================== */

  function openDetail(booking: ManagementBooking, trigger: HTMLElement) {
    previousFocusRef.current = trigger;

    setDetail(booking);
    setDetailError('');
    setSelectedId(booking.id);
  }

  function closeDetail() {
    if (processing) {
      return;
    }

    setSelectedId(null);
    setDetail(null);
    setDetailError('');

    window.requestAnimationFrame(() => {
      previousFocusRef.current?.focus();
    });
  }

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const next = searchInput.trim();

    setPage(1);
    setSearch(next);
    closeDetail();

    if (next === search && page === 1) {
      setReload((current) => current + 1);
    }
  }

  function changeStatus(value: string) {
    setStatus(value);
    setPage(1);
    closeDetail();
  }

  function resetFilters() {
    setSearchInput('');
    setSearch('');
    setStatus('');
    setHotelFilter('');
    setPage(1);
    closeDetail();

    setReload((current) => current + 1);
  }

  function changePage(nextPage: number) {
    closeDetail();
    setPage(nextPage);
  }

  /* ==================== CASH PAYMENT ==================== */

  const canOperate = useAuthStore((state) => state.user?.role === 'STAFF');

  const canCompleteCash =
    canOperate &&
    !detailLoading &&
    !detailError &&
    detail?.status === 'CONFIRMED' &&
    detail.paymentMethod === 'CASH' &&
    detail.paymentStatus === 'PENDING';

  async function completeCashPayment() {
    if (!selectedId || !detail || !canCompleteCash || processing) {
      return;
    }

    const confirmed = (await confirmPopup(
      `Xác nhận đã thu tiền mặt?\n\n` +
        `Booking: ${detail.code}\n` +
        `Khách: ${detail.guestName}\n` +
        `Giá trị booking: ${formatBookingMoney(detail.totalAmount)}\n\n` +
        'Chỉ xác nhận khi đã nhận tiền.',
    ));

    if (!confirmed) {
      return;
    }

    setProcessing(true);
    setDetailError('');
    setNotice('');

    try {
      await performBookingAction(selectedId, 'payment/cash/complete');

      setNotice('Xác nhận thu tiền mặt thành công.');

      // Tải lại cả danh sách và popup.
      setReload((current) => current + 1);

      setDetailReload((current) => current + 1);
    } catch (caught: unknown) {
      setDetailError(getAdminApiError(caught));
    } finally {
      setProcessing(false);
    }
  }

  /* ==================== RENDER ==================== */

  return (
    <>
      <main className="admin-payments-page pms-page pms-payments">
        {/* HEADER */}

        <header className="admin-payments-heading">
          <div>
            

            <h1>Quản lý thanh toán</h1>

            <p>Tra cứu booking và xác nhận thanh toán tiền mặt.</p>
          </div>

          <button
            type="button"
            className="admin-payments-button"
            disabled={loading}
            onClick={() => setReload((current) => current + 1)}
          >
            Làm mới
          </button>
        </header>

        {/* FEEDBACK */}

        

        {/* FILTER */}

        <form className="admin-payments-filters" onSubmit={handleSearch}>
          <label>
            <span>Tìm kiếm booking</span>

            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Mã booking, tên khách hàng..."
            />
          </label>

          <label>
            <span>Trạng thái booking</span>

            <select
              value={status}
              onChange={(event) => changeStatus(event.target.value)}
            >
              {BOOKING_FILTERS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <BusinessHotelSelect value={hotelFilter} disabled={processing} onChange={(id) => {
            setHotelFilter(id); setPage(1); closeDetail();
          }} />
          <div className="admin-payments-filter-actions">
            <button
              type="submit"
              className="admin-payments-button admin-payments-button--primary"
            >
              Tìm kiếm
            </button>

            <button
              type="button"
              className="admin-payments-button"
              onClick={resetFilters}
            >
              Xóa lọc
            </button>
          </div>
        </form>

        {/* SUMMARY */}

        <div className="admin-payments-summary">
          <span>Tổng booking phù hợp:</span>

          <strong>{loading ? '...' : (list?.meta.total ?? '—')}</strong>

          {enriching && (
            <small role="status">
              Đang bổ sung thông tin khách hàng và thanh toán...
            </small>
          )}
        </div>

        {/* ERROR */}

        

        {/* LOADING */}

        {loading && (
          <div className="admin-payments-message" role="status">
            Đang tải dữ liệu...
          </div>
        )}

        {/* TABLE */}

        {!loading && !error && list && (
          <>
            {list.data.length === 0 ? (
              <div className="admin-payments-message">
                Không có booking phù hợp.
              </div>
            ) : (
              <div className="admin-payments-table-wrap">
                <table className="admin-payments-table">
                  <thead>
                    <tr>
                      <th>Mã booking</th>
                      <th>Khách hàng</th>
                      <th>Khách sạn</th>
                      <th>Phương thức</th>
                      <th>Thanh toán</th>
                      <th>Giá trị booking</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>

                  <tbody>
                    {list.data.map((booking) => (
                      <tr key={booking.id}>
                        <td>
                          <strong>{booking.code}</strong>

                          <small>{bookingStatusLabel(booking.status)}</small>
                        </td>

                        <td>
                          <strong>{booking.guestName}</strong>

                          {booking.guestEmail && (
                            <small>{booking.guestEmail}</small>
                          )}
                        </td>

                        <td>{booking.hotelName}</td>

                        <td>{paymentMethodLabel(booking.paymentMethod)}</td>

                        <td>
                          <span
                            className={
                              'admin-payments-status ' +
                              `admin-payments-status--${(
                                booking.paymentStatus ?? 'unknown'
                              ).toLowerCase()}`
                            }
                          >
                            {paymentStatusLabel(booking.paymentStatus)}
                          </span>
                        </td>

                        <td>{formatBookingMoney(booking.totalAmount)}</td>

                        <td>
                          <button
                            type="button"
                            className="admin-payments-button"
                            onClick={(event) =>
                              openDetail(booking, event.currentTarget)
                            }
                          >
                            Chi tiết
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* PAGINATION */}

            {list.meta.totalPages > 1 && (
              <nav className="admin-payments-pagination">
                <button
                  type="button"
                  className="admin-payments-button"
                  disabled={page <= 1}
                  onClick={() => changePage(page - 1)}
                >
                  Trang trước
                </button>

                <span>
                  Trang {list.meta.page}
                  {' / '}
                  {list.meta.totalPages}
                </span>

                <button
                  type="button"
                  className="admin-payments-button"
                  disabled={page >= list.meta.totalPages}
                  onClick={() => changePage(page + 1)}
                >
                  Trang sau
                </button>
              </nav>
            )}
          </>
        )}
      </main>

      {/* ==================== MODAL ==================== */}

      {selectedId &&
        createPortal(
          <div
            className="admin-payment-modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                closeDetail();
              }
            }}
          >
            <div
              ref={modalRef}
              className="admin-payment-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="admin-payment-modal-title"
              tabIndex={-1}
            >
              {/* MODAL HEADER */}

              <div className="admin-payment-modal-heading">
                <div>
                  

                  <h2 id="admin-payment-modal-title">Chi tiết thanh toán</h2>

                  <span>Booking: {detail?.code ?? selectedId}</span>
                </div>

                <button
                  ref={closeButtonRef}
                  type="button"
                  className="admin-payment-modal-close"
                  aria-label="Đóng popup"
                  disabled={processing}
                  onClick={closeDetail}
                >
                  ×
                </button>
              </div>

              <div className="admin-payment-modal-body">
                {/* DETAIL ERROR */}

                

                {detailLoading && (
                  <p role="status">Đang tải thông tin chi tiết...</p>
                )}

                {!detailLoading && detail && (
                  <>
                    {/* GUEST INFORMATION */}

                    <section className="admin-payment-modal-section">
                      <h3>Thông tin khách hàng</h3>

                      <div className="admin-payment-modal-grid">
                        <div>
                          <span>Họ và tên</span>

                          <strong>{detail.guestName}</strong>
                        </div>

                        <div>
                          <span>Email</span>

                          <strong>
                            {detail.guestEmail || 'API chưa cung cấp'}
                          </strong>
                        </div>

                        <div>
                          <span>Số điện thoại</span>

                          <strong>
                            {detail.guestPhone || 'API chưa cung cấp'}
                          </strong>
                        </div>

                        <div>
                          <span>Khách sạn</span>

                          <strong>{detail.hotelName}</strong>
                        </div>
                      </div>
                    </section>

                    {/* BOOKING INFORMATION */}

                    <section className="admin-payment-modal-section">
                      <h3>Thông tin đặt phòng</h3>

                      <div className="admin-payment-modal-grid">
                        <div>
                          <span>Trạng thái booking</span>

                          <strong>{bookingStatusLabel(detail.status)}</strong>
                        </div>

                        <div>
                          <span>Giá trị booking</span>

                          <strong>
                            {formatBookingMoney(detail.totalAmount)}
                          </strong>
                        </div>

                        <div>
                          <span>Nhận phòng</span>

                          <strong>{formatBookingDate(detail.checkIn)}</strong>
                        </div>

                        <div>
                          <span>Trả phòng</span>

                          <strong>
                            {formatBookingDate(detail.checkOut)}
                          </strong>
                        </div>

                        <div>
                          <span>Phòng</span>

                          <strong>
                            {detail.roomNumbers.join(', ') ||
                              'Chưa có dữ liệu'}
                          </strong>
                        </div>
                      </div>
                    </section>

                    {/* PAYMENT INFORMATION */}

                    <section className="admin-payment-modal-section">
                      <h3>Thông tin thanh toán</h3>

                      <div className="admin-payment-modal-grid">
                        <div>
                          <span>Phương thức</span>

                          <strong>
                            {paymentMethodLabel(detail.paymentMethod)}
                          </strong>
                        </div>

                        <div>
                          <span>Trạng thái</span>

                          <strong>
                            <span
                              className={
                                'admin-payments-status ' +
                                `admin-payments-status--${(
                                  detail.paymentStatus ?? 'unknown'
                                ).toLowerCase()}`
                              }
                            >
                              {paymentStatusLabel(detail.paymentStatus)}
                            </span>
                          </strong>
                        </div>

                        <div>
                          <span>Số tiền giao dịch mới nhất</span>

                          <strong>
                            {formatBookingMoney(detail.paymentAmount)}
                          </strong>
                        </div>

                        <div>
                          <span>Thời gian thanh toán</span>

                          <strong>{formatDateTime(detail.paidAt)}</strong>
                        </div>
                      </div>

                      {!detail.paymentMethod && (
                        <p className="admin-payment-modal-note">
                          API chưa trả về phương thức thanh toán của booking
                          này. Không thể xác định trạng thái giao dịch từ dữ
                          liệu hiện tại.
                        </p>
                      )}
                    </section>

                    {/* TRANSACTION RECORDS */}

                    {detail.payments.length > 0 && (
                      <section className="admin-payment-modal-section">
                        <h3>Giao dịch API cung cấp</h3>

                        <div className="admin-payment-modal-transactions">
                          {detail.payments.map((payment, index) => (
                            <div key={payment.id ?? index}>
                              <div>
                                <strong>
                                  {paymentMethodLabel(payment.method)}
                                </strong>

                                <span>
                                  {paymentStatusLabel(payment.status)}
                                </span>
                              </div>

                              <div>
                                <strong>
                                  {formatBookingMoney(payment.amount)}
                                </strong>

                                <span>
                                  {formatDateTime(payment.createdAt)}
                                </span>
                              </div>

                              {payment.transactionId && (
                                <small>
                                  Mã giao dịch: {payment.transactionId}
                                </small>
                              )}
                            </div>
                          ))}
                        </div>
                      </section>
                    )}
                  </>
                )}
              </div>

              {/* MODAL FOOTER */}

              <div className="admin-payment-modal-footer">
                {canCompleteCash && !detailLoading && (
                  <button
                    type="button"
                    className="admin-payments-button admin-payments-button--success"
                    disabled={processing}
                    onClick={() => {
                      void completeCashPayment();
                    }}
                  >
                    {processing
                      ? 'Đang xử lý...'
                      : 'Xác nhận đã thu tiền mặt'}
                  </button>
                )}

                <button
                  type="button"
                  className="admin-payments-button"
                  disabled={processing}
                  onClick={closeDetail}
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}