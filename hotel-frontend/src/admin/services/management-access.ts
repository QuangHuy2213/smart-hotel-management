import { useAuthStore } from '../../stores/auth.store';

export function assertStaffAccess(): void {
  const session = useAuthStore.getState();
  if (
    session.user?.role !== 'STAFF' ||
    !session.isAuthenticated ||
    !session.accessToken
  ) {
    throw new Error('Chỉ STAFF được thay đổi dữ liệu khách sạn.');
  }
}
