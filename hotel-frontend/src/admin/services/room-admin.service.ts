import { assertStaffAccess } from './management-access';
import http from '../../api/http';

export type RoomStatus =
  'AVAILABLE' | 'OCCUPIED' | 'CLEANING' | 'MAINTENANCE' | 'OUT_OF_SERVICE';

export interface RoomProfile {
  displayName?: string;
  zone?: string;
  notes?: string;
  inServiceDate?: string | null;
  imageUrls?: string[];
}

export interface AdminRoom extends RoomProfile {
  id: string;
  hotelId: string;
  roomTypeId: string;
  roomTypeName: string;
  roomNumber: string;
  floor: number | null;
  status: RoomStatus;
  isActive: boolean;
}

export interface RoomTypeAttributes {
  description?: string;
  basePrice?: string | null;
  maxAdults?: number | null;
  maxChildren?: number | null;
  bedType?: string | null;
  bedCount?: number | null;
  areaSqm?: number | null;
  images?: { url: string; altText: string }[];
  amenities?: { id: string; name: string }[];
}

export interface AdminRoomType extends RoomTypeAttributes {
  id: string;
  name: string;
  isActive: boolean;
}

export interface RoomQuery {
  hotelId: string;
  page: number;
  limit: number;
  roomTypeId?: string;
  status?: RoomStatus;
  isActive?: boolean;
}

