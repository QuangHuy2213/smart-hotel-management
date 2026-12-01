
const API_URL = (
  import.meta.env.VITE_API_URL ??
  'http://localhost:3000/api'
).replace(/\/+$/, '');

const PENDING_PAYMENT_KEY =
  'smart-hotel-vnpay-pending';

export interface PendingVnpayPayment {
  purpose?: 'ROOM_BOOKING' | 'PRODUCT_USAGE';
  paymentId: string;
  bookingId: string;
  bookingCode: string;
  transactionReference: string;
}

export interface VnpayReturnResult {
  validSignature: boolean;
  success: boolean;
  message: string;
  transactionReference: string | null;
  transactionNumber: string | null;
  responseCode: string | null;
  transactionStatus: string | null;
  amount: string | null;
}

export interface VnpayPaymentStatus {
  purpose?: 'ROOM_BOOKING' | 'PRODUCT_USAGE';
  id: string;
  status: string;
  amount: string;
  currency: string;
  paidAt: string | null;

  booking: {
    id: string;
    code: string;
    status: string;
    confirmedAt: string | null;
  };
}

function getErrorMessage(
  value: unknown,
  status: number,
): string {
  if (
    value !== null &&
    typeof value === 'object' &&
    'message' in value
  ) {
    const message = value.message;

    if (typeof message === 'string') {
      return message;
    }

    if (Array.isArray(message)) {
      return message.join(', ');
    }
  }

  return `Yêu cầu thất bại (${status})`;
}

async function parseResponse<T>(
  response: Response,
): Promise<T> {
  const result: unknown = await response
    .json()
    .catch(() => null);

  if (!response.ok) {
    throw new Error(
      getErrorMessage(
        result,
        response.status,
      ),
    );
  }

  return result as T;
}

export function savePendingVnpayPayment(
  payment: PendingVnpayPayment,
): void {
  sessionStorage.setItem(
    PENDING_PAYMENT_KEY,
    JSON.stringify(payment),
  );
}

export function getPendingVnpayPayment():
  PendingVnpayPayment | null {
  const stored =
    sessionStorage.getItem(
      PENDING_PAYMENT_KEY,
    );

  if (!stored) {
    return null;
  }

  try {
    const value: unknown =
      JSON.parse(stored);

    if (
      value === null ||
      typeof value !== 'object'
    ) {
      return null;
    }

    const payment =
      value as Partial<PendingVnpayPayment>;

    if (
      typeof payment.paymentId !== 'string' ||
      typeof payment.bookingId !== 'string' ||
      typeof payment.bookingCode !== 'string' ||
      typeof payment.transactionReference !==
        'string'
    ) {
      return null;
    }

    return payment as PendingVnpayPayment;
  } catch {
    return null;
  }
}

// Gửi nguyên các tham số vnp_* về backend.
// Backend mới là nơi xác minh chữ ký.
export async function verifyVnpayReturn(
  search: string,
  signal?: AbortSignal,
): Promise<VnpayReturnResult> {
  const incoming =
    new URLSearchParams(search);

  const params =
    new URLSearchParams();

  for (const [key, value] of incoming) {
    if (key.startsWith('vnp_')) {
      params.append(key, value);
    }
  }

  if (!params.has('vnp_TxnRef')) {
    throw new Error(
      'Không tìm thấy mã giao dịch VNPay.',
    );
  }

  const response = await fetch(
    `${API_URL}/payments/vnpay/return?${params.toString()}`,
    {
      method: 'GET',
      signal,
      headers: {
        Accept: 'application/json',
      },
    },
  );

  return parseResponse<VnpayReturnResult>(
    response,
  );
}

// Chỉ lấy trạng thái thanh toán của tài khoản đang
// đăng nhập. Không dựa vào thông tin trong URL VNPay.
export async function getVnpayPaymentStatus(
  paymentId: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<VnpayPaymentStatus> {
  const response = await fetch(
    `${API_URL}/payments/${encodeURIComponent(paymentId)}`,
    {
      method: 'GET',
      signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );

  return parseResponse<VnpayPaymentStatus>(
    response,
  );
}

export async function getVnpayPaymentByReference(
  reference: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<VnpayPaymentStatus> {
  const response = await fetch(
    `${API_URL}/payments/vnpay/reference/${encodeURIComponent(reference)}`,
    {
      signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  return parseResponse<VnpayPaymentStatus>(response);
}

export interface VnpayReconciliation {
  message: string;
  payment: {
    id: string;
    bookingId: string;
    status: string;
    purpose: 'ROOM_BOOKING' | 'PRODUCT_USAGE';
  };
}

export async function reconcileVnpayPayment(
  paymentId: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<VnpayReconciliation> {
  const response = await fetch(
    `${API_URL}/payments/${encodeURIComponent(paymentId)}/vnpay/reconcile`,
    {
      method: 'POST',
      signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
    },
  );
  return parseResponse<VnpayReconciliation>(response);
}