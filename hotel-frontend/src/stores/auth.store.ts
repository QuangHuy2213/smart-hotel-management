
import { create } from 'zustand';

import {
  getApiErrorMessage,
  loginRequest,
} from '../services/auth.service';

import {
  disconnectRealtime,
} from '../services/realtime.service';

import type {
  AuthUser,
  LoginRequest,
} from '../types/auth.types';

/* ==================== CONSTANTS ==================== */

const SESSION_EXPIRED_EVENT =
  'smart-hotel:session-expired';

const SESSION_EXPIRED_MESSAGE =
  'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';

// Giới hạn an toàn của setTimeout.
const MAX_TIMEOUT =
  2_147_483_647;

/* ==================== TYPES ==================== */

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;

  login: (
    credentials: LoginRequest,
  ) => Promise<AuthUser>;

  logout: () => void;

  expireSession: () => void;

  clearError: () => void;
}

interface InitialSession {
  user: AuthUser | null;
  accessToken: string | null;
  wasExpired: boolean;
}

/* ==================== STORAGE ==================== */

function clearStoredSession(): void {
  localStorage.removeItem(
    'accessToken',
  );

  localStorage.removeItem(
    'authUser',
  );
}

function getStoredUser(): AuthUser | null {
  const value =
    localStorage.getItem(
      'authUser',
    );

  if (!value) {
    return null;
  }

  try {
    const parsed: unknown =
      JSON.parse(value);

    if (
      parsed === null ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      localStorage.removeItem(
        'authUser',
      );

      return null;
    }

    return parsed as AuthUser;
  } catch {
    localStorage.removeItem(
      'authUser',
    );

    return null;
  }
}

/* ==================== JWT ==================== */

/*
 * Đọc thời điểm hết hạn từ JWT.
 *
 * Chỉ dùng để quản lý trạng thái UI.
 * Backend vẫn là nơi xác thực JWT
 * và quyết định quyền truy cập.
 */
function getTokenExpiresAt(
  token: string,
): number | null {
  try {
    const parts =
      token.split('.');

    if (parts.length !== 3) {
      return null;
    }

    const base64 =
      parts[1]
        .replace(/-/g, '+')
        .replace(/_/g, '/');

    const padded =
      base64.padEnd(
        Math.ceil(
          base64.length / 4,
        ) * 4,
        '=',
      );

    const decoded: unknown =
      JSON.parse(
        atob(padded),
      );

    if (
      decoded === null ||
      typeof decoded !== 'object' ||
      !('exp' in decoded)
    ) {
      return null;
    }

    const expiresAt =
      decoded.exp;

    if (
      typeof expiresAt !== 'number' ||
      !Number.isFinite(expiresAt)
    ) {
      return null;
    }

    // exp trong JWT là Unix timestamp
    // tính theo giây.
    return expiresAt * 1000;
  } catch {
    return null;
  }
}

function isTokenExpired(
  token: string,
): boolean {
  const expiresAt =
    getTokenExpiresAt(token);

  return (
    expiresAt !== null &&
    expiresAt <= Date.now()
  );
}

/* ==================== INITIAL SESSION ==================== */

function getInitialSession(): InitialSession {
  const accessToken =
    localStorage.getItem(
      'accessToken',
    );

  const user =
    getStoredUser();

  if (!accessToken || !user) {
    clearStoredSession();

    return {
      user: null,
      accessToken: null,
      wasExpired: false,
    };
  }

  if (
    isTokenExpired(
      accessToken,
    )
  ) {
    clearStoredSession();

    return {
      user: null,
      accessToken: null,
      wasExpired: true,
    };
  }

  return {
    user,
    accessToken,
    wasExpired: false,
  };
}

const initialSession =
  getInitialSession();

/* ==================== EXPIRY TIMER ==================== */

let expiryTimer: number | null =
  null;

function clearExpiryTimer(): void {
  if (expiryTimer !== null) {
    window.clearTimeout(
      expiryTimer,
    );

    expiryTimer = null;
  }
}

/*
 * Tự động kết thúc phiên khi JWT
 * đạt tới thời điểm hết hạn.
 *
 * Với token có thời hạn rất dài,
 * timer được đặt lại khi cần.
 */
