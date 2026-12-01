import http from '../../api/http';

export type PartnerStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'INACTIVE';

export const PARTNER_LABELS: Record<
  PartnerStatus,
  string
> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Bị từ chối',
  SUSPENDED: 'Tạm ngưng',
  INACTIVE: 'Ngừng hoạt động',
};

export interface AdminPartner {
  id: string;
  code: string;
  name: string;
  legalName: string | null;
  taxCode: string | null;
  email: string;
  phone: string;
  address: string | null;
  representativeName: string | null;
  representativePhone: string | null;
  businessLicenseUrl: string | null;
  status: PartnerStatus;
  commissionRate: string;
  approvedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;

  _count?: {
    hotels: number;
    members: number;
  };
}

export interface PartnerDetail
  extends AdminPartner {
  approvedBy: {
    id: string;
    fullName: string;
  } | null;

  members: {
    id: string;
    isActive: boolean;

    user: {
      id: string;
      fullName: string;
      email: string;
      role: string;
      status: string;
    };
  }[];

  hotels: {
    id: string;
    name: string;
    slug: string;
    status: string;
  }[];
}

export type PartnerDecision =
  | 'approve'
  | 'reject'
  | 'suspend'
  | 'reactivate'
  | 'commission-rate';

interface PartnerQuery {
  page: number;
  search?: string;
  status?: PartnerStatus;
}

interface PartnerListResponse {
  data: AdminPartner[];

  meta: {
    total: number;
    totalPages: number;
  };
}

const root = '/partners/admin';

export async function getPartners(
  params: PartnerQuery,
  signal?: AbortSignal,
): Promise<PartnerListResponse> {
  const response =
    await http.get<PartnerListResponse>(
      root,
      {
        params: {
          ...params,
          limit: 20,
        },
        signal,
      },
    );

  return response.data;
}

export async function getPartner(
  id: string,
  signal?: AbortSignal,
): Promise<PartnerDetail> {
  const response =
    await http.get<PartnerDetail>(
      `${root}/${id}`,
      { signal },
    );

  return response.data;
}

export async function decidePartner(
  id: string,
  action: PartnerDecision,
  body: {
    reason?: string;
    commissionRate?: number;
  },
): Promise<{ message: string }> {
  const response =
    await http.patch<{ message: string }>(
      `${root}/${id}/${action}`,
      body,
    );

  return response.data;
}