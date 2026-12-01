import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  BusinessHeading,
  BusinessPager,
  businessMoney,
  businessTime,
} from '../components/BusinessShared';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import {
  cancelLoyaltyRedemption,
  getLoyaltyHotels,
  getLoyaltyWallet,
  redeemLoyalty,
  type LoyaltyHotel,
  type LoyaltyWallet,
} from '../services/business.service';
import { useAuthStore } from '../stores/auth.store';
export default function LoyaltyPage() {
  const user = useAuthStore((s) => s.user);
  const [wallet, setWallet] = useState<LoyaltyWallet | null>(null),
    [hotels, setHotels] = useState<LoyaltyHotel[]>([]);
  const [page, setPage] = useState(1),
    [reload, setReload] = useState(0),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false),
    [hotelId, setHotelId] = useState(''),
    [points, setPoints] = useState(100);
  const lock = useRef(false),
    request = useRef({ key: '', id: crypto.randomUUID() });
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setWallet(null);
    void Promise.all([
      getLoyaltyWallet(page, controller.signal),
      getLoyaltyHotels(controller.signal),
    ])
      .then(([value, options]) => {
        if (controller.signal.aborted) return;
        setWallet(value);
        setHotels(options.data);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, reload, user?.id]);
  async function redeem(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (
        !(await confirmPopup(
          `Đổi ${points} điểm lấy ưu đãi tối đa ${businessMoney(points * 100)} tại khách sạn đã chọn?`,
          { title: 'Xác nhận đổi điểm', confirmLabel: 'Đổi điểm' },
        ))
      )
        return;
      const key = `${hotelId}:${points}`;
      if (request.current.key !== key) request.current = { key, id: crypto.randomUUID() };
      const result = await redeemLoyalty({
        requestId: request.current.id,
        hotelId,
        points,
      });
      notifyPopup(result.message, { kind: 'success' });
      request.current = { key: '', id: crypto.randomUUID() };
      setOpen(false);
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function cancel(id: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (
        !(await confirmPopup(
          'Thu hồi mã chưa sử dụng và nhận lại điểm? Hệ thống sẽ kiểm tra các booking đang giữ mã.',
          { confirmLabel: 'Thu hồi và hoàn điểm' },
        ))
      )
        return;
      const result = await cancelLoyaltyRedemption(id);
      notifyPopup(result.message, { kind: 'success' });
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="biz-page voy-loyalty-page">
      <BusinessHeading
        eyebrow="VOYNESTA REWARDS"
        title="Chuyến đi thêm giá trị"
        description="Tích điểm từ kỳ lưu trú hoàn thành, đổi thành ưu đãi riêng cho chuyến đi tiếp theo."
      >
        <button onClick={() => setReload((v) => v + 1)} disabled={loading || busy}>
          ↻ Cập nhật điểm
        </button>
        <button
          className="biz-primary"
          disabled={loading || busy || !wallet || wallet.balance < 100 || !hotels.length}
          onClick={() => setOpen(true)}
        >
          ✦ Đổi ưu đãi
        </button>
      </BusinessHeading>
      {loading ? (
        <div className="biz-empty" role="status">
          Đang tải ví điểm…
        </div>
      ) : !wallet ? (
        <div className="biz-empty">Chưa lấy được ví điểm. Hãy cập nhật lại.</div>
      ) : (
        <>
          <section className="biz-wallet-hero">
            <div>
              <span className="biz-badge">
                {wallet.tier === 'GOLD'
                  ? 'THÀNH VIÊN VÀNG'
                  : wallet.tier === 'SILVER'
                    ? 'THÀNH VIÊN BẠC'
                    : 'SMART MEMBER'}
              </span>
              <h2>
                {wallet.balance.toLocaleString('vi-VN')}{' '}
                <small style={{ fontSize: 17 }}>điểm</small>
              </h2>
              <p>Điểm hiện có của {user?.fullName || 'bạn'}.</p>
            </div>
            <div>
              <strong>Hành trình thành viên</strong>
              <div className="biz-wallet-meter">
                <span
                  style={{
                    width: `${Math.min(100, (wallet.lifetime / (wallet.lifetime >= 1000 ? 3000 : 1000)) * 100)}%`,
                  }}
                />
              </div>
              <p>
                {wallet.nextTier
                  ? `Còn ${wallet.nextTier.remaining.toLocaleString('vi-VN')} điểm tích lũy để lên hạng ${wallet.nextTier.name === 'GOLD' ? 'Vàng' : 'Bạc'}.`
                  : 'Bạn đã đạt hạng Vàng.'}
              </p>
              <small>
                Tổng điểm tích lũy: {wallet.lifetime.toLocaleString('vi-VN')} · Đổi điểm
                không làm giảm tiến độ hạng.
              </small>
            </div>
          </section>
          <section className="biz-panel">
            <div className="biz-panel-head">
              <h2>Ưu đãi riêng của bạn</h2>
              <span className="biz-badge">
                {wallet.redemptions.length} giao dịch gần nhất
              </span>
            </div>
            <div className="biz-panel-body">
              {!wallet.redemptions.length ? (
                <p>
                  Chưa có mã đổi điểm. Đổi từ 100 điểm khi khách sạn tham gia chương
                  trình.
                </p>
              ) : (
                <div className="biz-reward-grid">
                  {wallet.redemptions.map((r) => (
                    <article className="biz-reward" key={r.id}>
                      <h3>{r.hotelName}</h3>
                      <code>{r.code}</code>
                      <p>
                        Giảm {businessMoney(r.discount)} · Tiền phòng tối thiểu{' '}
                        {businessMoney(r.minSubtotal)}.<br />
                        Đã đổi {r.points} điểm · Hết hạn {businessTime(r.expiresAt)}
                      </p>
                      {r.cancelledAt ? (
                        <span className="biz-badge">Đã hoàn điểm</span>
                      ) : (
                        <div className="biz-actions">
                          <Link
                            className="biz-button biz-primary"
                            to={`/hotels/${r.hotelSlug}`}
                          >
                            Chọn phòng
                          </Link>
                          <button disabled={busy} onClick={() => void cancel(r.id)}>
                            Hoàn điểm nếu chưa dùng
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
          <section className="biz-panel">
            <div className="biz-panel-head">
              <h2>Lịch sử điểm</h2>
            </div>
            <div className="biz-table-wrap">
              <table className="biz-table">
                <thead>
                  <tr>
                    <th>Thời gian</th>
                    <th>Nội dung</th>
                    <th className="biz-number">Thay đổi</th>
                  </tr>
                </thead>
                <tbody>
                  {wallet.data.map((entry) => (
                    <tr key={entry.id}>
                      <td>{businessTime(entry.createdAt)}</td>
                      <td>{entry.description}</td>
                      <td className="biz-number">
                        <span
                          className={`biz-badge ${entry.delta > 0 ? 'biz-badge--green' : 'biz-badge--amber'}`}
                        >
                          {entry.delta > 0 ? '+' : ''}
                          {entry.delta.toLocaleString('vi-VN')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!wallet.data.length && (
                <div className="biz-empty">
                  Điểm sẽ xuất hiện sau khi hoàn tất kỳ lưu trú đủ điều kiện.
                </div>
              )}
            </div>
            <BusinessPager meta={wallet.meta} busy={busy} onPage={setPage} />
          </section>
          <section className="biz-panel">
            <div className="biz-panel-body">
              <h2>Tích điểm và đổi ưu đãi</h2>
              <p>
                • Mỗi {businessMoney(wallet.rules.earnPerVnd)} tiền phòng thực thu sau
                hoàn tiền được 1 điểm, tối đa{' '}
                {wallet.rules.maximumPerBooking.toLocaleString('vi-VN')} điểm/booking.
              </p>
              <p>
                • Điểm được cộng sau khi trả phòng và sự kiện hoàn tất được xử lý. Booking
                hủy, giữ chỗ hoặc chưa trả phòng chưa được tích điểm.
              </p>
              <p>
                • 100 điểm đổi mã giảm 10.000 ₫, dùng trong 30 ngày tại khách sạn tham
                gia. Mỗi mã chỉ dành cho tài khoản của bạn, một lượt và không cộng dồn mã
                khác.
              </p>
              <p>
                • Điều kiện tiền phòng tối thiểu phụ thuộc giới hạn giảm của khách sạn lúc
                đổi. Có thể thu hồi mã chưa dùng để nhận lại điểm, kể cả mã hết hạn. Mã đã
                dùng không được hoàn điểm.
              </p>
            </div>
          </section>
        </>
      )}
      {open && (
        <PopupDialog
          title="Đổi điểm lấy ưu đãi"
          busy={busy}
          onClose={() => setOpen(false)}
        >
          <div className="biz-page biz-dialog-surface">
            <form className="biz-dialog-form" onSubmit={(e) => void redeem(e)}>
              <label>
                Khách sạn tham gia
                <select
                  required
                  value={hotelId}
                  disabled={busy}
                  onChange={(e) => setHotelId(e.target.value)}
                >
                  <option value="">Chọn khách sạn</option>
                  {hotels.map((h) => (
                    <option value={h.id} key={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Số điểm đổi
                <select
                  value={points}
                  disabled={busy}
                  onChange={(e) => setPoints(Number(e.target.value))}
                >
                  {Array.from({ length: 10 }, (_, i) => (i + 1) * 100).map((n) => (
                    <option key={n} value={n} disabled={n > (wallet?.balance ?? 0)}>
                      {n} điểm → giảm {businessMoney(n * 100)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="biz-note">
                Mã có hiệu lực 30 ngày.{' '}
                {hotelId &&
                  `Tiền phòng tối thiểu ${businessMoney(Math.ceil((points * 100 * 100) / (hotels.find((h) => h.id === hotelId)?.loyaltyMaxDiscountPercent ?? 10)))}.`}
              </p>
              <div className="biz-actions">
                <button type="button" disabled={busy} onClick={() => setOpen(false)}>
                  Đóng
                </button>
                <button type="submit" className="biz-primary" disabled={busy || !hotelId}>
                  Đổi điểm
                </button>
              </div>
            </form>
          </div>
        </PopupDialog>
      )}
    </main>
  );
}