import { vietnamTime } from '../components/vietnam-date';
import http from '../api/http';

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}
export interface ApiPage<T> {
  data: T[];
  meta: PageMeta;
}
export interface CancellationPolicy {
  enabled: boolean;
  freeBeforeHours: number;
  partialBeforeHours: number;
  partialRefundPercent: number;
  description: string;
  version: number;
}
export interface PolicyResponse {
  hotelId: string;
  hotelName: string;
  policy: CancellationPolicy;
  version?: number;
}
export interface CancellationQuote {
  bookingId: string;
  bookingCode: string;
  hotelName: string;
  checkIn: string;
  arrivalAt: string;
  paidAmount: string;
  refundAmount: string;
  feeAmount: string;
  percentage: number;
  policy: CancellationPolicy;
  manualReview: boolean;
  quoteHash: string;
  message: string;
}
export type CancellationState =
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'WITHDRAWN'
  | 'COMPLETED';
export type TransferState =
  | 'READY'
  | 'PROCESSING'
  | 'PENDING_PROVIDER'
  | 'UNKNOWN'
  | 'COMPLETED'
  | 'FAILED';
export interface RefundTransfer {
  id: string;
  amount: string;
  status: string;
  transferState: TransferState | null;
  revision: number;
  transferReference: string | null;
  completedAt: string | null;
  providerResponse: Record<string, unknown> | null;
  payment: { id: string; method: string; amount: string; status: string };
}
export interface ExperienceBooking {
  id: string;
  code: string;
  hotelId: string;
  status: string;
  guestName: string;
  checkIn?: string;
  checkOut?: string;
  hotel: { name: string };
}
export interface CancellationRequest {
  id: string;
  bookingId: string;
  hotelId: string;
  reason: string;
  state: CancellationState;
  revision: number;
  quotedPaidAmount: string;
  quotedRefundAmount: string;
  approvedRefundAmount: string | null;
  decisionReason: string | null;
  policySnapshot: { manualReview?: boolean };
  createdAt: string;
  decidedAt: string | null;
  completedAt: string | null;
  booking: ExperienceBooking;
  refunds: RefundTransfer[];
}
export const CANCELLATION_LABELS: Record<CancellationState, string> = {
  REQUESTED: 'Chờ khách sạn duyệt',
  APPROVED: 'Đã hủy · chờ hoàn tiền',
  REJECTED: 'Không được chấp nhận',
  WITHDRAWN: 'Đã rút yêu cầu',
  COMPLETED: 'Đã hoàn tất',
};
export const TRANSFER_LABELS: Record<TransferState, string> = {
  READY: 'Chờ thực hiện hoàn',
  PROCESSING: 'Đang gửi giao dịch',
  PENDING_PROVIDER: 'VNPay đang xử lý',
  UNKNOWN: 'Cần đối chiếu kết quả',
  COMPLETED: 'Đã hoàn thực tế',
  FAILED: 'Hoàn chưa thành công',
};
export const experienceMoney = (value: string | number) =>
  new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND',
    maximumFractionDigits: 0,
  }).format(Number(value));
export const experienceTime = vietnamTime;
export async function getCancellationPolicy(
  id: string,
  signal?: AbortSignal,
  management = false,
) {
  return (
    await http.get<PolicyResponse>(
      `/hotels/${management ? 'management/' : ''}${encodeURIComponent(id)}/cancellation-policy`,
      { signal },
    )
  ).data;
}
export async function saveCancellationPolicy(
  id: string,
  values: Omit<CancellationPolicy, 'version'> & { expectedVersion: number },
) {
  return (
    await http.patch<{ message: string; policy: CancellationPolicy; version: number }>(
      `/hotels/${encodeURIComponent(id)}/cancellation-policy`,
      values,
    )
  ).data;
}
export async function getCancellationQuote(id: string, signal?: AbortSignal) {
  return (
    await http.get<CancellationQuote>(
      `/booking-cancellations/quote/${encodeURIComponent(id)}`,
      { signal },
    )
  ).data;
}
export async function getCancellations(
  params: { page?: number; bookingId?: string; state?: CancellationState },
  signal?: AbortSignal,
) {
  return (
    await http.get<ApiPage<CancellationRequest>>('/booking-cancellations', {
      params,
      signal,
    })
  ).data;
}
export async function requestCancellation(values: {
  requestId: string;
  bookingId: string;
  quoteHash: string;
  reason: string;
}) {
  return (await http.post<{ message: string }>('/booking-cancellations', values)).data;
}
export async function decideCancellation(
  id: string,
  values: {
    action: 'APPROVE' | 'REJECT';
    expectedRevision: number;
    reason: string;
    approvedAmount?: string;
  },
) {
  return (
    await http.patch<{ message: string }>(
      `/booking-cancellations/${encodeURIComponent(id)}/decision`,
      values,
    )
  ).data;
}
export async function withdrawCancellation(id: string, expectedRevision: number) {
  return (
    await http.patch<{ message: string }>(
      `/booking-cancellations/${encodeURIComponent(id)}/withdraw`,
      { expectedRevision },
    )
  ).data;
}
export async function sendVnpayRefund(id: string, expectedRevision: number) {
  return (
    await http.post<{ message: string }>(
      `/booking-cancellations/refunds/${encodeURIComponent(id)}/vnpay`,
      { expectedRevision },
    )
  ).data;
}
export async function recordRefund(
  id: string,
  values: {
    expectedRevision: number;
    outcome: 'SUCCESS' | 'FAILED';
    channel: 'CASH' | 'BANK_TRANSFER' | 'VNPAY';
    reference: string;
    reason: string;
  },
) {
  return (
    await http.patch<{ message: string }>(
      `/booking-cancellations/refunds/${encodeURIComponent(id)}/record`,
      values,
    )
  ).data;
}

