import http from '../../api/http';
import { assertStaffAccess } from '../../admin/services/management-access';
import type { RoomStatus } from '../../admin/services/room-admin.service';

export type StayUnit = 'HOUR' | 'NIGHT' | 'DAY' | 'MONTH';
export type ReceiptMethod = 'CASH' | 'BANK_TRANSFER' | 'CARD';
export type CashbookMethod = ReceiptMethod | 'VNPAY' | 'UNKNOWN';
export type CashbookPurpose = 'ROOM_BOOKING' | 'PRODUCT_USAGE' | 'STAY_CHARGE';
export const CASHBOOK_METHOD_LABELS: Record<CashbookMethod, string> = {
  CASH: 'Tiền mặt', BANK_TRANSFER: 'Chuyển khoản', CARD: 'Thẻ / POS',
  VNPAY: 'VNPay qua cổng', UNKNOWN: 'Chưa rõ hình thức hoàn',
};
export const CASHBOOK_PURPOSE_LABELS: Record<CashbookPurpose, string> = {
  ROOM_BOOKING: 'Tiền phòng / tạm ứng',
  PRODUCT_USAGE: 'Sản phẩm / dịch vụ', STAY_CHARGE: 'Phụ thu',
};
export interface CashbookQuery {
  hotelId: string; from: string; to: string;
  flow: 'ALL' | 'RECEIPT' | 'REFUND';
  method: CashbookMethod | 'ALL'; purpose: CashbookPurpose | 'ALL';
  operatorId?: string; search?: string;
}
interface CashbookTotals {
  received: string; refunded: string; net: string; count: number;
}
export interface CashbookReport {
  generatedAt: string;
  hotel: { id: string; name: string };
  range: { from: string; to: string; timeZone: string };
  filters: Pick<CashbookQuery, 'flow' | 'method' | 'purpose'> & {
    operatorId: string | null; search: string;
  };
  summary: CashbookTotals & {
    receiptCount: number; refundCount: number; unknownRefundCount: number;
  };
  byMethod: (CashbookTotals & { method: CashbookMethod })[];
  byPurpose: (CashbookTotals & { purpose: CashbookPurpose })[];
  operators: { id: string; name: string }[];
  rows: {
    id: string; flow: 'RECEIPT' | 'REFUND'; at: string;
    bookingId: string; bookingCode: string; guestName: string;
    purpose: CashbookPurpose; method: CashbookMethod;
    amount: string; reference: string; note: string;
    operatorId: string | null; operatorName: string;
  }[];
}

export async function getCashbook(
  query: CashbookQuery, signal?: AbortSignal,
): Promise<CashbookReport> {
  assertStaffAccess();
  const { data } = await http.get<CashbookReport>(
    '/management/front-desk/cashbook', { params: query, signal },
  );
  return data;
}

