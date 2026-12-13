import ChatWidget from './components/chatbot/ChatWidget';

import { CustomerFooter } from './components/GuestLayout';
import CancellationsPage from './pages/CancellationsPage';
import ServiceRequestsPage from './pages/ServiceRequestsPage';
import AccountPage from './pages/AccountPage';
import EmailHistoryPage from './pages/EmailHistoryPage';
import HotelComparePage from './pages/HotelComparePage';
import { HotelCompareBar } from './components/HotelCompare';
import BookingSupportPage from './pages/BookingSupportPage';
import HotelVouchersPage from './pages/HotelVouchersPage';
import ReceptionPage from './partner/pages/ReceptionPage';
import ExplorePage from './pages/ExplorePage';
import DestinationsPage from './admin/pages/DestinationsPage';
import PartnerDashboardPage from './partner/pages/PartnerDashboardPage';
import http from './api/http';
import type { AuthUser } from './types/auth.types';
import { notifyPopup } from './components/RealtimeToast';
import InvoicePage from './pages/InvoicePage';
import './styles/hotel-work.css';
import CalendarPage from './partner/pages/CalendarPage';
import ProductsPage from './partner/pages/ProductsPage';
import PartnerLayout from './partner/components/PartnerLayout';
import HotelModulesPage from './admin/pages/HotelModulesPage';
import RegisterPage from './pages/RegisterPage';
import PartnerApplicationPage from './pages/PartnerApplicationPage';
import SettlementsPage from './admin/pages/SettlementsPage';
import PartnersPage from './admin/pages/PartnersPage';
import FinancePage from './admin/pages/FinancePage';
import { lazy, Suspense, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { Socket } from 'socket.io-client';

import { ProtectedRoute } from './components/ProtectedRoute';
import SiteHeader from './components/SiteHeader';
import RealtimeToast from './components/RealtimeToast';

import { HomePage } from './pages/HomePage';
import { HotelDetailPage } from './pages/HotelDetailPage';
import { LoginPage } from './pages/LoginPage';
import BookingCheckoutPage from './pages/BookingCheckoutPage';
import VnpayResultPage from './pages/VnpayResultPage';
import MyBookingsPage from './pages/MyBookingsPage';
import MyFavoritesPage from './pages/MyFavoritesPage';
import MyReviewsPage from './pages/MyReviewsPage';

import AdminLayout from './admin/components/AdminLayout';
import DashboardPage from './admin/pages/DashboardPage';
import HotelsPage from './admin/pages/HotelsPage';
import RoomTypesPage from './admin/pages/RoomTypesPage';
import RoomsPage from './admin/pages/RoomsPage';
import BookingsPage from './admin/pages/BookingsPage';
import PaymentsPage from './admin/pages/PaymentsPage';
import ReviewsPage from './admin/pages/ReviewsPage';
import NotificationsPage from './admin/pages/NotificationsPage';

import { connectRealtime, disconnectRealtime } from './services/realtime.service';
import { useAuthStore } from './stores/auth.store';

import './App.css';
import RoomOperationsPage from './partner/pages/RoomOperationsPage';

const MachineLearningPage = lazy(() => import('./admin/pages/MachineLearningPage'));
const RecommendationsPage = lazy(() => import('./pages/RecommendationsPage'));
const LoyaltyPage = lazy(() => import('./pages/LoyaltyPage'));
const LoyaltyProgramPage = lazy(() => import('./pages/LoyaltyProgramPage'));
const UserManagementPage = lazy(() => import('./pages/UserManagementPage'));
const TeamPage = lazy(() => import('./pages/TeamPage'));
const TeamInvitationsPage = lazy(() => import('./pages/TeamInvitationsPage'));
const QualityPage = lazy(() => import('./pages/QualityPage'));
const AuditPage = lazy(() => import('./pages/AuditPage'));
const AccountSecurityPage = lazy(() => import('./pages/AccountSecurityPage'));

interface RealtimeConnection {
  accessToken: string;
  socket: Socket;
}

function App() {
  const location = useLocation();
  const accessToken = useAuthStore((state) => state.accessToken);
  const [realtimeConnection, setRealtimeConnection] =
    useState<RealtimeConnection | null>(null);

  useEffect(() => {
    if (!accessToken) {
      disconnectRealtime();
      return;
    }
    const socket = connectRealtime(accessToken);
    setRealtimeConnection({ accessToken, socket });
    return () => {
      disconnectRealtime();
    };
  }, [accessToken]);

  useEffect(() => {
    if (!accessToken) return;
    const controller = new AbortController();
    let checking = false;

    async function refreshActor() {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        const { data } = await http.get<AuthUser>('/auth/me', {
          signal: controller.signal,
        });
        const current = useAuthStore.getState();
        if (controller.signal.aborted || current.accessToken !== accessToken) return;
        if (!['ADMIN', 'STAFF', 'CUSTOMER'].includes(data.role)) return;
        if (current.user?.role !== data.role) {
          notifyPopup('Quyền tài khoản đã được cập nhật.', { kind: 'info' });
        }
        localStorage.setItem('authUser', JSON.stringify(data));
        useAuthStore.setState({ user: data, isAuthenticated: true });
      } catch {
        // JWT hết hạn hoặc bị thu hồi: interceptor chung xử lý.
      } finally {
        checking = false;
      }
    }

    void refreshActor();
    const timer = window.setInterval(() => void refreshActor(), 60000);
    const onFocus = () => void refreshActor();
    window.addEventListener('focus', onFocus);

    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [accessToken]);

  const activeSocket =
    accessToken && realtimeConnection?.accessToken === accessToken
      ? realtimeConnection.socket
      : null;

  const isAdminRoute =
    location.pathname === '/admin' ||
    location.pathname.startsWith('/admin/') ||
    location.pathname === '/partner' ||
    location.pathname.startsWith('/partner/');

  const isAuthRoute = [
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
  ].includes(location.pathname);

  const hasGuestFooter =
    location.pathname === '/explore' ||
    location.pathname.startsWith('/hotels/') ||
    location.pathname === '/booking/checkout' ||
    location.pathname === '/my-bookings' ||
    location.pathname === '/payment/vnpay-result' ||
    [
      '/recommendations',
      '/compare',
      '/my-favorites',
      '/my-reviews',
      '/my-services',
      '/my-cancellations',
      '/my-support',
      '/my-emails',
    ].includes(location.pathname);

  return (
    <>
      {!isAdminRoute && !isAuthRoute && (
        <SiteHeader socket={activeSocket} />
      )}

      <RealtimeToast />

      {!isAdminRoute && !isAuthRoute && <HotelCompareBar />}

      <Suspense
        fallback={
          <div className="biz-empty" role="status">
            Đang mở chức năng…
          </div>
        }
      >
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/compare" element={<HotelComparePage />} />
          <Route path="/recommendations" element={<RecommendationsPage />} />

          <Route
            path="/forgot-password"
            element={<AccountSecurityPage key="forgot" />}
          />
          <Route
            path="/reset-password"
            element={<AccountSecurityPage key="reset" />}
          />
          <Route
            path="/verify-email"
            element={<AccountSecurityPage key="verify" />}
          />

          <Route
            path="/my-rewards"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <LoyaltyPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/team-invitations"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER', 'STAFF']}>
                <TeamInvitationsPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/account"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER', 'STAFF', 'ADMIN']}>
                <AccountPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-cancellations"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <CancellationsPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-services"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <ServiceRequestsPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-emails"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <EmailHistoryPage />
              </ProtectedRoute>
            }
          />

          <Route path="/explore" element={<ExplorePage />} />
          <Route path="/hotels/:slug" element={<HotelDetailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/payment/vnpay-result" element={<VnpayResultPage />} />
          <Route path="/register" element={<RegisterPage />} />

          <Route
            path="/invoices/:id"
            element={
              <ProtectedRoute allowedRoles={['ADMIN', 'STAFF', 'CUSTOMER']}>
                <InvoicePage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/booking/checkout"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <BookingCheckoutPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-bookings"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <MyBookingsPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-support"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <BookingSupportPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-favorites"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <MyFavoritesPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/my-reviews"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER']}>
                <MyReviewsPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/partner-application"
            element={
              <ProtectedRoute allowedRoles={['CUSTOMER', 'STAFF']}>
                <PartnerApplicationPage />
              </ProtectedRoute>
            }
          />

          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={['ADMIN']}>
                <AdminLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="machine-learning" element={<MachineLearningPage />} />
            <Route path="reports" element={<Navigate to="/admin/finance" replace />} />
            <Route path="users" element={<UserManagementPage />} />
            <Route path="team" element={<TeamPage />} />
            <Route path="quality" element={<QualityPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="loyalty-program" element={<LoyaltyProgramPage />} />
            <Route path="destinations" element={<DestinationsPage />} />
            <Route path="hotels" element={<HotelsPage />} />
            <Route path="room-types" element={<RoomTypesPage />} />
            <Route path="rooms" element={<RoomsPage />} />
            <Route path="hotel-modules" element={<HotelModulesPage />} />
            <Route path="bookings" element={<BookingsPage />} />
            <Route path="support" element={<BookingSupportPage />} />
            <Route path="cancellations" element={<CancellationsPage />} />
            <Route path="service-requests" element={<ServiceRequestsPage />} />
            <Route path="emails" element={<EmailHistoryPage />} />
            <Route path="payments" element={<PaymentsPage />} />
            <Route path="finance" element={<FinancePage />} />
            <Route path="vouchers" element={<HotelVouchersPage />} />
            <Route path="settlements" element={<SettlementsPage />} />

            <Route
              path="partners"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <PartnersPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="reviews"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <ReviewsPage />
                </ProtectedRoute>
              }
            />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="*" element={<Navigate to="dashboard" replace />} />
          </Route>

          <Route
            path="/partner"
            element={
              <ProtectedRoute allowedRoles={['STAFF']}>
                <PartnerLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<Navigate to="dashboard" replace />} />
            <Route path="dashboard" element={<PartnerDashboardPage />} />
            <Route path="reports" element={<Navigate to="/partner/finance" replace />} />
            <Route path="team" element={<TeamPage />} />
            <Route path="quality" element={<QualityPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="loyalty-program" element={<LoyaltyProgramPage />} />
            <Route path="rooms" element={<ReceptionPage />} />
            <Route path="inventory/rooms" element={<RoomsPage />} />
            <Route path="calendar" element={<CalendarPage />} />
            <Route path="room-operations" element={<RoomOperationsPage />} />
            <Route path="hotels" element={<HotelsPage />} />
            <Route path="room-types" element={<RoomTypesPage />} />
            <Route path="bookings" element={<BookingsPage />} />
            <Route path="support" element={<BookingSupportPage />} />
            <Route path="cancellations" element={<CancellationsPage />} />
            <Route path="service-requests" element={<ServiceRequestsPage />} />
            <Route path="emails" element={<EmailHistoryPage />} />
            <Route path="products" element={<ProductsPage />} />
            <Route path="hotel-modules" element={<HotelModulesPage />} />
            <Route path="payments" element={<PaymentsPage />} />
            <Route path="finance" element={<FinancePage />} />
            <Route path="vouchers" element={<HotelVouchersPage />} />
            <Route path="settlements" element={<SettlementsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="*" element={<Navigate to="dashboard" replace />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>

      {hasGuestFooter && <CustomerFooter />}
      {!isAdminRoute && !isAuthRoute && location.pathname !== '/booking/checkout' && location.pathname !== '/payment/vnpay-result' && <ChatWidget />}
    </>
  );
}

export default App;
