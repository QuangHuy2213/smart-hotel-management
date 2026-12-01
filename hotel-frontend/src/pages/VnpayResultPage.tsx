import { BookingPassCard } from '../components/BookingQrDialog';
import './VnpayResultPage.css';
import { usePopupMessage } from '../components/RealtimeToast';

import {
  type CSSProperties,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  Link,
  useLocation,
} from 'react-router-dom';

import {
  getPendingVnpayPayment,
  getVnpayPaymentStatus,
  getVnpayPaymentByReference,
  reconcileVnpayPayment,
  verifyVnpayReturn,
} from '../services/vnpay-result.service';

import type {
  VnpayPaymentStatus,
  VnpayReturnResult,
} from '../services/vnpay-result.service';

import {
  useAuthStore,
} from '../stores/auth.store';

type ResultStage =
  | 'verifying'
  | 'waiting'
  | 'success'
  | 'failed'
  | 'invalid'
  | 'missing'
  | 'login'
  | 'timeout'
  | 'inconsistent'
  | 'error';

function formatCurrency(
  amount: string,
): string {
  return new Intl.NumberFormat(
    'vi-VN',
    {
      style: 'currency',
      currency: 'VND',
      maximumFractionDigits: 0,
    },
  ).format(Number(amount));
}

function getErrorMessage(
  error: unknown,
): string {
  return error instanceof Error
    ? error.message
    : 'Không thể kiểm tra trạng thái thanh toán.';
}

