import './TeamPage.css';
import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../stores/auth.store';
import {
  BusinessHeading,
  BusinessHotelSelect,
  businessTime,
} from '../components/BusinessShared';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  decideTeamInvitation,
  getHotelTeam,
  inviteTeamMember,
  revokeTeamAccess,
  type HotelTeam,
} from '../services/business.service';
export default function TeamPage() {
  const actor = useAuthStore((s) => s.user),
    staff = actor?.role === 'STAFF';
  const [hotelId, setHotelId] = useState(''),
    [data, setData] = useState<HotelTeam | null>(null),
    [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [invite, setInvite] = useState(false);
  const [email, setEmail] = useState(''),
    [position, setPosition] = useState('Nhân viên khách sạn');
  const [revoke, setRevoke] = useState<{
      id: string;
      name: string;
      kind: 'assignments' | 'memberships';
    } | null>(null),
    [reason, setReason] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    setData(null);
    if (!hotelId) return;
    const controller = new AbortController();
    setLoading(true);
    void getHotelTeam(hotelId, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          notifyPopup(getAdminApiError(error), { kind: 'error' });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [hotelId, reload, actor?.id]);
  async function create(event: FormEvent) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await inviteTeamMember({
        hotelId,
        email: email.trim(),
        position: position.trim(),
      });
      notifyPopup(result.message, { kind: 'success' });
      setInvite(false);
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function withdraw(id: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (
        !(await confirmPopup('Thu hồi lời mời tham gia khách sạn này?', {
          confirmLabel: 'Thu hồi',
        }))
      )
        return;
      const result = await decideTeamInvitation(id, 'REVOKE');
      notifyPopup(result.message, { kind: 'success' });
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function remove(event: FormEvent) {
    event.preventDefault();
    if (!revoke || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await revokeTeamAccess(revoke.kind, {
        hotelId,
        userId: revoke.id,
        reason: reason.trim(),
      });
      notifyPopup(result.message, { kind: 'success' });
      setRevoke(null);
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="biz-page voy-team-page pms-page pms-team">
      <BusinessHeading
        eyebrow="VOYNESTA · NHÂN SỰ KHÁCH SẠN"
        title="Thành viên & phân công"
        description="Mọi STAFF có cùng quyền vận hành trong khách sạn được gán. Lời mời được người nhận xác thực và chấp nhận."
      >
        {staff && (
          <>
            <Link className="biz-button" to="/team-invitations">
              Lời mời của tôi
            </Link>
            <button
              className="biz-primary"
              disabled={!hotelId || !data || busy}
              onClick={() => {
                setInvite(true);
                setEmail('');
              }}
            >
              ＋ Mời thành viên
            </button>
          </>
        )}
      </BusinessHeading>
      <div className="biz-filters">
        <BusinessHotelSelect
          value={hotelId}
          onChange={setHotelId}
          all={false}
          disabled={busy}
        />
        <button
          disabled={!hotelId || loading || busy}
          onClick={() => setReload((v) => v + 1)}
        >
          ↻ Tải lại
        </button>
      </div>
      {data && <PmsHighlights busy={loading} label="Nhân sự khách sạn" items={[
        { label: 'Thành viên được phân công', value: data.data.length, detail: 'Khách sạn đang chọn' },
        { label: 'Phân công đang hiệu lực', value: data.data.filter(r => r.isActive && r.membershipActive && r.user.status === 'ACTIVE').length, detail: 'Đúng phân quyền', tone: 'blue' },
        { label: 'Lời mời chờ phản hồi', value: data.invitations.filter(r => r.state === 'PENDING').length, detail: 'Trong khách sạn', tone: 'amber' },
        { label: 'Tổng lời mời', value: data.invitations.length, detail: 'Lịch sử lời mời' },
      ]} />}
      {!hotelId ? (
        <div className="biz-empty">Chọn khách sạn để quản lý thành viên.</div>
      ) : loading ? (
        <div className="biz-empty" role="status">
          Đang tải phân công…
        </div>
      ) : (
        data && (
          <>
            <div className="pms-team-workspace">
            <section className="biz-panel">
              <div className="biz-panel-head">
                <h2>{data.hotel.name}</h2>
                <span className="biz-badge">
                  {
                    data.data.filter(
                      (x) =>
                        x.isActive && x.membershipActive && x.user.status === 'ACTIVE',
                    ).length
                  }{' '}
                  phân công hợp lệ
                </span>
              </div>
              <div className="biz-table-wrap">
                <table className="biz-table">
                  <thead>
                    <tr>
                      <th>Thành viên</th>
                      <th>Vị trí</th>
                      <th>Trạng thái</th>
                      <th>Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.data.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <strong>{row.user.fullName}</strong>
                          <small>{row.user.email}</small>
                        </td>
                        <td>{row.position || 'Nhân viên'}</td>
                        <td>
                          <span
                            className={`biz-badge ${row.isActive && row.membershipActive && row.user.status === 'ACTIVE' ? 'biz-badge--green' : 'biz-badge--amber'}`}
                          >
                            {row.isActive &&
                            row.membershipActive &&
                            row.user.status === 'ACTIVE'
                              ? 'Đang có quyền'
                              : 'Chưa có quyền hiệu lực'}
                          </span>
                          <small>
                            Membership:{' '}
                            {row.membershipActive ? 'Hoạt động' : 'Đã thu hồi'} · User:{' '}
                            {row.user.status}
                          </small>
                        </td>
                        <td>
                          {row.userId === actor?.id ? (
                            <span className="biz-badge">Bạn</span>
                          ) : staff ? (
                            <div className="biz-actions">
                              {row.isActive && (
                                <button
                                  disabled={busy}
                                  onClick={() => {
                                    setReason('');
                                    setRevoke({
                                      id: row.userId,
                                      name: row.user.fullName,
                                      kind: 'assignments',
                                    });
                                  }}
                                >
                                  Thu hồi phân công
                                </button>
                              )}
                              {row.membershipActive && (
                                <button
                                  disabled={busy}
                                  className="biz-danger"
                                  onClick={() => {
                                    setReason('');
                                    setRevoke({
                                      id: row.userId,
                                      name: row.user.fullName,
                                      kind: 'memberships',
                                    });
                                  }}
                                >
                                  Thu hồi membership
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="biz-muted">Giám sát</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="biz-panel">
              <div className="biz-panel-head">
                <h2>Lịch sử lời mời</h2>
              </div>
              {data.invitations.length ? (
                <div className="biz-table-wrap">
                  <table className="biz-table">
                    <thead>
                      <tr>
                        <th>Người nhận</th>
                        <th>Vị trí</th>
                        <th>Hạn phản hồi</th>
                        <th>Trạng thái</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {data.invitations.map((row) => (
                        <tr key={row.id}>
                          <td>{row.email}</td>
                          <td>{row.position}</td>
                          <td>{businessTime(row.expiresAt)}</td>
                          <td>
                            <span className="biz-badge">
                              {{
                                PENDING: 'Chờ phản hồi',
                                ACCEPTED: 'Đã nhận',
                                REJECTED: 'Từ chối',
                                REVOKED: 'Thu hồi',
                                EXPIRED: 'Hết hạn',
                              }[row.state] ?? row.state}
                            </span>
                          </td>
                          <td>
                            {staff && row.state === 'PENDING' && (
                              <button
                                disabled={busy}
                                onClick={() => void withdraw(row.id)}
                              >
                                Thu hồi
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="biz-empty">Chưa có lời mời.</div>
              )}
            </section>
            </div>
            <p className="biz-note">
              Thu hồi phân công chỉ tác động khách sạn đang chọn. Thu hồi membership tác
              động toàn Partner và yêu cầu bạn có quyền tại tất cả khách sạn đang phân
              công cho người đó.
            </p>
          </>
        )
      )}
      {invite && (
        <PopupDialog
          title="Mời thành viên khách sạn"
          busy={busy}
          onClose={() => setInvite(false)}
        >
          <div className="biz-page biz-dialog-surface">
            <form className="biz-dialog-form" onSubmit={(e) => void create(e)}>
              <label>
                Email tài khoản đã đăng ký
                <input
                  type="email"
                  required
                  maxLength={255}
                  value={email}
                  disabled={busy}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nhanvien@example.com"
                />
              </label>
              <label>
                Vị trí công việc
                <input
                  required
                  minLength={2}
                  maxLength={100}
                  value={position}
                  disabled={busy}
                  onChange={(e) => setPosition(e.target.value)}
                />
              </label>
              <p className="biz-note">
                Người nhận đăng nhập tài khoản của mình, xác thực email và chấp nhận lời
                mời. Sau đó được cấp membership STAFF và phân công khách sạn đang chọn.
              </p>
              <div className="biz-actions">
                <button type="button" disabled={busy} onClick={() => setInvite(false)}>
                  Đóng
                </button>
                <button type="submit" disabled={busy} className="biz-primary">
                  Gửi lời mời
                </button>
              </div>
            </form>
          </div>
        </PopupDialog>
      )}
      {revoke && (
        <PopupDialog
          title={
            revoke.kind === 'assignments'
              ? 'Thu hồi phân công'
              : 'Thu hồi membership Partner'
          }
          busy={busy}
          onClose={() => setRevoke(null)}
        >
          <div className="biz-page biz-dialog-surface">
            <form className="biz-dialog-form" onSubmit={(e) => void remove(e)}>
              <p>
                Thành viên: <strong>{revoke.name}</strong>
              </p>
              <label>
                Lý do
                <textarea
                  required
                  minLength={10}
                  maxLength={500}
                  value={reason}
                  disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Nhập ít nhất 10 ký tự…"
                />
              </label>
              <div className="biz-actions">
                <button type="button" disabled={busy} onClick={() => setRevoke(null)}>
                  Đóng
                </button>
                <button type="submit" disabled={busy} className="biz-danger">
                  Xác nhận thu hồi
                </button>
              </div>
            </form>
          </div>
        </PopupDialog>
      )}
    </main>
  );
}