
import { addPublicPhotos } from './demoPhotos';
import axios from 'axios';

const SESSION_EXPIRED_EVENT =
  'smart-hotel:session-expired';

const http = axios.create({
  baseURL:
    import.meta.env.VITE_API_URL ??
    'http://localhost:3000/api',

  timeout: 15000,

  headers: {
    'Content-Type': 'application/json',
  },
});

/*
 * Các API xác thực không được sử dụng
 * access token cũ.
 */
function isAuthEntryEndpoint(
  url: string | undefined,
): boolean {
  const path = (url ?? '')
    .split('?')[0]
    .replace(/\/+$/, '');

  return (
    path.endsWith('/auth/login') ||
    path.endsWith('/auth/register') ||
    path.endsWith('/auth/refresh')
  );
}

/* ================= REQUEST ================= */

http.interceptors.request.use(
  (config) => {
    if (
      isAuthEntryEndpoint(config.url)
    ) {
      config.headers.delete(
        'Authorization',
      );

      return config;
    }

    const accessToken =
      localStorage.getItem(
        'accessToken',
      );

    if (accessToken) {
      config.headers.set(
        'Authorization',
        `Bearer ${accessToken}`,
      );
    }

    return config;
  },
);

/* ================= RESPONSE ================= */

http.interceptors.response.use(
  (response) => {
    addPublicPhotos(response.config.method,response.config.url ?? '',response.data);
    return response;
  },

  (error: unknown) => {
    if (!axios.isAxiosError(error)) {
      return Promise.reject(error);
    }

    // Chỉ xử lý khi server thực sự
    // trả về 401 Unauthorized.
    if (
      error.response?.status !== 401
    ) {
      return Promise.reject(error);
    }

    // Sai thông tin đăng nhập không có
    // nghĩa là phiên JWT đã hết hạn.
    if (
      isAuthEntryEndpoint(
        error.config?.url,
      )
    ) {
      return Promise.reject(error);
    }

    const currentToken =
      localStorage.getItem(
        'accessToken',
      );

    /*
     * Đọc Authorization của chính
     * request bị lỗi.
     *
     * Việc so sánh này tránh trường hợp
     * request dùng JWT cũ trả về 401
     * sau khi tài khoản đã đăng nhập
     * thành công bằng JWT mới.
     */
    const requestAuthorization =
      error.config?.headers?.get(
        'Authorization',
      );

    const requestUsedCurrentToken =
      Boolean(currentToken) &&
      requestAuthorization ===
        `Bearer ${currentToken}`;

    if (
      requestUsedCurrentToken
    ) {
      /*
       * Không import trực tiếp Auth Store
       * vào đây để tránh vòng phụ thuộc:
       *
       * auth.store
       *   -> auth.service
       *   -> http
       *   -> auth.store
       *
       * Auth Store sẽ lắng nghe sự kiện
       * và thực hiện đăng xuất.
       */
      window.dispatchEvent(
        new Event(
          SESSION_EXPIRED_EVENT,
        ),
      );
    }

    return Promise.reject(error);
  },
);

export default http;
