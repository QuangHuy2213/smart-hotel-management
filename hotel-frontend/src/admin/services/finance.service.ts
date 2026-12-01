import http from '../../api/http';

export interface FinanceFilters {
  from: string;
  to: string;
  hotelId?: string;
  method?: string;
  page: number;
  limit: number;
}
export interface FinanceReport {
  criteria: {
    from: string;
    to: string;
    timeZone: string;
    currency: 'VND';
    hotelId: string | null;
    method: string | null;
  };
  summary: {
    grossAmount: string;
    refundedAmount: string;
    netCollectedAmount: string;
    commissionAmount: string;
    partnerNetAmount: string;
    commissionedGrossAmount: string;
    untrackedGrossAmount: string;
    successfulPaymentCount: number;
    commissionedPaymentCount: number;
    untrackedPaymentCount: number;
  };
  data: {
    id: string;
    amount: string;
    currency: string;
    method: string;
    purpose: 'ROOM_BOOKING' | 'PRODUCT_USAGE' | 'STAY_CHARGE';
    status: string;
    recordedAt: string;
    recordedAtSource: 'PAID_AT' | 'CREATED_AT';
    refundedAmount: string;
    booking: {
      id: string;
      code: string;
      hotel: { id: string; name: string };
    };
    commission: {
      id: string;
      rate: string;
      status: string;
      grossAmount: string;
      commissionAmount: string;
      partnerNetAmount: string;
    } | null;
  }[];
  meta: { page: number; limit: number; total: number; totalPages: number };
}

export async function getFinanceReport(
  filters: FinanceFilters,
  signal?: AbortSignal,
): Promise<FinanceReport> {
  const result = await http.get<FinanceReport>('/management/finance', {
    params: { ...filters, currency: 'VND' },
    signal,
  });
  if (!result.data?.summary || !result.data.meta || !Array.isArray(result.data.data)) {
    throw new Error('Báo cáo doanh thu không đúng định dạng.');
  }
  return result.data;
}

/** Format decimal strings without converting money to floating-point numbers. */
export function formatFinanceMoney(value: string): string {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) return '—';
  const whole = new Intl.NumberFormat('vi-VN').format(BigInt(match[2]));
  const fraction = (match[3] ?? '').padEnd(2, '0');
  return `${match[1]}${whole}${fraction === '00' ? '' : `,${fraction}`} ₫`;
}

