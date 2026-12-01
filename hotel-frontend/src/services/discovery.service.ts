
import http from "../api/http";

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  label: string;
  title: string;
  kind?: "hotel" | "place" | "center";
}

export interface MapArea {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface DiscoveryQuery {
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  roomCount: number;
  search?: string;
  provinceCode?: string;
  starRating?: number;
  minRating?: number;
  minPrice?: number;
  maxPrice?: number;
  amenities?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  maxCenterKm?: number;
  north?: number;
  south?: number;
  east?: number;
  west?: number;
  sort:
    | "RECOMMENDED"
    | "PRICE_ASC"
    | "PRICE_DESC"
    | "RATING"
    | "DISTANCE";
  page: number;
  limit: number;
}

export interface DiscoveryHotel {
  id: string;
  name: string;
  slug: string;
  starRating: number;
  address: string;
  province: {
    code: string;
    name: string;
  };
  lat: number | null;
  lng: number | null;
  distanceMeters: number | null;
  rating: string;
  reviewCount: number;
  thumbnail: {
    url: string;
    altText: string | null;
  } | null;
  center: {
    name: string;
    lat: number;
    lng: number;
    distanceMeters: number;
  } | null;
  amenities: {
    code: string;
    name: string;
  }[];
  availableRoomCount: number;
  offer: {
    roomTypeId: string;
    name: string;
    maxAdults: number;
    maxChildren: number;
    bedType: string;
    areaSqm: string | null;
    availableRoomCount: number;
    unitPrice: string;
    subtotal: string;
  };
}

export interface DiscoveryResult {
  generatedAt: string;
  criteria: DiscoveryQuery & {
    nights: number;
  };
  data: DiscoveryHotel[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface NearbyPlace {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  url: string;
  rating: number | null;
  ratingCount: number | null;
  openNow: boolean | null;
  attributions: {
    name: string;
    url: string;
  }[];
  distanceMeters?: number;
}

export interface HotelPosition {
  hotel: {
    id: string;
    name: string;
    lat: number;
    lng: number;
  };
  center: {
    name: string;
    lat: number;
    lng: number;
    distanceMeters: number;
  } | null;
}

export interface DestinationCenter {
  code: string;
  name: string;
  centerName: string | null;
  centerLatitude: string | null;
  centerLongitude: string | null;
  centerRevision: number;
}

export const NEARBY_CATEGORIES: Record<string, string> = {
  CONVENIENCE: "Cửa hàng tiện lợi",
  MARKET: "Chợ / siêu thị",
  FOOD: "Ăn uống",
  FUN: "Vui chơi",
  SIGHTS: "Tham quan",
  TRANSIT: "Giao thông",
  HEALTH: "Thiết yếu",
};

export const getDiscoveryOptions = async (
  signal?: AbortSignal,
) =>
  (
    await http.get<{
      provinces: {
        code: string;
        name: string;
      }[];
      amenities: {
        code: string;
        name: string;
      }[];
    }>("/discovery/options", {
      signal,
    })
  ).data;

export const discoverHotels = async (
  query: DiscoveryQuery,
  signal?: AbortSignal,
) =>
  (
    await http.get<DiscoveryResult>(
      "/discovery/hotels",
      {
        params: query,
        signal,
      },
    )
  ).data;

export const searchPlaces = async (
  query: string,
  signal?: AbortSignal,
) =>
  (
    await http.get<{
      data: NearbyPlace[];
    }>("/discovery/places", {
      params: { query },
      signal,
    })
  ).data;

export const getHotelPosition = async (
  id: string,
  signal?: AbortSignal,
) =>
  (
    await http.get<HotelPosition>(
      `/discovery/hotels/${encodeURIComponent(id)}/location`,
      {
        signal,
      },
    )
  ).data;

export const getNearbyPlaces = async (
  id: string,
  category: string,
  radius: number,
  signal?: AbortSignal,
) =>
  (
    await http.get<{
      data: NearbyPlace[];
      generatedAt: string;
    }>(
      `/discovery/hotels/${encodeURIComponent(id)}/nearby`,
      {
        params: {
          category,
          radius,
        },
        signal,
        timeout: 50000,
      },
    )
  ).data;

export const getWalkingRoute = async (
  id: string,
  lat: number,
  lng: number,
  mode: "WALK" | "DRIVE",
) =>
  (
    await http.get<{
      distanceMeters: number;
      durationSeconds: number;
      url: string;
    }>(
      `/discovery/hotels/${encodeURIComponent(id)}/route`,
      {
        params: {
          lat,
          lng,
          mode,
        },
      },
    )
  ).data;

export const getDestinationCenters = async (
  signal?: AbortSignal,
) =>
  (
    await http.get<{
      data: DestinationCenter[];
    }>("/discovery/centers", {
      signal,
    })
  ).data;

export async function saveDestinationCenter(
  code: string,
  body: {
    action: "SET" | "CLEAR";
    expectedRevision: number;
    name?: string;
    lat?: number;
    lng?: number;
  },
) {
  return (
    await http.patch<{
      message: string;
    }>(
      `/discovery/centers/${encodeURIComponent(code)}`,
      body,
    )
  ).data;
}

export function meters(
  value: number | null | undefined,
): string {
  if (value === null || value === undefined) {
    return "—";
  }

  return value < 1000
    ? `${value} m`
    : `${(value / 1000).toLocaleString("vi-VN", {
        maximumFractionDigits: 1,
      })} km`;
}

export function discoveryMoney(
  value: string,
): string {
  return new Intl.NumberFormat("vi-VN", {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(Number(value));
}
