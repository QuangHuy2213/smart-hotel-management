import { assertStaffAccess } from './management-access';

import axios from 'axios';
import http from '../../api/http';

/* ==================== TYPES ==================== */

export interface ManagementPayment {
  id: string | null;
  method: string | null;
  status: string | null;
  amount: string | null;
  currency: string | null;
  paidAt: string | null;
  createdAt: string | null;
  transactionId: string | null;
}

export interface ManagementBooking {
  origin?: 'ONLINE' | 'FRONT_DESK';
  id: string;
  code: string;
  status: string;

  guestName: string;
  guestEmail: string;
  guestPhone: string | null;

  hotelName: string;

  checkIn: string | null;
  checkOut: string | null;

  totalAmount: string | null;

  paymentMethod: string | null;
  paymentStatus: string | null;
  paymentAmount: string | null;
  paidAt: string | null;

  payments: ManagementPayment[];
  roomNumbers: string[];
}

export interface BookingQuery {
  hotelId?: string;
  page: number;
  limit: number;
  search?: string;
  status?: string;
}

export interface BookingListResponse {
  data: ManagementBooking[];

  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export type BookingAction =
  'payment/cash/complete' | 'check-in' | 'check-out';

type ApiRecord = Record<string, unknown>;

/* ==================== HELPERS ==================== */

function asRecord(value: unknown): ApiRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as ApiRecord)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return null;
}

