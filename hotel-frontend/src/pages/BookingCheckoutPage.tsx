import { PolicyDescription } from '../components/CancellationPolicyPanel';
import {
  getAccount,
  getCancellationPolicy,
  getSavedTravellers,
  type PolicyResponse,
  type SavedTraveller,
} from '../services/experience.service';
import { notifyPopup } from '../components/RealtimeToast';
import '../styles/guest-experience.css';
import HotelOffers from '../components/HotelOffers';
import { confirmPopup, usePopupMessage } from '../components/RealtimeToast';

import { type FormEvent, useEffect, useState } from 'react';

import { Link, useNavigate } from 'react-router-dom';

import {
  cancelBookingHold,
  confirmBooking,
  createBookingHold,
  createVnpayPaymentUrl,
  getBookingHold,
} from '../services/booking.service';

import { savePendingVnpayPayment } from '../services/vnpay-result.service';

import { useAuthStore } from '../stores/auth.store';

import type { BookingDraft } from '../types/availability.types';

import type { BookingHold, RoomRepresentative } from '../types/booking.types';

import { previewVoucher, type VoucherPreview } from '../services/vouchers.service';

import './BookingCheckoutPage.css';

function readBookingDraft(): BookingDraft | null {
  const value = sessionStorage.getItem('bookingDraft');

  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value) as BookingDraft;
    if (!parsed?.hotel?.id || !parsed.roomType?.id ||
        !parsed.criteria?.checkIn || !parsed.criteria.checkOut) {
      throw new Error('Lựa chọn phòng không hợp lệ');
    }
    const groups = parsed.selections ?? [{
      roomType: parsed.roomType,
      roomCount: parsed.criteria.roomCount ?? 1,
    }];
    if (!Array.isArray(groups) || !groups.length || groups.length > 10 ||
        groups.some((group) => !group?.roomType?.id ||
          group.roomType.hotelId !== parsed.hotel.id ||
          !Number.isInteger(group.roomCount) || group.roomCount < 1 ||
          group.roomCount > 10 ||
          !Number.isFinite(Number(group.roomType.estimatedSubtotal)) ||
          Number(group.roomType.estimatedSubtotal) < 0) ||
        groups.reduce((sum, group) => sum + group.roomCount, 0) > 10 ||
        new Set(groups.map((group) => group.roomType.id)).size !== groups.length) {
      throw new Error('Danh sách phòng không hợp lệ');
    }
    return parsed;
  } catch {
    sessionStorage.removeItem('bookingDraft');
    return null;
  }
}

function formatCurrency(value: string | number): string {
  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Number(value));
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00`));
}

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);

  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:` + String(seconds).padStart(2, '0');
}

function getErrorMessage(error: unknown): string {
  const requestError = error as {
    response?: {
      data?: {
        message?: string | string[];
      };
    };
  };

  const message = requestError.response?.data?.message;

  if (Array.isArray(message)) {
    return message.join(', ');
  }

  if (typeof message === 'string') {
    return message;
  }

  return error instanceof Error ? error.message : 'Đã xảy ra lỗi. Vui lòng thử lại.';
}

