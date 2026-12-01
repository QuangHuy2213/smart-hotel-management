import '../styles/business-suite.css';
import { requestAccountVerification } from '../services/business.service';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { getAdminApiError } from '../admin/services/admin.service';
import { confirmPopup, notifyPopup, PopupDialog } from '../components/RealtimeToast';
import {
  changeAccountPassword,
  deleteTraveller,
  getAccount,
  getSavedTravellers,
  saveAccount,
  saveTraveller,
  type AccountProfile,
  type SavedTraveller,
  type TravellerValues,
} from '../services/experience.service';
import { useAuthStore } from '../stores/auth.store';
import '../styles/guest-experience.css';

const emptyTraveller: TravellerValues = {
  fullName: '',
  dateOfBirth: null,
  gender: 'UNSPECIFIED',
  nationality: 'Việt Nam',
  phone: null,
};
export default function AccountPage() {
  const navigate = useNavigate();
  const actor = useAuthStore((s) => s.user);
  const customer = actor?.role === 'CUSTOMER';
  const [profile, setProfile] = useState<AccountProfile | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [emailNotifications, setEmailNotifications] = useState(true);
  const [tab, setTab] = useState<'profile' | 'travellers' | 'security'>('profile');
  const [travellers, setTravellers] = useState<SavedTraveller[]>([]);
  const [traveller, setTraveller] = useState<{
    id: string | null;
    values: TravellerValues;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void getAccount(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setProfile(result);
        setFullName(result.fullName);
        setPhone(result.phone ?? '');
        setDateOfBirth(result.dateOfBirth?.slice(0, 10) ?? '');
        setEmailNotifications(result.emailNotifications);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setProfile(null);
          notifyPopup(getAdminApiError(error), { kind: 'error' });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    if (customer)
      void getSavedTravellers(controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setTravellers(result.data);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted)
            notifyPopup(getAdminApiError(error), { kind: 'error' });
        });
    return () => controller.abort();
  }, [reload, actor?.id, actor?.role, customer]);
  async function run(action: () => Promise<{ message: string }>, after?: () => void) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const result = await action();
      notifyPopup(result.message, { kind: 'success' });
      after?.();
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function updateProfile(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const result = await saveAccount({
        fullName: fullName.trim(),
        phone: phone.trim() || null,
        dateOfBirth: dateOfBirth || null,
        emailNotifications,
      });
      if (useAuthStore.getState().user?.id === result.user.id) {
        const updated = { ...useAuthStore.getState().user!, ...result.user };
        localStorage.setItem('authUser', JSON.stringify(updated));
        useAuthStore.setState({ user: updated });
        setProfile(result.user);
      }
      return result;
    });
  }
  function updatePassword(event: FormEvent) {
    event.preventDefault();
    if (newPassword !== confirmPassword) {
      notifyPopup('Hai lần nhập mật khẩu mới chưa trùng nhau.', { kind: 'warning' });
      return;
    }
    void run(
      () => changeAccountPassword(currentPassword, newPassword),
      () => {
        useAuthStore.getState().logout();
        navigate('/login', { replace: true });
      },
    );
  }
  function submitTraveller(event: FormEvent) {
    event.preventDefault();
    if (!traveller) return;
    void run(
      () =>
        saveTraveller(traveller.id, {
          ...traveller.values,
          fullName: traveller.values.fullName.trim(),
          phone: traveller.values.phone?.trim() || null,
          dateOfBirth: traveller.values.dateOfBirth?.slice(0, 10) || null,
          nationality: traveller.values.nationality?.trim() || null,
        }),
      () => {
        setTraveller(null);
        setReload((v) => v + 1);
      },
    );
  }
  return (
    <main className="gx-page gx-page--customer">
      <header className="gx-heading">
        <div>
          <p className="gx-eyebrow">VOYNESTA · TÀI KHOẢN CỦA BẠN</p>
          <h1>Hồ sơ & tùy chọn</h1>
          <p>Quản lý thông tin cá nhân, người đi cùng và bảo mật tài khoản.</p>
        </div>
        <Link
          to={
            customer
              ? '/my-emails'
              : actor?.role === 'ADMIN'
                ? '/admin/emails'
                : '/partner/emails'
          }
          className="gx-link-button"
        >
          Email giao dịch →
        </Link>
      </header>
      <div className="gx-account-layout">
        <aside className="gx-account-nav">
          <div className="gx-avatar">
            {(profile?.fullName || actor?.email || 'S').slice(0, 1).toUpperCase()}
          </div>
          <strong>{profile?.fullName || actor?.fullName}</strong>
          <small>{profile?.email || actor?.email}</small>
          <span
            className={`biz-badge ${profile?.emailVerifiedAt ? 'biz-badge--green' : 'biz-badge--amber'}`}
          >
            {profile?.emailVerifiedAt ? 'Email đã xác thực' : 'Email chưa xác thực'}
          </span>
          {profile && !profile.emailVerifiedAt && (
            <button
              disabled={busy}
              onClick={() => void run(() => requestAccountVerification())}
            >
              Gửi email xác thực
            </button>
          )}
          <div className="biz-security-links">
            {customer && (
              <Link to="/my-rewards" className="biz-link">
                Ví điểm thưởng
              </Link>
            )}
            {(customer || actor?.role === 'STAFF') && (
              <Link to="/team-invitations" className="biz-link">
                Lời mời nhân viên
              </Link>
            )}
          </div>
          <nav aria-label="Mục tài khoản">
            <button
              aria-pressed={tab === 'profile'}
              disabled={busy}
              onClick={() => setTab('profile')}
            >
              Thông tin cá nhân
            </button>
            {customer && (
              <button
                aria-pressed={tab === 'travellers'}
                disabled={busy}
                onClick={() => setTab('travellers')}
              >
                Người đi cùng
              </button>
            )}
            <button
              aria-pressed={tab === 'security'}
              disabled={busy}
              onClick={() => setTab('security')}
            >
              Mật khẩu & bảo mật
            </button>
          </nav>
        </aside>
        <section className="gx-card gx-account-content">
          {loading ? (
            <p className="gx-empty" role="status">
              Đang tải tài khoản...
            </p>
          ) : !profile ? (
            <div className="gx-empty">
              <p>Chưa tải được thông tin.</p>
              <button onClick={() => setReload((v) => v + 1)}>Thử lại</button>
            </div>
          ) : tab === 'profile' ? (
            <>
              <h2>Thông tin cá nhân</h2>
              <p className="gx-note">
                Thông tin liên hệ giúp bạn điền đặt phòng nhanh hơn.
              </p>
              <form className="gx-form" onSubmit={updateProfile}>
                <div className="gx-form-grid">
                  <label>
                    Họ và tên
                    <input
                      required
                      minLength={2}
                      maxLength={120}
                      autoComplete="name"
                      value={fullName}
                      disabled={busy}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </label>
                  <label>
                    Email đăng nhập
                    <input value={profile.email} readOnly autoComplete="email" />
                  </label>
                  <label>
                    Số điện thoại
                    <input
                      type="tel"
                      pattern="\+?[0-9]{9,15}"
                      maxLength={16}
                      autoComplete="tel"
                      value={phone}
                      disabled={busy}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </label>
                  <label>
                    Ngày sinh
                    <input
                      type="date"
                      min="1900-01-01"
                      max={today}
                      value={dateOfBirth}
                      disabled={busy}
                      onChange={(e) => setDateOfBirth(e.target.value)}
                    />
                  </label>
                </div>
                <label className="gx-check">
                  <input
                    type="checkbox"
                    checked={emailNotifications}
                    disabled={busy}
                    onChange={(e) => setEmailNotifications(e.target.checked)}
                  />
                  <span>Nhận email xác nhận giao dịch và nhắc lịch nhận phòng</span>
                </label>
                <div className="gx-actions">
                  <button className="gx-primary" disabled={busy}>
                    {busy ? 'Đang lưu...' : 'Lưu thay đổi'}
                  </button>
                  <Link
                    to={
                      customer
                        ? '/my-emails'
                        : actor?.role === 'ADMIN'
                          ? '/admin/emails'
                          : '/partner/emails'
                    }
                  >
                    Xem email đã tạo
                  </Link>
                </div>
              </form>
            </>
          ) : tab === 'security' ? (
            <>
              <h2>Đổi mật khẩu</h2>
              <p className="gx-note">
                Mật khẩu mới cần từ 10 ký tự, có chữ và số. Đổi mật khẩu sẽ kết thúc các
                phiên đăng nhập cũ.
              </p>
              <form className="gx-form" onSubmit={updatePassword}>
                <label>
                  Mật khẩu hiện tại
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={currentPassword}
                    maxLength={72}
                    disabled={busy}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                  />
                </label>
                <label>
                  Mật khẩu mới
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={10}
                    maxLength={72}
                    value={newPassword}
                    disabled={busy}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </label>
                <label>
                  Nhập lại mật khẩu mới
                  <input
                    required
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={10}
                    maxLength={72}
                    value={confirmPassword}
                    disabled={busy}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </label>
                <label className="gx-check">
                  <input
                    type="checkbox"
                    checked={showPassword}
                    onChange={(e) => setShowPassword(e.target.checked)}
                  />
                  <span>Hiển thị mật khẩu</span>
                </label>
                <button className="gx-primary" disabled={busy}>
                  {busy ? 'Đang cập nhật...' : 'Đổi mật khẩu'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="gx-section-heading">
                <div>
                  <h2>Người đi cùng</h2>
                  <p className="gx-note">
                    Lưu tối đa 20 người. Chọn lại khi đặt phòng để điền nhanh thông tin
                    lưu trú.
                  </p>
                </div>
                <button
                  className="gx-primary"
                  disabled={busy || travellers.length >= 20}
                  onClick={() =>
                    setTraveller({ id: null, values: { ...emptyTraveller } })
                  }
                >
                  ＋ Thêm người
                </button>
              </div>
              {!travellers.length ? (
                <p className="gx-empty">Bạn chưa lưu người đi cùng.</p>
              ) : (
                <div className="gx-travellers">
                  {travellers.map((person) => (
                    <article key={person.id}>
                      <span className="gx-person-symbol">
                        {person.fullName.slice(0, 1)}
                      </span>
                      <div>
                        <strong>{person.fullName}</strong>
                        <p>
                          {person.nationality || 'Chưa thêm quốc tịch'}
                          {person.dateOfBirth
                            ? ` · ${person.dateOfBirth.slice(0, 10).split('-').reverse().join('/')}`
                            : ''}
                        </p>
                        <small>{person.phone}</small>
                      </div>
                      <div className="gx-actions">
                        <button
                          disabled={busy}
                          onClick={() =>
                            setTraveller({
                              id: person.id,
                              values: {
                                fullName: person.fullName,
                                phone: person.phone,
                                dateOfBirth: person.dateOfBirth?.slice(0, 10) ?? null,
                                gender: person.gender,
                                nationality: person.nationality,
                              },
                            })
                          }
                        >
                          Sửa
                        </button>
                        <button
                          disabled={busy}
                          onClick={async () => {
                            if (
                              await confirmPopup(
                                `Xóa ${person.fullName} khỏi danh sách lưu? Thông tin trên booking cũ vẫn được giữ.`,
                              )
                            )
                              void run(
                                () => deleteTraveller(person.id),
                                () => setReload((v) => v + 1),
                              );
                          }}
                        >
                          Xóa
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      </div>
      {traveller && (
        <PopupDialog
          title={traveller.id ? 'Cập nhật người đi cùng' : 'Thêm người đi cùng'}
          busy={busy}
          onClose={() => setTraveller(null)}
        >
          <form className="gx-form" onSubmit={submitTraveller}>
            <label>
              Họ và tên
              <input
                required
                minLength={2}
                maxLength={120}
                value={traveller.values.fullName}
                disabled={busy}
                onChange={(e) =>
                  setTraveller({
                    ...traveller,
                    values: { ...traveller.values, fullName: e.target.value },
                  })
                }
              />
            </label>
            <div className="gx-form-grid">
              <label>
                Ngày sinh
                <input
                  type="date"
                  min="1900-01-01"
                  max={today}
                  value={traveller.values.dateOfBirth ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    setTraveller({
                      ...traveller,
                      values: {
                        ...traveller.values,
                        dateOfBirth: e.target.value || null,
                      },
                    })
                  }
                />
              </label>
              <label>
                Giới tính
                <select
                  value={traveller.values.gender ?? 'UNSPECIFIED'}
                  disabled={busy}
                  onChange={(e) =>
                    setTraveller({
                      ...traveller,
                      values: { ...traveller.values, gender: e.target.value },
                    })
                  }
                >
                  <option value="UNSPECIFIED">Chưa cung cấp</option>
                  <option value="MALE">Nam</option>
                  <option value="FEMALE">Nữ</option>
                  <option value="OTHER">Khác</option>
                </select>
              </label>
              <label>
                Quốc tịch
                <input
                  maxLength={80}
                  value={traveller.values.nationality ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    setTraveller({
                      ...traveller,
                      values: {
                        ...traveller.values,
                        nationality: e.target.value || null,
                      },
                    })
                  }
                />
              </label>
              <label>
                Điện thoại
                <input
                  type="tel"
                  pattern="\+?[0-9]{9,15}"
                  maxLength={16}
                  value={traveller.values.phone ?? ''}
                  disabled={busy}
                  onChange={(e) =>
                    setTraveller({
                      ...traveller,
                      values: { ...traveller.values, phone: e.target.value || null },
                    })
                  }
                />
              </label>
            </div>
            <button className="gx-primary" disabled={busy}>
              {busy ? 'Đang lưu...' : 'Lưu người đi cùng'}
            </button>
          </form>
        </PopupDialog>
      )}
    </main>
  );
}