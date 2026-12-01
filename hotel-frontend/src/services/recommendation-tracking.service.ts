/**
 * Tái sử dụng POST /interactions đã có. Không lưu từ khóa tìm kiếm
 * hoặc thông tin nhận dạng trong metadata của hành vi gợi ý.
 */
import http from '../api/http';
import { useAuthStore } from '../stores/auth.store';

type SearchSignals = {
  provinceCode?: string;
  minPrice?: number;
  maxPrice?: number;
};

const SESSION_KEY = 'voynesta:recommendation-session';

function sessionId(): string {
  let id = sessionStorage.getItem(SESSION_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

async function record(
  payload: {
    type: 'VIEW' | 'CLICK' | 'SEARCH';
    hotelId?: string;
    roomTypeId?: string;
    metadata?: SearchSignals;
  },
): Promise<void> {
  // Khách chưa đăng nhập không tạo lịch sử gắn với tài khoản.
  // Backend cũng kiểm tra tùy chọn tắt cá nhân hóa trước khi ghi.
  if (useAuthStore.getState().user?.role !== 'CUSTOMER') return;

  try {
    await http.post('/interactions', {
      sessionId: sessionId(),
      ...payload,
    });
  } catch {
    // Hệ thống gợi ý là phụ trợ, lỗi tracking không làm hỏng đặt phòng.
  }
}

export function trackHotelView(hotelId: string): Promise<void> {
  return record({ type: 'VIEW', hotelId });
}

export function trackHotelSearch(signals: SearchSignals): Promise<void> {
  const metadata: SearchSignals = {};
  if (signals.provinceCode?.trim()) {
    metadata.provinceCode = signals.provinceCode.trim().slice(0, 20);
  }
  if (signals.minPrice !== undefined && Number.isFinite(signals.minPrice)) {
    metadata.minPrice = signals.minPrice;
  }
  if (signals.maxPrice !== undefined && Number.isFinite(signals.maxPrice)) {
    metadata.maxPrice = signals.maxPrice;
  }
  // Không ghi tương tác tìm kiếm không có dữ liệu dùng để xếp hạng.
  if (!Object.keys(metadata).length) return Promise.resolve();
  return record({ type: 'SEARCH', metadata });
}