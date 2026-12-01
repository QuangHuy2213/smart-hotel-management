import { AuthLayout, PasswordInput } from '../components/GuestLayout';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { notifyPopup } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  requestPasswordReset,
  resetAccountPassword,
  verifyAccountEmail,
} from '../services/business.service';
import { useAuthStore } from '../stores/auth.store';
import '../styles/business-suite.css';
export default function AccountSecurityPage() {
  const location = useLocation(),
    navigate = useNavigate();
  const mode =
    location.pathname === '/reset-password'
      ? 'reset'
      : location.pathname === '/verify-email'
        ? 'verify'
        : 'forgot';
  const [token] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '',
  );
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false),
    [done, setDone] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (window.location.hash)
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search,
      );
    const previous = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    const created = !previous;
    const meta = previous ?? document.createElement('meta'),
      old = meta.content;
    meta.name = 'referrer';
    meta.content = 'no-referrer';
    if (created) document.head.appendChild(meta);
    return () => {
      if (created) meta.remove();
      else meta.content = old;
    };
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || done) return;
    if (mode === 'reset' && (password.length < 10 || new TextEncoder().encode(password).length > 72)) {
      notifyPopup('Mật khẩu cần từ 10 ký tự và tối đa 72 byte UTF-8.', { kind: 'warning' });
      return;
    }
    if (mode === 'reset' && password !== confirmation) {
      notifyPopup('Hai lần nhập mật khẩu chưa trùng nhau', { kind: 'warning' });
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      const result =
        mode === 'forgot'
          ? await requestPasswordReset(email)
          : mode === 'verify'
            ? await verifyAccountEmail(token)
            : await resetAccountPassword(token, password);
      notifyPopup(result.message, { kind: 'success' });
      setDone(true);
      setPassword('');
      setConfirmation('');
      if (mode === 'reset') {
        useAuthStore.getState().logout();
        navigate('/login', { replace: true });
      }
    } catch (error: unknown) {
      notifyPopup(getAdminApiError(error), { kind: 'error' });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const title =
    mode === 'forgot'
      ? 'Khôi phục mật khẩu'
      : mode === 'reset'
        ? 'Tạo mật khẩu mới'
        : 'Xác thực email của bạn';
  return (
    <AuthLayout mode="security">

        <p className="guest-auth-eyebrow">VOYNESTA · BẢO MẬT</p>
        <h1>{title}</h1>
        <p className="guest-auth-intro">
          {mode === 'forgot'
            ? 'Nhập email đã đăng ký. Chúng tôi sẽ gửi liên kết để bạn tự đặt lại mật khẩu.'
            : mode === 'reset'
              ? 'Đặt mật khẩu mới bằng liên kết được gửi đến email của bạn.'
              : 'Xác nhận địa chỉ email để nhận lời mời nhân viên và bảo vệ tài khoản.'}
        </p>
        <ol className="guest-auth-steps">
          <li className={mode === 'forgot' ? 'active' : ''}>1 · Yêu cầu liên kết</li>
          <li className={mode === 'reset' ? 'active' : ''}>2 · Đặt mật khẩu mới</li>
        </ol>
        {done ? (
          <>
            <span className="biz-badge biz-badge--green">
              {mode === 'verify' ? 'Email đã được xác thực' : 'Đã tiếp nhận yêu cầu'}
            </span>
            <p>
              {mode === 'verify'
                ? 'Bạn có thể quay lại tài khoản hoặc trang lời mời.'
                : 'Nếu email phù hợp, hướng dẫn sẽ được gửi. Vui lòng kiểm tra cả thư rác.'}
            </p>
          </>
        ) : mode !== 'forgot' && !token ? (
          <p>
            Thiếu liên kết bảo mật. Mở lại liên kết đầy đủ trong email hoặc yêu cầu gửi
            liên kết mới.
          </p>
        ) : (
          <form className="guest-auth-form" onSubmit={(e) => void submit(e)}>
            {mode === 'forgot' && (
              <label>
                Email đăng ký
                <input
                  type="email"
                  required
                  autoComplete="email"
                  maxLength={255}
                  value={email}
                  disabled={busy}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ban@example.com"
                />
              </label>
            )}
            {mode === 'reset' && (
              <>
                <label>
                  Mật khẩu mới
                  <PasswordInput
                    required
                    minLength={10}
                    maxLength={72}
                    autoComplete="new-password"
                    value={password}
                    disabled={busy}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                <label>
                  Nhập lại mật khẩu mới
                  <PasswordInput
                    required
                    minLength={10}
                    maxLength={72}
                    autoComplete="new-password"
                    value={confirmation}
                    disabled={busy}
                    onChange={(e) => setConfirmation(e.target.value)}
                  />
                </label>
                <small className="biz-check-help">
                  Từ 10 ký tự, gồm chữ và số; tối đa 72 byte. Các phiên cũ sẽ kết thúc sau
                  khi đặt lại.
                </small>
              </>
            )}
            <button className="guest-auth-submit" disabled={busy} type="submit">
              {busy
                ? 'Đang xử lý…'
                : mode === 'forgot'
                  ? 'Gửi hướng dẫn'
                  : mode === 'reset'
                    ? 'Lưu mật khẩu mới'
                    : 'Xác nhận email'}
            </button>
          </form>
        )}
        <div className="guest-auth-bottom">
          <Link className="biz-link" to="/login">
            ← Về đăng nhập
          </Link>
          {mode === 'verify' && (
            <>
              <Link className="biz-link" to="/account">
                Tài khoản
              </Link>
              <Link className="biz-link" to="/team-invitations">
                Lời mời nhân viên
              </Link>
            </>
          )}
        </div>
    </AuthLayout>
  );
}