function firstNonempty(...values: unknown[]): string | null {
  for (const value of values) {
    const result = asString(value);

    if (result !== null && result !== '') {
      return result;
    }
  }

  return null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/* ==================== PAYMENTS ==================== */

function parsePayment(value: unknown): ManagementPayment | null {
  const record = asRecord(value);

  if (!record) {
    return null;
  }

  return {
    id: firstNonempty(record.id),

    method: firstNonempty(record.method, record.paymentMethod),

    status: firstNonempty(record.status, record.paymentStatus),

    amount: firstNonempty(record.amount, record.paymentAmount),

    currency: firstNonempty(record.currency),

    paidAt: firstNonempty(record.paidAt),

    createdAt: firstNonempty(record.createdAt),

    transactionId: firstNonempty(
      record.providerTransactionId,
      record.transactionId,
    ),
  };
}

function readPayments(
  booking: ApiRecord,
  root: ApiRecord,
): ManagementPayment[] {
  const items =
    asArray(booking.payments).length > 0
      ? asArray(booking.payments)
      : asArray(root.payments);

  const payments = items
    .map(parsePayment)
    .filter((payment): payment is ManagementPayment => payment !== null);

  /*
   * API danh sách có thể chỉ trả về
   * latestPayment thay vì payments[].
   */
  const latest =
    parsePayment(booking.latestPayment) ??
    parsePayment(root.latestPayment) ??
    parsePayment(booking.payment) ??
    parsePayment(root.payment);

  if (latest) {
    const exists = payments.some(
      (item) => item.id !== null && item.id === latest.id,
    );

    if (!exists) {
      payments.unshift(latest);
    }
  }

  return payments.sort(
    (left, right) =>
      new Date(right.createdAt ?? 0).getTime() -
      new Date(left.createdAt ?? 0).getTime(),
  );
}

/* ==================== ROOMS ==================== */

function readRoomNumbers(booking: ApiRecord, root: ApiRecord): string[] {
  const numbers = new Set<string>();

  const rooms = [...asArray(booking.rooms), ...asArray(root.rooms)];

  const details = [...asArray(booking.details), ...asArray(root.details)];

  for (const value of rooms) {
    const item = asRecord(value);

    const room = asRecord(item?.room) ?? item;

    const number = firstNonempty(room?.roomNumber);

    if (number) {
      numbers.add(number);
    }
  }

  for (const value of details) {
    const item = asRecord(value);

    const room = asRecord(item?.room);

    const number = firstNonempty(room?.roomNumber, item?.roomNumber);

    if (number) {
      numbers.add(number);
    }
  }

  return [...numbers];
}

/* ==================== PARSE BOOKING ==================== */

export function parseManagementBooking(value: unknown): ManagementBooking {
  const root = asRecord(value);

  const booking = asRecord(root?.booking) ?? root;

  if (!root || !booking) {
    throw new Error('Thông tin booking không đúng định dạng.');
  }

  const id = firstNonempty(booking.id);

  if (!id) {
    throw new Error('Booking thiếu ID.');
  }

  const guest = asRecord(booking.guest) ?? asRecord(root.guest);

  const guestInfo = asRecord(booking.guestInfo) ?? asRecord(root.guestInfo);

  const customer = asRecord(booking.customer) ?? asRecord(root.customer);

  const user = asRecord(booking.user) ?? asRecord(root.user);

  const hotel = asRecord(booking.hotel) ?? asRecord(root.hotel);

  const pricing = asRecord(booking.pricing) ?? asRecord(root.pricing);

  const payments = readPayments(booking, root);

  const latestPayment = payments[0] ?? null;

  return {
    id,

    code: firstNonempty(booking.code, booking.bookingCode) ?? id.slice(0, 8),
    origin: booking.origin === 'FRONT_DESK' ? 'FRONT_DESK' : 'ONLINE',

    status: firstNonempty(booking.status) ?? 'UNKNOWN',

    /* ---------- GUEST ---------- */

    guestName:
      firstNonempty(
        booking.guestName,
        booking.guestFullName,
        guest?.name,
        guest?.fullName,
        guestInfo?.name,
        guestInfo?.fullName,
        customer?.fullName,
        customer?.name,
        user?.fullName,
        root.guestName,
      ) ?? 'Chưa có thông tin',

    guestEmail:
      firstNonempty(
        booking.guestEmail,
        guest?.email,
        guestInfo?.email,
        customer?.email,
        user?.email,
        root.guestEmail,
      ) ?? '',

    guestPhone: firstNonempty(
      booking.guestPhone,
      guest?.phone,
      guestInfo?.phone,
      customer?.phone,
      user?.phone,
      root.guestPhone,
    ),

    /* ---------- HOTEL ---------- */

    hotelName:
      firstNonempty(hotel?.name, booking.hotelName, root.hotelName) ??
      'Chưa có thông tin',

    /* ---------- DATES ---------- */

    checkIn: firstNonempty(booking.checkIn),

    checkOut: firstNonempty(booking.checkOut),

    totalAmount: firstNonempty(
      booking.totalAmount,
      pricing?.totalAmount,
      root.totalAmount,
    ),

    /* ---------- PAYMENT ---------- */

    paymentMethod:
      latestPayment?.method ??
      firstNonempty(booking.paymentMethod, root.paymentMethod),

    paymentStatus:
      latestPayment?.status ??
      firstNonempty(booking.paymentStatus, root.paymentStatus),

    paymentAmount:
      latestPayment?.amount ??
      firstNonempty(booking.paymentAmount, root.paymentAmount),

    paidAt:
      latestPayment?.paidAt ?? firstNonempty(booking.paidAt, root.paidAt),

    payments,

    roomNumbers: readRoomNumbers(booking, root),
  };
}

/* ==================== MERGE DETAILS ==================== */

/*
 * Kết hợp thông tin danh sách với
 * dữ liệu chi tiết, không ghi đè
 * giá trị hợp lệ bằng dữ liệu rỗng.
 */
export function mergeManagementBooking(
  summary: ManagementBooking,
  detail: ManagementBooking,
): ManagementBooking {
  return {
    ...summary,
    ...detail,

    guestName:
      detail.guestName !== 'Chưa có thông tin'
        ? detail.guestName
        : summary.guestName,

    guestEmail: detail.guestEmail || summary.guestEmail,

    guestPhone: detail.guestPhone ?? summary.guestPhone,

    hotelName:
      detail.hotelName !== 'Chưa có thông tin'
        ? detail.hotelName
        : summary.hotelName,

    totalAmount: detail.totalAmount ?? summary.totalAmount,

    paymentMethod: detail.paymentMethod ?? summary.paymentMethod,

    paymentStatus: detail.paymentStatus ?? summary.paymentStatus,

    paymentAmount: detail.paymentAmount ?? summary.paymentAmount,

    paidAt: detail.paidAt ?? summary.paidAt,

    payments: detail.payments.length > 0 ? detail.payments : summary.payments,

    roomNumbers:
      detail.roomNumbers.length > 0
        ? detail.roomNumbers
        : summary.roomNumbers,
  };
}

/* ==================== PARSE LIST ==================== */

export function parseManagementBookingList(
  payload: unknown,
  requestedPage: number,
  requestedLimit: number,
): BookingListResponse {
  const root = asRecord(payload);

  const nested = asRecord(root?.data);

  const candidates: unknown[] = [
    root?.data,
    root?.bookings,
    root?.items,
    nested?.data,
    nested?.bookings,
    nested?.items,
  ];

  const items = candidates.find(Array.isArray);

  if (!Array.isArray(items)) {
    throw new Error('Danh sách booking không đúng định dạng.');
  }

  const meta =
    asRecord(root?.meta) ??
    asRecord(root?.pagination) ??
    asRecord(nested?.meta) ??
    asRecord(nested?.pagination);

  if (!meta) {
    throw new Error('API chưa trả về thông tin phân trang.');
  }

  const page = Number(meta.page ?? requestedPage);

  const limit = Number(meta.limit ?? requestedLimit);

  const total = Number(meta.total);

  const totalPages = Number(meta.totalPages ?? Math.ceil(total / limit));

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    !Number.isInteger(total) ||
    total < 0 ||
    !Number.isInteger(totalPages) ||
    totalPages < 0
  ) {
    throw new Error('Thông tin phân trang không hợp lệ.');
  }

  return {
    data: items.map(parseManagementBooking),

    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

/* ==================== API ==================== */

export async function getManagementBookings(
  query: BookingQuery,
  signal?: AbortSignal,
): Promise<BookingListResponse> {
  const response = await http.get<unknown>('/management/bookings', {
    params: query,
    signal,
  });

  return parseManagementBookingList(response.data, query.page, query.limit);
}

export async function getManagementBooking(
  id: string,
  signal?: AbortSignal,
): Promise<ManagementBooking> {
  const response = await http.get<unknown>(
    `/management/bookings/${encodeURIComponent(id)}`,
    { signal },
  );

  const root = asRecord(response.data);

  const payload = asRecord(root?.data) ?? root;

  return parseManagementBooking(payload);
}

export async function performBookingAction(
  id: string,
  action: BookingAction,
): Promise<void> {
  assertStaffAccess();
  await http.patch(
    `/management/bookings/${encodeURIComponent(id)}/${action}`,
  );
}

/* ==================== ERROR HANDLING ==================== */

export function getAdminApiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (error.code === 'ERR_CANCELED') {
      return '';
    }

    const data = asRecord(error.response?.data);

    const message = data?.message;

    if (Array.isArray(message)) {
      return message.map(String).join(', ');
    }

    if (typeof message === 'string') {
      return message;
    }

    if (error.response?.status === 401) {
      return 'Phiên đăng nhập đã hết hạn.';
    }

    if (error.response?.status === 403) {
      return 'Bạn không có quyền thực hiện thao tác này.';
    }

    if (!error.response) {
      return 'Không thể kết nối đến backend.';
    }
  }

  return error instanceof Error
    ? error.message
    : 'Không thể thực hiện yêu cầu.';
}

