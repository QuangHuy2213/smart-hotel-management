export interface SearchAvailabilityParams {
  roomCount?: number;
  hotelId: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
}

export interface AvailabilityCriteria {
  roomCount?: number;
  hotelId: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  nights: number;
}

export interface AvailabilityHotel {
  id: string;
  name: string;
  slug: string;
  starRating: number;
  addressLine: string;
  checkInTime: string;
  checkOutTime: string;
}

export interface AvailableRoomType {
  averageNightlyPrice?: string;
  nightlyPrices?: { date: string; price: string; source: 'BASE' | 'CALENDAR' }[];
  id: string;
  hotelId: string;
  name: string;
  slug: string;
  description: string | null;
  basePrice: string;
  maxAdults: number;
  maxChildren: number;
  bedType: string;
  bedCount: number;
  areaSqm: string | null;
  images: Array<{
    id?: string;
    url: string;
    altText?: string | null;
  }>;
  amenities: Array<{
    id: string;
    code: string;
    name: string;
    icon?: string | null;
    category?: string | null;
  }>;
  availableRoomCount: number;
  nights: number;
  estimatedSubtotal: string;
  currency: string;
}

export interface AvailabilityResponse {
  criteria: AvailabilityCriteria;
  hotel: AvailabilityHotel;
  data: AvailableRoomType[];
}

export interface BookingRoomSelection {
  roomType: AvailableRoomType;
  roomCount: number;
}

export interface BookingDraft {
  selections?: BookingRoomSelection[];
  hotel: AvailabilityHotel;
  roomType: AvailableRoomType;
  criteria: AvailabilityCriteria;
}