export function vietnamMonthToDate() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  const to = `${part('year')}-${part('month')}-${part('day')}`;
  return { from: `${to.slice(0, 7)}-01`, to };
}
export interface BusinessFigures {
  grossAmount: string;
  refundedAmount: string;
  netAmount: string;
  roomAmount: string;
  productAmount: string;
  chargeAmount: string;
  cashAmount: string;
  nonCashAmount: string;
  paymentCount: number;
  capacityRoomDays: number;
  bookedRoomDays: number;
  bookingOccupancy: string | null;
  createdBookings: number;
  onlineBookings: number;
  frontDeskBookings: number;
  cancellations: number;
  receiptDateFallbackCount: number;
  refundDateFallbackCount: number;
}
export interface BusinessReport {
  criteria: {
    from: string;
    to: string;
    hotelId: string | null;
    timeZone: string;
    currency: 'VND';
    generatedAt: string;
  };
  summary: BusinessFigures & { hotelCount: number };
  daily: (BusinessFigures & { date: string })[];
  hotels: (BusinessFigures & { id: string; name: string })[];
  topProducts: {
    hotelId: string;
    hotelName: string;
    productId: string;
    name: string;
    unit: string;
    quantity: number;
    bookings: number;
    recordedAmount: string;
  }[];
}
export async function getBusinessReport(
  filters: { from: string; to: string; hotelId?: string },
  signal?: AbortSignal,
): Promise<BusinessReport> {
  const response = await http.get<BusinessReport>('/management/finance/business', {
    params: filters,
    signal,
  });
  if (
    !response.data?.summary ||
    !Array.isArray(response.data.daily) ||
    !Array.isArray(response.data.hotels) ||
    !Array.isArray(response.data.topProducts)
  )
    throw new Error('Dữ liệu báo cáo kinh doanh không hợp lệ.');
  return response.data;
}
const moneyKeys = [
  'grossAmount',
  'refundedAmount',
  'netAmount',
  'roomAmount',
  'productAmount',
  'chargeAmount',
  'cashAmount',
  'nonCashAmount',
] as const;
const countKeys = [
  'paymentCount',
  'capacityRoomDays',
  'bookedRoomDays',
  'createdBookings',
  'onlineBookings',
  'frontDeskBookings',
  'cancellations',
  'receiptDateFallbackCount',
  'refundDateFallbackCount',
] as const;
function cents(value: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(value);
  if (!match) throw new Error('Số tiền báo cáo không hợp lệ.');
  const absolute = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -absolute : absolute;
}
function decimal(value: bigint): string {
  const absolute = value < 0n ? -value : value;
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}
export function groupBusinessMonths(
  rows: BusinessReport['daily'],
): BusinessReport['daily'] {
  const months = new Map<string, BusinessReport['daily'][number]>();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    const previous = months.get(month);
    if (!previous) {
      months.set(month, { ...row, date: month });
      continue;
    }
    for (const key of moneyKeys)
      previous[key] = decimal(cents(previous[key]) + cents(row[key]));
    for (const key of countKeys) previous[key] += row[key];
    previous.bookingOccupancy = previous.capacityRoomDays
      ? ((previous.bookedRoomDays * 100) / previous.capacityRoomDays).toFixed(2)
      : null;
  }
  return [...months.values()];
}
export function exportBusinessCsv(report: BusinessReport, monthly = false) {
  const rows: (string | number)[][] = [
    ['VOYNESTA - BÁO CÁO KINH DOANH'],
    ['Từ ngày', report.criteria.from, 'Đến ngày', report.criteria.to],
    ['Múi giờ', report.criteria.timeZone, 'Tiền tệ', 'VND'],
    ['Thời điểm lập', report.criteria.generatedAt],
    [],
    ['TỔNG HỢP'],
    ['Đã thu', report.summary.grossAmount],
    ['Đã hoàn trong kỳ', report.summary.refundedAmount],
    ['Thu trừ hoàn', report.summary.netAmount],
    ['Tiền phòng đã thu', report.summary.roomAmount],
    ['Tiền sản phẩm đã thu', report.summary.productAmount],
    ['Phụ thu đã thu', report.summary.chargeAmount],
    ['Công suất đặt theo lịch (%)', report.summary.bookingOccupancy ?? ''],
    [],
    [monthly ? 'THEO THÁNG' : 'THEO NGÀY'],
    [
      'Kỳ',
      'Đã thu',
      'Đã hoàn',
      'Thu trừ hoàn',
      'Tiền phòng',
      'Sản phẩm',
      'Phụ thu',
      'Tiền mặt',
      'Không tiền mặt',
      'Lượt đặt/giữ mới',
      'Online',
      'Lễ tân',
      'Hủy trong kỳ',
      'Ngày-phòng theo danh mục',
      'Ngày-phòng đã đặt',
      'Công suất lịch (%)',
    ],
  ];
  for (const row of monthly ? groupBusinessMonths(report.daily) : report.daily)
    rows.push([
      row.date,
      row.grossAmount,
      row.refundedAmount,
      row.netAmount,
      row.roomAmount,
      row.productAmount,
      row.chargeAmount,
      row.cashAmount,
      row.nonCashAmount,
      row.createdBookings,
      row.onlineBookings,
      row.frontDeskBookings,
      row.cancellations,
      row.capacityRoomDays,
      row.bookedRoomDays,
      row.bookingOccupancy ?? '',
    ]);
  rows.push(
    [],
    ['THEO KHÁCH SẠN'],
    [
      'Khách sạn',
      'Đã thu',
      'Đã hoàn',
      'Thu trừ hoàn',
      'Lượt đặt/giữ mới',
      'Ngày-phòng đã đặt',
      'Ngày-phòng danh mục',
      'Công suất lịch (%)',
    ],
  );
  for (const row of report.hotels)
    rows.push([
      row.name,
      row.grossAmount,
      row.refundedAmount,
      row.netAmount,
      row.createdBookings,
      row.bookedRoomDays,
      row.capacityRoomDays,
      row.bookingOccupancy ?? '',
    ]);
  rows.push(
    [],
    ['TOP 10 SẢN PHẨM SỬ DỤNG - GIÁ TRỊ GHI NHẬN, KHÔNG PHẢI TIỀN THỰC THU'],
    ['Sản phẩm', 'Khách sạn', 'Đơn vị', 'Số lượng', 'Số booking', 'Giá trị ghi nhận'],
  );
  for (const row of report.topProducts)
    rows.push([
      row.name,
      row.hotelName,
      row.unit,
      row.quantity,
      row.bookings,
      row.recordedAmount,
    ]);
  rows.push(
    [],
    ['GHI CHÚ'],
    ['Thu/hoàn theo ngày phát sinh; không phải lợi nhuận.'],
    [
      'Công suất theo lịch booking CONFIRMED/CHECKED_IN/CHECKED_OUT và danh mục phòng active hiện tại; chưa trừ bảo trì.',
    ],
    ['Top sản phẩm theo ngày ghi nhận sử dụng, bỏ dòng đã hủy; có thể chưa thu tiền.'],
  );
  const escape = (value: string | number) => {
    let text = String(value);
    if (!/^-?\d+(\.\d+)?$/.test(text) && /^[\s]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const file = new Blob(
    ['\uFEFF' + rows.map((row) => row.map(escape).join(',')).join('\r\n')],
    { type: 'text/csv;charset=utf-8;' },
  );
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `VOYNESTA-${report.criteria.from}-${report.criteria.to}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}