function scheduleTokenExpiry(
  token: string,
): void {
  clearExpiryTimer();

  const expiresAt =
    getTokenExpiresAt(token);

  if (expiresAt === null) {
    // Nếu không đọc được exp,
    // interceptor vẫn xử lý khi
    // backend trả về 401.
    return;
  }

  const remainingTime =
    Math.max(
      0,
      expiresAt - Date.now(),
    );

  const delay =
    Math.min(
      remainingTime,
      MAX_TIMEOUT,
    );

  expiryTimer =
    window.setTimeout(() => {
      const currentToken =
        useAuthStore
          .getState()
          .accessToken;

      // Tránh timer của JWT cũ
      // làm đăng xuất phiên mới.
      if (currentToken !== token) {
        return;
      }

      if (
        isTokenExpired(
          token,
        )
      ) {
        useAuthStore
          .getState()
          .expireSession();

        return;
      }

      scheduleTokenExpiry(
        token,
      );
    }, delay);
}

/* ==================== AUTH STORE ==================== */

export const useAuthStore =
  create<AuthState>((set, get) => ({
    user:
      initialSession.user,

    accessToken:
      initialSession.accessToken,

    isAuthenticated:
      Boolean(
        initialSession.user &&
        initialSession.accessToken,
      ),

    isLoading: false,

    error:
      initialSession.wasExpired
        ? SESSION_EXPIRED_MESSAGE
        : null,

    /* ---------- LOGIN ---------- */

    login: async (
      credentials,
    ) => {
      set({
        isLoading: true,
        error: null,
      });

      try {
        const result =
          await loginRequest(
            credentials,
          );

        // Hủy timer của phiên cũ.
        clearExpiryTimer();

        // Ngắt Socket.IO của tài khoản cũ.
        disconnectRealtime();

        // Lưu phiên mới.
        localStorage.setItem(
          'accessToken',
          result.accessToken,
        );

        localStorage.setItem(
          'authUser',
          JSON.stringify(
            result.user,
          ),
        );

        set({
          user:
            result.user,

          accessToken:
            result.accessToken,

          isAuthenticated:
            true,

          isLoading:
            false,

          error:
            null,
        });

        // Đặt lịch hết hạn cho JWT mới.
        scheduleTokenExpiry(
          result.accessToken,
        );

        return result.user;
      } catch (
        error: unknown
      ) {
        const message =
          getApiErrorMessage(
            error,
          );

        clearExpiryTimer();
        disconnectRealtime();
        clearStoredSession();

        set({
          user: null,
          accessToken: null,
          isAuthenticated: false,
          isLoading: false,
          error: message,
        });

        throw error;
      }
    },

    /* ---------- NORMAL LOGOUT ---------- */

    logout: () => {
      clearExpiryTimer();

      disconnectRealtime();

      clearStoredSession();

      set({
        user: null,
        accessToken: null,
        isAuthenticated: false,
        isLoading: false,
        error: null,
      });
    },

    /* ---------- SESSION EXPIRED ---------- */

    expireSession: () => {
      // Không xử lý lặp nếu phiên
      // đã được kết thúc trước đó.
      if (
        !get().accessToken
      ) {
        return;
      }

      clearExpiryTimer();

      disconnectRealtime();

      clearStoredSession();

      set({
        user: null,
        accessToken: null,
        isAuthenticated: false,
        isLoading: false,
        error:
          SESSION_EXPIRED_MESSAGE,
      });
    },

    /* ---------- CLEAR ERROR ---------- */

    clearError: () => {
      set({
        error: null,
      });
    },
  }));

/* ==================== GLOBAL LISTENERS ==================== */

/*
 * http.ts phát sự kiện này khi nhận
 * được 401 với JWT hiện tại.
 *
 * Dùng sự kiện thay vì import Auth Store
 * trực tiếp để tránh circular import.
 */
window.addEventListener(
  SESSION_EXPIRED_EVENT,
  () => {
    useAuthStore
      .getState()
      .expireSession();
  },
);

/*
 * Khôi phục bộ hẹn giờ sau khi
 * người dùng tải lại trang.
 */
if (
  initialSession.accessToken
) {
  scheduleTokenExpiry(
    initialSession.accessToken,
  );
}
