import http from '../../api/http';
import { assertStaffAccess } from './management-access';

export type HotelStatus =
  | 'DRAFT'
  | 'ACTIVE'
  | 'INACTIVE';

export interface AdminHotel {
  id: string;
  name: string;
  slug: string;
  status: string;
  starRating: number;
  description: string;
  addressLine: string;
  provinceName: string;
  districtName: string;
  thumbnailUrl: string | null;
  averageRating: number | null;
  reviewCount: number;
  latitude?: number | null;
  longitude?: number | null;
}

export interface HotelEditValues {
  name: string;
  description: string;
  starRating: number;
  addressLine: string;
  latitude?: number;
  longitude?: number;
}

export interface AdminHotelListResponse {
  data: AdminHotel[];

  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AdminHotelQuery {
  page: number;
  limit: number;
  search?: string;
  status?: HotelStatus;
}

type RecordLike = Record<string, unknown>;

/* ============ HELPER FUNCTIONS ============ */

function asRecord(value: unknown): RecordLike | null {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    return null;
  }

  return value as RecordLike;
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }

  if (
    typeof value === 'number' &&
    Number.isFinite(value)
  ) {
    return String(value);
  }

  return null;
}

function asValidNumber(value: unknown): number | null {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return null;
  }

  const result = Number(value);

  return Number.isFinite(result) ? result : null;
}

function readLocationName(value: unknown): string {
  return asString(asRecord(value)?.name) ?? '';
}

/* ============ PARSE HOTEL ============ */

function parseHotel(value: unknown): AdminHotel {
  const root = asRecord(value);

  const hotel = asRecord(root?.hotel) ?? root;

  if (!hotel) {
    throw new Error('Thông tin khách sạn không đúng định dạng.');
  }

  const id = asString(hotel.id);

  const name = asString(hotel.name);

  if (!id || !name) {
    throw new Error('Khách sạn thiếu ID hoặc tên.');
  }

  const thumbnail = asRecord(hotel.thumbnail);

  const images = Array.isArray(hotel.images)
    ? hotel.images
    : [];

  const firstImage = asRecord(images[0]);

  return {
    id,
    name,

    slug: asString(hotel.slug) ?? '',

    status: asString(hotel.status) ?? 'UNKNOWN',

    starRating: asValidNumber(hotel.starRating) ?? 0,

    description: asString(hotel.description) ?? '',

    addressLine: asString(hotel.addressLine) ?? '',

    provinceName:
      readLocationName(hotel.province) ||
      asString(hotel.provinceName) ||
      asString(hotel.provinceCode) ||
      '',

    districtName:
      readLocationName(hotel.district) ||
      asString(hotel.districtName) ||
      asString(hotel.districtCode) ||
      '',

    thumbnailUrl:
      asString(thumbnail?.url) ??
      asString(hotel.thumbnailUrl) ??
      asString(firstImage?.url),

    averageRating: asValidNumber(hotel.averageRating),

    reviewCount: asValidNumber(hotel.reviewCount) ?? 0,
    latitude: asValidNumber(hotel.latitude),
    longitude: asValidNumber(hotel.longitude),
  };
}

/* ============ PARSE HOTEL LIST ============ */

