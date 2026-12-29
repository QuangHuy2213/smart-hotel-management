import { StaffBookingLookupDialog } from '../../components/BookingQrDialog';
import '../../components/SearchableHotelSelect.css';
import VoynestaLogo from '../../components/VoynestaLogo';
import { useEffect, useState } from 'react';
import {
  Link, NavLink, Outlet, useLocation, useNavigate,
} from 'react-router-dom';
import { useAuthStore } from '../../stores/auth.store';
import { confirmPopup } from '../../components/RealtimeToast';
import NotificationsBell from '../../admin/components/NotificationsBell';
import {
  ManagementIcon, matchesManagementPath,
} from '../../admin/components/AdminLayout';
import '../../admin/components/AdminLayout.css';
import './PartnerLayout.css';
import './PmsUnified.css';

interface MenuItem {
  path: string;
  label: string;
  icon: string;
}
const primary: MenuItem[] = [
  { path: 'dashboard', label: 'Tổng quan', icon: 'grid' },
  { path: 'rooms', label: 'Lễ tân & sơ đồ phòng', icon: 'hotel' },
  { path: 'bookings', label: 'Đặt phòng & lưu trú', icon: 'calendar' },
  { path: 'calendar', label: 'Lịch đặt phòng', icon: 'calendar' },
];
const groups: {
  id: string; label: string; icon: string; items: MenuItem[];
}[] = [
  {
    id: 'operations', label: 'Vận hành khách sạn', icon: 'settings',
    items: [
      { path: 'room-operations', label: 'Buồng phòng & bảo trì', icon: 'check' },
      { path: 'service-requests', label: 'Yêu cầu dịch vụ', icon: 'bag' },
      { path: 'products', label: 'Sản phẩm & dịch vụ', icon: 'bag' },
      { path: 'team', label: 'Thành viên & phân công', icon: 'users' },
    ],
  },
  {
    id: 'finance', label: 'Tài chính', icon: 'wallet',
    items: [
      { path: 'payments', label: 'Thanh toán', icon: 'card' },
      { path: 'finance', label: 'Doanh thu & hoa hồng', icon: 'chart' },
      { path: 'settlements', label: 'Công nợ nền tảng', icon: 'wallet' },
      { path: 'cancellations', label: 'Hủy phòng & hoàn tiền', icon: 'return' },
    ],
  },
  {
    id: 'experience', label: 'Khách hàng & ưu đãi', icon: 'star',
    items: [
      { path: 'support', label: 'Hỗ trợ khách hàng', icon: 'message' },
      { path: 'quality', label: 'Chất lượng & phản hồi', icon: 'star' },
      { path: 'vouchers', label: 'Khuyến mãi & mã giảm giá', icon: 'tag' },
      { path: 'loyalty-program', label: 'Chương trình đổi điểm', icon: 'bag' },
      { path: 'emails', label: 'Email giao dịch', icon: 'mail' },
    ],
  },
  {
    id: 'setup', label: 'Thiết lập khách sạn', icon: 'hotel',
    items: [
      { path: 'hotels', label: 'Hồ sơ khách sạn', icon: 'hotel' },
      { path: 'room-types', label: 'Hạng phòng & giá', icon: 'hotel' },
      { path: 'inventory/rooms', label: 'Danh mục phòng', icon: 'grid' },
      { path: 'hotel-modules', label: 'Tiện ích khách sạn', icon: 'settings' },
      { path: 'audit', label: 'Nhật ký hoạt động', icon: 'history' },
    ],
  },
];

function normalize(value: string) {
  return value.toLocaleLowerCase('vi-VN').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd').trim();
}

