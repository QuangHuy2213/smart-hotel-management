import VoynestaLogo from '../../components/VoynestaLogo';
import { useEffect, useState } from 'react';
import {
  Link, NavLink, Outlet, useLocation, useNavigate,
} from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { confirmPopup } from '../../components/RealtimeToast';
import NotificationsBell from './NotificationsBell';
import './AdminLayout.css';
import '../../partner/components/PartnerLayout.css';
import '../../partner/components/PmsUnified.css';
import './AdminUnified.css';

interface MenuItem {
  path: string;
  label: string;
  icon: string;
}
interface MenuGroup {
  id: string;
  label: string;
  icon: string;
  items: MenuItem[];
}

const primary: MenuItem[] = [
  { path: 'dashboard', label: 'Tổng quan', icon: 'grid' },
  { path: 'machine-learning', label: 'Machine Learning', icon: 'ml' },
  { path: 'partners', label: 'Đối tác', icon: 'users' },
  { path: 'hotels', label: 'Khách sạn', icon: 'hotel' },
  { path: 'destinations', label: 'Điểm đến', icon: 'pin' },
  { path: 'bookings', label: 'Đặt phòng', icon: 'calendar' },
];

const groups: MenuGroup[] = [
  {
    id: 'finance', label: 'Tài chính', icon: 'wallet',
    items: [
      { path: 'payments', label: 'Giao dịch thanh toán', icon: 'card' },
      { path: 'finance', label: 'Doanh thu & hoa hồng', icon: 'chart' },
      { path: 'settlements', label: 'Đối soát đối tác', icon: 'wallet' },
      { path: 'cancellations', label: 'Hủy phòng & hoàn tiền', icon: 'return' },
    ],
  },
  {
    id: 'experience', label: 'Khách hàng & chất lượng', icon: 'star',
    items: [
      { path: 'reviews', label: 'Kiểm duyệt đánh giá', icon: 'star' },
      { path: 'quality', label: 'Chất lượng & phản hồi', icon: 'check' },
      { path: 'support', label: 'Hỗ trợ khách hàng', icon: 'message' },
      { path: 'service-requests', label: 'Yêu cầu dịch vụ', icon: 'bag' },
      { path: 'emails', label: 'Email giao dịch', icon: 'mail' },
    ],
  },
  {
    id: 'platform', label: 'Quản lý nền tảng', icon: 'settings',
    items: [
      { path: 'users', label: 'Tài khoản người dùng', icon: 'users' },
      { path: 'team', label: 'Giám sát nhân sự', icon: 'users' },
      { path: 'vouchers', label: 'Khuyến mãi khách sạn', icon: 'tag' },
      { path: 'loyalty-program', label: 'Chương trình đổi điểm', icon: 'bag' },
      { path: 'audit', label: 'Nhật ký hoạt động', icon: 'history' },
    ],
  },
];

const iconPaths: Record<string, string> = {
  ml: 'M8 8h8v8H8z M4 4h16v16H4z M9 2v2 M15 2v2 M9 20v2 M15 20v2 M2 9h2 M2 15h2 M20 9h2 M20 15h2',
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  hotel: 'M5 21V3h14v18 M3 21h18 M9 7h1 M14 7h1 M9 11h1 M14 11h1 M10 21v-5h4v5',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2 M7 3v4 M17 3v4 M3 11h18',
  wallet: 'M20 6H5a2 2 0 0 1 0-4h13v4 M3 4v15a2 2 0 0 0 2 2h15V6 M20 10h-5v7h5 M17 13h1',
  card: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2 M2 9h20 M6 15h4',
  chart: 'M3 3v18h18 M7 16v-5 M12 16V7 M17 16v-8',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-4 M16 3a4 4 0 0 1 0 8',
  star: 'm12 3 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  check: 'm5 12 4 4L19 6 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  message: 'M21 11a8 8 0 0 1-8 8H7l-4 3V5a2 2 0 0 1 2-2h8a8 8 0 0 1 8 8 M7 8h10 M7 12h6',
  bag: 'M4 7h16l1 14H3z M8 7V5a4 4 0 0 1 8 0v2',
  mail: 'M3 5h18v14H3z m0 0 9 8 9-8',
  pin: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  tag: 'm3 3 9 0 9 9-9 9-9-9z M7 7h.01',
  return: 'M3 10h12a6 6 0 0 1 0 12 M3 10l6-6 M3 10l6 6',
  settings: 'M4 7h16 M4 17h16 M8 4v6 M16 14v6',
  history: 'M3 12a9 9 0 1 0 3-7 M3 3v5h5 M12 7v5l3 2',
  search: 'M21 21l-5-5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  chevron: 'm8 10 4 4 4-4',
};

// A presentation-only icon shared by the two separate management layouts.
export function ManagementIcon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true">
      <path d={iconPaths[name] ?? iconPaths.grid} />
    </svg>
  );
}

export function matchesManagementPath(pathname: string, path: string) {
  return pathname === path || pathname.startsWith(`${path}/`);
}

function normalize(value: string) {
  return value.toLocaleLowerCase('vi-VN').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd').trim();
}

