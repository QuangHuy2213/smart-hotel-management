import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/auth.store';
import { BusinessHeading, businessTime } from '../components/BusinessShared';
import { confirmPopup, notifyPopup } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  decideTeamInvitation,
  getMyTeamInvitations,
  requestAccountVerification,
  type TeamInvitation,
} from '../services/business.service';
export default function TeamInvitationsPage() {
  const actor = useAuthStore((s) => s.user),
    navigate = useNavigate();
  const [rows, setRows] = useState<TeamInvitation[]>([]);
  const [verified, setVerified] = useState(false),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [reload, setReload] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setRows([]);
    void getMyTeamInvitations(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setRows(result.data);
        setVerified(result.emailVerified);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [actor?.id, reload]);
  async function decide(id: string, action: 'ACCEPT' | 'REJECT') {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (
        !(await confirmPopup(
          action === 'ACCEPT'
            ? 'Chấp nhận lời mời và trở thành STAFF được phân công tại khách sạn này?'
            : 'Từ chối lời mời tham gia khách sạn?',
          { confirmLabel: action === 'ACCEPT' ? 'Chấp nhận' : 'Từ chối' },
        ))
      )
        return;
      const result = await decideTeamInvitation(id, action);
      notifyPopup(result.message, { kind: 'success' });
      if (result.requiresLogin) {
        useAuthStore.getState().logout();
        navigate('/login', { replace: true });
      } else setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function resend() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await requestAccountVerification();
      notifyPopup(result.message, { kind: 'success' });
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="biz-page">
      <BusinessHeading
        eyebrow="VOYNESTA · LỜI MỜI CỦA BẠN"
        title="Tham gia đội ngũ khách sạn"
        description="Xem lời mời gửi đến đúng email tài khoản của bạn. Mỗi lời mời chỉ cấp quyền cho những khách sạn được ghi rõ."
      >
        <button disabled={busy || loading} onClick={() => setReload((v) => v + 1)}>
          ↻ Kiểm tra lời mời
        </button>
        <Link className="biz-button" to="/account">
          Hồ sơ tài khoản
        </Link>
      </BusinessHeading>
      {!loading && !verified && (
        <section className="biz-panel">
          <div className="biz-panel-body">
            <h2>Xác thực email trước khi nhận lời mời</h2>
            <p>Gửi email xác thực, mở liên kết rồi quay lại nhấn Kiểm tra lời mời.</p>
            <button className="biz-primary" disabled={busy} onClick={() => void resend()}>
              Gửi email xác thực
            </button>
          </div>
        </section>
      )}
      {loading ? (
        <div className="biz-empty" role="status">
          Đang kiểm tra lời mời…
        </div>
      ) : !rows.length ? (
        <div className="biz-empty">Bạn chưa có lời mời đang hiệu lực.</div>
      ) : (
        <div className="biz-invitations">
          {rows.map((row) => (
            <article className="biz-invitation" key={row.id}>
              <span className="biz-badge">LỜI MỜI NHÂN VIÊN</span>
              <h2>{row.hotels?.map((h) => h.name).join(', ') || 'Khách sạn'}</h2>
              <p>
                Vị trí: {row.position}
                <br />
                Gửi đến: {row.email}
                <br />
                Phản hồi trước: {businessTime(row.expiresAt)}
              </p>
              <div className="biz-actions">
                <button
                  className="biz-primary"
                  disabled={busy || !verified}
                  onClick={() => void decide(row.id, 'ACCEPT')}
                >
                  Chấp nhận lời mời
                </button>
                <button disabled={busy} onClick={() => void decide(row.id, 'REJECT')}>
                  Từ chối
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}