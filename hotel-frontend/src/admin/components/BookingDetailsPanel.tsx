
import BookingRepresentativesDialog from '../../components/BookingRepresentativesDialog';
import BookingGuestsPanel from './BookingGuestsPanel';
import { Link } from 'react-router-dom';
import {
  PopupDialog,
  usePopupMessage,
} from '../../components/RealtimeToast';
import BookingProductUsagePanel from './BookingProductUsagePanel';
import { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../stores/auth.store';

import {
  BOOKING_STATUS_LABELS,
  formatBookingDate,
  formatBookingMoney,
  getAdminApiError,
  reconcileVnpayPayment,
  type BookingAction,
  type ManagementBooking,
} from '../services/admin.service';

import './BookingDetailsPanel.css';

/* =====================================================
   TYPES
===================================================== */

interface Props {
  booking: ManagementBooking | null;
  loading: boolean;
  error: string;
  working: boolean;

  onProductsBusyChange?: (busy: boolean) => void;

  onClose: () => void;
  onRetry: () => void;

  onAction: (
    action: BookingAction,
    label: string,
  ) => void;
}

/* =====================================================
   BOOKING DETAILS PANEL
===================================================== */

export default function BookingDetailsPanel({
  booking,
  loading,
  error,
  working,
  onProductsBusyChange,
  onClose,
  onRetry,
  onAction,
}: Props) {
  const role = useAuthStore(
    (state) => state.user?.role,
  );

  const [querying, setQuerying] =
    useState(false);

  const [queryWait, setQueryWait] =
    useState(0);

  const [, setQueryError] =
    usePopupMessage('error');

  const [, setQueryNotice] =
    usePopupMessage('success');

  const queryLock = useRef(false);

  const queryVersion = useRef(0);

  const queryController =
    useRef<AbortController | null>(null);

  /* =====================================================
     RESET QUERY STATE
  ===================================================== */

  useEffect(() => {
    queryVersion.current += 1;

    setQuerying(false);
    setQueryWait(0);
    setQueryError('');
    setQueryNotice('');

    return () => {
      queryVersion.current += 1;

      queryController.current?.abort();

      if (queryLock.current) {
        onProductsBusyChange?.(false);
      }

      queryLock.current = false;
    };
  }, [
    booking?.id,
    onProductsBusyChange,
  ]);

  /* =====================================================
     QUERY COUNTDOWN
  ===================================================== */

  useEffect(() => {
    if (queryWait <= 0) return;

    const timer = window.setTimeout(() => {
      setQueryWait(
        (value) => Math.max(0, value - 1),
      );
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [queryWait]);

  /* =====================================================
     PERMISSIONS
  ===================================================== */

  const isStaff = role === 'STAFF';

  const canOperate =
    isStaff &&
    booking?.origin !== 'FRONT_DESK';

  const detailReady =
    !loading &&
    !error &&
    booking !== null;

  const pendingVnpay =
    booking?.payments.find(
      (payment) =>
        payment.id &&
        payment.method === 'VNPAY' &&
        payment.status === 'PENDING',
    );

  /* =====================================================
     RECONCILE VNPAY
  ===================================================== */

  async function handleReconcile(): Promise<void> {
    if (
      !pendingVnpay?.id ||
      !detailReady ||
      working ||
      queryLock.current ||
      queryWait > 0 ||
      (role !== 'ADMIN' && role !== 'STAFF')
    ) {
      return;
    }

    const version = queryVersion.current;

    const controller = new AbortController();

    queryController.current = controller;

    queryLock.current = true;

    setQuerying(true);

    setQueryWait(60);

    setQueryError('');

    setQueryNotice('');

    onProductsBusyChange?.(true);

    try {
      const result =
        await reconcileVnpayPayment(
          pendingVnpay.id,
          controller.signal,
        );

      if (
        queryVersion.current !== version ||
        controller.signal.aborted
      ) {
        return;
      }

      setQueryNotice(result.message);

      onRetry();
    } catch (caught: unknown) {
      if (
        queryVersion.current === version &&
        !controller.signal.aborted
      ) {
        setQueryError(
          getAdminApiError(caught),
        );
      }
    } finally {
      if (queryVersion.current === version) {
        queryLock.current = false;

        setQuerying(false);

        onProductsBusyChange?.(false);
      }
    }
  }

  /* =====================================================
     AVAILABLE ACTIONS
  ===================================================== */

  const canCollectCash =
    canOperate &&
    detailReady &&
    booking?.status === 'CONFIRMED' &&
    booking.paymentMethod === 'CASH' &&
    booking.paymentStatus === 'PENDING';

  const canCheckIn =
    canOperate &&
    detailReady &&
    booking?.status === 'CONFIRMED' &&
    !(
      booking.paymentMethod === 'CASH' &&
      booking.paymentStatus === 'PENDING'
    );

  const canCheckOut =
    canOperate &&
    detailReady &&
    booking?.status === 'CHECKED_IN';

  /* =====================================================
     HANDLE BOOKING ACTION
  ===================================================== */

  function handleAction(
    action: BookingAction,
    label: string,
  ): void {
    if (
      !canOperate ||
      !detailReady ||
      working
    ) {
      return;
    }

    const allowed =
      (
        action === 'payment/cash/complete' &&
        canCollectCash
      ) ||
      (
        action === 'check-in' &&
        canCheckIn
      ) ||
      (
        action === 'check-out' &&
        canCheckOut
      );

    if (allowed) {
      onAction(action, label);
    }
  }

  /* =====================================================
     BOOKING CONTENT
  ===================================================== */

  const content = (
    <section
      className={
        `admin-booking-detail voy-management-detail${
          isStaff
            ? ' voy-booking-detail-popup'
            : ''
        }`
      }
      aria-label="Chi tiết booking"
    >

      {/* Tiêu đề cũ chỉ sử dụng ở ADMIN */}

      {!isStaff && (
        <div className="admin-booking-detail-heading">
          <div>
            <span className="voy-eyebrow">
              VOYNESTA · CHI TIẾT ĐẶT PHÒNG
            </span>

            <h2>
              {booking?.code || 'Chi tiết đặt phòng'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={working || querying}
          >
            Đóng
          </button>
        </div>
      )}

      {/* Loading */}

      {loading && (
        <p
          className="admin-booking-loading"
          role="status"
        >
          Đang tải chi tiết...
        </p>
      )}

      {/* Error */}

      {!loading && error && (
        <div
          className="admin-booking-error"
          role="alert"
        >
          <span>{error}</span>

          <button
            type="button"
            onClick={onRetry}
            disabled={working || querying}
          >
            Thử lại
          </button>
        </div>
      )}

      {/* Booking details */}

      {detailReady && booking && (
        <>

          {/* Thông tin đặt phòng */}

          <div className="admin-booking-detail-grid">

            <div>
              <span>Mã booking</span>

              <strong>
                {booking.code}
              </strong>
            </div>

            <div>
              <span>Trạng thái</span>

              <strong>
                {
                  BOOKING_STATUS_LABELS[
                    booking.status
                  ] ?? booking.status
                }
              </strong>
            </div>

            <div>
              <span>Khách hàng</span>

              <strong>
                {booking.guestName}
              </strong>
            </div>

            <div>
              <span>Email</span>

              <strong>
                {booking.guestEmail || '—'}
              </strong>
            </div>

            <div>
              <span>Khách sạn</span>

              <strong>
                {booking.hotelName}
              </strong>
            </div>

            <div>
              <span>Nhận phòng</span>

              <strong>
                {formatBookingDate(
                  booking.checkIn,
                )}
              </strong>
            </div>

            <div>
              <span>Trả phòng</span>

              <strong>
                {formatBookingDate(
                  booking.checkOut,
                )}
              </strong>
            </div>

            <div>
              <span>Hình thức thanh toán</span>

              <strong>
                {booking.paymentMethod ?? '—'}
              </strong>
            </div>

            <div>
              <span>Trạng thái thanh toán</span>

              <strong>
                {booking.paymentStatus ?? '—'}
              </strong>
            </div>

            <div>
              <span>Tổng tiền phòng</span>

              <strong>
                {formatBookingMoney(
                  booking.totalAmount,
                )}
              </strong>
            </div>

            <div>
              <span>Phòng</span>

              <strong>
                {
                  booking.roomNumbers.join(', ') ||
                  'Chưa có thông tin'
                }
              </strong>
            </div>

          </div>

          {/* Kiểm tra giao dịch VNPay */}

          {pendingVnpay?.id &&
            (role === 'ADMIN' || isStaff) && (
              <div className="admin-booking-actions">

                <button
                  type="button"
                  disabled={
                    working ||
                    querying ||
                    queryWait > 0
                  }
                  onClick={() =>
                    void handleReconcile()
                  }
                >
                  {
                    querying
                      ? 'Đang hỏi VNPay...'
                      : queryWait > 0
                        ? `Kiểm tra lại sau ${queryWait}s`
                        : 'Kiểm tra thanh toán tiền phòng VNPay'
                  }
                </button>

              </div>
            )}

          {/* Các chức năng quản lý booking */}

          <div className="admin-booking-actions">

            {isStaff &&
              booking.origin === 'FRONT_DESK' && (
                <Link
                  to={
                    `/partner/rooms?bookingId=${
                      encodeURIComponent(
                        booking.id,
                      )
                    }`
                  }
                >
                  Mở lễ tân · Tạm ứng / Thu tiền / Gia hạn
                </Link>
              )}

            <Link
              to={
                `/invoices/${
                  encodeURIComponent(
                    booking.id,
                  )
                }`
              }
            >
              Xem / in chứng từ PDF
            </Link>

            <BookingRepresentativesDialog
              bookingId={booking.id}
              disabled={working || querying}
              onChanged={onRetry}
            />

            <BookingGuestsPanel
              key={booking.id}
              bookingId={booking.id}
              blocked={working || querying}
            />

          </div>

          {/* Sản phẩm khách sử dụng */}

          <BookingProductUsagePanel
            key={`${booking.id}:${booking.status}`}
            bookingId={booking.id}
            blocked={working}
            onBusyChange={onProductsBusyChange}
          />

          {/* Các thao tác vận hành */}

          <div className="admin-booking-actions">

            {canCollectCash && (
              <button
                type="button"
                disabled={working}
                onClick={() =>
                  handleAction(
                    'payment/cash/complete',
                    'Xác nhận thu tiền mặt',
                  )
                }
              >
                Xác nhận thu tiền mặt
              </button>
            )}

            {canCheckIn && (
              <button
                type="button"
                disabled={working}
                onClick={() =>
                  handleAction(
                    'check-in',
                    'Check-in',
                  )
                }
              >
                Check-in
              </button>
            )}

            {canCheckOut && (
              <button
                type="button"
                disabled={working}
                onClick={() =>
                  handleAction(
                    'check-out',
                    'Check-out',
                  )
                }
              >
                Check-out
              </button>
            )}

            {!canOperate && (
              <p>
                ADMIN giám sát booking và kiểm tra
                giao dịch thanh toán.
              </p>
            )}

            {canOperate &&
              !canCollectCash &&
              !canCheckIn &&
              !canCheckOut && (
                <p>
                  Không có thao tác phù hợp
                  với trạng thái hiện tại.
                </p>
              )}

          </div>

          {canOperate && (
            <p className="admin-booking-hint">
              Thao tác cần đáp ứng ngày nhận phòng,
              thanh toán và trạng thái phòng hiện tại.
            </p>
          )}

        </>
      )}

    </section>
  );

  /* =====================================================
     STAFF — POPUP DIALOG
  ===================================================== */

  if (isStaff) {
    return (
      <PopupDialog
        title={
          booking?.code
            ? `Chi tiết đặt phòng · ${booking.code}`
            : 'Chi tiết đặt phòng'
        }
        busy={working || querying}
        onClose={onClose}
      >
        {content}
      </PopupDialog>
    );
  }

  /* =====================================================
     ADMIN — KEEP EXISTING LAYOUT
  ===================================================== */

  return content;
}