export default function AdminLayout() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [search, setSearch] = useState('');
  const allItems = [...primary, ...groups.flatMap((group) => group.items)];
  const page = allItems.find((item) =>
    matchesManagementPath(location.pathname, `/admin/${item.path}`));
  const currentGroup = groups.find((group) => group.items.some((item) =>
    matchesManagementPath(location.pathname, `/admin/${item.path}`)));
  const [openGroup, setOpenGroup] = useState(currentGroup?.id ?? '');
  const title = location.pathname.startsWith('/admin/notifications')
    ? 'Thông báo' : page?.label ?? 'Quản trị nền tảng';
  const query = normalize(search);
  const visible = (items: MenuItem[]) => items.filter((item) =>
    !query || normalize(item.label).includes(query));
  const name = user?.fullName || user?.email || 'Quản trị viên';

  useEffect(() => {
    setSidebarOpen(false);
    setSearch('');
    setOpenGroup(currentGroup?.id ?? '');
  }, [location.pathname, currentGroup?.id]);

  useEffect(() => {
    if (!sidebarOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    const desktop = window.matchMedia('(min-width: 1200px)');
    const closeOnDesktop = () => {
      if (desktop.matches) setSidebarOpen(false);
    };
    window.addEventListener('keydown', close);
    desktop.addEventListener('change', closeOnDesktop);
    return () => {
      window.removeEventListener('keydown', close);
      desktop.removeEventListener('change', closeOnDesktop);
    };
  }, [sidebarOpen]);

  async function signOut() {
    if (!await confirmPopup('Bạn muốn đăng xuất?', {
      title: 'Đăng xuất', confirmLabel: 'Đăng xuất',
    })) return;
    logout();
    navigate('/login', { replace: true });
  }

  function menuLink(item: MenuItem) {
    return (
      <NavLink key={item.path} to={`/admin/${item.path}`}
        className={({ isActive }) => `admin-nav-link${isActive
          ? ' admin-nav-link--active' : ''}`}
        onClick={() => setSidebarOpen(false)}>
        <ManagementIcon name={item.icon} /><span>{item.label}</span>
      </NavLink>
    );
  }

  if (user?.role !== 'ADMIN') return null;

  return (
    <div className="admin-layout management-clean pms-platform-admin admin-design-v2">
      {sidebarOpen && <button type="button" className="admin-sidebar-overlay"
        aria-label="Đóng menu" onClick={() => setSidebarOpen(false)} />}
      <aside id="admin-sidebar" className={`admin-sidebar${sidebarOpen
        ? ' admin-sidebar--open' : ''}`}>
        <div className="management-brand-row">
          <Link to="/admin/dashboard" className="admin-sidebar-brand">
            <span className="admin-brand-logo voynesta-logo-mark">
              <VoynestaLogo size={40} />
            </span>
            <span className="admin-brand-text"><strong>VOYNESTA</strong>
              <span>Quản trị nền tảng</span></span>
          </Link>
          <button type="button" className="admin-sidebar-close"
            aria-label="Đóng menu" onClick={() => setSidebarOpen(false)}>×</button>
        </div>
        <label className="admin-menu-search">
          <ManagementIcon name="search" />
          <input type="search" aria-label="Tìm chức năng"
            placeholder="Tìm chức năng…" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
        <nav className="admin-sidebar-nav" aria-label="Điều hướng ADMIN">
          <p className="admin-nav-heading">KHÔNG GIAN QUẢN TRỊ</p>
          <div className="management-primary-nav">{visible(primary).map(menuLink)}</div>
          {groups.map((group) => {
            const items = visible(group.items);
            if (!items.length) return null;
            const expanded = Boolean(query) || openGroup === group.id;
            return (
              <section className="management-nav-group" key={group.id}>
                <button type="button" className={`management-group-toggle${
                  currentGroup?.id === group.id ? ' is-current' : ''}`}
                  aria-expanded={expanded} aria-controls={`admin-group-${group.id}`}
                  onClick={() => setOpenGroup(expanded ? '' : group.id)}>
                  <ManagementIcon name={group.icon} /><span>{group.label}</span>
                  <ManagementIcon name="chevron" />
                </button>
                <div id={`admin-group-${group.id}`} className="management-group-items"
                  hidden={!expanded}>{items.map(menuLink)}</div>
              </section>
            );
          })}
          {!visible(allItems).length && <p className="admin-menu-empty">
            Không tìm thấy chức năng. Thử từ khóa khác.</p>}
        </nav>
        <div className="admin-sidebar-bottom">
          <div className="admin-sidebar-account">
            <span className="admin-account-avatar">{name.charAt(0).toUpperCase()}</span>
            <div className="admin-account-info"><strong title={name}>{name}</strong>
              <span>Quản trị viên</span></div>
          </div>
          <div className="management-footer-actions">
            <Link to="/" className="admin-back-link">↗ Trang khách hàng</Link>
            <button type="button" className="admin-logout-button"
              onClick={() => void signOut()}>Đăng xuất</button>
          </div>
        </div>
      </aside>
      <div className="admin-main-wrapper">
        <header className="admin-topbar">
          <div className="admin-topbar-left">
            <button type="button" className="admin-menu-toggle"
              aria-label={sidebarOpen ? 'Đóng menu quản trị' : 'Mở menu quản trị'}
              aria-expanded={sidebarOpen} aria-controls="admin-sidebar"
              onClick={() => setSidebarOpen((value) => !value)}>☰</button>
            <div className="admin-topbar-heading">
              <span className="admin-topbar-eyebrow">Nền tảng <span>/</span>
                {currentGroup?.label ?? 'Tổng quan'}</span>
              <strong>{title}</strong>
            </div>
          </div>
          <div className="admin-topbar-actions">
            <span className="admin-role-badge">ADMIN</span>
            <NotificationsBell key={`${user.id}:${user.role}`} />
          </div>
        </header>
        <div className="admin-page-content"><Outlet key={`${user.id}:${user.role}`} /></div>
      </div>
    </div>
  );
}