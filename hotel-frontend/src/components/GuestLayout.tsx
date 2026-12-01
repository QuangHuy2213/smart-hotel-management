import VoynestaLogo from './VoynestaLogo';
import { useState, type ReactNode, type InputHTMLAttributes } from 'react';
import { Link } from 'react-router-dom';
import '../pages/LoginPage.css';

export function PasswordInput(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>,
) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="guest-password-field">
      <input {...props} type={visible ? 'text' : 'password'} />
      <button
        type="button"
        aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
        aria-pressed={visible}
        disabled={props.disabled}
        onClick={() => setVisible((value) => !value)}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.6" aria-hidden="true">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="m3 3 18 18" />}
        </svg>
      </button>
    </div>
  );
}

export function GuestBrand() {
  return <Link className="guest-brand" to="/">
    <span className="voynesta-logo-mark"><VoynestaLogo size={40} /></span><div><strong>VOYNESTA</strong>
      <small>Your Journey, Your Stay.</small></div>
  </Link>;
}

export function AuthLayout({ children, mode = 'login' }: {
  children: ReactNode;
  mode?: 'login' | 'register' | 'security';
}) {
  return <div className={`guest-auth guest-auth--${mode}`}>
    <header className="guest-auth-header">
      <div><GuestBrand /><Link to="/">← Trang chủ</Link></div>
      <nav aria-label="Liên kết tài khoản">
        <Link to="/explore">Khám phá khách sạn ↗</Link>
        <span>Tiếng Việt · VND</span>
      </nav>
    </header>
    <main className="guest-auth-main">
      <aside className="guest-auth-story">
        <span className="guest-auth-story-badge">VOYNESTA · TRỌN VẸN HÀNH TRÌNH</span>
        <h2>{mode === 'register'
          ? 'Khởi đầu kỳ nghỉ hoàn hảo cùng VOYNESTA.'
          : mode === 'security'
            ? 'An tâm trở lại, tiếp nối hành trình.'
            : 'Một tài khoản. Trọn vẹn hành trình của bạn.'}</h2>
        <p>Khám phá nơi ở phù hợp, đặt nhiều phòng và theo dõi chuyến đi
          trong cùng một không gian.</p>
        <div className="guest-auth-story-benefits">
          <article><span>⌂</span><div><b>Lựa chọn theo cách của bạn</b>
            <small>Tìm khách sạn, xem vị trí và so sánh trước khi đặt.</small>
          </div></article>
          <article><span>▤</span><div><b>Thông tin đặt phòng rõ ràng</b>
            <small>Theo dõi lịch lưu trú, đại diện từng phòng và thanh toán.</small>
          </div></article>
          <article><span>✦</span><div><b>Ưu đãi cho hành trình tiếp theo</b>
            <small>Khám phá mã giảm giá theo từng chương trình.</small>
          </div></article>
        </div>
        <div className="guest-auth-story-note">
          <span>ĐẶT PHÒNG THÔNG MINH</span>
          <strong>Từ cảm hứng khám phá<br />đến một kỳ nghỉ đáng nhớ.</strong>
          <small>VOYNESTA · Kết nối khách hàng và khách sạn</small>
        </div>
      </aside>
      <section className="guest-auth-form-panel">{children}</section>
    </main>
    <footer className="guest-auth-footer">
      <span>© {new Date().getFullYear()} VOYNESTA</span>
      <span>Tài khoản được cấp quyền theo từng khu vực sử dụng.</span>
    </footer>
  </div>;
}

export function CustomerFooter() {
  return <footer className="guest-site-footer">
    <div className="guest-site-footer-grid">
      <div><GuestBrand /><p>Đặt phòng dễ dàng –<br />Trải nghiệm mọi hành trình.</p>
        <span>Tiếng Việt · VND</span></div>
      <div><h3>DÀNH CHO KHÁCH HÀNG</h3>
        <Link to="/explore">Tìm khách sạn & bản đồ</Link>
        <Link to="/my-bookings">Đơn đặt phòng của tôi</Link>
        <Link to="/my-rewards">Điểm thưởng & ưu đãi</Link></div>
      <div><h3>DÀNH CHO ĐỐI TÁC</h3>
        <Link to="/partner-application">Đăng ký hợp tác</Link>
        <Link to="/partner">Cổng quản lý khách sạn</Link>
        <Link to="/team-invitations">Lời mời tham gia khách sạn</Link></div>
      <div><h3>THANH TOÁN & HỖ TRỢ</h3>
        <div className="guest-payment-tags"><span>VNPay</span>
          <span>Tiền mặt tại khách sạn</span></div>
        <p>Phương thức thanh toán và điều kiện áp dụng hiển thị khi đặt phòng.</p>
        <Link to="/my-support">Hỗ trợ chuyến đi →</Link></div>
    </div>
    <div className="guest-site-footer-bottom">
      © {new Date().getFullYear()} VOYNESTA · Kết nối những kỳ nghỉ đáng nhớ.
    </div>
  </footer>;
}