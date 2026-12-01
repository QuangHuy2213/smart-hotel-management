import http from '../api/http';

export interface PartnerApplication {
  name: string;
  email: string;
  phone: string;
  legalName?: string;
  taxCode?: string;
  address?: string;
  representativeName?: string;
  representativePhone?: string;
  businessLicenseUrl?: string;
  logoUrl?: string;
  websiteUrl?: string;
}

export type ApplicationStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'INACTIVE';

export const APPLICATION_LABELS = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Bị từ chối',
  SUSPENDED: 'Tạm ngưng',
  INACTIVE: 'Ngừng hoạt động',
};

export interface MyPartner {
  id: string;
  code: string;
  name: string;
  status: ApplicationStatus;
}

export type ApplicationDetail =
  MyPartner & {
    [K in keyof PartnerApplication]:
      string | null;
  } & {
    commissionRate: string;
    rejectionReason: string | null;
  };

export async function getMyPartners(
  signal?: AbortSignal,
) {
  const response = await http.get<{
    data: MyPartner[];
  }>(
    '/partners/me',
    { signal },
  );

  return response.data.data;
}

export async function getMyPartner(
  id: string,
  signal?: AbortSignal,
) {
  const response =
    await http.get<ApplicationDetail>(
      `/partners/${id}`,
      { signal },
    );

  return response.data;
}

export async function saveApplication(
  body: PartnerApplication,
  id?: string,
) {
  const url = id
    ? `/partners/${id}/application`
    : '/partners/applications';

  const response = id
    ? await http.patch<{
        message: string;
      }>(url, body)
    : await http.post<{
        message: string;
      }>(url, body);

  return response.data;
}