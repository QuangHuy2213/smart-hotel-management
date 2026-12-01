import {
  useAuthStore,
} from '../stores/auth.store';

export function managementPath(
  page = 'dashboard',
): string {
  const role =
    useAuthStore.getState().user?.role;

  const base =
    role === 'STAFF'
      ? '/partner'
      : '/admin';

  return `${base}/${page}`;
}

export function roleHome(
  role?: string,
): string {
  if (role === 'ADMIN') {
    return '/admin/dashboard';
  }

  if (role === 'STAFF') {
    return '/partner/dashboard';
  }

  return '/';
}