export default function PartnerLayout() {
  const user = useAuthStore((state) => state.user);
  const logout = useAuthStore((state) => state.logout);
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const [search, setSearch] = useState('');
  const allItems = [...primary, ...groups.flatMap((group) => group.items)];
  const page = allItems.find((item) =>
    matchesManagementPath(location.pathname, `/partner/${item.path}`));
  const currentGroup = groups.find((group) => group.items.some((item) =>
    matchesManagementPath(location.pathname, `/partner/${item.path}`)));
  const [openGroup, setOpenGroup] = useState('all');
  const title = location.pathname.startsWith('/partner/notifications')
    ? 'Thông báo' : page?.label ?? 'Quản lý khách sạn';
  const query = normalize(search);
  const visible = (items: MenuItem[]) => items.filter((item) =>
    !query || normalize(item.label).includes(query));
  const name = user?.fullName || user?.email || 'Nhân viên khách sạn';

  useEffect(() => {
    setSidebarOpen(false);
    setSearch('');
    setOpenGroup('all');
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
    if (!await confirmPopup('Bạn muốn đăng xuất khỏi khu vực khách sạn?', {
      title: 'Đăng xuất', confirmLabel: 'Đăng xuất',
    })) return;
    logout();
    navigate('/login', { replace: true });
  }

  function menuLink(item: MenuItem) {
    return (
      <NavLink key={item.path} to={`/partner/${item.path}`}
        className={({ isActive }) => `admin-nav-link${isActive
          ? ' admin-nav-link--active' : ''}`}
        onClick={() => setSidebarOpen(false)}>
        <ManagementIcon name={item.icon} /><span>{item.label}</span>
      </NavLink>
    );
  }

  if (user?.role !== 'STAFF') return null;

  return (
    <div className="admin-layout partner-layout management-clean pms-hotel-partner">
      {lookupOpen && <StaffBookingLookupDialog onClose={() => setLookupOpen(false)} onOpen={(id) => {
        setLookupOpen(false); navigate(`/partner/rooms?bookingId=${encodeURIComponent(id)}`);
      }} />}
      {sidebarOpen && <button type="button" className="admin-sidebar-overlay"
        aria-label="Đóng menu" onClick={() => setSidebarOpen(false)} />}
      <aside id="partner-sidebar" className={`admin-sidebar${sidebarOpen
        ? ' admin-sidebar--open' : ''}`}>
        <div className="management-brand-row">
          <Link to="/partner/dashboard" className="admin-sidebar-brand">
            <span className="admin-brand-logo voynesta-logo-mark">
              <VoynestaLogo size={40} />
            </span>
            <span className="admin-brand-text"><strong>VOYNESTA</strong>
              <span>Quản lý khách sạn</span></span>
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
        <nav className="admin-sidebar-nav" aria-label="Điều hướng khách sạn">
          <p className="admin-nav-heading">CÔNG VIỆC HẰNG NGÀY</p>
          <div className="management-primary-nav">{visible(primary).map(menuLink)}</div>
          {groups.map((group) => {
            const items = visible(group.items);
            if (!items.length) return null;
            const expanded = Boolean(query) || openGroup === 'all' || openGroup === group.id;
            return (
              <section className="management-nav-group" key={group.id}>
                <button type="button" className={`management-group-toggle${
                  currentGroup?.id === group.id ? ' is-current' : ''}`}
                  aria-expanded={expanded} aria-controls={`partner-group-${group.id}`}
                  onClick={() => setOpenGroup(expanded ? '' : group.id)}>
                  <ManagementIcon name={group.icon} /><span>{group.label}</span>
                  <ManagementIcon name="chevron" />
                </button>
                <div id={`partner-group-${group.id}`} className="management-group-items"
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
              <span>Nhân viên · Hotel Partner</span></div>
          </div>
          <div className="management-footer-actions">
            <Link to="/" className="admin-back-link">↗ Trang khách hàng</Link>
            <button type="button" className="admin-logout-button"
              onClick={() => void signOut()}>Đăng xuất</button>
          </div>
        </div>
      </aside>
      <div className="admin-main-wrapper">
        <header className="admin-topbar partner-topbar">
          <div className="admin-topbar-left">
            <button type="button" className="admin-menu-toggle"
              aria-label={sidebarOpen ? 'Đóng menu khách sạn' : 'Mở menu khách sạn'}
              aria-expanded={sidebarOpen} aria-controls="partner-sidebar"
              onClick={() => setSidebarOpen((value) => !value)}>☰</button>
            <div className="admin-topbar-heading">
              <span className="admin-topbar-eyebrow">Khách sạn <span>/</span>
                {currentGroup?.label ?? 'Vận hành'}</span>
              <strong>{title}</strong>
            </div>
          </div>
          <div className="admin-topbar-actions">
            <button type="button" className="partner-quick-lookup" aria-label="Tra cứu booking" onClick={() => setLookupOpen(true)}><ManagementIcon name="search" /> Tra cứu booking</button>
            <span className="admin-role-badge">HOTEL PARTNER</span>
            <NotificationsBell key={`${user.id}:${user.role}`} />
          </div>
        </header>
        <div className="admin-page-content"><Outlet key={`${user.id}:${user.role}`} /></div>
      </div>
    </div>
  );
}