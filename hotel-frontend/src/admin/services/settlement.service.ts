import http from '../../api/http';

export type SettlementDirection =
  | 'HOTEL_TO_PLATFORM'
  | 'PLATFORM_TO_HOTEL';

export type SettlementStatus =
  | 'PENDING'
  | 'AWAITING_CONFIRMATION'
  | 'PAID'
  | 'DISPUTED';

export interface Settlement {
  id: string;
  hotelId: string;
  direction: SettlementDirection;
  status: SettlementStatus;
  amount: string;
  currency: string;
  periodFrom: string;
  periodTo: string;
  bankName: string | null;
  bankAccount: string | null;
  accountName: string | null;
  transferReference: string | null;
  proofUrl: string | null;
  transferredAt: string | null;
  paidAt: string | null;
  disputeReason: string | null;
  createdAt: string;
  updatedAt: string;

  hotel: {
    id: string;
    name: string;
  };

  _count: {
    commissions: number;
  };
}

export interface SettlementSummary {
  hotelDebt: string;
  platformDebt: string;
  awaiting: string;
  disputed: string;
  paid: string;
}

export interface SettlementDetail
  extends Settlement {
  commissions: {
    id: string;
    rate: string;
    grossAmount: string;
    commissionAmount: string;
    partnerNetAmount: string;
    refundedCommissionAmount?: string;
    refundedPartnerNetAmount?: string;
    status: string;
    booking: {
      code: string;
    };
  }[];

  payments: {
    id: string;
    reference: string;
    amount: string;
    status: string;
    providerTransactionId: string | null;
    createdAt: string;
    expiresAt?: string;
    paidAt: string | null;
  }[];
}

export interface SettlementDraft {
  hotelId: string;
  from: string;
  to: string;
  direction: SettlementDirection;
}

const root = '/management/settlements';

export async function listSettlements(
  params: {
    hotelId?: string;
    direction?: SettlementDirection;
    status?: SettlementStatus;
    page: number;
  },
  signal?: AbortSignal,
) {
  return (
    await http.get<{
      data: Settlement[];
      summary: SettlementSummary;
      meta: {
        total: number;
        totalPages: number;
      };
    }>(root, {
      params: {
        ...params,
        limit: 20,
      },
      signal,
    })
  ).data;
}

export async function availableSettlements(
  params: SettlementDraft,
  signal?: AbortSignal,
) {
  return (
    await http.get<{
      count: number;
      amount: string;
    }>(root + '/available', {
      params,
      signal,
    })
  ).data;
}

export async function createSettlement(
  dto: SettlementDraft,
) {
  return (
    await http.post<Settlement>(root, dto)
  ).data;
}

export async function settlementDetail(
  id: string,
  signal?: AbortSignal,
) {
  return (
    await http.get<SettlementDetail>(
      root + '/' + id,
      { signal },
    )
  ).data;
}

export async function saveSettlementBank(
  id: string,
  dto: {
    bankName: string;
    bankAccount: string;
    accountName: string;
  },
) {
  await http.patch(
    root + '/' + id + '/bank',
    dto,
  );
}

export async function declareSettlementTransfer(
  id: string,
  dto: {
    reference: string;
    proofUrl?: string;
  },
) {
  await http.patch(
    root + '/' + id + '/transfer',
    dto,
  );
}

export async function confirmSettlement(
  id: string,
) {
  await http.post(
    root + '/' + id + '/confirm',
  );
}

export async function disputeSettlement(
  id: string,
  reason: string,
) {
  await http.patch(
    root + '/' + id + '/dispute',
    { reason },
  );
}

export async function paySettlement(
  id: string,
) {
  return (
    await http.post<{
      paymentUrl: string;
    }>(root + '/' + id + '/pay')
  ).data;
}

export async function verifySettlementReturn(
  search: string,
  signal?: AbortSignal,
) {
  const incoming =
    new URLSearchParams(search);

  const params =
    new URLSearchParams();

  incoming.forEach((value, key) => {
    if (key.startsWith('vnp_')) {
      params.append(key, value);
    }
  });

  return (
    await http.get<{
      validSignature: boolean;
      success: boolean;
      reference: string | null;
    }>('/settlements/vnpay/return', {
      params,
      signal,
    })
  ).data;
}

export async function reviewSettlement(
  id: string,
  reason: string,
) {
  await http.patch(
    root + '/' + id + '/review',
    { reason },
  );
}

export async function reconcileSettlementPayment(id: string, paymentId: string) {
  return (await http.post<{ message: string; status: 'PENDING' | 'SUCCESS' | 'FAILED' }>(`${root}/${id}/payments/${paymentId}/reconcile`)).data;
}