export type ServiceState =
  | 'REQUESTED'
  | 'ACCEPTED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'REJECTED'
  | 'CANCELLED';
export const SERVICE_LABELS: Record<ServiceState, string> = {
  REQUESTED: 'Chờ tiếp nhận',
  ACCEPTED: 'Đã tiếp nhận',
  IN_PROGRESS: 'Đang phục vụ',
  COMPLETED: 'Đã hoàn thành',
  REJECTED: 'Không thể đáp ứng',
  CANCELLED: 'Đã hủy',
};
export interface ServiceProduct {
  id: string;
  name: string;
  unit: string;
  price: string;
  stock: number;
  category: string | null;
  description: string | null;
  imageUrl: string | null;
}
export interface ServiceCatalog {
  booking: { id: string; code: string; status: string };
  canOrder: boolean;
  data: ServiceProduct[];
}
export interface ServiceRequest {
  usage: { voidedAt: string | null } | null;
  id: string;
  bookingId: string;
  hotelId: string;
  productId: string;
  productName: string;
  unit: string;
  unitPrice: string;
  quantity: number;
  amount: string;
  note: string | null;
  state: ServiceState;
  revision: number;
  decisionReason: string | null;
  stockReserved: boolean;
  usageId: string | null;
  createdAt: string;
  completedAt: string | null;
  booking: ExperienceBooking;
}
export async function getServiceRequests(
  params: { page?: number; bookingId?: string; state?: ServiceState; view?: "ACTIVE" | "HISTORY" },
  signal?: AbortSignal,
) {
  return (
    await http.get<ApiPage<ServiceRequest>>('/booking-service-requests', {
      params,
      signal,
    })
  ).data;
}
export async function getServiceCatalog(id: string, signal?: AbortSignal) {
  return (
    await http.get<ServiceCatalog>(
      `/booking-service-requests/catalog/${encodeURIComponent(id)}`,
      { signal },
    )
  ).data;
}
export async function createServiceRequest(values: {
  requestId: string;
  bookingId: string;
  productId: string;
  quantity: number;
  expectedUnitPrice: string;
  note?: string;
}) {
  return (await http.post<{ message: string }>('/booking-service-requests', values)).data;
}
export async function decideServiceRequest(
  id: string,
  values: { expectedRevision: number; state: ServiceState; reason: string },
) {
  return (
    await http.patch<{ message: string }>(
      `/booking-service-requests/${encodeURIComponent(id)}/state`,
      values,
    )
  ).data;
}

export interface AccountProfile {
  emailVerifiedAt: string | null;
  recommendationsEnabled: boolean;
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  avatarUrl: string | null;
  dateOfBirth: string | null;
  emailNotifications: boolean;
  role: 'CUSTOMER' | 'STAFF' | 'ADMIN';
  createdAt: string;
}
export interface SavedTraveller {
  id: string;
  fullName: string;
  dateOfBirth: string | null;
  gender: string | null;
  nationality: string | null;
  phone: string | null;
}
export type TravellerValues = Omit<SavedTraveller, 'id'>;
export async function getAccount(signal?: AbortSignal) {
  return (await http.get<AccountProfile>('/account', { signal })).data;
}
export async function saveAccount(values: {
  fullName: string;
  phone: string | null;
  dateOfBirth: string | null;
  emailNotifications: boolean;
}) {
  return (await http.patch<{ message: string; user: AccountProfile }>('/account', values))
    .data;
}
export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string,
) {
  return (
    await http.post<{ message: string }>('/account/password', {
      currentPassword,
      newPassword,
    })
  ).data;
}
export async function getSavedTravellers(signal?: AbortSignal) {
  return (await http.get<{ data: SavedTraveller[] }>('/account/travellers', { signal }))
    .data;
}
export async function saveTraveller(id: string | null, values: TravellerValues) {
  return (
    id
      ? await http.patch<{ message: string }>(
          `/account/travellers/${encodeURIComponent(id)}`,
          values,
        )
      : await http.post<{ message: string }>('/account/travellers', values)
  ).data;
}
export async function deleteTraveller(id: string) {
  return (
    await http.delete<{ message: string }>(
      `/account/travellers/${encodeURIComponent(id)}`,
    )
  ).data;
}

export interface EmailDelivery {
  id: string;
  bookingId: string;
  kind: string;
  recipient: string;
  status: string;
  attempts: number;
  subject: string | null;
  createdAt: string;
  sentAt: string | null;
  lastError: string | null;
  booking: { code: string };
}
export async function getEmails(page: number, signal?: AbortSignal) {
  return (
    await http.get<ApiPage<EmailDelivery> & { mode: string; smtpRestricted?: boolean }>('/email-deliveries', {
      params: { page },
      signal,
    })
  ).data;
}
export async function getEmailPreview(id: string, signal?: AbortSignal) {
  return (
    await http.get<{
      id: string;
      html: string;
      subject: string | null;
      status: string;
      recipient: string;
      sentAt: string | null;
    }>(`/email-deliveries/${encodeURIComponent(id)}`, { signal })
  ).data;
}
export async function retryEmail(id: string) {
  return (
    await http.patch<{ message: string }>(
      `/email-deliveries/${encodeURIComponent(id)}/retry`,
    )
  ).data;
}