function parseHotelList(
  value: unknown,
  requestedPage: number,
  requestedLimit: number,
): AdminHotelListResponse {
  const root = asRecord(value);

  const nested = asRecord(root?.data);

  const candidates: unknown[] = [
    root?.data,
    root?.hotels,
    root?.items,
    nested?.data,
    nested?.hotels,
    nested?.items,
  ];

  const items = candidates.find(Array.isArray);

  if (!Array.isArray(items)) {
    throw new Error(
      'API quản trị trả về danh sách khách sạn không đúng định dạng.',
    );
  }

  const meta =
    asRecord(root?.meta) ??
    asRecord(root?.pagination) ??
    asRecord(nested?.meta) ??
    asRecord(nested?.pagination);

  if (!meta) {
    throw new Error('API chưa trả về dữ liệu phân trang khách sạn.');
  }

  const page = asValidNumber(meta.page) ?? requestedPage;

  const limit = asValidNumber(meta.limit) ?? requestedLimit;

  const total = asValidNumber(meta.total);

  const totalPages =
    asValidNumber(meta.totalPages) ??
    (total !== null && limit > 0
      ? Math.ceil(total / limit)
      : null);

  if (
    !Number.isInteger(page) ||
    page < 1 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    total === null ||
    !Number.isInteger(total) ||
    total < 0 ||
    totalPages === null ||
    !Number.isInteger(totalPages) ||
    totalPages < 0
  ) {
    throw new Error('Dữ liệu phân trang khách sạn không hợp lệ.');
  }

  return {
    data: items.map(parseHotel),

    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

/* ============ API FUNCTIONS ============ */

export async function getAdminHotels(
  query: AdminHotelQuery,
  signal?: AbortSignal,
): Promise<AdminHotelListResponse> {
  const response = await http.get<unknown>(
    '/hotels/management/all',
    { params: query, signal },
  );

  return parseHotelList(
    response.data,
    query.page,
    query.limit,
  );
}

export async function updateAdminHotel(
  id: string,
  changes: Partial<HotelEditValues>,
): Promise<void> {
  assertStaffAccess();

  await http.patch(
    `/hotels/${encodeURIComponent(id)}`,
    changes,
  );
}

export async function deactivateAdminHotel(
  id: string,
): Promise<void> {
  assertStaffAccess();

  await http.delete(
    `/hotels/${encodeURIComponent(id)}`,
  );
}

export async function activateAdminHotel(
  id: string,
): Promise<void> {
  assertStaffAccess();

  await http.patch(
    `/hotels/${encodeURIComponent(id)}`,
    { status: 'ACTIVE' satisfies HotelStatus },
  );
}

/* ============ STATUS LABELS ============ */

export const HOTEL_STATUS_LABELS: Record<
  HotelStatus,
  string
> = {
  DRAFT: 'Bản nháp',
  ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động',
};

export function getHotelStatusLabel(status: string): string {
  if (
    Object.prototype.hasOwnProperty.call(
      HOTEL_STATUS_LABELS,
      status,
    )
  ) {
    return HOTEL_STATUS_LABELS[status as HotelStatus];
  }

  return status;
}

export interface ApprovedPartner {
  id: string;
  name: string;
}

export interface CreateHotelInput extends HotelEditValues {
  partnerId: string;
  provinceCode: string;
  districtCode: string;
  checkInTime: string;
  checkOutTime: string;
  status: 'DRAFT';
}

export async function getMyApprovedPartners(
  signal?: AbortSignal,
): Promise<ApprovedPartner[]> {
  const response = await http.get<unknown>(
    '/partners/me',
    { signal },
  );
  const root = asRecord(response.data);
  if (!Array.isArray(root?.data)) {
    throw new Error('Danh sách đối tác không hợp lệ.');
  }
  return root.data.flatMap((item) => {
    const record = asRecord(item);
    if (record?.status !== 'APPROVED') {
      return [];
    }
    const id = asString(record.id);
    const name = asString(record.name);
    if (!id || !name) {
      throw new Error('Thông tin đối tác không hợp lệ.');
    }
    return [{ id, name }];
  });
}

export async function createAdminHotel(
  values: CreateHotelInput,
): Promise<void> {
  assertStaffAccess();

  await http.post('/hotels', values);
}

/* ============ HOTEL MODULES ============ */

export type HotelModuleCode =
  | 'PRODUCTS'
  | 'VEHICLE_RENTAL'
  | 'RESTAURANT'
  | 'SPA'
  | 'LAUNDRY'
  | 'AIRPORT_TRANSFER'
  | 'TOUR_ACTIVITY'
  | 'EVENT_SERVICE'
  | 'ROOM_SERVICE';

export const HOTEL_MODULE_LABELS: Record<
  HotelModuleCode,
  string
> = {
  PRODUCTS: 'Sản phẩm / minibar',
  VEHICLE_RENTAL: 'Cho thuê xe',
  RESTAURANT: 'Nhà hàng',
  SPA: 'Spa',
  LAUNDRY: 'Giặt ủi',
  AIRPORT_TRANSFER: 'Đưa đón sân bay',
  TOUR_ACTIVITY: 'Tour và hoạt động',
  EVENT_SERVICE: 'Tổ chức sự kiện',
  ROOM_SERVICE: 'Dịch vụ tại phòng',
};

export interface HotelModuleList {
  hotel: {
    id: string;
    name: string;
  };

  data: {
    code: HotelModuleCode;
    isEnabled: boolean;
    activatedAt: string | null;
    updatedAt: string | null;
  }[];
}

function hotelModulesUrl(hotelId: string): string {
  const id = encodeURIComponent(hotelId);
  return `/hotels/management/${id}/modules`;
}

export async function getHotelModules(
  hotelId: string,
  signal?: AbortSignal,
): Promise<HotelModuleList> {
  const response = await http.get<HotelModuleList>(
    hotelModulesUrl(hotelId),
    { signal },
  );

  return response.data;
}

export async function toggleHotelModule(
  hotelId: string,
  code: HotelModuleCode,
  isEnabled: boolean,
): Promise<HotelModuleList & { message: string }> {
  assertStaffAccess();

  const response = await http.patch<
    HotelModuleList & { message: string }
  >(
    `${hotelModulesUrl(hotelId)}/${encodeURIComponent(code)}`,
    { isEnabled },
  );

  return response.data;
}

export interface HotelProduct {
  id: string;
  hotelId: string;
  name: string;
  unit: string;
  price: string;
  stock: number;
  isActive: boolean;
  category?: string | null;
  barcode?: string | null;
  costPrice?: string;
  minimumStock?: number;
  description?: string | null;
  imageUrl?: string | null;
}

export interface HotelProductValues {
  name: string;
  unit: string;
  price: number;
  stock: number;
  isActive: boolean;
  category?: string;
  barcode?: string;
  costPrice?: number;
  minimumStock?: number;
  description?: string;
  imageUrl?: string;
}

export interface HotelProductList {
  hotel: { id: string; name: string };
  isEnabled: boolean;
  data: HotelProduct[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

function hotelProductsUrl(hotelId: string): string {
  return `/hotels/management/${encodeURIComponent(hotelId)}/products`;
}

export async function getHotelProducts(
  hotelId: string,
  page = 1,
  signal?: AbortSignal,
  search?: string,
): Promise<HotelProductList> {
  const response = await http.get<HotelProductList>(
    hotelProductsUrl(hotelId),
    { params: { page, limit: 20, search: search || undefined }, signal },
  );
  return response.data;
}

export interface HotelDemoProducts {
  hotel: { id: string; name: string };
  items: (Omit<HotelProductValues, 'isActive'> & { exists: boolean })[];
  created: number;
  skipped: number;
}
export async function previewHotelDemoProducts(hotelId: string): Promise<HotelDemoProducts> {
  assertStaffAccess();
  return (await http.get<HotelDemoProducts>(hotelProductsUrl(hotelId) + '/demo-template')).data;
}
export async function addHotelDemoProducts(hotelId: string): Promise<HotelDemoProducts> {
  assertStaffAccess();
  return (await http.post<HotelDemoProducts>(hotelProductsUrl(hotelId) + '/demo-template')).data;
}

export async function saveHotelProduct(
  hotelId: string,
  values: HotelProductValues,
  productId?: string,
): Promise<{ message: string; product: HotelProduct }> {
  assertStaffAccess();
  const base = hotelProductsUrl(hotelId);
  const response = productId
    ? await http.patch<{ message: string; product: HotelProduct }>(
        `${base}/${encodeURIComponent(productId)}`, values,
      )
    : await http.post<{ message: string; product: HotelProduct }>(
        base, values,
      );
  return response.data;
}

export async function deactivateHotelProduct(
  hotelId: string,
  productId: string,
): Promise<void> {
  assertStaffAccess();
  await http.delete(
    `${hotelProductsUrl(hotelId)}/${encodeURIComponent(productId)}`,
  );
}