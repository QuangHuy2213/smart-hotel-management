import http from '../api/http';

import type {
  ConfirmBookingRequest,
  ConfirmBookingResponse,
  CreateBookingHoldRequest,
  CreateBookingHoldResponse,
  CreateVnpayUrlResponse,
  GetMyBookingsParams,
  MyBookingsResponse,
} from '../types/booking.types';

export async function createBookingHold(
  payload: CreateBookingHoldRequest,
): Promise<CreateBookingHoldResponse> {
  const response = await http.post<CreateBookingHoldResponse>('/bookings/hold', payload);

  return response.data;
}

export async function confirmBooking(
  payload: ConfirmBookingRequest,
): Promise<ConfirmBookingResponse> {
  const response = await http.post<ConfirmBookingResponse>('/bookings/confirm', payload);

  return response.data;
}

export async function createVnpayPaymentUrl(
  holdToken: string,
): Promise<CreateVnpayUrlResponse> {
  const response = await http.post<CreateVnpayUrlResponse>('/payments/vnpay/create', {
    holdToken,
  });

  return response.data;
}

export async function getMyBookings(
  params: GetMyBookingsParams = {},
): Promise<MyBookingsResponse> {
  const response = await http.get<MyBookingsResponse>('/bookings/me', {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 10,
      status: params.status,
      group: params.group,
    },
  });

  return response.data;
}

export async function cancelBookingHold(holdToken: string): Promise<{ message: string }> {
  const response = await http.delete<{ message: string }>(
    `/bookings/hold/${encodeURIComponent(holdToken)}`,
  );
  return response.data;
}

export async function getBookingHold(
  holdToken: string,
  signal?: AbortSignal,
): Promise<CreateBookingHoldResponse> {
  return (
    await http.get<CreateBookingHoldResponse>(
      `/bookings/hold/${encodeURIComponent(holdToken)}`,
      { signal },
    )
  ).data;
}

/* YÊU CẦU ĐỔI LỊCH */
export type BookingChangeStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'EXPIRED';

export interface BookingChangeQuote {
  bookingId: string;
  bookingCode: string;
  hotelName: string;
  oldCheckIn: string;
  oldCheckOut: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  oldTotalAmount: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  difference: string;
  currency: string;
  paymentMode: 'UNPAID_CASH' | 'PAID';
  details: Array<{
    id: string;
    roomId: string;
    roomNumber: string;
    roomTypeName: string;
    subtotal: string;
    nightlyPrices: Array<{ date: string; price: string; source: 'BASE' | 'CALENDAR' }>;
  }>;
}

export interface BookingChangeRequest {
  id: string;
  bookingId: string;
  hotelId: string;
  bookingCode: string;
  hotelName: string;
  guestName: string;
  bookingStatus: string;
  checkIn: string;
  checkOut: string;
  reason: string;
  status: BookingChangeStatus;
  quote: BookingChangeQuote;
  expiresAt: string;
  createdAt: string;
  decidedAt: string | null;
  decisionReason: string | null;
  revision: number;
}

