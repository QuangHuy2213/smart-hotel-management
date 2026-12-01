import { assertStaffAccess } from './management-access';
import http from '../../api/http';

/* ==================== TYPES ==================== */

export type BedType = 'SINGLE' | 'DOUBLE' | 'TWIN' | 'QUEEN' | 'KING' | 'BUNK';

export interface AdminRoomType {
  id: string;
  hotelId: string;
  name: string;
  description: string;
  basePrice: number;
  hourlyPrice?: number | null;
  dailyPrice?: number | null;
  monthlyPrice?: number | null;
  maxAdults: number;
  maxChildren: number;
  bedType: BedType;
  bedCount: number;
  areaSqm: number | null;
  isActive: boolean;
  images?: { url: string; altText?: string; sortOrder?: number }[];
  amenities?: { id: string; name: string }[];
}

export interface RoomTypeValues {
  name: string;
  description: string;
  basePrice: number;
  hourlyPrice?: number | null;
  dailyPrice?: number | null;
  monthlyPrice?: number | null;
  maxAdults: number;
  maxChildren: number;
  bedType: BedType;
  bedCount: number;
  areaSqm?: number;
  amenityIds?: string[];
  images?: { url: string; altText?: string; sortOrder: number }[];
}

export const BED_TYPE_LABELS: Record<BedType, string> = {
  SINGLE: 'Giường đơn',
  DOUBLE: 'Giường đôi',
  TWIN: 'Hai giường đơn',
  QUEEN: 'Giường Queen',
  KING: 'Giường King',
  BUNK: 'Giường tầng',
};

/* ==================== HELPERS ==================== */

type ApiObject = Record<string, unknown>;

function asObject(value: unknown): ApiObject | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  return value as ApiObject;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  const result = Number(value);

  return Number.isFinite(result) ? result : null;
}

function isBedType(value: unknown): value is BedType {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(BED_TYPE_LABELS, value)
  );
}

function findArray(value: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(value)) {
    return value;
  }

  if (depth >= 5) {
    return null;
  }

  const record = asObject(value);

  if (!record) {
    return null;
  }

  for (const key of ['data', 'roomTypes', 'items', 'results']) {
    if (!(key in record)) {
      continue;
    }

    const found = findArray(record[key], depth + 1);

    if (found !== null) {
      return found;
    }
  }

  return null;
}

function parseRoomType(value: unknown): AdminRoomType {
  const record = asObject(value);

  if (!record) {
    throw new Error('Dữ liệu hạng phòng không hợp lệ.');
  }

  const id = asString(record.id);
  const name = asString(record.name);

  const basePrice = asNumber(record.basePrice);

  const maxAdults = asNumber(record.maxAdults);

  const maxChildren = asNumber(record.maxChildren);

  const bedCount = asNumber(record.bedCount);

  if (
    !id ||
    !name ||
    basePrice === null ||
    maxAdults === null ||
    maxChildren === null ||
    bedCount === null ||
    !isBedType(record.bedType)
  ) {
    console.error('Room type response:', value);

    throw new Error('API trả về hạng phòng thiếu thông tin bắt buộc.');
  }

  return {
    id,

    hotelId: asString(record.hotelId) ?? '',

    name,

    description: asString(record.description) ?? '',

    basePrice,
    hourlyPrice: asNumber(record.hourlyPrice),
    dailyPrice: asNumber(record.dailyPrice),
    monthlyPrice: asNumber(record.monthlyPrice),
    maxAdults,
    maxChildren,

    bedType: record.bedType,

    bedCount,

    areaSqm: asNumber(record.areaSqm),

    isActive: record.isActive !== false,
    images: Array.isArray(record.images)
      ? record.images.flatMap((value) => {
          const image = asObject(value);
          const url = asString(image?.url);
          return url
            ? [
                {
                  url,
                  altText: asString(image?.altText) ?? '',
                  sortOrder: asNumber(image?.sortOrder) ?? 0,
                },
              ]
            : [];
        })
      : [],
    amenities: Array.isArray(record.amenities)
      ? record.amenities.flatMap((value) => {
          const item = asObject(value);
          const amenity = asObject(item?.amenity) ?? item;
          const id = asString(amenity?.id);
          const name = asString(amenity?.name);
          return id && name ? [{ id, name }] : [];
        })
      : [],
  };
}

/* ==================== API ==================== */

export async function getHotelRoomTypes(
  hotelId: string,
  signal?: AbortSignal,
): Promise<AdminRoomType[]> {
  const response = await http.get<unknown>(
    `/room-types/management/hotel/${encodeURIComponent(hotelId)}`,
    { signal },
  );

  const items = findArray(response.data);

  if (items === null) {
    throw new Error('Danh sách hạng phòng không đúng định dạng.');
  }

  return items.map(parseRoomType);
}

export async function createRoomType(
  hotelId: string,
  values: RoomTypeValues,
): Promise<void> {
  assertStaffAccess();
  await http.post('/room-types', {
    hotelId,
    ...values,
    isActive: true,
  });
}

export async function updateRoomType(
  roomTypeId: string,
  changes: Partial<RoomTypeValues>,
): Promise<void> {
  assertStaffAccess();
  await http.patch(`/room-types/${encodeURIComponent(roomTypeId)}`, changes);
}

export async function deactivateRoomType(roomTypeId: string): Promise<void> {
  assertStaffAccess();
  await http.delete(`/room-types/${encodeURIComponent(roomTypeId)}`);
}

export async function activateRoomType(roomTypeId: string): Promise<void> {
  assertStaffAccess();
  await http.patch(`/room-types/${encodeURIComponent(roomTypeId)}`, {
    isActive: true,
  });
}

export interface RateCalendar {
  roomType: {
    id: string;
    hotelId: string;
    name: string;
    basePrice: string;
    calendarVersion: number;
  };
  data: { date: string; price: string; overridden: boolean }[];
}
export async function getRateCalendar(
  id: string,
  from: string,
  to: string,
  signal?: AbortSignal,
) {
  return (
    await http.get<RateCalendar>(
      `/room-types/management/${encodeURIComponent(id)}/rates`,
      { params: { from, to }, signal },
    )
  ).data;
}
export async function changeNightRates(
  id: string,
  values: {
    from: string;
    to: string;
    weekdays: number[];
    operation: 'SET' | 'RESET';
    price?: string;
    expectedVersion: number;
  },
) {
  assertStaffAccess();
  return (
    await http.put<{ message: string; changedDays: number }>(
      `/room-types/${encodeURIComponent(id)}/rates`,
      values,
    )
  ).data;
}