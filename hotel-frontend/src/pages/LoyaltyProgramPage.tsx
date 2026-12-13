import './LoyaltyProgramPage.css';
import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuthStore } from '../stores/auth.store';
import { BusinessHeading, BusinessHotelSelect } from '../components/BusinessShared';
import { notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import { getLoyaltyPolicy, saveLoyaltyPolicy } from '../services/business.service';
export default function LoyaltyProgramPage() {
  const user = useAuthStore((s) => s.user),
    staff = user?.role === 'STAFF';
  const [hotelId, setHotelId] = useState(''),
    [enabled, setEnabled] = useState(false),
    [percent, setPercent] = useState('10');
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false);
  const [policyOpen, setPolicyOpen] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (!hotelId) {
      setLoaded(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoaded(false);
    void getLoyaltyPolicy(hotelId, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        setEnabled(value.enabled);
        setPercent(String(value.maxDiscountPercent));
        setLoaded(true);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hotelId, user?.id]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await saveLoyaltyPolicy(hotelId, {
        enabled,
        maxDiscountPercent: Number(percent),
      });
      notifyPopup(result.message, { kind: 'success' });
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const policyPanel = (
    <section className="biz-panel">
            <form
              className="biz-panel-body biz-dialog-form"
              onSubmit={(e) => void save(e)}
            >
              <label className="biz-check">
                <input
                  type="checkbox"
                  checked={enabled}
                  disabled={!staff || busy}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                Tham gia chương trình đổi điểm
              </label>
              <label>
                Giảm tối đa trên tiền phòng (%)
                <input
                  type="number"
                  min="1"
                  max="30"
                  step="1"
                  required
                  value={percent}
                  disabled={!staff || busy}
                  onChange={(e) => setPercent(e.target.value)}
                />
              </label>
              <p className="biz-note">
                Ví dụ giới hạn 10%: mã giảm 10.000 ₫ yêu cầu tiền phòng tối thiểu 100.000
                ₫. Thay đổi chỉ áp dụng mã đổi điểm được phát hành sau đó; điều kiện mã cũ
                được giữ nguyên.
              </p>
              <p className="biz-note">
                Khi tạm ngưng chương trình, khách không đổi thêm mã tại khách sạn này. Các
                mã đã phát hành giữ điều kiện và hạn dùng.
              </p>
              {staff ? (
                <div className="biz-actions">
                  <button type="submit" className="biz-primary" disabled={busy}>
                    Lưu chính sách
                  </button>
                </div>
              ) : (
                <p className="biz-note">
                  ADMIN xem giám sát; STAFF được gán khách sạn thực hiện thay đổi.
                </p>
              )}
            </form>
          </section>
  );
  return (
    <main className="biz-page pms-page pms-loyalty">
      <BusinessHeading
        title="Chương trình đổi điểm"
        description="Khách sạn chủ động tham gia và giới hạn mức giảm cho mã đổi điểm được tạo mới."
      />
      <div className="biz-filters">
        <BusinessHotelSelect
          value={hotelId}
          onChange={(id) => { setPolicyOpen(false); setHotelId(id); }}
          all={false}
          disabled={busy}
        />
      </div>
      {hotelId && loaded && <PmsHighlights busy={loading} label="Chính sách điểm thưởng" items={[
        { label: 'Tham gia chương trình', value: enabled ? 'Đang bật' : 'Tạm ngưng', detail: 'Cấu hình khách sạn' },
        { label: 'Giảm tối đa tiền phòng', value: `${percent}%`, detail: 'Mã phát hành mới', tone: 'blue' },
      ]} />}
      {!hotelId ? (
        <div className="biz-empty">Chọn khách sạn để xem chính sách.</div>
      ) : loading ? (
        <div className="biz-empty" role="status">
          Đang tải chính sách…
        </div>
      ) : (
        loaded && (
          staff ? policyPanel : <section className="biz-panel admin-policy-summary">
            <div className="biz-panel-body"><h2>Chi tiết chính sách</h2><p>ADMIN giám sát; khách sạn tự cập nhật chính sách.</p>
              <button type="button" className="biz-button" onClick={() => setPolicyOpen(true)}>Xem chính sách →</button></div>
            {policyOpen && <PopupDialog title="Chính sách chương trình đổi điểm" onClose={() => setPolicyOpen(false)}>{policyPanel}</PopupDialog>}
          </section>
        )
      )}
    </main>
  );
}