export interface BookingChangesResponse {
  data: BookingChangeRequest[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export async function getBookingChanges(
  customerMode: boolean,
  query: { page: number; bookingId?: string; status?: BookingChangeStatus },
  signal?: AbortSignal,
): Promise<BookingChangesResponse> {
  return (
    await http.get<BookingChangesResponse>(
      `/booking-change-requests/${customerMode ? 'mine' : 'management'}`,
      { params: { ...query, limit: 10 }, signal },
    )
  ).data;
}

export async function previewBookingChange(
  bookingId: string,
  values: { checkIn: string; checkOut: string },
  signal?: AbortSignal,
): Promise<{ quote: BookingChangeQuote; quoteHash: string }> {
  return (
    await http.post<{ quote: BookingChangeQuote; quoteHash: string }>(
      `/booking-change-requests/preview/${encodeURIComponent(bookingId)}`,
      values,
      { signal },
    )
  ).data;
}

export async function sendBookingChange(
  bookingId: string,
  values: {
    requestId: string;
    checkIn: string;
    checkOut: string;
    expectedQuoteHash: string;
    reason: string;
  },
): Promise<{ message: string; id: string }> {
  return (
    await http.post<{ message: string; id: string }>(
      `/booking-change-requests/bookings/${encodeURIComponent(bookingId)}`,
      values,
    )
  ).data;
}

export async function cancelBookingChange(id: string): Promise<{ message: string }> {
  return (
    await http.patch<{ message: string }>(
      `/booking-change-requests/${encodeURIComponent(id)}/cancel`,
    )
  ).data;
}

export async function decideBookingChange(
  id: string,
  values: { action: 'APPROVE' | 'REJECT'; reason: string; expectedRevision: number },
): Promise<{ message: string }> {
  return (
    await http.patch<{ message: string }>(
      `/booking-change-requests/${encodeURIComponent(id)}/decision`,
      values,
    )
  ).data;
}

/* HỖ TRỢ VÀ KHIẾU NẠI THEO BOOKING */
export type SupportState = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
export type SupportPriority = 'NORMAL' | 'HIGH' | 'URGENT';
export type SupportCategory =
  | 'GENERAL'
  | 'ROOM_ISSUE'
  | 'CLEANLINESS'
  | 'SERVICE'
  | 'PAYMENT'
  | 'OTHER';
export const SUPPORT_STATE_LABELS: Record<SupportState, string> = {
  OPEN: 'Chờ tiếp nhận',
  IN_PROGRESS: 'Đang xử lý',
  RESOLVED: 'Đã xử lý',
  CLOSED: 'Đã đóng',
};
export const SUPPORT_CATEGORY_LABELS: Record<SupportCategory, string> = {
  GENERAL: 'Thông tin đặt phòng',
  ROOM_ISSUE: 'Sự cố trong phòng',
  CLEANLINESS: 'Vệ sinh / buồng phòng',
  SERVICE: 'Sản phẩm / dịch vụ',
  PAYMENT: 'Thanh toán / hóa đơn',
  OTHER: 'Góp ý / khiếu nại khác',
};
export const SUPPORT_PRIORITY_LABELS: Record<SupportPriority, string> = {
  NORMAL: 'Bình thường',
  HIGH: 'Cần ưu tiên',
  URGENT: 'Khẩn',
};
export interface SupportThread {
  id: string;
  bookingId: string;
  bookingCode: string;
  guestName: string;
  hotelId: string;
  hotelName: string;
  bookingStatus: string;
  subject: string;
  category: SupportCategory;
  priority: SupportPriority;
  state: SupportState;
  revision: number;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  resolvedAt: string | null;
}
export interface SupportMessage {
  id: string;
  sequence: number;
  sender: 'USER' | 'STAFF';
  senderName: string;
  content: string;
  kind: 'REPLY' | 'STATUS';
  fromState: SupportState | null;
  toState: SupportState | null;
  createdAt: string;
}
export interface SupportList {
  data: SupportThread[];
  summary: Record<SupportState, number>;
  meta: { page: number; limit: number; total: number; totalPages: number };
}
export interface SupportDetail {
  conversation: SupportThread;
  messages: SupportMessage[];
  hasMore: boolean;
  nextSequence: number;
}
export async function getBookingSupport(
  query: {
    page: number;
    bookingId?: string;
    state?: SupportState;
    view?: 'ACTIVE' | 'HISTORY';
    category?: SupportCategory;
    priority?: SupportPriority;
    search?: string;
  },
  signal?: AbortSignal,
): Promise<SupportList> {
  return (
    await http.get<SupportList>('/booking-support', {
      params: { ...query, limit: 10 },
      signal,
    })
  ).data;
}
export async function getBookingSupportThread(
  id: string,
  afterSequence = 0,
  signal?: AbortSignal,
): Promise<SupportDetail> {
  return (
    await http.get<SupportDetail>(`/booking-support/${encodeURIComponent(id)}`, {
      params: { afterSequence },
      signal,
    })
  ).data;
}
export async function createBookingSupport(input: {
  requestId: string;
  bookingId: string;
  subject: string;
  content: string;
  category: SupportCategory;
  priority: SupportPriority;
}): Promise<{ id: string; message: string }> {
  return (await http.post<{ id: string; message: string }>('/booking-support', input))
    .data;
}
export async function replyBookingSupport(
  id: string,
  input: { messageId: string; content: string },
): Promise<{ message: string }> {
  return (
    await http.post<{ message: string }>(
      `/booking-support/${encodeURIComponent(id)}/messages`,
      input,
    )
  ).data;
}
export async function changeBookingSupportState(
  id: string,
  input: {
    actionId: string;
    state: SupportState;
    reason: string;
    expectedRevision: number;
    priority?: SupportPriority;
  },
): Promise<{ message: string }> {
  return (
    await http.patch<{ message: string }>(
      `/booking-support/${encodeURIComponent(id)}/state`,
      input,
    )
  ).data;
}


export interface BookingRoomRepresentative {
  detailId: string;
  roomNumber: string;
  roomTypeName: string;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  specialRequest: string | null;
  isPrimaryContact: boolean;
  adults: number;
  children: number;
}

export interface BookingRepresentatives {
  id: string;
  code: string;
  status: string;
  updatedAt: string;
  primaryDetailId: string | null;
  rooms: BookingRoomRepresentative[];
}

export async function getBookingRepresentatives(
  id: string,
  customerMode: boolean,
  signal?: AbortSignal,
): Promise<BookingRepresentatives> {
  const prefix = customerMode ? '/bookings' : '/management/bookings';
  return (await http.get<BookingRepresentatives>(
    `${prefix}/${encodeURIComponent(id)}/representatives`, { signal },
  )).data;
}

export async function updateBookingRepresentatives(
  id: string,
  customerMode: boolean,
  values: {
    expectedUpdatedAt: string;
    primaryDetailId: string;
    rooms: Array<{
      detailId: string;
      guestName: string;
      guestEmail: string;
      guestPhone: string;
      specialRequest?: string;
    }>;
  },
): Promise<{ message: string }> {
  const prefix = customerMode ? '/bookings' : '/management/bookings';
  return (await http.patch<{ message: string }>(
    `${prefix}/${encodeURIComponent(id)}/representatives`, values,
  )).data;
}