/* ==================== FORMATTERS ==================== */

export function formatBookingDate(value: string | null): string {
  if (!value) {
    return '—';
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('vi-VN');
}

export function formatBookingMoney(value: string | null): string {
  if (value === null || value.trim() === '') {
    return '—';
  }

  const amount = Number(value);

  if (!Number.isFinite(amount)) {
    return '—';
  }

  return new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(amount);
}

/* ==================== STATUS LABELS ==================== */

export const BOOKING_STATUS_LABELS: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã xác nhận',
  CHECKED_IN: 'Đã nhận phòng',
  CHECKED_OUT: 'Đã trả phòng',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn',
  NO_SHOW: 'Không đến',
};

/* ==================== BOOKING PRODUCTS ==================== */

export interface BookingProductOption {
  id: string;
  name: string;
  unit: string;
  price: string;
  stock: number;
}

export interface BookingProductUsage {
  payment: { id: string; method: string; status: string } | null;
  id: string;
  productId: string;
  productName: string;
  unit: string;
  unitPrice: string;
  quantity: number;
  amount: string;
  createdAt: string;
  voidedAt: string | null;
}

export interface BookingProductsResponse {
  message?: string;
  booking: {
    id: string;
    code: string;
    hotelId: string;
    status: string;
  };
  enabled: boolean;
  products: BookingProductOption[];
  data: BookingProductUsage[];
  totalAmount: string;
  paidAmount: string;
  outstandingAmount: string;
  pendingPayment: {
    id: string; method: string; status: string;
    amount: string; expiresAt: string | null;
  } | null;
}

