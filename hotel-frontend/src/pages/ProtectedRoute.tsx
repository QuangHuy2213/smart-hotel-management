
import type {
  ReactNode,
} from 'react';

import {
  Navigate,
  useLocation,
} from 'react-router-dom';

import {
  useAuthStore,
} from '../stores/auth.store';

import type {
  UserRole,
} from '../types/auth.types';

interface ProtectedRouteProps {
  children: ReactNode;

  allowedRoles?: UserRole[];
}

export function ProtectedRoute({
  children,
  allowedRoles,
}: ProtectedRouteProps) {
  const location =
    useLocation();

  const accessToken =
    useAuthStore(
      (state) =>
        state.accessToken,
    );

  const user =
    useAuthStore(
      (state) =>
        state.user,
    );

  const error =
    useAuthStore(
      (state) =>
        state.error,
    );

  /*
   * Chưa đăng nhập hoặc phiên
   * đã hết hạn.
   */
  if (
    !accessToken ||
    !user
  ) {
    const from =
      location.pathname +
      location.search +
      location.hash;

    return (
      <Navigate
        to="/login"
        replace
        state={{
          from,

          message:
            error &&
            error.includes(
              'hết hạn',
            )
              ? error
              : 'Vui lòng đăng nhập để tiếp tục.',
        }}
      />
    );
  }

  /*
   * Đã đăng nhập nhưng
   * không đúng vai trò.
   */
  if (
    allowedRoles &&
    !allowedRoles.includes(
      user.role,
    )
  ) {
    const fallback =
      user.role === 'ADMIN' ||
      user.role === 'STAFF'
        ? '/admin'
        : '/';

    return (
      <Navigate
        to={fallback}
        replace
      />
    );
  }

  return <>{children}</>;
}

export default ProtectedRoute;
