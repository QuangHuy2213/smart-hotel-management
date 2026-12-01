import { AuthLayout, PasswordInput } from '../components/GuestLayout';
import { roleHome } from '../services/management-navigation';
import { usePopupMessage } from '../components/RealtimeToast';
import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/auth.store';
import {
  getApiErrorMessage,
  registerRequest,
} from '../services/auth.service';
import './LoginPage.css';

export default function RegisterPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.accessToken);
  const clearAuthError = useAuthStore((state) => state.clearError);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [saving, setSaving] = useState(false);
  const [, setError] = usePopupMessage('error');
  const submitting = useRef(false);
  const navigationState = location.state as { from?: unknown } | null;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const name = fullName.trim();
    const contact = phone.trim();
    if (name.length < 2 || name.length > 120) {
      setError('Họ tên phải có từ 2 đến 120 ký tự.');
      return;
    }
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      setError('Mật khẩu cần ít nhất 8 ký tự và tối đa 72 byte UTF-8.');
      return;
    }
    if (password !== confirmation) {
      setError('Mật khẩu xác nhận chưa khớp.');
      return;
    }
    if (contact && !/^(?:0|\+84)\d{9}$/.test(contact)) {
      setError('Số điện thoại phải có dạng 0xxxxxxxxx hoặc +84xxxxxxxxx.');
      return;
    }
    submitting.current = true;
    setSaving(true);
    setError('');
    try {
      await registerRequest({
        fullName: name,
        email: email.trim().toLowerCase(),
        password,
        ...(contact && { phone: contact }),
      });
      setPassword('');
      setConfirmation('');
      clearAuthError();
      navigate('/login', {
        replace: true,
        state: {
          from: navigationState?.from,
          message: 'Đăng ký thành công. Hãy đăng nhập bằng tài khoản vừa tạo.',
        },
      });
    } catch (e) {
      setError(getApiErrorMessage(e));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  if (user && token) {
    return <Navigate to={roleHome(user.role)} replace />;
  }

  const strength = [password.length >= 8, password.length >= 12,
    /[a-z]/.test(password) && /[A-Z]/.test(password),
    /[0-9]/.test(password) && /[^a-zA-Z0-9]/.test(password)].filter(Boolean).length;
  return <AuthLayout mode="register">
    <p className="guest-auth-eyebrow">ĐỒNG HÀNH CÙNG VOYNESTA</p>
    <h1>Đăng ký tài khoản</h1>
    <p className="guest-auth-intro">Tạo tài khoản khách hàng để lưu hành trình,
      quản lý đặt phòng và khám phá ưu đãi dành cho bạn.</p>
        <form className="guest-auth-form" onSubmit={(event) => { void handleSubmit(event); }}>
          <label htmlFor="register-name">Họ và tên</label>
          <input
            id="register-name"
            autoComplete="name"
            value={fullName}
            minLength={2}
            maxLength={120}
            disabled={saving}
            required
            onChange={(e) => { setFullName(e.target.value); setError(''); }}
          />
          <label htmlFor="register-email">Email</label>
          <input
            id="register-email"
            type="email"
            autoComplete="email"
            value={email}
            maxLength={255}
            disabled={saving}
            required
            onChange={(e) => { setEmail(e.target.value); setError(''); }}
          />
          <label htmlFor="register-phone">Điện thoại (không bắt buộc)</label>
          <input
            id="register-phone"
            type="tel"
            autoComplete="tel"
            placeholder="Ví dụ: 0901234567"
            value={phone}
            maxLength={12}
            disabled={saving}
            onChange={(e) => { setPhone(e.target.value); setError(''); }}
          />
          <label htmlFor="register-password">Mật khẩu</label>
          <PasswordInput
            id="register-password"
            autoComplete="new-password"
            value={password}
            minLength={8}
            maxLength={72}
            disabled={saving}
            required
            onChange={(e) => { setPassword(e.target.value); setError(''); }}
          />
          <label htmlFor="register-confirm">Nhập lại mật khẩu</label>
          <PasswordInput
            id="register-confirm"
            autoComplete="new-password"
            value={confirmation}
            minLength={8}
            maxLength={72}
            disabled={saving}
            required
            onChange={(e) => { setConfirmation(e.target.value); setError(''); }}
          />
          
          <button className="guest-auth-submit" type="submit" disabled={saving}>
            {saving ? 'Đang đăng ký...' : 'Tạo tài khoản'}
          </button>
        </form>
    {password && <div className="guest-password-guidance">
      <div>{[1,2,3,4].map((n) => <i key={n}
        className={n <= strength ? 'filled' : ''} />)}</div>
      <span>Gợi ý: kết hợp chữ hoa, chữ thường, số và ký tự đặc biệt.</span>
    </div>}
    <p className="guest-auth-bottom">Đã có tài khoản? <Link to="/login"
      state={{ from: navigationState?.from }}>Đăng nhập</Link></p>
    <p className="guest-auth-fineprint">Bạn muốn quản lý khách sạn?
      Đăng ký hợp tác sau khi có tài khoản.</p>
  </AuthLayout>;
}