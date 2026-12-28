import { isAxiosError } from 'axios';
import http from '../api/http';

import type {
  HotelDetail,
  HotelListResponse,
  HotelQuery,
  PaginationMeta,
} from '../types/hotel.types';

export interface PublicHotelProduct {
  id: string;
  hotelId: string;
  name: string;
  unit: string;
  price: string;
  stock: number;
  isActive: boolean;
  imageUrl?: string | null;
}

export interface PublicHotelProductList {
  hotel: {
    id: string;
    name: string;
  };
  isEnabled: boolean;
  data: PublicHotelProduct[];
  meta: PaginationMeta;
}

export async function getHotels(
  query: HotelQuery = {},
  signal?: AbortSignal,
): Promise<HotelListResponse> {
  const response = await http.get<HotelListResponse>(
    '/hotels',
    { params: query, signal },
  );

  return response.data;
}

export async function getHotelDetail(
  identifier: string,
  signal?: AbortSignal,
): Promise<HotelDetail> {
  const response = await http.get<HotelDetail>(
    `/hotels/${encodeURIComponent(identifier)}`,
    { signal },
  );

  return response.data;
}

export async function getPublicHotelProducts(
  hotelId: string,
  page = 1,
  signal?: AbortSignal,
): Promise<PublicHotelProductList | null> {
  try {
    const response = await http.get<PublicHotelProductList>(
      `/hotels/${encodeURIComponent(hotelId)}/products`,
      {
        params: { page, limit: 12 },
        signal,
      },
    );

    const result = response.data;

    if (
      result.hotel?.id !== hotelId ||
      !Array.isArray(result.data) ||
      !Number.isInteger(result.meta?.total) ||
      result.meta.total < 0 ||
      !Number.isInteger(result.meta?.totalPages) ||
      result.meta.totalPages < 0
    ) {
      throw new Error('Danh sách sản phẩm không hợp lệ.');
    }

    return result.isEnabled ? result : null;
  } catch (error: unknown) {
    // API trả 404 khi hotel không cung cấp dịch vụ này.
    if (
      isAxiosError(error) &&
      error.response?.status === 404
    ) {
      return null;
    }

    throw error;
  }
}