export interface RoomListResponse {
  data: AdminRoom[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface CreateRoomInput extends RoomProfile {
  hotelId: string;
  roomTypeId: string;
  roomNumber: string;
  floor: number;
  status: 'AVAILABLE';
  isActive: true;
}

export const ROOM_STATUS_LABELS: Record<RoomStatus, string> = {
  AVAILABLE: 'Còn trống',
  OCCUPIED: 'Đang sử dụng',
  CLEANING: 'Đang dọn dẹp',
  MAINTENANCE: 'Bảo trì',
  OUT_OF_SERVICE: 'Ngừng sử dụng',
};

export const EDITABLE_ROOM_STATUSES: RoomStatus[] = [
  'AVAILABLE',
  'CLEANING',
  'MAINTENANCE',
  'OUT_OF_SERVICE',
];

/* ==================== HELPERS ==================== */

type ApiObject = Record<string, unknown>;

function asObject(value: unknown): ApiObject | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  return value as ApiObject;
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  return null;
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const number = Number(value);

  return Number.isFinite(number) ? number : null;
}

function getArray(value: unknown, keys: string[]): unknown[] | null {
  if (Array.isArray(value)) {
    return value;
  }

  const root = asObject(value);

  if (!root) {
    return null;
  }

  for (const key of keys) {
    const candidate = root[key];

    if (Array.isArray(candidate)) {
      return candidate;
    }

    const nested = asObject(candidate);

    if (!nested) {
      continue;
    }

    for (const innerKey of keys) {
      if (Array.isArray(nested[innerKey])) {
        return nested[innerKey] as unknown[];
      }
    }
  }

  return null;
}

/* ==================== ROOM TYPES ==================== */

function parseRoomType(value: unknown): AdminRoomType {
  const record = asObject(value);

  const id = asString(record?.id);
  const name = asString(record?.name);

  if (!id || !name) {
    throw new Error('Dữ liệu hạng phòng không hợp lệ.');
  }

  return {
    id,
    name,
    isActive: record?.isActive !== false,
    ...parseRoomTypeAttributes(record),
  };
}

export async function getAdminRoomTypes(
  hotelId: string,
  signal?: AbortSignal,
): Promise<AdminRoomType[]> {
  const response = await http.get<unknown>(
    `/room-types/management/hotel/${encodeURIComponent(hotelId)}`,
    { signal },
  );

  const items = getArray(response.data, [
    'data',
    'roomTypes',
    'items',
    'results',
  ]);

  if (items === null) {
    throw new Error('API hạng phòng trả về dữ liệu không đúng định dạng.');
  }

  return items.map(parseRoomType);
}

/* ==================== ROOMS ==================== */

function parseRoom(value: unknown): AdminRoom {
  const record = asObject(value);

  if (!record) {
    throw new Error('Dữ liệu phòng không hợp lệ.');
  }

  const id = asString(record.id);
  const roomNumber = asString(record.roomNumber);

  if (!id || !roomNumber) {
    throw new Error('Phòng thiếu ID hoặc số phòng.');
  }

  const roomType = asObject(record.roomType);

  const status = asString(record.status) as RoomStatus | null;

  if (!status || !(status in ROOM_STATUS_LABELS)) {
    throw new Error(`Trạng thái phòng ${roomNumber} không hợp lệ.`);
  }

  return {
    id,

    hotelId: asString(record.hotelId) ?? '',

    roomTypeId: asString(record.roomTypeId) ?? asString(roomType?.id) ?? '',

    roomTypeName: asString(roomType?.name) ?? 'Chưa xác định',

    roomNumber,

    floor: asNumber(record.floor),
    displayName: asString(record.displayName) ?? '',
    zone: asString(record.zone) ?? '',
    notes: asString(record.notes) ?? '',
    inServiceDate: asString(record.inServiceDate)?.slice(0, 10) ?? '',
    imageUrls: Array.isArray(record.imageUrls)
      ? record.imageUrls.filter((url): url is string => typeof url === 'string' && /^https?:\/\//i.test(url)) : [],

    status,

    isActive: record.isActive !== false,
  };
}

function parseRoomList(
  value: unknown,
  requestedPage: number,
  requestedLimit: number,
): RoomListResponse {
  const root = asObject(value);
  const nested = asObject(root?.data);

  const items = getArray(value, ['data', 'rooms', 'items', 'results']);

  if (items === null) {
    throw new Error(
      'API danh sách phòng trả về dữ liệu không đúng định dạng.',
    );
  }

  const meta =
    asObject(root?.meta) ??
    asObject(root?.pagination) ??
    asObject(nested?.meta) ??
    asObject(nested?.pagination);

  // Nếu API trả về mảng thuần,
  // toàn bộ danh sách nằm trên một trang.
  if (!meta && Array.isArray(value)) {
    return {
      data: items.map(parseRoom),
      meta: {
        page: 1,
        limit: Math.max(requestedLimit, items.length),
        total: items.length,
        totalPages: 1,
      },
    };
  }

  if (!meta) {
    throw new Error('API danh sách phòng thiếu dữ liệu phân trang.');
  }

  const page = asNumber(meta.page) ?? requestedPage;

  const limit = asNumber(meta.limit) ?? requestedLimit;

  const total = asNumber(meta.total);

  const totalPages =
    asNumber(meta.totalPages) ??
    (total !== null && limit > 0 ? Math.ceil(total / limit) : null);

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
    throw new Error('Dữ liệu phân trang phòng không hợp lệ.');
  }

  return {
    data: items.map(parseRoom),
    meta: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

/* ==================== API FUNCTIONS ==================== */

export async function getAdminRooms(
  query: RoomQuery,
  signal?: AbortSignal,
): Promise<RoomListResponse> {
  const { hotelId, ...params } = query;

  const response = await http.get<unknown>(
    `/rooms/hotel/${encodeURIComponent(hotelId)}`,
    {
      params,
      signal,
    },
  );

  return parseRoomList(response.data, query.page, query.limit);
}

export async function createAdminRoom(input: CreateRoomInput): Promise<void> {
  assertStaffAccess();
  await http.post('/rooms', input);
}

export async function changeAdminRoomStatus(
  roomId: string,
  status: RoomStatus,
): Promise<void> {
  assertStaffAccess();
  if (!EDITABLE_ROOM_STATUSES.includes(status)) {
    throw new Error('Không được đặt trạng thái OCCUPIED thủ công.');
  }
  await http.patch(`/rooms/${encodeURIComponent(roomId)}/status`, { status });
}
export interface RoomEditValues extends RoomProfile {
  roomTypeId?: string;
  roomNumber?: string;
  floor?: number;
  isActive?: boolean;
}

export async function updateAdminRoom(
  roomId: string,
  changes: RoomEditValues,
): Promise<void> {
  assertStaffAccess();
  await http.patch(`/rooms/${encodeURIComponent(roomId)}`, changes);
}

export async function deactivateAdminRoom(roomId: string): Promise<void> {
  assertStaffAccess();
  await http.delete(`/rooms/${encodeURIComponent(roomId)}`);
}


/* Thông tin đầy đủ của hạng phòng; giá giữ dạng chuỗi Decimal. */
function parseRoomTypeAttributes(record: ApiObject | null): RoomTypeAttributes {
  const images = Array.isArray(record?.images) ? record.images : [];
  const amenities = Array.isArray(record?.amenities) ? record.amenities : [];
  return {
    description: asString(record?.description) ?? '',
    basePrice: asString(record?.basePrice),
    maxAdults: asNumber(record?.maxAdults),
    maxChildren: asNumber(record?.maxChildren),
    bedType: asString(record?.bedType),
    bedCount: asNumber(record?.bedCount),
    areaSqm: asNumber(record?.areaSqm),
    images: images.flatMap((value) => {
      const image = asObject(value);
      const url = asString(image?.url);
      if (!url || !/^https?:\/\//i.test(url)) return [];
      return [{ url, altText: asString(image?.altText) ?? 'Ảnh hạng phòng' }];
    }),
    amenities: amenities.flatMap((value) => {
      const item = asObject(value);
      const amenity = asObject(item?.amenity) ?? item;
      const id = asString(amenity?.id);
      const name = asString(amenity?.name);
      return id && name ? [{ id, name }] : [];
    }),
  };
}

export interface RoomBookingHistory {
  id: string;
  bookingDetailId: string;
  code: string;
  guestName: string;
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  adults: number | null;
  children: number | null;
  pricePerNight: string | null;
  subtotal: string | null;
}

export interface AdminRoomDetails extends AdminRoom {
  createdAt: string | null;
  updatedAt: string | null;
  roomType: AdminRoomType;
  hotelName: string;
  bookings: RoomBookingHistory[];
}

export async function getAdminRoomDetails(
  roomId: string,
  signal?: AbortSignal,
): Promise<AdminRoomDetails> {
  const response = await http.get<unknown>(
    `/rooms/${encodeURIComponent(roomId)}`,
    { signal },
  );
  const outer = asObject(response.data);
  const record = asObject(outer?.room) ?? asObject(outer?.data) ?? outer;
  if (!record) throw new Error('Chi tiết phòng không hợp lệ.');
  const room = parseRoom(record);
  const type = asObject(record.roomType);
  if (!type) throw new Error('API chi tiết phòng chưa trả thông tin hạng phòng.');
  const hotel = asObject(type.hotel);
  if (!Array.isArray(record.bookings)) {
    throw new Error('API chi tiết phòng chưa trả lịch sử booking.');
  }
  const bookings = record.bookings.map((value): RoomBookingHistory => {
    const booking = asObject(value);
    const id = asString(booking?.id);
    const code = asString(booking?.code);
    if (!id || !code) throw new Error('Lịch sử booking không hợp lệ.');
    return {
      id,
      bookingDetailId: asString(booking?.bookingDetailId) ?? id,
      code,
      guestName: asString(booking?.guestName) ?? 'Chưa có tên',
      status: asString(booking?.status) ?? '',
      checkIn: asString(booking?.checkIn),
      checkOut: asString(booking?.checkOut),
      adults: asNumber(booking?.adults),
      children: asNumber(booking?.children),
      pricePerNight: asString(booking?.pricePerNight),
      subtotal: asString(booking?.subtotal),
    };
  });
  return {
    ...room,
    createdAt: asString(record.createdAt),
    updatedAt: asString(record.updatedAt),
    roomType: parseRoomType(type),
    hotelName: asString(hotel?.name) ?? '',
    bookings,
  };
}