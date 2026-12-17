import { GuestBrand, PasswordInput } from '../components/GuestLayout';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { notifyPopup } from '../components/RealtimeToast';
import { getAdminApiError } from '../admin/services/admin.service';
import {
  requestPasswordReset,
  resetAccountPassword,
  verifyAccountEmail,
  requestAccountVerification,
} from '../services/business.service';
import { useAuthStore } from '../stores/auth.store';
import './AccountSecurityPage.css';

function SecurityIcon({ kind }: { kind: 'mail' | 'lock' | 'shield' | 'check' | 'alert' }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'mail' ? <><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/></> :
      kind === 'lock' ? <><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></> :
      kind === 'shield' ? <><path d="M12 3 4 6v6c0 4 3 7 8 9 5-2 8-5 8-9V6l-8-3Z"/><path d="m9 12 2 2 4-5"/></> :
      kind === 'check' ? <path d="m5 12 4 4L19 6"/> : <><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/></>}
  </svg>;
}

export default function AccountSecurityPage() {
  const location = useLocation();
  const user = useAuthStore(s => s.user);
  const mode = location.pathname === '/reset-password' ? 'reset' : location.pathname === '/verify-email' ? 'verify' : 'forgot';
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [resendMessage, setResendMessage] = useState('');
  const lock = useRef(false);
  const validToken = /^[A-Za-z0-9_-]{43}$/.test(token);
  const rules = [password.length >= 10, /\p{L}/u.test(password), /\d/.test(password), new TextEncoder().encode(password).length <= 72];

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    const previous = document.querySelector<HTMLMetaElement>('meta[name="referrer"]');
    const created = !previous;
    const meta = previous ?? document.createElement('meta');
    const old = meta.content;
    meta.name = 'referrer'; meta.content = 'no-referrer';
    if (created) document.head.appendChild(meta);
    return () => { if (created) meta.remove(); else meta.content = old; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || done || (mode !== 'forgot' && !validToken)) return;
    setError('');
    if (mode === 'reset' && !rules.every(Boolean)) { setError('Mật khẩu cần từ 10 ký tự, có chữ và số, tối đa 72 byte UTF-8.'); return; }
    if (mode === 'reset' && password !== confirmation) { setError('Hai lần nhập mật khẩu chưa trùng nhau.'); return; }
    lock.current = true; setBusy(true);
    try {
      const result = mode === 'forgot' ? await requestPasswordReset(email.trim()) : mode === 'verify' ? await verifyAccountEmail(token) : await resetAccountPassword(token, password);
      notifyPopup(result.message, { kind: 'success' });
      setDone(true); setPassword(''); setConfirmation('');
      if (mode === 'reset') useAuthStore.getState().logout();
    } catch (err: unknown) { setError(getAdminApiError(err)); }
    finally { lock.current = false; setBusy(false); }
  }

  async function resendVerification() {
    if (lock.current || !user) return;
    lock.current = true; setBusy(true); setError(''); setResendMessage('');
    try { const result = await requestAccountVerification(); setResendMessage(result.message); }
    catch (err: unknown) { setError(getAdminApiError(err)); }
    finally { lock.current = false; setBusy(false); }
  }

  const title = mode === 'forgot' ? 'Quên mật khẩu?' : mode === 'reset' ? 'Đặt lại mật khẩu' : 'Xác thực email';
  const intro = mode === 'forgot' ? 'Nhập email đã đăng ký để nhận hướng dẫn khôi phục tài khoản.' : mode === 'reset' ? 'Tạo mật khẩu mới để tiếp tục sử dụng tài khoản của bạn.' : 'Xác nhận địa chỉ email để hoàn tất việc bảo mật tài khoản.';
  return <div className="voy-security">
    <header className="voy-security-header"><GuestBrand/><Link to="/" className="voy-security-home">← Trang chủ</Link></header>
    <main className="voy-security-shell">
      <aside className="voy-security-story">
        <div className="voy-security-story-icon"><SecurityIcon kind="shield"/></div>
        <div className="voy-security-kicker">BẢO MẬT TÀI KHOẢN</div>
        <h2>An tâm trở lại,<br/>tiếp nối hành trình.</h2>
        <p>Quản lý tài khoản và bảo vệ thông tin của bạn trong mỗi chuyến đi cùng Voynesta.</p>
        <div className="voy-security-story-points">
          <div><SecurityIcon kind="mail"/><span><strong>Liên kết riêng tư</strong><small>Được gửi tới địa chỉ email đã đăng ký.</small></span></div>
          <div><SecurityIcon kind="lock"/><span><strong>Chỉ sử dụng một lần</strong><small>Liên kết tự hết hạn để bảo vệ tài khoản.</small></span></div>
        </div>
        <span className="voy-security-story-footer">Your Journey, Your Stay.</span>
      </aside>
      <section className="voy-security-panel" aria-labelledby="security-title">
        <div className={`voy-security-icon${done ? ' is-success' : ''}`}><SecurityIcon kind={done ? 'check' : mode === 'reset' ? 'lock' : 'mail'}/></div>
        <p className="voy-security-kicker">{mode === 'verify' ? 'XÁC MINH TÀI KHOẢN' : 'KHÔI PHỤC TÀI KHOẢN'}</p>
        <h1 id="security-title">{done ? mode === 'verify' ? 'Email đã được xác thực' : mode === 'reset' ? 'Đã đổi mật khẩu' : 'Kiểm tra hộp thư của bạn' : title}</h1>
        <p className="voy-security-intro">{done ? mode === 'verify' ? 'Địa chỉ email của bạn đã được xác nhận thành công.' : mode === 'reset' ? 'Mật khẩu mới đã được lưu và các phiên đăng nhập cũ đã kết thúc.' : 'Nếu email phù hợp, hệ thống sẽ gửi hướng dẫn đặt lại mật khẩu. Vui lòng kiểm tra cả thư rác.' : intro}</p>
        {!done && mode !== 'verify' && <ol className="voy-security-steps" aria-label="Tiến độ khôi phục"><li className={mode === 'forgot' ? 'active' : 'complete'}><span>1</span> Yêu cầu liên kết</li><li className={mode === 'reset' ? 'active' : ''}><span>2</span> Mật khẩu mới</li></ol>}
        {error && <div className="voy-security-message is-error" role="alert"><SecurityIcon kind="alert"/><span>{error}</span></div>}
        {resendMessage && <div className="voy-security-message" role="status"><SecurityIcon kind="mail"/><span>{resendMessage}</span></div>}
        {done ? <div className="voy-security-finish">
          <Link className="voy-security-primary" to={mode === 'verify' && user ? '/account' : '/login'}>{mode === 'verify' && user ? 'Về tài khoản' : 'Về đăng nhập'}</Link>
          {mode === 'forgot' && <button type="button" className="voy-security-text-button" onClick={() => { setDone(false); setEmail(''); setError(''); }}>Nhập địa chỉ email khác</button>}
        </div> : mode !== 'forgot' && !validToken ? <>
          <div className="voy-security-message is-warning"><SecurityIcon kind="alert"/><span>Liên kết bảo mật không hợp lệ hoặc bị thiếu. Vui lòng mở lại email hoặc yêu cầu liên kết mới.</span></div>
          {mode === 'reset' ? <Link className="voy-security-primary" to="/forgot-password">Yêu cầu liên kết mới</Link> : user ? <button className="voy-security-primary" disabled={busy} onClick={() => void resendVerification()}>{busy ? 'Đang xử lý…' : 'Gửi lại email xác thực'}</button> : <Link className="voy-security-primary" to="/login">Đăng nhập để yêu cầu xác thực</Link>}
        </> : <form className="voy-security-form" onSubmit={e => void submit(e)}>
          {mode === 'forgot' && <label>Email đăng ký<input type="email" required autoComplete="email" maxLength={255} value={email} disabled={busy} onChange={e => setEmail(e.target.value)} placeholder="ban@example.com"/></label>}
          {mode === 'reset' && <>
            <label>Mật khẩu mới<PasswordInput required minLength={10} maxLength={72} autoComplete="new-password" value={password} disabled={busy} onChange={e => setPassword(e.target.value)} placeholder="Nhập mật khẩu mới"/></label>
            <div className="voy-security-rules">{['Từ 10 ký tự','Có ít nhất một chữ cái','Có ít nhất một chữ số','Tối đa 72 byte UTF-8'].map((label,i) => <span key={label} className={password && rules[i] ? 'met' : ''}><span aria-hidden="true">{password && rules[i] ? '✓' : '○'}</span> {label}</span>)}</div>
            <label>Nhập lại mật khẩu<PasswordInput required minLength={10} maxLength={72} autoComplete="new-password" value={confirmation} disabled={busy} onChange={e => setConfirmation(e.target.value)} placeholder="Nhập lại mật khẩu"/></label>
          </>}
          {mode === 'verify' && <div className="voy-security-message"><SecurityIcon kind="shield"/><span>Nhấn xác nhận để hoàn tất. Liên kết xác thực chỉ sử dụng một lần.</span></div>}
          <button className="voy-security-primary" disabled={busy} type="submit">{busy ? 'Đang xử lý…' : mode === 'forgot' ? 'Gửi hướng dẫn khôi phục' : mode === 'reset' ? 'Lưu mật khẩu mới' : 'Xác nhận email'}{!busy && <span aria-hidden="true">→</span>}</button>
        </form>}
        {!done && mode === 'reset' && validToken && <p className="voy-security-help"><Link to="/forgot-password">Liên kết đã hết hạn? Yêu cầu liên kết mới</Link></p>}
        {!done && mode === 'verify' && validToken && error && user && <button className="voy-security-text-button" disabled={busy} onClick={() => void resendVerification()}>Gửi lại email xác thực</button>}
        {!done && <nav className="voy-security-bottom"><Link to="/login">← Về đăng nhập</Link>{mode === 'verify' && user && <Link to="/account">Tài khoản →</Link>}</nav>}
        <div className="voy-security-footnote"><SecurityIcon kind="shield"/> Không chia sẻ liên kết bảo mật với người khác.</div>
      </section>
    </main>
    <footer className="voy-security-footer">© {new Date().getFullYear()} VOYNESTA · Your Journey, Your Stay.</footer>
  </div>;
}
