import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuthStore } from '../stores/auth.store';
import {
  BusinessHeading,
  BusinessPager,
  businessTime,
} from '../components/BusinessShared';
import { notifyPopup, PopupDialog } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  changeManagedUserStatus,
  changeManagedUserRole,
  getManagedUsers,
  type AccountRole,
  type AccountStatus,
  type ManagedUser,
} from '../services/business.service';
import type { ApiPage } from '../services/experience.service';
const labels: Record<AccountStatus, string> = {
  ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động',
  BANNED: 'Đã khóa',
};
const roleLabels: Record<AccountRole, string> = { CUSTOMER: 'Khách hàng', STAFF: 'Nhân viên', ADMIN: 'Quản trị viên' };
export default function UserManagementPage() {
  const actor = useAuthStore((s) => s.user);
  const [page, setPage] = useState(1),
    [reload, setReload] = useState(0);
  const [draft, setDraft] = useState({
    search: '',
    role: '' as AccountRole | '',
    status: '' as AccountStatus | '',
  });
  const [query, setQuery] = useState(draft),
    [data, setData] = useState<ApiPage<ManagedUser> | null>(null);
  const [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [target, setTarget] = useState<ManagedUser | null>(null);
  const [status, setStatus] = useState<AccountStatus>('BANNED'),
    [reason, setReason] = useState('');
  const [mode, setMode] = useState<'status' | 'role'>('status');
  const [role, setRole] = useState<'CUSTOMER' | 'STAFF'>('STAFF');
  const lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    void getManagedUsers(
      {
        page,
        search: query.search || undefined,
        role: query.role || undefined,
        status: query.status || undefined,
      },
      controller.signal,
    )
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
  }, [page, query, reload, actor?.id]);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!target || lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = mode === 'role' ? await changeManagedUserRole(target.id, role, reason.trim()) : await changeManagedUserStatus(target.id, status, reason.trim());
      notifyPopup(result.message, { kind: 'success' });
      setTarget(null);
      setReload((v) => v + 1);
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="biz-page voy-users-page">
      <BusinessHeading
        eyebrow="QUẢN LÝ NỀN TẢNG"
        title="Tài khoản người dùng"
        description="Tìm tài khoản, theo dõi trạng thái và quản lý quyền truy cập nền tảng."
      >
        <button disabled={loading} onClick={() => setReload((v) => v + 1)}>
          ↻ Làm mới
        </button>
      </BusinessHeading>
      <form
        className="biz-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery({ ...draft });
        }}
      >
        <label>
          Họ tên / email / điện thoại
          <input
            maxLength={120}
            placeholder="Tìm tài khoản…"
            value={draft.search}
            onChange={(e) => setDraft({ ...draft, search: e.target.value })}
          />
        </label>
        <label>
          Vai trò
          <select
            value={draft.role}
            onChange={(e) =>
              setDraft({ ...draft, role: e.target.value as AccountRole | '' })
            }
          >
            <option value="">Tất cả vai trò</option>
            <option value="CUSTOMER">Khách hàng</option>
            <option value="STAFF">Nhân viên khách sạn</option>
            <option value="ADMIN">Quản trị viên</option>
          </select>
        </label>
        <label>
          Trạng thái
          <select
            value={draft.status}
            onChange={(e) =>
              setDraft({ ...draft, status: e.target.value as AccountStatus | '' })
            }
          >
            <option value="">Tất cả trạng thái</option>
            {Object.entries(labels).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button className="biz-primary" disabled={loading} type="submit">
          Tìm kiếm
        </button>
      </form>
      <section className="biz-panel">
        <div className="biz-panel-head">
          <h2>Danh sách tài khoản</h2>
          <span className="biz-badge">{data?.meta.total ?? '—'} tài khoản</span>
        </div>
        {loading ? (
          <div className="biz-empty" role="status">
            Đang tải tài khoản…
          </div>
        ) : !data?.data.length ? (
          <div className="biz-empty">Không có tài khoản phù hợp bộ lọc.</div>
        ) : (
          <div className="biz-table-wrap">
            <table className="biz-table">
              <thead>
                <tr>
                  <th>Người dùng</th>
                  <th>Vai trò</th>
                  <th>Trạng thái</th>
                  <th>Xác thực email</th>
                  <th>Hoạt động</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <strong>{user.fullName}</strong>
                      <small>{user.email}</small>
                      <small>{user.phone || 'Chưa có điện thoại'}</small>
                    </td>
                    <td>
                      <span className="biz-badge">{roleLabels[user.role]}</span>
                    </td>
                    <td>
                      <span
                        className={`biz-badge ${user.status === 'ACTIVE' ? 'biz-badge--green' : user.status === 'BANNED' ? 'biz-badge--red' : 'biz-badge--amber'}`}
                      >
                        {labels[user.status]}
                      </span>
                    </td>
                    <td>{user.emailVerifiedAt ? '✓ Đã xác thực' : 'Chưa xác thực'}</td>
                    <td>
                      <small>Đăng nhập: {businessTime(user.lastLoginAt)}</small>
                      <small>
                        {user._count.bookings} đặt phòng · {user._count.partnerMemberships}{' '}
                        đối tác
                      </small>
                    </td>
                    <td>
                      {user.id === actor?.id ? (
                        <span className="biz-badge">Tài khoản của bạn</span>
                      ) : (
                        <div className="biz-actions voy-user-actions">
                        {user.role !== 'ADMIN' && <button type="button" onClick={() => {
                          setMode('role'); setRole(user.role === 'STAFF' ? 'CUSTOMER' : 'STAFF');
                          setReason(''); setTarget(user);
                        }}>Đổi vai trò</button>}
                        <button
                          className={user.status === 'ACTIVE' ? 'biz-danger' : ''}
                          onClick={() => {
                            setMode('status');
                            setTarget(user);
                            setReason('');
                            setStatus(user.status === 'ACTIVE' ? 'BANNED' : 'ACTIVE');
                          }}
                        >
                          {user.status === 'ACTIVE' ? 'Khóa tài khoản' : 'Mở khóa'}
                        </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <BusinessPager
          meta={data?.meta ?? null}
          busy={loading || busy}
          onPage={setPage}
        />
      </section>
      {target && (
        <PopupDialog
          title={mode === "role" ? "Đổi vai trò tài khoản" : "Cập nhật trạng thái tài khoản"}
          busy={busy}
          onClose={() => setTarget(null)}
        >
          <div className="biz-page biz-dialog-surface">
            <form className="biz-dialog-form" onSubmit={(e) => void submit(e)}>
              <p>
                {target.fullName} · {target.email}
              </p>
              {mode === 'role' ? <label>
                Vai trò mới
                <select value={role} disabled={busy} onChange={(e) => setRole(e.target.value as 'CUSTOMER' | 'STAFF')}>
                  <option value="CUSTOMER">Khách hàng</option>
                  <option value="STAFF">Nhân viên khách sạn</option>
                </select>
              </label> : <label>
                Trạng thái mới
                <select
                  value={status}
                  disabled={busy}
                  onChange={(e) => setStatus(e.target.value as AccountStatus)}
                >
                  {Object.entries(labels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>}
              {mode === 'role' && <p className="biz-note">{role === 'CUSTOMER' ? 'Các quyền thành viên và phân công khách sạn cũ sẽ bị thu hồi.' : 'Sau khi đổi vai trò, vào Giám sát nhân sự để phân công khách sạn.'}</p>}
              <label>
                Lý do
                <textarea
                  required
                  minLength={10}
                  maxLength={500}
                  rows={4}
                  value={reason}
                  disabled={busy}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Nhập ít nhất 10 ký tự…"
                />
              </label>
              <p className="biz-note">
                Thay đổi sẽ kết thúc các phiên đăng nhập cũ của tài khoản này và được ghi
                vào nhật ký.
              </p>
              <div className="biz-actions">
                <button type="button" disabled={busy} onClick={() => setTarget(null)}>
                  Đóng
                </button>
                <button className="biz-primary" disabled={busy} type="submit">
                  Xác nhận cập nhật
                </button>
              </div>
            </form>
          </div>
        </PopupDialog>
      )}
    </main>
  );
}