export function exportCashbookCsv(report: CashbookReport): void {
  const cell = (value: string) => {
    // Giữ nội dung khách / ghi chú dưới dạng văn bản khi mở bằng Excel.
    const safe = /^[\s]*[=+@-]/.test(value) && !/^-?\d+(\.\d{1,2})?$/.test(value)
      ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const lines: string[][] = [
    ['SỔ THU / HOÀN TIỀN', report.hotel.name],
    ['Từ ngày', report.range.from, 'Đến ngày', report.range.to],
    ['Tạo lúc', displayStayTime(report.generatedAt)],
    ['Loại', report.filters.flow === 'ALL' ? 'Thu và hoàn' :
      report.filters.flow === 'RECEIPT' ? 'Tiền thu' : 'Tiền hoàn'],
    ['Hình thức', report.filters.method === 'ALL' ? 'Tất cả' :
      CASHBOOK_METHOD_LABELS[report.filters.method]],
    ['Nội dung', report.filters.purpose === 'ALL' ? 'Tất cả' :
      CASHBOOK_PURPOSE_LABELS[report.filters.purpose]],
    ['Người thực hiện', !report.filters.operatorId ? 'Tất cả' :
      report.operators.find((row) => row.id === report.filters.operatorId)?.name ??
      report.filters.operatorId],
    ['Từ khóa', report.filters.search],
    [],
    ['Thời gian', 'Loại', 'Mã booking', 'Khách', 'Nội dung', 'Hình thức',
      'Tiền thu', 'Tiền hoàn', 'Người thực hiện', 'Mã tham chiếu', 'Ghi chú'],
    ...report.rows.map((row) => [
      displayStayTime(row.at), row.flow === 'RECEIPT' ? 'Thu' : 'Hoàn',
      row.bookingCode, row.guestName, CASHBOOK_PURPOSE_LABELS[row.purpose],
      CASHBOOK_METHOD_LABELS[row.method],
      row.flow === 'RECEIPT' ? row.amount : '0',
      row.flow === 'REFUND' ? row.amount : '0', row.operatorName,
      row.reference, row.note,
    ]),
    [], ['Tổng thu', report.summary.received],
    ['Tổng hoàn', report.summary.refunded], ['Thu ròng', report.summary.net],
  ];
  const csv = '\uFEFFsep=;\r\n' + lines.map((row) => row.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `so-thu-hoan-${report.range.from}-${report.range.to}.csv`;
  document.body.append(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export const STAY_UNIT_LABELS: Record<StayUnit, string> = {
  HOUR: 'Giờ', NIGHT: 'Đêm', DAY: 'Ngày (24 giờ)', MONTH: 'Tháng (30 ngày)',
};
export const RECEIPT_METHOD_LABELS: Record<ReceiptMethod, string> = {
  CASH: 'Tiền mặt', BANK_TRANSFER: 'Đã nhận chuyển khoản', CARD: 'Đã thu qua máy POS',
};

export interface StayGuest {
  fullName: string;
  phone?: string;
  dateOfBirth?: string;
  gender?: 'MALE' | 'FEMALE' | 'OTHER' | 'UNSPECIFIED';
  nationality?: string;
  documentType?: 'CCCD' | 'PASSPORT' | 'OTHER';
  documentNumber?: string;
  address?: string;
}

export interface RoomTransfer {
  id: string;
  bookingId: string;
  detailId: string;
  requestId: string;
  fromRoomId: string;
  fromNumber: string;
  fromType: string;
  toRoomId: string;
  toNumber: string;
  toType: string;
  transferredAt: string;
  reason: string;
  actorName: string;
  unitPrice: string;
  pricePolicy: 'KEEP_AGREED_PRICE' | 'CHARGE_DIFFERENCE';
  upgradeAmount: string;
  remainingUnits: number | null;
}

export interface RoomSegment {
  id: string;
  detailId: string;
  roomId: string;
  number: string;
  type: string;
  from: string;
  to: string;
  current: boolean;
}

export interface FrontDeskStay {
  id: string;
  code: string;
  hotelId: string;
  origin: 'ONLINE' | 'FRONT_DESK';
  status: string;
  updatedAt: string;
  cancelledAt: string | null;
  cancellationReason: string | null;
  refundBlockedReason?: string | null;
  actionHistory?: {
    id: string; action: string; at: string; actorName: string; reason: string;
    mode: string | null; amount: string | null; method: string | null;
    reference: string | null; previousArrival: string | null;
    previousDeparture: string | null; arrivalAt: string | null;
    departureAt: string | null;
  }[];
  arrivalAt: string;
  departureAt: string;
  pricingUnit: StayUnit;
  billedUnits: number;
  adults: number;
  children: number;
  guest: { name: string; email: string; phone: string };
  guests: StayGuest[];
  notes: string | null;
  sourceChannel: string;
  createdBy: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  billingName: string | null;
  billingTaxCode: string | null;
  billingAddress: string | null;
  rooms: {
    id: string; detailId: string; number: string; name: string | null; type: string;
    floor: number | null; adults: number; children: number;
    guestName: string; guestEmail: string; guestPhone: string;
    isPrimaryContact: boolean;
    unitPrice: string; amount: string; effectiveUnitPrice: string;
  }[];
  charges: StayCharge[];
  roomHistory: RoomSegment[];
  transfers: RoomTransfer[];
  products: {
    id: string; name: string; quantity: number; unit: string;
    unitPrice: string; amount: string;
  }[];
  payments: {
    id: string; groupId: string | null; purpose: string;
    method: string; status: string; amount: string; paidAt: string | null;
    receivedBy: string | null; memo: string | null;
    refunded: string;
    refunds: {
      id: string; amount: string; reason: string | null;
      completedAt: string | null
    }[];
  }[];
  totals: {
    subtotal: string; discount: string; tax: string; roomTotal: string;
    productTotal: string; total: string; paid: string; due: string;
    roomDue: string; productDue: string; roomPaid: string; productPaid: string;
    chargeTotal: string; chargePaid: string; chargeDue: string;
    credit: string; refunded: string;
  };
}

export interface FrontDeskRoom {
  id: string;
  number: string;
  name: string | null;
  floor: number | null;
  zone: string | null;
  status: RoomStatus;
  isActive: boolean;
  imageUrl: string | null;
  available: boolean;
  blockingTasks?: { id: string; kind: 'CLEANING' | 'MAINTENANCE' }[];
  roomType: {
    id: string; name: string; isActive: boolean;
    maxAdults: number; maxChildren: number; bedType: string; bedCount: number;
    basePrice: string; hourlyPrice: string | null;
    dailyPrice: string | null; monthlyPrice: string | null;
  };
  stays: FrontDeskStay[];
  occupancy: {
    id: string; bookingId: string; code: string; guestName: string;
    status: string; from: string; to: string; current: boolean;
  }[];
}

export type DeskDateMode = 'ALL' | 'ARRIVAL' | 'DEPARTURE' | 'STAY' | 'CREATED';

export interface DeskBookingQuery {
  hotelId: string;
  page: number;
  limit: number;
  search?: string;
  status?: string;
  origin: 'FRONT_DESK' | 'ONLINE' | 'ALL';
  dateMode: DeskDateMode;
  from?: string;
  to?: string;
}

export interface DeskBookingRow {
  id: string;
  code: string;
  origin: 'FRONT_DESK' | 'ONLINE';
  status: string;
  arrivalAt: string;
  departureAt: string;
  pricingUnit: StayUnit;
  billedUnits: number;
  sourceChannel: string;
  createdAt: string;
  updatedAt: string;
  guest: { name: string; phone: string; email: string };
  rooms: { id: string; number: string; type: string }[];
  hasPendingPayment: boolean;
  totals: {
    roomTotal: string; total: string; paid: string;
    due: string; credit: string; refunded: string;
  };
}

export interface DeskBookingList {
  generatedAt: string;
  data: DeskBookingRow[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export async function getDeskBookingList(
  query: DeskBookingQuery, signal?: AbortSignal,
): Promise<DeskBookingList> {
  assertStaffAccess();
  const { data } = await http.get<DeskBookingList>(
    '/management/front-desk/bookings', { params: query, signal },
  );
  return data;
}

export interface TransferOptions {
  sourceRoomId: string;
  departureAt: string;
  unitPrice: string;
  pricingUnit: StayUnit;
  remainingUnits: number;
  generatedAt: string;
  rooms: {
    id: string; number: string; name: string | null;
    floor: number | null; zone: string | null;
    roomTypeId: string; type: string;
    maxAdults: number; maxChildren: number; sameType: boolean;
    targetUnitPrice: string | null; upgradeAmount: string | null;
  }[];
}

export interface RoomBoard {
  hotel: { id: string; name: string; status: string };
  generatedAt: string;
  from: string;
  to: string;
  rooms: FrontDeskRoom[];
}

export interface RoomSelection {
  roomId: string;
  adults: number;
  children: number;
}

export interface StayQuoteInput {
  hotelId: string;
  arrivalAt: string;
  departureAt: string;
  pricingUnit: StayUnit;
  rooms: RoomSelection[];
  discountAmount?: string;
}

export interface StayQuote {
  billedUnits: number;
  pricingUnit: StayUnit;
  subtotal: string;
  discount: string;
  total: string;
  currency: string;
  lines: { roomId: string; roomNumber: string; unitPrice: string; amount: string }[];
}

export interface DirectBookingInput extends StayQuoteInput {
  requestId: string;
  action: 'RESERVE' | 'CHECK_IN';
  guest: StayGuest;
  guestEmail?: string;
  sourceChannel?: string;
  notes?: string;
  billingName?: string;
  billingTaxCode?: string;
  billingAddress?: string;
  depositAmount?: string;
  depositMethod?: ReceiptMethod;
}

export interface GuestHistory {
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  guestProfiles: StayGuest[];
  billingName: string | null;
  billingTaxCode: string | null;
  billingAddress: string | null;
}

export interface StayEditInput {
  expectedUpdatedAt: string;
  mode: 'CONTACT' | 'RESERVATION';
  guestName: string;
  guestPhone: string;
  guestEmail: string;
  sourceChannel: string;
  notes: string;
  billingName: string;
  billingTaxCode: string;
  billingAddress: string;
  reason: string;
  arrivalAt?: string;
  departureAt?: string;
  discountAmount?: string;
  rooms?: RoomSelection[];
}

export interface StayEditPreview {
  mode: 'CONTACT' | 'RESERVATION';
  updatedAt: string;
  billedUnits: number;
  pricingUnit: StayUnit;
  previousTotal: string;
  total: string;
  subtotal: string;
  discount: string;
  tax: string;
  roomPaid: string;
  roomDue: string;
  lines: StayQuote['lines'];
}

export interface StayCancelInput {
  requestId: string;
  expectedUpdatedAt: string;
  reason: string;
  refundNow: boolean;
  expectedAmount?: string;
  method?: ReceiptMethod;
  reference?: string;
}

export interface StayRefundInput {
  requestId: string;
  expectedUpdatedAt: string;
  expectedAmount: string;
  method: ReceiptMethod;
  reason: string;
  reference?: string;
}

export async function previewFrontDeskEdit(id: string, input: StayEditInput) {
  assertStaffAccess();
  const { data } = await http.post<StayEditPreview>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/edit-preview`, input,
  );
  return data;
}

export async function editFrontDeskBooking(
  id: string, input: StayEditInput & { requestId: string; expectedTotal?: string },
) {
  assertStaffAccess();
  const { data } = await http.patch<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/reservation`, input,
  );
  return data;
}

export async function cancelFrontDeskBooking(id: string, input: StayCancelInput) {
  assertStaffAccess();
  const { data } = await http.post<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/cancel`, input,
  );
  return data;
}

export async function refundFrontDeskDeposit(id: string, input: StayRefundInput) {
  assertStaffAccess();
  const { data } = await http.post<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/refunds`, input,
  );
  return data;
}

export async function getRoomBoard(
  hotelId: string, from: string, to: string, signal?: AbortSignal,
): Promise<RoomBoard> {
  const { data } = await http.get<RoomBoard>('/management/front-desk/rooms', {
    params: { hotelId, from, to }, signal,
  });
  return data;
}

export async function quoteStay(input: StayQuoteInput, signal?: AbortSignal) {
  const { data } = await http.post<StayQuote>('/management/front-desk/quote', input, { signal });
  return data;
}

export async function createDirectBooking(input: DirectBookingInput) {
  assertStaffAccess();
  const { data } = await http.post<{ message: string; booking: FrontDeskStay }>(
    '/management/front-desk/bookings', input,
  );
  return data;
}

export async function getFrontDeskStay(id: string, signal?: AbortSignal) {
  const { data } = await http.get<FrontDeskStay>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}`, { signal },
  );
  return data;
}

export async function collectFrontDeskReceipt(id: string, input: {
  requestId: string;
  kind: 'DEPOSIT' | 'BALANCE' | 'CHARGES';
  amount: string;
  method: ReceiptMethod;
  memo?: string;
}) {
  assertStaffAccess();
  const { data } = await http.post<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/receipts`, input,
  );
  return data;
}

export async function changeFrontDeskStay(id: string, action: 'check-in' | 'check-out') {
  assertStaffAccess();
  const { data } = await http.patch<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/${action}`,
  );
  return data;
}

export async function searchStayGuests(hotelId: string, search: string, signal?: AbortSignal) {
  const { data } = await http.get<{ data: GuestHistory[] }>(
    '/management/front-desk/guests', { params: { hotelId, search }, signal },
  );
  return data.data;
}

// Toàn bộ giờ đặt tại quầy dùng múi giờ Việt Nam, độc lập giờ máy người dùng.
export function vietnamInput(date: Date): string {
  return new Date(date.getTime() + 7 * 3600000).toISOString().slice(0, 16);
}
export function inputToIso(value: string): string {
  const date = new Date(`${value}:00+07:00`);
  if (!Number.isFinite(date.getTime())) throw new Error('Ngày giờ không hợp lệ.');
  return date.toISOString();
}
export function displayStayTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
    day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(date);
}

export async function extendFrontDeskStay(id: string, departureAt: string) {
  assertStaffAccess();
  const { data } = await http.patch<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/extend`, { departureAt },
  );
  return data;
}

export async function getTransferOptions(
  id: string, sourceRoomId: string, signal?: AbortSignal,
): Promise<TransferOptions> {
  const { data } = await http.get<TransferOptions>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/transfer-options`,
    { params: { sourceRoomId }, signal },
  );
  return data;
}

export async function transferStayRoom(id: string, input: {
  requestId: string;
  sourceRoomId: string;
  targetRoomId: string;
  reason: string;
  pricePolicy?: 'KEEP_AGREED_PRICE' | 'CHARGE_DIFFERENCE';
  expectedTargetPrice?: string;
  expectedUnits?: number;
}) {
  assertStaffAccess();
  const { data } = await http.post<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/room-transfers`, input,
  );
  return data;
}