export default function VnpayResultPage() {
  const location = useLocation();
  const role = useAuthStore((state) => state.user?.role);

  const accessToken = useAuthStore(
    (state) => state.accessToken,
  );

  const [
    pendingPayment,
  ] = useState(
    getPendingVnpayPayment,
  );

  const [
    verifiedResult,
    setVerifiedResult,
  ] = useState<VnpayReturnResult | null>(
    null,
  );

  const [
    payment,
    setPayment,
  ] = useState<VnpayPaymentStatus | null>(
    null,
  );

  const [
    stage,
    setStage,
  ] = useState<ResultStage>(
    'verifying',
  );

  const [
    error,
    setError,
  ] = usePopupMessage('error');

  const [
    retryNumber,
    setRetryNumber,
  ] = useState(0);

  const [resolvedPayment, setResolvedPayment] =
    useState<VnpayPaymentStatus | null>(null);
  const [querying, setQuerying] = useState(false);
  const [queryWait, setQueryWait] = useState(0);
  const [, setNotice] = usePopupMessage('success');
  const queryLock = useRef(false);
  const requestVersion = useRef(0);
  const queryController = useRef<AbortController | null>(null);

  useEffect(() => {
    if (queryWait <= 0) return;
    const timer = window.setTimeout(() => {
      setQueryWait((value) => Math.max(0, value - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [queryWait]);

  const transactionReference =
    new URLSearchParams(
      location.search,
    ).get('vnp_TxnRef');

  const matchingPayment =
    pendingPayment &&
    transactionReference ===
      pendingPayment.transactionReference
      ? pendingPayment
      : null;

  // Bước 1: Xác minh chữ ký và mã trả về
  // bằng backend, không xác minh ở frontend.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    requestVersion.current += 1;
    queryLock.current = false;
    setQuerying(false);

    setStage('verifying');
    setError('');
    setPayment(null);
    setVerifiedResult(null);
    setResolvedPayment(null);

    async function verify() {
      try {
        const result =
          await verifyVnpayReturn(
            location.search,
            controller.signal,
          );

        if (!active) {
          return;
        }

        setVerifiedResult(result);

        if (!result.validSignature) {
          setStage('invalid');
          return;
        }

        if (!result.transactionReference) {
          setStage('missing');
          return;
        }

        if (!accessToken) {
          setStage('login');
          return;
        }

        // Session bị mất vẫn tìm giao dịch qua reference, có kiểm tra ownership.
        const current = matchingPayment
          ? await getVnpayPaymentStatus(
              matchingPayment.paymentId, accessToken, controller.signal,
            )
          : await getVnpayPaymentByReference(
              result.transactionReference, accessToken, controller.signal,
            );
        if (!active) return;
        setResolvedPayment(current);
        setPayment(current);

        setStage('waiting');
      } catch (
        caughtError: unknown
      ) {
        if (!active) {
          return;
        }

        setError(
          getErrorMessage(
            caughtError,
          ),
        );

        setStage('error');
      }
    }

    void verify();

    return () => {
      active = false;
      requestVersion.current += 1;
      controller.abort();
      queryController.current?.abort();
    };
  }, [
    location.search,
    matchingPayment,
    accessToken,
    retryNumber,
  ]);

  // Bước 2: Lấy trạng thái thật trong DB; không suy ra SUCCESS từ Return URL.
  useEffect(() => {
    if (
      !verifiedResult?.validSignature ||
      !resolvedPayment ||
      !accessToken ||
      stage !== 'waiting'
    ) {
      return;
    }

    let active = true;
    let checking = false;
    let attempts = 0;

    let timer:
      | ReturnType<typeof setInterval>
      | undefined;

    function stopPolling() {
      if (timer !== undefined) {
        clearInterval(timer);
      }
    }

    async function checkPayment() {
      if (
        !active ||
        checking ||
        !resolvedPayment ||
        !accessToken
      ) {
        return;
      }

      checking = true;

      try {
        const result =
          await getVnpayPaymentStatus(
            resolvedPayment.id,
            accessToken,
          );

        if (!active) {
          return;
        }

        setPayment(result);

        if (result.status === 'FAILED') {
          stopPolling();
          setStage('failed');
          return;
        }

        if (result.status === 'SUCCESS') {
          const confirmedStatuses = [
            'CONFIRMED',
            'CHECKED_IN',
            'CHECKED_OUT',
          ];

          if (
            result.purpose === 'PRODUCT_USAGE' || confirmedStatuses.includes(
              result.booking.status,
            )
          ) {
            stopPolling();

            if (result.purpose !== 'PRODUCT_USAGE') {
              sessionStorage.removeItem('bookingDraft');
            }

            setStage('success');
          } else {
            stopPolling();
            setStage('inconsistent');
          }

          return;
        }

        attempts += 1;

        if (attempts >= 20) {
          stopPolling();
          setStage('timeout');
        }
      } catch (
        caughtError: unknown
      ) {
        if (!active) {
          return;
        }

        stopPolling();

        setError(
          getErrorMessage(
            caughtError,
          ),
        );

        setStage('error');
      } finally {
        checking = false;
      }
    }

    timer = setInterval(
      () => {
        void checkPayment();
      },
      2500,
    );

    void checkPayment();

    return () => {
      active = false;
      stopPolling();
    };
  }, [
    verifiedResult,
    resolvedPayment,
    accessToken,
    stage,
  ]);

  async function handleReconcile(): Promise<void> {
    if (
      !accessToken || !resolvedPayment || payment?.status !== 'PENDING' ||
      !verifiedResult?.validSignature || querying || queryLock.current ||
      queryWait > 0
    ) return;
    const version = requestVersion.current;
    const controller = new AbortController();
    queryController.current = controller;
    queryLock.current = true;
    setQuerying(true);
    setQueryWait(60);
    setNotice('');
    setError('');
    try {
      const result = await reconcileVnpayPayment(
        resolvedPayment.id, accessToken, controller.signal,
      );
      if (requestVersion.current !== version || controller.signal.aborted) return;
      setNotice(result.message);
      // Nạp lại trạng thái từ DB sau khi QUERYDR xử lý.
      setRetryNumber((value) => value + 1);
    } catch (caught: unknown) {
      if (requestVersion.current === version && !controller.signal.aborted) {
        setError(getErrorMessage(caught));
      }
    } finally {
      if (requestVersion.current === version) {
        queryLock.current = false;
        setQuerying(false);
      }
    }
  }

  let title =
    'Đang kiểm tra thanh toán';

  let message =
    'Hệ thống đang xác minh kết quả giao dịch.';

  let color =
    '#2563eb';

  switch (stage) {
    case 'verifying':
      title =
        'Đang xác minh kết quả VNPay';
      break;

    case 'waiting':
      title =
        'Đang chờ xác nhận thanh toán';

      message =
        'Hệ thống đang kiểm tra trạng thái trong database. Nếu vẫn chờ, bạn có thể nhấn Kiểm tra giao dịch VNPay.';
      break;

    case 'success':
      title =
        'Thanh toán thành công';

      message =
        payment?.purpose === 'PRODUCT_USAGE'
          ? 'Tiền sản phẩm đã được xác nhận thanh toán.'
          : 'Thanh toán đã được xác nhận và đơn đặt phòng của bạn đã được cập nhật.';

      color =
        '#16a34a';
      break;

    case 'failed':
      title =
        'Giao dịch không thành công';

      message =
        'Hệ thống đã xác nhận giao dịch không thành công.';

      color =
        '#dc2626';
      break;

    case 'invalid':
      title =
        'Không thể xác minh giao dịch';

      message =
        'Chữ ký hoặc thông tin giao dịch trả về không hợp lệ. Vui lòng kiểm tra đơn đặt phòng trong tài khoản.';

      color =
        '#dc2626';
      break;

    case 'missing':
      title =
        'Cần kiểm tra đơn đặt phòng';

      message =
        'VNPay trả kết quả hợp lệ, nhưng trình duyệt không còn thông tin giao dịch ban đầu. Vui lòng đăng nhập và kiểm tra đơn đặt phòng.';
      break;

    case 'login':
      title =
        'Cần đăng nhập';

      message =
        'Vui lòng đăng nhập để kiểm tra trạng thái thanh toán thực tế trong hệ thống.';
      break;

    case 'timeout':
      title =
        'Giao dịch đang chờ xác nhận';

      message =
        'Hệ thống chưa ghi nhận kết quả cuối cùng. Không thanh toán lại ngay để tránh phát sinh giao dịch trùng.';
      break;

    case 'inconsistent':
      title =
        'Giao dịch cần đối soát';

      message =
        'Thanh toán đã được ghi nhận nhưng trạng thái booking chưa khớp. Vui lòng liên hệ bộ phận hỗ trợ và không thanh toán lại.';
      break;

    case 'error':
      title =
        'Không thể kiểm tra giao dịch';

      message =
        error ||
        'Đã xảy ra lỗi khi kiểm tra thanh toán.';
      break;
  }

  const bookingCode =
    payment?.booking.code ??
    matchingPayment?.bookingCode ??
    null;

  const canShowPass = stage === 'success' && role === 'CUSTOMER' && payment &&
    payment.purpose !== 'PRODUCT_USAGE' &&
    ['CONFIRMED', 'CHECKED_IN'].includes(payment.booking.status);
  const bookingLabels: Record<string, string> = {
    CONFIRMED: 'Đã xác nhận', CHECKED_IN: 'Đang lưu trú',
    CHECKED_OUT: 'Đã hoàn thành', CANCELLED: 'Đã hủy',
    PENDING_PAYMENT: 'Chờ thanh toán', EXPIRED: 'Đã hết hạn',
  };
  return <main className={`voy-payment-result voy-payment-result--${stage}`}
    style={{ '--result-accent': color } as CSSProperties}>
    <div className="voy-payment-container">
      <ol className="voy-payment-steps" aria-label="Tiến trình thanh toán">
        <li><b>1</b><span>Chọn phòng & thông tin</span></li>
        <li><b>2</b><span>Giao dịch VNPay</span></li>
        <li className={stage === 'success' ? 'complete' : 'current'}>
          <b>{stage === 'success' ? '✓' : '3'}</b><span>Kết quả & xác nhận</span></li>
      </ol>
      <section className="voy-payment-banner" aria-live="polite">
        <span className="voy-payment-result-icon" aria-hidden="true">
          {stage === 'success' ? '✓' : ['failed', 'invalid', 'inconsistent'].includes(stage) ? '!' : '…'}
        </span>
        <div><span className="voy-payment-eyebrow">VOYNESTA · KẾT QUẢ GIAO DỊCH</span>
          <h1>{title}</h1><p>{message}</p></div>
        {bookingCode && <div className="voy-payment-code"><span>MÃ ĐẶT PHÒNG</span>
          <strong>{bookingCode}</strong></div>}
      </section>
      <div className="voy-payment-toolbar">
        {accessToken && <Link className="voy-payment-primary" to="/my-bookings">
          Xem đơn đặt phòng & mã nhận phòng →</Link>}
        {stage === 'success' && payment && <Link
          to={`/invoices/${encodeURIComponent(payment.booking.id)}`}>▤ Xem chứng từ thanh toán</Link>}
        <Link to="/">⌂ Về trang chủ</Link>
      </div>
      <div className={`voy-payment-layout${canShowPass ? '' : ' voy-payment-layout--single'}`}>
        <section className="voy-payment-receipt">
          <header><span>▤</span><div><h2>Thông tin giao dịch điện tử</h2>
            <p>Kết quả được đối chiếu từ hệ thống thanh toán.</p></div>
            <b className="voy-payment-state">{payment?.status === 'SUCCESS' ? 'Đã thanh toán'
              : payment?.status === 'FAILED' ? 'Không thành công' : 'Đang kiểm tra'}</b></header>
          <dl className="voy-payment-data">
            <div><dt>Mã giao dịch VNPay</dt><dd>{verifiedResult?.transactionReference || '—'}</dd></div>
            <div><dt>Số giao dịch cổng thanh toán</dt><dd>{verifiedResult?.transactionNumber || '—'}</dd></div>
            <div><dt>Thời điểm ghi nhận thanh toán</dt><dd>{payment?.paidAt
              ? new Date(payment.paidAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
              : 'Chưa ghi nhận'}</dd></div>
            <div><dt>Nội dung giao dịch</dt><dd>{payment?.purpose === 'PRODUCT_USAGE'
              ? 'Sản phẩm / dịch vụ lưu trú' : 'Thanh toán đặt phòng'}</dd></div>
            {payment && <div><dt>Trạng thái đặt phòng</dt><dd>
              {bookingLabels[payment.booking.status] ?? payment.booking.status}</dd></div>}
          </dl>
          <div className="voy-payment-total"><span>Số tiền giao dịch</span>
            <strong>{payment ? formatCurrency(payment.amount) : 'Đang đối chiếu'}</strong>
            <small>Chi tiết tiền phòng và các khoản phát sinh nằm trong chứng từ đặt phòng.</small></div>
          <div className="voy-payment-check-actions">
            {accessToken && verifiedResult?.validSignature && payment?.status === 'PENDING' &&
              <button type="button" disabled={querying || queryWait > 0}
                onClick={() => void handleReconcile()}>
                {querying ? 'Đang hỏi VNPay…' : queryWait > 0
                  ? `Kiểm tra lại sau ${queryWait}s` : 'Kiểm tra giao dịch VNPay'}</button>}
            {stage === 'login' && <Link to="/login"
              state={{ from: '/payment/vnpay-result' + location.search }}>Đăng nhập để kiểm tra</Link>}
            {['timeout', 'error'].includes(stage) && <button type="button" disabled={querying}
              onClick={() => setRetryNumber((value) => value + 1)}>↻ Kiểm tra lại</button>}
          </div>
          {stage === 'waiting' && <p className="voy-payment-note">
            Vui lòng giữ trang mở trong lúc hệ thống kiểm tra giao dịch.</p>}
        </section>
        {canShowPass && payment && <BookingPassCard bookingId={payment.booking.id} />}
      </div>
      <section className="voy-payment-help"><div><h2>Cần hỗ trợ cho đơn đặt phòng?</h2>
        <p>Xem trạng thái, gửi yêu cầu hoặc trao đổi với khách sạn trong tài khoản của bạn.</p></div>
        <Link to={payment ? `/my-support?bookingId=${encodeURIComponent(payment.booking.id)}&create=1`
          : '/my-support'}>Hỗ trợ chuyến đi →</Link>
      </section>
    </div>
  </main>;
}