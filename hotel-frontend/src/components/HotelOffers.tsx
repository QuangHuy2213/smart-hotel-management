import { useEffect, useState } from 'react';
import { notifyPopup, PopupDialog } from './RealtimeToast';
import {
  getHotelOffers,
  voucherMoney,
  voucherTime,
  type PublicVoucherList,
} from '../services/vouchers.service';
import './HotelOffers.css';

interface Props {
  hotelId: string;
  compact?: boolean;
  disabled?: boolean;
  onSelect?: (code: string) => Promise<boolean>;
}

function errorMessage(error: unknown): string {
  const message = (error as { response?: { data?: { message?: string | string[] } } })
    .response?.data?.message;
  if (Array.isArray(message)) return message.join(', ');
  if (message) return message;
  return error instanceof Error ? error.message : 'Chưa tải được ưu đãi khách sạn.';
}

export default function HotelOffers({
  hotelId,
  compact = false,
  disabled = false,
  onSelect,
}: Props) {
  const [result, setResult] = useState<PublicVoucherList | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [reload, setReload] = useState(0);
  const [open, setOpen] = useState(false);
  const [selecting, setSelecting] = useState<string | null>(null);
  const busy = disabled || selecting !== null;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setResult(null);
    void getHotelOffers(hotelId, page, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        if (page > Math.max(1, value.meta.totalPages)) {
          setPage(Math.max(1, value.meta.totalPages));
        } else setResult(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(errorMessage(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hotelId, page, reload]);

  async function copy(code: string) {
    try {
      if (!navigator.clipboard)
        throw new Error('Hãy chọn mã và sao chép thủ công trên trình duyệt này.');
      await navigator.clipboard.writeText(code);
      notifyPopup(`Đã sao chép ${code}. Nhập mã ở bước đặt phòng.`, { kind: 'success' });
    } catch (error: unknown) {
      notifyPopup(errorMessage(error), { kind: 'error' });
    }
  }

  async function select(code: string) {
    if (!onSelect || busy) return;
    setSelecting(code);
    try {
      if (await onSelect(code)) setOpen(false);
    } catch (error: unknown) {
      notifyPopup(errorMessage(error), { kind: 'error' });
    } finally {
      setSelecting(null);
    }
  }

  const content = (
    <>
      <div className="hotel-offers-intro">
        <p>
          Mã do khách sạn cung cấp, chỉ giảm tiền phòng. Lượt dùng của bạn và mức giảm sẽ
          được kiểm tra khi áp dụng và giữ phòng.
        </p>
        <button
          type="button"
          className="hotel-offers-refresh"
          disabled={busy || loading}
          onClick={() => setReload((value) => value + 1)}
        >
          ↻ Cập nhật
        </button>
      </div>
      {loading ? (
        <p className="hotel-offers-empty" role="status">
          Đang tải ưu đãi...
        </p>
      ) : !result ? (
        <p className="hotel-offers-empty">
          Chưa tải được ưu đãi. Bấm Cập nhật để thử lại.
        </p>
      ) : !result.data.length ? (
        <p className="hotel-offers-empty">
          Khách sạn chưa có mã đang trong thời gian áp dụng.
        </p>
      ) : (
        <div className="hotel-offers-grid">
          {result.data.map((offer) => (
            <article className="hotel-offers-ticket" key={offer.id}>
              <div className="hotel-offers-ticket-top">
                <span className="hotel-offers-symbol" aria-hidden="true">
                  %
                </span>
                <span
                  className={
                    offer.available
                      ? 'hotel-offers-tag'
                      : 'hotel-offers-tag hotel-offers-tag--empty'
                  }
                >
                  {offer.available ? 'Ưu đãi khách sạn' : 'Hết lượt / đang được giữ'}
                </span>
              </div>
              <h3>
                Giảm{' '}
                {offer.discountType === 'PERCENT'
                  ? `${Number(offer.discountValue)}%`
                  : voucherMoney(offer.discountValue)}
              </h3>
              <p className="hotel-offers-title">{offer.title}</p>
              <code>{offer.code}</code>
              <ul>
                <li>Tiền phòng từ {voucherMoney(offer.minSubtotal)}</li>
                {offer.maxDiscount && (
                  <li>Giảm tối đa {voucherMoney(offer.maxDiscount)}</li>
                )}
                <li>
                  Lưu trú từ {offer.minNights} đêm · tối đa {offer.perUserLimit}{' '}
                  lượt/khách
                </li>
                <li>Đến {voucherTime(offer.endsAt)}</li>
              </ul>
              <div className="hotel-offers-ticket-actions">
                <button
                  type="button"
                  disabled={busy || !offer.available}
                  onClick={() => void copy(offer.code)}
                >
                  Sao chép mã
                </button>
                {onSelect && (
                  <button
                    type="button"
                    className="hotel-offers-apply"
                    disabled={busy || !offer.available}
                    onClick={() => void select(offer.code)}
                  >
                    {selecting === offer.code ? 'Đang kiểm tra...' : 'Áp dụng mã này'}
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
      {result && result.meta.totalPages > 1 && (
        <nav className="hotel-offers-pagination" aria-label="Phân trang ưu đãi">
          <button
            type="button"
            disabled={page <= 1 || loading || busy}
            onClick={() => setPage((value) => value - 1)}
          >
            ← Trước
          </button>
          <span>
            {page} / {result.meta.totalPages}
          </span>
          <button
            type="button"
            disabled={page >= result.meta.totalPages || loading || busy}
            onClick={() => setPage((value) => value + 1)}
          >
            Sau →
          </button>
        </nav>
      )}
    </>
  );

  if (compact)
    return (
      <>
        <button
          type="button"
          className="hotel-offers-choose"
          disabled={busy}
          onClick={() => setOpen(true)}
        >
          ◈ Chọn mã giảm giá của khách sạn
          {result ? ` (${result.meta.total})` : ''} →
        </button>
        {open && (
          <PopupDialog
            title="Chọn ưu đãi khách sạn"
            busy={busy}
            onClose={() => setOpen(false)}
          >
            <div className="hotel-offers-popup">{content}</div>
          </PopupDialog>
        )}
      </>
    );

  return (
    <section className="hotel-offers-section" aria-label="Ưu đãi khách sạn">
      <header className="hotel-offers-heading">
        <div>
          <p>ƯU ĐÃI DÀNH CHO BẠN</p>
          <h2>Mã giảm giá khách sạn</h2>
        </div>
        <span>{result ? `${result.meta.total} ưu đãi` : 'Đang cập nhật'}</span>
      </header>
      {content}
    </section>
  );
}