export type ConfiguredChargeKind = 'EARLY_CHECK_IN' | 'LATE_CHECK_OUT'
  | 'EXTRA_ADULT' | 'EXTRA_CHILD' | 'EXTRA_BED';
export type ChargeKind = ConfiguredChargeKind | 'OTHER' | 'ROOM_UPGRADE';
export const CHARGE_LABELS: Record<ChargeKind, string> = {
  EARLY_CHECK_IN: 'Nhận phòng sớm', LATE_CHECK_OUT: 'Trả phòng muộn',
  EXTRA_ADULT: 'Người lớn bổ sung', EXTRA_CHILD: 'Trẻ em bổ sung',
  EXTRA_BED: 'Giường phụ', OTHER: 'Phụ thu khác', ROOM_UPGRADE: 'Chênh lệch nâng hạng',
};
export const CHARGE_UNITS: Record<ConfiguredChargeKind, string> = {
  EARLY_CHECK_IN: 'giờ/phòng', LATE_CHECK_OUT: 'giờ/phòng',
  EXTRA_ADULT: 'người/đêm', EXTRA_CHILD: 'trẻ/đêm', EXTRA_BED: 'giường/đêm',
};
export interface StayCharge {
  id: string; kind: ChargeKind; name: string; roomNumber: string | null;
  unit: string; quantity: number; unitPrice: string; amount: string;
  reason: string; createdAt: string; createdBy: string;
  paymentId: string | null; voidedAt: string | null; voidReason: string | null;
}
export interface HotelChargePolicy {
  revision: number; graceMinutes: number;
  rates: Record<ConfiguredChargeKind, string | null>;
}
export interface ChargeOptions {
  policy: HotelChargePolicy; generatedAt: string;
  suggestions: { EARLY_CHECK_IN: number; LATE_CHECK_OUT: number };
  configuredArrivalAt: string; configuredDepartureAt: string;
}
export async function getHotelChargePolicy(hotelId: string, signal?: AbortSignal) {
  const { data } = await http.get<HotelChargePolicy>(
    `/management/front-desk/hotels/${encodeURIComponent(hotelId)}/charge-policy`, { signal },
  );
  return data;
}
export async function saveHotelChargePolicy(hotelId: string, policy: HotelChargePolicy) {
  assertStaffAccess();
  const { data } = await http.patch<{ message: string; policy: HotelChargePolicy }>(
    `/management/front-desk/hotels/${encodeURIComponent(hotelId)}/charge-policy`, policy,
  );
  return data;
}
export async function getChargeOptions(id: string, signal?: AbortSignal) {
  const { data } = await http.get<ChargeOptions>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/charge-options`, { signal },
  );
  return data;
}
export async function addStayCharge(id: string, input: {
  requestId: string; kind: Exclude<ChargeKind, 'ROOM_UPGRADE'>; quantity: number;
  roomId?: string; unitPrice: string; name?: string; unit?: string; reason: string;
}) {
  assertStaffAccess();
  const { data } = await http.post<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/charges`, input,
  );
  return data;
}
export async function voidStayCharge(id: string, chargeId: string, reason: string) {
  assertStaffAccess();
  const { data } = await http.patch<{ message: string; booking: FrontDeskStay }>(
    `/management/front-desk/bookings/${encodeURIComponent(id)}/charges/${encodeURIComponent(chargeId)}/void`,
    { reason },
  );
  return data;
}