export default function BookingCheckoutPage() {
  const navigate = useNavigate();

  const user = useAuthStore((state) => state.user);

  const accessToken = useAuthStore((state) => state.accessToken);

  const [draft] = useState<BookingDraft | null>(readBookingDraft);

  const selectedGroups = draft
    ? draft.selections ?? [{
      roomCount: draft.criteria.roomCount ?? 1,
      roomType: {
        ...draft.roomType,
        estimatedSubtotal: (
          Number(draft.roomType.estimatedSubtotal) /
          (draft.criteria.roomCount ?? 1)
        ).toFixed(2),
      },
    }]
    : [];
  const selectedRooms = selectedGroups.flatMap((group) =>
    Array.from({ length: group.roomCount }, () => group.roomType),
  );
  const selectedRoomCount = selectedRooms.length;
  const selectedSubtotal = (selectedGroups.reduce((total, group) =>
    total + Math.round(Number(group.roomType.estimatedSubtotal) * 100) *
      group.roomCount, 0,
  ) / 100).toFixed(2);

  const [roomGuests, setRoomGuests] = useState<RoomRepresentative[]>(() =>
    Array.from({ length: selectedRoomCount || 1 }, (_, index) => ({
      guestName: index === 0 ? user?.fullName ?? '' : '',
      guestEmail: index === 0 ? user?.email ?? '' : '',
      guestPhone: '',
      specialRequest: '',
    })),
  );

  function changeRoomGuest(index: number, key: keyof RoomRepresentative, value: string) {
    setRoomGuests((previous) => previous.map((guest, current) =>
      current === index ? { ...guest, [key]: value } : guest,
    ));
  }

  const [hold, setHold] = useState<BookingHold | null>(null);
  const [policyInfo, setPolicyInfo] = useState<PolicyResponse | null>(null);
  const [policyConsent, setPolicyConsent] = useState(false);
  const [travellers, setTravellers] = useState<SavedTraveller[]>([]);
  const [travellerIds, setTravellerIds] = useState<string[]>([]);
  const [policyReload, setPolicyReload] = useState(0);
  useEffect(() => {
    if (!draft) return;
    const controller = new AbortController();
    setPolicyInfo(null);
    setPolicyConsent(false);
    void getCancellationPolicy(draft.hotel.id, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setPolicyInfo(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getErrorMessage(error), { kind: 'error' });
      });
    void getAccount(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted)
          setRoomGuests((previous) => previous.map((guest, index) =>
            index === 0 ? { ...guest, guestPhone: guest.guestPhone || value.phone || '' } : guest,
          ));
      })
      .catch(() => { });
    void getSavedTravellers(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setTravellers(value.data);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getErrorMessage(error), { kind: 'error' });
      });
    return () => controller.abort();
  }, [draft, user?.id, policyReload]);

  const voucherStorageKey =
    draft && user
      ? `hotelVoucher:${user.id}:${draft.hotel.id}:${draft.criteria.checkIn}:${draft.criteria.checkOut}:${draft.criteria.adults}:${draft.criteria.children}:${selectedGroups.map((group) => `${group.roomType.id}=${group.roomCount}`).join(',')}`
      : null;
  const [voucherCode, setVoucherCode] = useState(() =>
    voucherStorageKey ? (sessionStorage.getItem(voucherStorageKey) ?? '') : '',
  );
  const [voucherPreview, setVoucherPreview] = useState<VoucherPreview | null>(null);
  const [checkingVoucher, setCheckingVoucher] = useState(false);
  const [restoringHold, setRestoringHold] = useState(false);
  const [confirmedHold, setConfirmedHold] = useState<BookingHold | null>(null);

  const [remainingSeconds, setRemainingSeconds] = useState(0);

  const [loading, setLoading] = useState(false);

  const [paymentLoading, setPaymentLoading] = useState<'CASH' | 'VNPAY' | null>(null);

  const [, setError] = usePopupMessage('error');

  const [, setSuccessMessage] = usePopupMessage('success');

  const [confirmedBookingCode, setConfirmedBookingCode] = useState<string | null>(null);

  useEffect(() => {
    if (!accessToken) {
      navigate('/login', {
        replace: true,
        state: {
          from: '/booking/checkout',
          message: 'Vui lòng đăng nhập để tiếp tục đặt phòng.',
        },
      });
    }
  }, [accessToken, navigate]);

  useEffect(() => {
    if (!hold?.holdExpiresAt) {
      setRemainingSeconds(0);
      return;
    }

    const expiresAt = new Date(hold.holdExpiresAt).getTime();

    function updateCountdown() {
      const seconds = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));

      setRemainingSeconds(seconds);
    }

    updateCountdown();

    const timer = window.setInterval(updateCountdown, 1000);

    return () => {
      window.clearInterval(timer);
    };
  }, [hold]);

  useEffect(() => {
    if (!voucherStorageKey || !accessToken) return;
    const token = sessionStorage.getItem(`${voucherStorageKey}:hold`);
    if (!token) return;
    const controller = new AbortController();
    setRestoringHold(true);
    void getBookingHold(token, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.hold.roomGuests?.length) {
          const returned = [...result.hold.roomGuests];
          if (returned.every((guest) => guest.roomTypeId)) {
            const ordered = selectedRooms.map((roomType) => {
              const index = returned.findIndex((guest) => guest.roomTypeId === roomType.id);
              if (index < 0) throw new Error('Thông tin phòng đã giữ không khớp lựa chọn.');
              return returned.splice(index, 1)[0];
            });
            if (returned.length) throw new Error('Số phòng đã giữ không khớp lựa chọn.');
            setRoomGuests(ordered);
          } else {
            setRoomGuests(returned);
          }
        }
        setHold(result.hold);
        setVoucherCode(result.hold.voucher?.code ?? '');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const status = (error as { response?: { status?: number } }).response?.status;
        if (status === 404 || status === 409 || status === 410) {
          sessionStorage.removeItem(`${voucherStorageKey}:hold`);
        } else setError(getErrorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setRestoringHold(false);
      });
    return () => controller.abort();
  }, [voucherStorageKey, accessToken, setError]);

  if (!draft) {
    return (
      <main className="checkout-empty-page">
        <div className="checkout-empty-card">
          <h1>Chưa chọn phòng</h1>

          <p>Vui lòng chọn một hạng phòng trước khi đặt phòng.</p>

          <Link to="/">Tìm khách sạn</Link>
        </div>
      </main>
    );
  }

  async function handleApplyVoucher(selectedCode?: string): Promise<boolean> {
    if (
      !draft ||
      hold ||
      confirmedBookingCode ||
      checkingVoucher ||
      loading ||
      restoringHold
    )
      return false;
    const code = (selectedCode ?? voucherCode).trim().toUpperCase();
    if (!/^[A-Z0-9_-]{4,24}$/.test(code)) {
      setError('Nhập mã gồm 4–24 chữ, số, dấu gạch ngang hoặc gạch dưới.');
      return false;
    }
    setCheckingVoucher(true);
    setVoucherPreview(null);
    try {
      const result = await previewVoucher({
        code,
        selections: selectedGroups.map((group) => ({
          roomTypeId: group.roomType.id,
          roomCount: group.roomCount,
          adults: draft.criteria.adults,
          children: draft.criteria.children,
        })),
        roomTypeId: selectedGroups[0].roomType.id,
        checkIn: draft.criteria.checkIn,
        checkOut: draft.criteria.checkOut,
        roomCount: selectedRoomCount,
      });
      setVoucherCode(result.code);
      setVoucherPreview(result);
      setSuccessMessage(result.message);
      return true;
    } catch (error: unknown) {
      setError(getErrorMessage(error));
      return false;
    } finally {
      setCheckingVoucher(false);
    }
  }

  async function handleReleaseHold(): Promise<void> {
    if (!hold || loading || paymentLoading || confirmedBookingCode) return;
    if (
      !(await confirmPopup(
        'Hủy lượt giữ hiện tại để sửa thông tin hoặc đổi mã? Phòng và ưu đãi sẽ được kiểm tra lại khi giữ mới.',
        { title: 'Đổi lượt giữ phòng', confirmLabel: 'Hủy lượt giữ' },
      ))
    )
      return;
    setLoading(true);
    try {
      const result = await cancelBookingHold(hold.holdToken);
      setHold(null);
      setVoucherPreview(null);
      setRemainingSeconds(0);
      if (voucherStorageKey) {
        sessionStorage.removeItem(voucherStorageKey);
        sessionStorage.removeItem(`${voucherStorageKey}:hold`);
      }
      setSuccessMessage(result.message);
    } catch (error: unknown) {
      setError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateHold(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (
      !draft ||
      loading ||
      checkingVoucher ||
      restoringHold ||
      hold ||
      confirmedBookingCode
    ) {
      return;
    }

    if (!policyInfo || !policyConsent) {
      notifyPopup('Vui lòng xem và đồng ý điều kiện hủy trước khi giữ phòng.', {
        kind: 'warning',
      });
      return;
    }
    const code = voucherCode.trim().toUpperCase();
    if (
      code &&
      voucherPreview?.code !== code &&
      !(voucherStorageKey && sessionStorage.getItem(voucherStorageKey) === code)
    ) {
      setError('Nhấn Áp dụng để kiểm tra mã, hoặc xóa mã để đặt theo giá thường.');
      return;
    }
    setError('');
    setSuccessMessage('');

    try {
      setLoading(true);

      const response = await createBookingHold({
        savedTravellerIds: travellerIds,
        expectedCancellationPolicyVersion: policyInfo.policy.version,
        selections: selectedGroups.map((group) => ({
          roomTypeId: group.roomType.id,
          roomCount: group.roomCount,
          adults: draft.criteria.adults,
          children: draft.criteria.children,
        })),
        roomTypeId: selectedGroups[0].roomType.id,
        expectedSubtotal: voucherPreview?.subtotal ?? selectedSubtotal,
        ...(code && { voucherCode: code }),
        roomCount: selectedRoomCount,
        checkIn: draft.criteria.checkIn,
        checkOut: draft.criteria.checkOut,
        adults: draft.criteria.adults,
        children: draft.criteria.children,
        roomGuests: roomGuests.map((guest) => ({
          guestName: guest.guestName.trim(),
          guestEmail: guest.guestEmail.trim(),
          guestPhone: guest.guestPhone.trim(),
          specialRequest: guest.specialRequest?.trim() || undefined,
        })),
        guestName: roomGuests[0].guestName.trim(),
        guestEmail: roomGuests[0].guestEmail.trim(),
        guestPhone: roomGuests[0].guestPhone.trim(),
      });

      setHold(response.hold);
      if (voucherStorageKey) {
        sessionStorage.setItem(`${voucherStorageKey}:hold`, response.hold.holdToken);
        if (code) sessionStorage.setItem(voucherStorageKey, code);
        else sessionStorage.removeItem(voucherStorageKey);
      }

      setSuccessMessage(response.message || 'Giữ phòng thành công.');
    } catch (requestError: unknown) {
      const err = requestError as { response?: { status?: number } };
      setError(getErrorMessage(requestError));
      if (err.response?.status === 409 && await confirmPopup(
        'Không thể giữ phòng với lựa chọn hiện tại. Quay lại kiểm tra phòng trống và giá mới?',
        { confirmLabel: 'Kiểm tra lại phòng' },
      )) {
        const query = new URLSearchParams({
          checkIn: draft.criteria.checkIn, checkOut: draft.criteria.checkOut,
          adults: String(draft.criteria.adults), children: String(draft.criteria.children),
        });
        navigate(`/hotels/${encodeURIComponent(draft.hotel.slug)}?${query}#availability-search`);
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleCashPayment(): Promise<void> {
    if (
      !hold ||
      remainingSeconds <= 0 ||
      paymentLoading ||
      loading ||
      confirmedBookingCode
    ) {
      return;
    }

    setError('');
    setSuccessMessage('');

    try {
      setPaymentLoading('CASH');

      const response = await confirmBooking({
        holdToken: hold.holdToken,
        paymentMethod: 'CASH',
      });

      sessionStorage.removeItem('bookingDraft');

      setConfirmedBookingCode(response.booking.code);

      setSuccessMessage(response.message || 'Đặt phòng thành công.');

      setConfirmedHold(hold);
      setHold(null);
      if (voucherStorageKey) {
        sessionStorage.removeItem(voucherStorageKey);
        sessionStorage.removeItem(`${voucherStorageKey}:hold`);
      }
    } catch (requestError: unknown) {
      setError(getErrorMessage(requestError));
    } finally {
      setPaymentLoading(null);
    }
  }

  async function handleVnpayPayment(): Promise<void> {
    if (
      !hold ||
      remainingSeconds <= 0 ||
      paymentLoading ||
      loading ||
      confirmedBookingCode
    ) {
      return;
    }

    setError('');
    setSuccessMessage('');

    try {
      setPaymentLoading('VNPAY');

      const response = await createVnpayPaymentUrl(hold.holdToken);

      // Backend trả paymentId và mã tham chiếu
      // cùng với URL thanh toán.
      const result = response as {
        paymentUrl?: string;

        payment?: {
          id?: string;
          bookingId?: string;
          bookingCode?: string;
          transactionReference?: string;
        };
      };

      if (
        !result.paymentUrl ||
        !result.payment?.id ||
        !result.payment.bookingId ||
        !result.payment.bookingCode ||
        !result.payment.transactionReference
      ) {
        throw new Error('Thông tin giao dịch VNPay chưa đầy đủ.');
      }

      // Phải lưu TRƯỚC khi rời website.
      savePendingVnpayPayment({
        paymentId: result.payment.id,
        bookingId: result.payment.bookingId,
        bookingCode: result.payment.bookingCode,
        transactionReference: result.payment.transactionReference,
      });

      window.location.assign(result.paymentUrl);
    } catch (requestError: unknown) {
      setError(getErrorMessage(requestError));

      setPaymentLoading(null);
    }
  }

  const holdExpired = Boolean(hold) && remainingSeconds <= 0;

  const fieldsDisabled =
    Boolean(hold) ||
    Boolean(confirmedBookingCode) ||
    loading ||
    checkingVoucher ||
    restoringHold ||
    Boolean(paymentLoading);
  const pricedHold = hold ?? confirmedHold;
  const nightlyDetails = pricedHold
    ? pricedHold.nightlyPrices
    : (voucherPreview?.nightlyPrices ?? selectedGroups[0]?.roomType.nightlyPrices);
  const discount = pricedHold?.discountAmount ?? voucherPreview?.discountAmount ?? '0';
  const subtotal =
    pricedHold?.subtotal ?? voucherPreview?.subtotal ?? selectedSubtotal;
  const total =
    pricedHold?.totalAmount ??
    voucherPreview?.totalAmount ??
    selectedSubtotal;
  const appliedCode = pricedHold?.voucher?.code ?? voucherPreview?.code;

  return (
    <main className="booking-checkout-page">
      <div className="booking-checkout-container">
        <div className="checkout-header">
          <button type="button" onClick={() => navigate(`/hotels/${draft.hotel.slug}`)}>
            ← Quay lại khách sạn
          </button>

          <span className="checkout-eyebrow">QUY TRÌNH ĐẶT PHÒNG</span>
          <h1>Hoàn tất đặt phòng & thanh toán</h1>

          <p>Kiểm tra thông tin trước khi giữ phòng và thanh toán.</p>
        </div>

        <ol className="checkout-progress" aria-label="Tiến trình đặt phòng">
          <li className="complete"><b>✓</b><span>Bước 1<small>Chọn hạng phòng</small></span></li>
          <li className={!confirmedBookingCode ? 'active' : 'complete'}>
            <b>2</b><span>Bước 2<small>Thông tin & thanh toán</small></span></li>
          <li className={confirmedBookingCode ? 'active' : ''}>
            <b>3</b><span>Bước 3<small>Xác nhận đặt phòng</small></span></li>
        </ol>
        <div className="checkout-layout">
          <section className="checkout-form-card">
            <h2><span className="checkout-section-number">01</span> Thông tin liên hệ & từng phòng</h2>

            <form onSubmit={handleCreateHold}>
              {!!travellers.length && (
                <section className="gx-traveller-picker">
                  <strong>Người đi cùng đã lưu</strong>
                  <div className="gx-traveller-options">
                    {travellers.map((person) => (
                      <label key={person.id}>
                        <input
                          type="checkbox"
                          disabled={fieldsDisabled}
                          checked={travellerIds.includes(person.id)}
                          onChange={(event) =>
                            setTravellerIds((old) =>
                              event.target.checked
                                ? [...old, person.id]
                                : old.filter((id) => id !== person.id),
                            )
                          }
                        />
                        <span>{person.fullName}</span>
                      </label>
                    ))}
                  </div>
                  <small>
                    Chọn thêm người đi cùng, không gồm khách chính đã nhập bên dưới. Thông
                    tin được chốt theo booking.{' '}
                    <Link to="/account">Quản lý người đi cùng</Link>
                  </small>
                </section>
              )}

              {roomGuests.map((guest, index) => (
                <fieldset key={index} className="booking-room-guest"
                  disabled={fieldsDisabled}>
                <legend>
                  {roomGuests.length === 1
                    ? 'Thông tin người nhận phòng'
                    : `Người nhận phòng thứ ${index + 1}`}
                </legend>

                <p className="booking-room-guest-note">
                  {selectedRooms[index]?.name}
                  {' · '}{draft.criteria.adults} người lớn
                  {draft.criteria.children > 0
                    ? `, ${draft.criteria.children} trẻ em`
                    : ''}
                </p>

                {index === 0 && (
                  <p className="booking-room-guest-note">
                    {roomGuests.length === 1
                      ? 'Nhập thông tin người sẽ nhận phòng tại khách sạn.'
                      : 'Người này đồng thời là người liên hệ chính của đơn đặt phòng.'}
                  </p>
                )}
                  {index > 0 && <button type="button"
                    onClick={() => setRoomGuests((previous) => previous.map((value, current) =>
                      current === index ? { ...previous[0] } : value,
                    ))}>
                    Dùng thông tin người nhận phòng đầu tiên
                  </button>}
                  <div className="booking-room-guest-grid">
                    <label>Họ và tên
                      <input required minLength={2} maxLength={120}
                        value={guest.guestName}
                        onChange={(event) => changeRoomGuest(index, 'guestName', event.target.value)} />
                    </label>
                    <label>Email
                      <input type="email" required maxLength={255}
                        value={guest.guestEmail}
                        onChange={(event) => changeRoomGuest(index, 'guestEmail', event.target.value)} />
                    </label>
                    <label>Số điện thoại
                      <input type="tel" required pattern="\+?[0-9]{9,15}"
                        maxLength={16} value={guest.guestPhone}
                        onChange={(event) => changeRoomGuest(index, 'guestPhone', event.target.value)} />
                    </label>
                    <label className="booking-room-guest-wide">Yêu cầu của phòng
                      <textarea rows={2} maxLength={1000}
                        value={guest.specialRequest ?? ''}
                        onChange={(event) => changeRoomGuest(index, 'specialRequest', event.target.value)} />
                    </label>
                  </div>
                </fieldset>
              ))}

              <div className="checkout-voucher">
                <label htmlFor="voucherCode"><span className="checkout-section-number">02</span> Mã giảm giá & ưu đãi</label>
                <div className="checkout-voucher-input">
                  <input
                    id="voucherCode"
                    value={voucherCode}
                    maxLength={24}
                    placeholder="Nhập mã nếu có"
                    autoComplete="off"
                    disabled={fieldsDisabled}
                    onChange={(event) => {
                      setVoucherCode(event.target.value.toUpperCase());
                      setVoucherPreview(null);
                    }}
                  />
                  <button
                    type="button"
                    disabled={fieldsDisabled || !voucherCode.trim()}
                    onClick={() => void handleApplyVoucher()}
                  >
                    {checkingVoucher ? 'Đang kiểm tra...' : 'Áp dụng'}
                  </button>
                  {!fieldsDisabled && voucherCode && (
                    <button
                      type="button"
                      className="checkout-voucher-clear"
                      onClick={() => {
                        setVoucherCode('');
                        setVoucherPreview(null);
                      }}
                    >
                      Bỏ mã
                    </button>
                  )}
                </div>
                <HotelOffers
                  key={`checkout-offers-${draft.hotel.id}`}
                  hotelId={draft.hotel.id}
                  compact
                  disabled={fieldsDisabled}
                  onSelect={handleApplyVoucher}
                />
                <small>Áp dụng cho tiền phòng, không gồm sản phẩm và phụ thu.</small>
                {appliedCode && Number(discount) > 0 && (
                  <p className="checkout-voucher-success">
                    ✓ {appliedCode}: giảm {formatCurrency(discount)}
                    {!pricedHold && ' · Chốt mức giảm khi giữ phòng thành công'}
                  </p>
                )}
              </div>

              <section className="gx-policy-notice">
                {hold?.cancellationPolicy || policyInfo ? (
                  <PolicyDescription
                    policy={hold?.cancellationPolicy ?? policyInfo!.policy}
                  />
                ) : (
                  <p className="gx-info">
                    Chưa tải được điều kiện hủy.{' '}
                    <button
                      type="button"
                      disabled={fieldsDisabled}
                      onClick={() => setPolicyReload((value) => value + 1)}
                    >
                      Tải điều kiện
                    </button>
                  </p>
                )}
                <label className="gx-check" style={{ marginTop: 14 }}>
                  <input
                    type="checkbox"
                    checked={policyConsent || Boolean(hold)}
                    disabled={fieldsDisabled || !policyInfo}
                    onChange={(event) => setPolicyConsent(event.target.checked)}
                  />
                  <span>Tôi đã xem điều kiện hủy và thông tin đặt phòng.</span>
                </label>
              </section>
              {!hold && !confirmedBookingCode && (
                <button
                  type="submit"
                  className="create-hold-button"
                  disabled={
                    loading ||
                    checkingVoucher ||
                    restoringHold ||
                    !policyInfo ||
                    !policyConsent
                  }
                >
                  {restoringHold
                    ? 'Đang khôi phục lượt giữ...'
                    : loading
                      ? 'Đang giữ phòng...'
                      : 'Giữ phòng'}
                </button>
              )}
            </form>

            {confirmedBookingCode && (
              <div className="payment-section checkout-success-panel">
                <div className="checkout-success-icon" aria-hidden="true">✓</div>
                <div className="checkout-success-content">
                  <h2>Đặt phòng thành công</h2>

                  <p className="checkout-success-code">
                    Mã đặt phòng: <strong>{confirmedBookingCode}</strong>
                  </p>

                  <p className="checkout-success-note">
                    Bạn sẽ thanh toán tiền mặt khi đến khách sạn. Đơn đặt phòng đã
                    được lưu trong mục theo dõi hành trình của bạn.
                  </p>

                  <div className="checkout-success-actions">
                    <button
                      type="button"
                      className="checkout-success-link"
                      onClick={() => navigate('/my-bookings')}
                    >
                      Xem đơn đặt phòng
                    </button>
                  </div>
                </div>
              </div>
            )}

            {hold && (
              <div className="payment-section">
                <div
                  className={`hold-countdown ${holdExpired ? 'hold-countdown-expired' : ''
                    }`}
                >
                  {holdExpired ? (
                    <strong>Thời gian giữ phòng đã hết</strong>
                  ) : (
                    <>
                      <span>Thời gian giữ phòng còn lại</span>

                      <strong>{formatCountdown(remainingSeconds)}</strong>
                    </>
                  )}
                </div>

                {holdExpired ? (
                  <>
                    <p>Vui lòng chọn phòng lại để tạo lượt giữ phòng mới.</p>

                    <button
                      type="button"
                      className="create-hold-button"
                      onClick={() => navigate(`/hotels/${draft.hotel.slug}`)}
                    >
                      Chọn phòng lại
                    </button>
                  </>
                ) : (
                  <>
                    <h2>Chọn phương thức thanh toán</h2>

                    <div className="payment-buttons">
                      <button
                        type="button"
                        className="cash-payment-button"
                        disabled={Boolean(paymentLoading) || loading}
                        onClick={() => {
                          void handleCashPayment();
                        }}
                      >
                        {paymentLoading === 'CASH'
                          ? 'Đang xác nhận...'
                          : 'Thanh toán tại khách sạn'}
                      </button>

                      <button
                        type="button"
                        className="vnpay-payment-button"
                        disabled={Boolean(paymentLoading) || loading}
                        onClick={() => {
                          void handleVnpayPayment();
                        }}
                      >
                        {paymentLoading === 'VNPAY'
                          ? 'Đang chuyển hướng...'
                          : 'Thanh toán qua VNPay'}
                      </button>
                    </div>
                  </>
                )}
                <button
                  type="button"
                  className="checkout-voucher-release"
                  disabled={loading || Boolean(paymentLoading)}
                  onClick={() => void handleReleaseHold()}
                >
                  {loading ? 'Đang xử lý...' : 'Hủy lượt giữ để đổi mã / thông tin'}
                </button>
              </div>
            )}
          </section>

          <aside className="booking-summary-card">
            <div className="checkout-summary-cover">
              <span>THÔNG TIN HÀNH TRÌNH</span><h2>{draft.hotel.name}</h2>
              <p>{draft.hotel.addressLine}</p>
            </div>

            <div className="summary-hotel">
              <span>Khách sạn</span>
              <strong>{draft.hotel.name}</strong>
              <small>{draft.hotel.addressLine}</small>
            </div>

            {selectedGroups.map((group) => (
              <div className="summary-room" key={group.roomType.id}>
                <span>{group.roomCount} phòng · {group.roomType.name}</span>
                <strong>{formatCurrency(
                  Math.round(Number(group.roomType.estimatedSubtotal) * 100) *
                    group.roomCount / 100,
                )}</strong>
                <small>Cho toàn bộ {draft.criteria.nights} đêm, trước giảm giá</small>
              </div>
            ))}

            <div className="summary-row">
              <span>Nhận phòng</span>
              <strong>{formatDate(draft.criteria.checkIn)}</strong>
            </div>

            <div className="summary-row">
              <span>Trả phòng</span>
              <strong>{formatDate(draft.criteria.checkOut)}</strong>
            </div>

            <div className="summary-row">
              <span>Thời gian lưu trú</span>
              <strong>{draft.criteria.nights} đêm</strong>
            </div>

            <div className="summary-row">
              <span>Số khách mỗi phòng</span>
              <strong>
                {draft.criteria.adults} người lớn
                {draft.criteria.children > 0 ? `, ${draft.criteria.children} trẻ em` : ''}
              </strong>
            </div>

            <div className="summary-row">
              <span>Số phòng đặt</span>
              <strong>{selectedRoomCount} phòng · {selectedGroups.length} hạng phòng</strong>
            </div>

            {selectedGroups.length === 1 && nightlyDetails?.length ? (
              <details className="night-price-breakdown">
                <summary>Giá từng đêm / mỗi phòng</summary>
                {(nightlyDetails ?? []).map((night) => (
                  <div className="summary-row" key={night.date}>
                    <span>{night.date}</span>
                    <strong>{formatCurrency(night.price)}</strong>
                  </div>
                ))}
              </details>
            ) : null}

            {Number(discount) > 0 && (
              <>
                <div className="summary-row">
                  <span>Tiền phòng trước giảm</span>
                  <strong>{formatCurrency(subtotal)}</strong>
                </div>
                <div className="summary-row checkout-voucher-discount">
                  <span>Ưu đãi {appliedCode}</span>
                  <strong>−{formatCurrency(discount)}</strong>
                </div>
              </>
            )}

            <div className="summary-price">
              <span>
                {confirmedBookingCode
                  ? 'Tổng tiền đã đặt'
                  : hold
                    ? 'Tổng tiền đã giữ'
                    : 'Tổng tiền dự kiến'}
              </span>

              <strong>{formatCurrency(total)}</strong>

              <small>
                Đã bao gồm {draft.criteria.nights} đêm × {selectedRoomCount}{' '}
                phòng
              </small>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}