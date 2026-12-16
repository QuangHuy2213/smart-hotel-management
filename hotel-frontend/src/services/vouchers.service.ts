import { vietnamTime } from '../components/vietnam-date';
import http from '../api/http';
import { assertStaffAccess } from '../admin/services/management-access';
export type VoucherType = 'PERCENT' | 'FIXED';
export interface VoucherTerms {
  title: string;
  discountType: VoucherType;
  discountValue: string;
  minSubtotal: string;
  maxDiscount: string | null;
  minNights: number;
  startsAt: string;
  endsAt: string;
  usageLimit: number;
  perUserLimit: number;
  isActive: boolean;
}
export interface HotelVoucher extends VoucherTerms {
  id: string;
  hotelId: string;
  code: string;
  revision: number;
  createdAt: string;
  hotel: { id: string; name: string };
  usedCount: number;
  reservedCount: number;
  remaining: number;
  discountOnConfirmed: string;
}
export interface VoucherList {
  data: HotelVoucher[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}
export interface VoucherPreview {
  nightlyPrices?: { date: string; price: string; source: 'BASE' | 'CALENDAR' }[];
  message: string;
  code: string;
  title: string;
  subtotal: string;
  discountAmount: string;
  totalAmount: string;
  currency: string;
}
export async function listVouchers(
  query: {
    hotelId?: string;
    search?: string;
    state?: string;
    page: number;
    limit: number;
  },
  signal?: AbortSignal,
) {
  return (await http.get<VoucherList>('/vouchers/management', { params: query, signal }))
    .data;
}
export async function createVoucher(
  values: VoucherTerms & { hotelId: string; code: string },
) {
  assertStaffAccess();
  return (await http.post<{ message: string }>('/vouchers', values)).data;
}
export async function updateVoucher(
  id: string,
  values: VoucherTerms & { revision: number },
) {
  assertStaffAccess();
  return (
    await http.patch<{ message: string }>(`/vouchers/${encodeURIComponent(id)}`, values)
  ).data;
}
export async function disableVoucher(id: string) {
  assertStaffAccess();
  return (await http.delete<{ message: string }>(`/vouchers/${encodeURIComponent(id)}`))
    .data;
}
export async function previewVoucher(values: {
  selections?: Array<{
    roomTypeId: string;
    roomCount: number;
    adults: number;
    children: number;
  }>;
  code: string;
  roomTypeId: string;
  checkIn: string;
  checkOut: string;
  roomCount: number;
}) {
  return (await http.post<VoucherPreview>('/vouchers/preview', values)).data;
}
export function voucherMoney(value: string) {
  return (
    new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 }).format(Number(value)) +
    ' ₫'
  );
}
export function voucherTime(value: string) {
  return vietnamTime(value);
}
export function voucherDateInput(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 16);
}
export function voucherState(voucher: HotelVoucher) {
  if (!voucher.isActive) return { label: 'Tạm ngưng', tone: 'inactive' };
  if (new Date(voucher.startsAt).getTime() > Date.now())
    return { label: 'Sắp diễn ra', tone: 'upcoming' };
  if (new Date(voucher.endsAt).getTime() <= Date.now())
    return { label: 'Hết hạn', tone: 'ended' };
  if (voucher.remaining === 0) return { label: 'Hết lượt / đang giữ hết', tone: 'ended' };
  return { label: 'Đang áp dụng', tone: 'live' };
}

export interface PublicHotelVoucher {
  id: string;
  code: string;
  title: string;
  discountType: VoucherType;
  discountValue: string;
  minSubtotal: string;
  maxDiscount: string | null;
  minNights: number;
  startsAt: string;
  endsAt: string;
  perUserLimit: number;
  available: boolean;
}
export interface PublicVoucherList {
  data: PublicHotelVoucher[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}
export async function getHotelOffers(hotelId: string, page = 1, signal?: AbortSignal) {
  return (
    await http.get<PublicVoucherList>(`/vouchers/hotel/${encodeURIComponent(hotelId)}`, {
      params: { page, limit: 8 },
      signal,
    })
  ).data;
}
export async function deleteVoucher(id: string) {
  assertStaffAccess();
  return (await http.delete<{ message: string }>(`/vouchers/${encodeURIComponent(id)}/permanent`)).data;
}
