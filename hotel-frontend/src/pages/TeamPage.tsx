import './TeamPage.css';
import PmsHighlights from '../partner/components/PmsHighlights';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuthStore } from '../stores/auth.store';
import {
  BusinessHeading,
  BusinessHotelSelect,
} from '../components/BusinessShared';
import { notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  getHotelTeam,
  assignHotelStaff,
  revokeTeamAccess,
  type HotelTeam,
} from '../services/business.service';
export default function TeamPage() {
  const actor = useAuthStore((s) => s.user),
    admin = actor?.role === 'ADMIN',
    canManage = admin || actor?.role === 'STAFF';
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
      const result = await assignHotelStaff({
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
        eyebrow="NHÂN SỰ KHÁCH SẠN"
        title="Thành viên & phân công"
        description="Quản lý nhân viên và quyền vận hành theo từng khách sạn."
      >
        {admin && (
          <>
            <button
              className="biz-primary"
              disabled={!hotelId || !data || busy}
              onClick={() => {
                setInvite(true);
                setEmail('');
              }}
            >
              ＋ Phân công nhân viên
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
        { label: 'Phân công đang hiệu lực', value: data.data.filter(r => r.isActive && r.membershipActive && r.user.status === 'ACTIVE' && r.user.role === 'STAFF').length, detail: 'Đúng phân quyền', tone: 'blue' },
        { label: 'Phân công không hiệu lực', value: data.data.filter(r => !r.isActive || !r.membershipActive || r.user.status !== 'ACTIVE' || r.user.role !== 'STAFF').length, detail: 'Cần kiểm tra', tone: 'amber' },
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
                        x.isActive && x.membershipActive && x.user.status === 'ACTIVE' && x.user.role === 'STAFF',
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
                            className={`biz-badge ${row.isActive && row.membershipActive && row.user.status === 'ACTIVE' && row.user.role === 'STAFF' ? 'biz-badge--green' : 'biz-badge--amber'}`}
                          >
                            {row.isActive &&
                            row.membershipActive &&
                            row.user.status === 'ACTIVE' && row.user.role === 'STAFF'
                              ? 'Đang có quyền'
                              : 'Chưa có quyền hiệu lực'}
                          </span>
                          <small>
                            Thành viên đối tác:{' '}
                            {row.membershipActive ? 'Hoạt động' : 'Đã thu hồi'} · Tài khoản:{' '}
                            {row.user.status === "ACTIVE" ? "Hoạt động" : row.user.status === "BANNED" ? "Đã khóa" : "Ngừng hoạt động"}
                          </small>
                        </td>
                        <td>
                          {row.userId === actor?.id ? (
                            <span className="biz-badge">Bạn</span>
                          ) : canManage ? (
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
                                  Thu hồi quyền thành viên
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
            </div>
            <p className="biz-note">
              Thu hồi phân công chỉ tác động khách sạn đang chọn. Thu hồi quyền thành viên tác
              động toàn đối tác và yêu cầu bạn có quyền tại tất cả khách sạn đang phân
              công cho người đó.
            </p>
          </>
        )
      )}
      {invite && (
        <PopupDialog
          title="Phân công nhân viên khách sạn"
          busy={busy}
          onClose={() => setInvite(false)}
        >
          <div className="biz-page biz-dialog-surface">
            <form className="biz-dialog-form" onSubmit={(e) => void create(e)}>
              <label>
                Email tài khoản nhân viên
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
                Tài khoản phải có vai trò Nhân viên và đang hoạt động. Quyền chỉ được cấp tại khách sạn đang chọn.
              </p>
              <div className="biz-actions">
                <button type="button" disabled={busy} onClick={() => setInvite(false)}>
                  Đóng
                </button>
                <button type="submit" disabled={busy} className="biz-primary">
                  Lưu phân công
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
              : 'Thu hồi quyền thành viên đối tác'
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