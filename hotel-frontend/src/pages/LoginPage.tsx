import { AuthLayout, PasswordInput } from '../components/GuestLayout';
import { getCurrentUserRequest } from '../services/auth.service';
import { usePopupFeedback } from '../components/RealtimeToast';

import { type FormEvent, useEffect, useState } from 'react';

import { Link, useLocation, useNavigate } from 'react-router-dom';

import { useAuthStore } from '../stores/auth.store';

import type { UserRole } from '../types/auth.types';

import './LoginPage.css';

interface LoginNavigationState {
  from?: unknown;
  message?: unknown;
}

function getDefaultPath(role: UserRole): string {
  return role === 'ADMIN'
    ? '/admin/dashboard'
    : role === 'STAFF'
      ? '/partner/dashboard'
      : '/';
}

/*
 * Chỉ chấp nhận đường dẫn nội bộ.
 * Đồng thời tránh chuyển người dùng
 * tới trang không đúng vai trò.
 */
function getRedirectPath(from: unknown, role: UserRole): string {
  const fallback = getDefaultPath(role);

  if (
    typeof from !== 'string' ||
    !from.startsWith('/') ||
    from.startsWith('//') ||
    from.includes('\\') ||
    /[\u0000-\u001f]/.test(from)
  ) {
    return fallback;
  }

  let target: URL;
  try { target = new URL(from, window.location.origin); }
  catch { return fallback; }
  if (target.origin !== window.location.origin) return fallback;
  const pathname = target.pathname;

  if (
    pathname === '/register' ||
    pathname === '/login' ||
    pathname.startsWith('/login/')
  ) {
    return fallback;
  }

  const customerPaths = [
    '/booking/checkout',
    '/my-bookings',
    '/my-favorites',
    '/my-reviews',
  ];

  const isCustomerPath = customerPaths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );

  const isAdminPath = pathname === '/admin' || pathname.startsWith('/admin/');

  if (role !== 'CUSTOMER' && isCustomerPath) {
    return fallback;
  }

  const isPartnerPath = pathname === '/partner' || pathname.startsWith('/partner/');

  if ((isAdminPath && role !== 'ADMIN') || (isPartnerPath && role !== 'STAFF')) {
    return fallback;
  }

  return target.pathname + target.search + target.hash;
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationState = location.state as LoginNavigationState | null;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showNavigationMessage, setShowNavigationMessage] = useState(true);
  const [sessionError, setSessionError] = useState('');
  const [checkingSession, setCheckingSession] = useState(false);
  const login = useAuthStore((state) => state.login);
  const clearError = useAuthStore((state) => state.clearError);
  const isLoading = useAuthStore((state) => state.isLoading);
  const error = useAuthStore((state) => state.error);
  const accessToken = useAuthStore((state) => state.accessToken);

  useEffect(() => {
    if (!accessToken) { setCheckingSession(false); return; }
    const controller = new AbortController();
    setCheckingSession(true);
    setSessionError('');
    void getCurrentUserRequest(controller.signal).then((account) => {
      if (controller.signal.aborted ||
          useAuthStore.getState().accessToken !== accessToken) return;
      if (!account.id || !['CUSTOMER', 'STAFF', 'ADMIN'].includes(account.role)) {
        useAuthStore.getState().logout();
        setSessionError('Không xác minh được tài khoản. Vui lòng đăng nhập lại.');
        return;
      }
      useAuthStore.setState({ user: account, isAuthenticated: true });
      localStorage.setItem('authUser', JSON.stringify(account));
      navigate(getRedirectPath(navigationState?.from, account.role), { replace: true });
    }).catch(() => {
      if (!controller.signal.aborted &&
          useAuthStore.getState().accessToken === accessToken)
        setSessionError('Chưa xác minh được phiên hiện tại. Bạn có thể đăng nhập lại.');
    }).finally(() => {
      if (!controller.signal.aborted) setCheckingSession(false);
    });
    return () => controller.abort();
  }, [accessToken, navigate, navigationState?.from]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isLoading || checkingSession) return;
    setSessionError('');
    try {
      // The form sends credentials only, never a role or tenant selection.
      const account = await login({ email: email.trim().toLowerCase(), password });
      setPassword('');
      navigate(getRedirectPath(navigationState?.from, account.role), { replace: true });
    } catch { /* Auth Store supplies the popup message. */ }
  }
  function handleInputChange() {
    clearError(); setSessionError(''); setShowNavigationMessage(false);
  }
  const navigationMessage = typeof navigationState?.message === 'string'
    ? navigationState.message : '';
  const visibleMessage = error || sessionError ||
    (showNavigationMessage ? navigationMessage : '');
  usePopupFeedback(visibleMessage, error || sessionError ? 'error' : 'warning');
  const busy = isLoading || checkingSession;

  return <AuthLayout>
    <p className="guest-auth-eyebrow">CHÀO MỪNG TRỞ LẠI</p>
    <h1>Đăng nhập VOYNESTA</h1>
    <p className="guest-auth-intro">Tiếp tục hành trình của bạn hoặc mở không gian
      làm việc đã được cấp quyền.</p>
    <div className="guest-auth-info"><span>⌁</span><p>Một tài khoản, đúng không gian.
      <small>Hệ thống tự chuyển đến khu vực phù hợp sau khi đăng nhập.</small>
    </p></div>
    <form className="guest-auth-form" onSubmit={(event) => void handleSubmit(event)}>
      <label htmlFor="login-email">Email đăng ký</label>
      <input id="login-email" type="email" value={email} required maxLength={255}
        autoComplete="username" disabled={busy} placeholder="ban@example.com"
        onChange={(event) => { setEmail(event.target.value); handleInputChange(); }} />
      <div className="guest-auth-label-row">
        <label htmlFor="login-password">Mật khẩu</label>
        <Link to="/forgot-password">Quên mật khẩu?</Link>
      </div>
      <PasswordInput id="login-password" value={password} required minLength={8}
        autoComplete="current-password" disabled={busy} placeholder="Mật khẩu của bạn"
        onChange={(event) => { setPassword(event.target.value); handleInputChange(); }} />
      <button className="guest-auth-submit" type="submit" disabled={busy}>
        {checkingSession ? 'Đang xác minh phiên…'
          : isLoading ? 'Đang đăng nhập…' : 'Đăng nhập →'}
      </button>
    </form>
    <div className="guest-auth-divider"><span>ĐỒNG HÀNH CÙNG VOYNESTA</span></div>
    <p className="guest-auth-bottom">Chưa có tài khoản? <Link to="/register"
      state={{ from: navigationState?.from }}>Đăng ký tài khoản mới</Link></p>
    <p className="guest-auth-bottom">
      <Link to="/partner-application">Đăng ký hợp tác khách sạn ↗</Link>
    </p>
    <p className="guest-auth-fineprint">Khách hàng · Nhân viên khách sạn · Quản trị nền tảng
      <br />Quyền sử dụng được xác định theo tài khoản đã xác thực.</p>
  </AuthLayout>;
}