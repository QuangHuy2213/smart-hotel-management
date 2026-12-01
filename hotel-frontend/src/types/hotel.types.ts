export interface HotelLocation {
  code: string;
  name: string;
}

export interface HotelImage {
  id: string;
  url: string;
  altText: string | null;
  sortOrder?: number;
}

export interface Amenity {
  id: string;
  code: string;
  name: string;
  icon: string | null;
  category: string;
}

export interface RoomType {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  basePrice: string;
  maxAdults: number;
  maxChildren: number;
  bedType: string;
  bedCount: number;
  areaSqm: string | null;
  images: HotelImage[];
  amenities: Amenity[];
  roomCount: number;
}

export interface HotelSummary {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  starRating: number;
  addressLine: string;
  latitude: string | null;
  longitude: string | null;
  averageRating: string;
  reviewCount: number;
  province: HotelLocation;
  district: HotelLocation | null;
  images: HotelImage[];
  thumbnail: HotelImage | null;
  startingPrice: string | null;
}

export interface HotelDetail {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  starRating: number;
  addressLine: string;
  latitude: string | null;
  longitude: string | null;
  phone: string | null;
  email: string | null;
  checkInTime: string;
  checkOutTime: string;
  averageRating: string;
  reviewCount: number;
  province: HotelLocation;
  district: HotelLocation | null;
  images: HotelImage[];
  amenities: Amenity[];
  roomTypes: RoomType[];
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface HotelListResponse {
  data: HotelSummary[];
  meta: PaginationMeta;
}

export interface HotelQuery {
  search?: string;
  provinceCode?: string;
  districtCode?: string;
  starRating?: number;
  page?: number;
  limit?: number;
}