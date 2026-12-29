import VoynestaLogo from './VoynestaLogo';
import { useEffect, useRef, useState } from 'react';
import type { FocusEvent, PointerEvent, SyntheticEvent } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import type { Socket } from 'socket.io-client';
import { useCompareHotels } from './HotelCompare';
import { managementPath } from '../services/management-navigation';
import NotificationBell from './notifications/NotificationBell';
import { confirmPopup } from './RealtimeToast';
import { useAuthStore } from '../stores/auth.store';
import './SiteHeader.css';
interface SiteHeaderProps {
  socket: Socket | null;
}
const customerLinks = [
  ['/my-bookings', 'Đơn đặt phòng'],
  ['/my-favorites', 'Khách sạn yêu thích'],
  ['/my-rewards', 'Điểm thưởng & ưu đãi'],
  ['/my-reviews', 'Đánh giá của tôi'],
  ['/my-services', 'Yêu cầu dịch vụ'],
  ['/my-cancellations', 'Hủy phòng & hoàn tiền'],
  ['/my-support', 'Hỗ trợ khách hàng'],
  ['/my-emails', 'Email giao dịch'],
];

function HeaderChevron() {
  return (
    <svg
      className="site-header__chevron"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export default function SiteHeader({ socket }: SiteHeaderProps) {
  const navigate = useNavigate(),
    location = useLocation(),
    comparedHotels = useCompareHotels();
  const user = useAuthStore((s) => s.user),
    accessToken = useAuthStore((s) => s.accessToken);
  const isCustomer = user?.role === 'CUSTOMER',
    isStaff = user?.role === 'STAFF';
  const isManagement = user?.role === 'ADMIN' || isStaff;
  const root = useRef<HTMLElement>(null);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const closeTimers = useRef(new Map<HTMLDetailsElement, number>());

  function cancelClose(element: HTMLDetailsElement) {
    const timer = closeTimers.current.get(element);
    if (timer !== undefined) window.clearTimeout(timer);
    closeTimers.current.delete(element);
  }

  function closeOtherDropdowns(element: HTMLDetailsElement) {
    root.current
      ?.querySelectorAll<HTMLDetailsElement>('details[open]')
      .forEach((other) => {
        if (other !== element) {
          cancelClose(other);
          other.open = false;
        }
      });
  }

  function openDropdown(element: HTMLDetailsElement) {
    cancelClose(element);
    closeOtherDropdowns(element);
    element.open = true;
  }

  function scheduleClose(element: HTMLDetailsElement) {
    cancelClose(element);
    const timer = window.setTimeout(() => {
      closeTimers.current.delete(element);
      if (!element.contains(document.activeElement)) element.open = false;
    }, 200);
    closeTimers.current.set(element, timer);
  }

  const dropdownEvents = {
    onPointerEnter(event: PointerEvent<HTMLDetailsElement>) {
      if (
        event.pointerType === 'mouse' &&
        window.matchMedia('(hover: hover) and (pointer: fine)').matches
      ) openDropdown(event.currentTarget);
    },
    onPointerLeave(event: PointerEvent<HTMLDetailsElement>) {
      if (event.pointerType === 'mouse') scheduleClose(event.currentTarget);
    },
    onFocusCapture(event: FocusEvent<HTMLDetailsElement>) {
      cancelClose(event.currentTarget);
    },
    onBlurCapture(event: FocusEvent<HTMLDetailsElement>) {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        cancelClose(event.currentTarget);
        event.currentTarget.open = false;
      }
    },
    onToggle(event: SyntheticEvent<HTMLDetailsElement>) {
      if (event.currentTarget.open) {
        closeOtherDropdowns(event.currentTarget);
      }
    },
  };

  useEffect(() => {
    setMobileMenuOpen(false);
    root.current
      ?.querySelectorAll<HTMLDetailsElement>('details[open]')
      .forEach((element) => {
        element.open = false;
      });
  }, [location.pathname, location.search, user?.id, user?.role]);
  useEffect(() => {
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      root.current
        ?.querySelectorAll<HTMLDetailsElement>('details[open]')
        .forEach((element) => {
          if (event instanceof KeyboardEvent) {
            const focusWasInside = element.contains(document.activeElement);
            element.open = false;
            if (focusWasInside) {
              element.querySelector<HTMLElement>('summary')?.focus();
            }
          } else if (!element.contains(event.target as Node)) {
            element.open = false;
          }
        });
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', close);
    const timers = closeTimers.current;
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', close);
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const desktop = window.matchMedia('(min-width: 1101px)');
    const onResize = () => {
      if (desktop.matches) setMobileMenuOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMobileMenuOpen(false);
      menuToggle.current?.focus();
    };
    const onOutside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setMobileMenuOpen(false);
    };
    desktop.addEventListener('change', onResize);
    document.addEventListener('keydown', onEscape);
    document.addEventListener('click', onOutside);
    return () => {
      desktop.removeEventListener('change', onResize);
      document.removeEventListener('keydown', onEscape);
      document.removeEventListener('click', onOutside);
    };
  }, [mobileMenuOpen]);

  async function logout() {
    if (
      !(await confirmPopup('Bạn muốn đăng xuất khỏi VOYNESTA?', {
        confirmLabel: 'Đăng xuất',
      }))
    )
      return;
    useAuthStore.getState().logout();
    navigate('/');
  }
  function openBooking(_bookingId: string) {
    navigate(
      isCustomer ? '/my-bookings' : isManagement ? managementPath('bookings') : '/',
    );
  }
  return (
    <header
      className={`site-header${location.pathname === "/" ? " site-header--home" : ""}`}
      ref={root}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('a[href]')
        ) {
          setMobileMenuOpen(false);
          root.current
            ?.querySelectorAll<HTMLDetailsElement>('details[open]')
            .forEach((element) => {
              cancelClose(element);
              element.open = false;
            });
        }
      }}
    >
      <NavLink className="site-header__brand" to="/" end>
        <span className="site-header__logo voynesta-logo-mark">
          <VoynestaLogo size={40} />
        </span>
        <span className="voynesta-wordmark">VOYNESTA
          <small>Your Journey, Your Stay.</small>
        </span>
      </NavLink>
      <nav id="site-primary-nav" className={`site-header__nav${mobileMenuOpen ? ' site-header__nav--open' : ''}`} aria-label="Điều hướng chính">
        <NavLink className="site-header__link" to="/" end>
          Trang chủ
        </NavLink>
        <NavLink className="site-header__link" to="/explore">
          <span className="site-header__desktop-label">Khám phá bản đồ</span>
          <span className="site-header__mobile-label">Bản đồ</span>
        </NavLink>
        <NavLink className="site-header__link" to="/recommendations">
          <span className="site-header__desktop-label">Gợi ý cho bạn</span>
          <span className="site-header__mobile-label">Gợi ý</span>
        </NavLink>
        <NavLink className="site-header__link" to="/compare">
          So sánh{comparedHotels.length ? ` (${comparedHotels.length})` : ''}
        </NavLink>
        {isCustomer && (
          <details
            className="site-header__dropdown"
            {...dropdownEvents}
          >
            <summary className="site-header__link">
              Chuyến đi của tôi <HeaderChevron />
            </summary>
            <div className="site-header__dropdown-panel">
              {customerLinks.map(([path, label]) => (
                <NavLink key={path} to={path}>
                  {label}
                </NavLink>
              ))}
            </div>
          </details>
        )}
        {isManagement && (
          <NavLink className="site-header__link" to={managementPath()}>
            {isStaff ? 'Quản lý khách sạn' : 'Quản trị'}
          </NavLink>
        )}
      </nav>
      <div className="site-header__actions">
        {user && accessToken ? (
          <>
            <NotificationBell
              accessToken={accessToken}
              socket={socket}
              apiBaseUrl={import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api'}
              onOpenBooking={openBooking}
            />
            <details
              className="site-header__dropdown site-header__account-menu"
              {...dropdownEvents}
            >
              <summary
                className="site-header__account-summary"
                aria-label="Mở menu tài khoản"
              >
                <span className="site-header__account-avatar">
                  {(user.fullName || user.email).slice(0, 1).toUpperCase()}
                </span>
                <span className="site-header__welcome">
                  <strong>{user.fullName || user.email}</strong>
                </span>
                <HeaderChevron />
              </summary>
              <div className="site-header__dropdown-panel">
                <div className="site-header__dropdown-account">
                  <strong>{user.fullName || user.email}</strong>
                  <small>{user.email}</small>
                </div>
                <NavLink to="/account">Hồ sơ & bảo mật</NavLink>
                {isCustomer && <NavLink to="/my-rewards">Ví điểm thưởng</NavLink>}
                {isCustomer && <NavLink to="/partner-application">Đăng ký đối tác</NavLink>}
                {isStaff && <NavLink to="/partner-application">Hồ sơ đối tác</NavLink>}
                {isManagement && <NavLink to={managementPath()}>Mở khu vực quản lý</NavLink>}
                <button type="button" onClick={() => void logout()}>
                  Đăng xuất
                </button>
              </div>
            </details>
          </>
        ) : (
          <NavLink className="site-header__login" to="/login">
            Đăng nhập
          </NavLink>
        )}
        <button ref={menuToggle} type="button" className="site-header__menu-toggle"
          aria-label={mobileMenuOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
          aria-expanded={mobileMenuOpen} aria-controls="site-primary-nav"
          onClick={() => setMobileMenuOpen((open) => !open)}>
          <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
            strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            {mobileMenuOpen ? <path d="M6 6l12 12M18 6L6 18"/> : <path d="M4 6h16M4 12h16M4 18h16"/>}
          </svg>
        </button>
      </div>
    </header>
  );
}