export async function getBookingProducts(
  bookingId: string,
  signal?: AbortSignal,
): Promise<BookingProductsResponse> {
  const response = await http.get<BookingProductsResponse>(
    `/management/bookings/${encodeURIComponent(bookingId)}/products`,
    { signal },
  );
  return response.data;
}

export async function recordBookingProduct(
  bookingId: string,
  values: { productId: string; quantity: number; requestId: string },
): Promise<BookingProductsResponse> {
  assertStaffAccess();
  const response = await http.post<BookingProductsResponse>(
    `/management/bookings/${encodeURIComponent(bookingId)}/products`,
    values,
  );
  return response.data;
}

export async function voidBookingProduct(
  bookingId: string,
  usageId: string,
): Promise<BookingProductsResponse> {
  assertStaffAccess();
  const response = await http.patch<BookingProductsResponse>(
    `/management/bookings/${encodeURIComponent(bookingId)}` +
      `/products/${encodeURIComponent(usageId)}/void`,
  );
  return response.data;
}

export async function collectBookingProductCash(
  bookingId: string,
  requestId: string,
): Promise<BookingProductsResponse> {
  assertStaffAccess();
  const response = await http.post<BookingProductsResponse>(
    `/management/bookings/${encodeURIComponent(bookingId)}` +
      '/products/payment/cash/complete',
    { requestId },
  );
  return response.data;
}

export async function getMyBookingProducts(
  bookingId: string,
  signal?: AbortSignal,
): Promise<BookingProductsResponse> {
  const response = await http.get<BookingProductsResponse>(
    `/bookings/${encodeURIComponent(bookingId)}/products`,
    { signal },
  );
  return response.data;
}

export interface ProductVnpayResponse {
  payment: {
    id: string;
    bookingId: string;
    bookingCode: string;
    transactionReference: string;
    purpose: 'PRODUCT_USAGE';
  };
  paymentUrl: string;
}

export async function createProductVnpay(
  bookingId: string,
): Promise<ProductVnpayResponse> {
  const response = await http.post<ProductVnpayResponse>(
    '/payments/vnpay/products',
    { bookingId },
  );
  return response.data;
}

export interface ProductVnpayReconciliation {
  message: string;
  payment: {
    id: string;
    bookingId: string;
    status: string;
  };
}

export async function reconcileProductVnpay(
  paymentId: string,
): Promise<ProductVnpayReconciliation> {
  return reconcileVnpayPayment(paymentId);
}

export async function reconcileVnpayPayment(
  paymentId: string,
  signal?: AbortSignal,
): Promise<ProductVnpayReconciliation> {
  const response = await http.post<ProductVnpayReconciliation>(
    `/payments/${encodeURIComponent(paymentId)}/vnpay/reconcile`,
    undefined,
    { signal },
  );
  return response.data;
}