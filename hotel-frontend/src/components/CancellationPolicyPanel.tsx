import { useEffect, useState, type FormEvent } from 'react';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from './RealtimeToast';
import {
  getCancellationPolicy,
  saveCancellationPolicy,
  type CancellationPolicy,
  type PolicyResponse,
} from '../services/experience.service';
import '../styles/guest-experience.css';

export function PolicyDescription({ policy }: { policy: CancellationPolicy }) {
  return (
    <div className="gx-policy-text">
      <strong>
        {policy.enabled
          ? 'Điều kiện hủy đặt phòng'
          : 'Chính sách hủy cần khách sạn xem xét'}
      </strong>
      <p>{policy.description}</p>
      {policy.enabled && (
        <ul>
          <li>
            Hoàn 100% tiền phòng đã thanh toán khi gửi yêu cầu trước giờ nhận phòng ít
            nhất {policy.freeBeforeHours} giờ.
          </li>
          <li>
            Từ {policy.partialBeforeHours} đến dưới {policy.freeBeforeHours} giờ trước
            nhận phòng: hoàn {policy.partialRefundPercent}%.
          </li>
          <li>
            Trong {policy.partialBeforeHours} giờ trước nhận phòng: không hoàn theo chính
            sách.
          </li>
        </ul>
      )}
      <small>
        Điều kiện được lưu khi giữ phòng. Khoản hoàn chỉ được xác nhận sau khi khách sạn
        duyệt và giao dịch hoàn thực tế hoàn tất.
      </small>
    </div>
  );
}
export function CancellationPolicyNotice({ hotelId }: { hotelId: string }) {
  const [data, setData] = useState<PolicyResponse | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void getCancellationPolicy(hotelId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      });
    return () => controller.abort();
  }, [hotelId]);
  return data ? (
    <section className="gx-policy-notice">
      <PolicyDescription policy={data.policy} />
    </section>
  ) : null;
}
export function CancellationPolicyEditor({
  hotelId,
  canEdit,
  onClose,
}: {
  hotelId: string;
  canEdit: boolean;
  onClose: () => void;
}) {
  const [data, setData] = useState<PolicyResponse | null>(null);
  const [policy, setPolicy] = useState<CancellationPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getCancellationPolicy(hotelId, controller.signal, true)
      .then((result) => {
        if (!controller.signal.aborted) {
          setData(result);
          setPolicy(result.policy);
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
  }, [hotelId, reload]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!data || !policy || saving || !canEdit) return;
    if (policy.partialBeforeHours > policy.freeBeforeHours) {
      notifyPopup('Mốc hoàn một phần phải nhỏ hơn hoặc bằng mốc miễn phí.', {
        kind: 'warning',
      });
      return;
    }
    setSaving(true);
    try {
      if (
        !(await confirmPopup(
          'Lưu chính sách hủy mới? Booking đã tạo vẫn giữ chính sách đã chốt trước đó.',
        ))
      )
        return;
      const { version: _version, ...values } = policy;
      const result = await saveCancellationPolicy(hotelId, {
        ...values,
        expectedVersion: data.version ?? policy.version,
      });
      notifyPopup(result.message, { kind: 'success' });
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      setSaving(false);
    }
  }
  return (
    <PopupDialog title="Chính sách hủy & hoàn tiền" onClose={onClose} busy={saving}>
      <form className="gx-form" onSubmit={(event) => void save(event)}>
        {loading ? (
          <p role="status">Đang tải chính sách...</p>
        ) : !policy ? (
          <>
            <p>Chưa tải được chính sách.</p>
            <button type="button" onClick={() => setReload((v) => v + 1)}>
              Thử lại
            </button>
          </>
        ) : (
          <>
            <h3>{data?.hotelName}</h3>
            <label className="gx-check">
              <input
                type="checkbox"
                checked={policy.enabled}
                disabled={saving || !canEdit}
                onChange={(e) => setPolicy({ ...policy, enabled: e.target.checked })}
              />
              <span>Công bố điều kiện tính hoàn tiền tự động cho đơn mới</span>
            </label>
            <div className="gx-form-grid">
              <label>
                Miễn phí trước nhận phòng (giờ)
                <input
                  type="number"
                  min="0"
                  max="8760"
                  step="1"
                  required
                  value={policy.freeBeforeHours}
                  disabled={saving || !canEdit}
                  onChange={(e) =>
                    setPolicy({ ...policy, freeBeforeHours: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Mốc hoàn một phần (giờ)
                <input
                  type="number"
                  min="0"
                  max="8760"
                  step="1"
                  required
                  value={policy.partialBeforeHours}
                  disabled={saving || !canEdit}
                  onChange={(e) =>
                    setPolicy({ ...policy, partialBeforeHours: Number(e.target.value) })
                  }
                />
              </label>
              <label>
                Tỷ lệ hoàn một phần (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  required
                  value={policy.partialRefundPercent}
                  disabled={saving || !canEdit}
                  onChange={(e) =>
                    setPolicy({ ...policy, partialRefundPercent: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <label>
              Mô tả cho khách
              <textarea
                rows={4}
                minLength={5}
                maxLength={1000}
                required
                value={policy.description}
                disabled={saving || !canEdit}
                onChange={(e) => setPolicy({ ...policy, description: e.target.value })}
              />
            </label>
            <PolicyDescription policy={policy} />
            {canEdit ? (
              <button className="gx-primary" disabled={saving}>
                {saving ? 'Đang lưu...' : 'Lưu chính sách cho booking mới'}
              </button>
            ) : (
              <p className="gx-note">
                ADMIN xem để giám sát. STAFF được gán khách sạn cập nhật chính sách.
              </p>
            )}
          </>
        )}
      </form>
    </PopupDialog>
  );
}