import type { CancellationPolicy } from '../services/experience.service';
export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'CHECKED_OUT'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'NO_SHOW';

export type PaymentMethod = 'CASH' | 'VNPAY';

export interface RoomRepresentative {
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  specialRequest?: string;
}

export interface CreateBookingHoldRequest {
  selections?: Array<{
    roomTypeId: string;
    roomCount: number;
    adults: number;
    children: number;
  }>;
  roomGuests?: RoomRepresentative[];

  savedTravellerIds?: string[];
  expectedCancellationPolicyVersion?: number;
  expectedSubtotal?: string;
  voucherCode?: string;
  roomCount?: number;
  roomTypeId: string;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
  specialRequest?: string;
}

export interface BookingHold {
  roomGuests?: (RoomRepresentative & { roomTypeId?: string; isPrimaryContact?: boolean })[];

  cancellationPolicy?: CancellationPolicy;
  nightlyPrices?: { date: string; price: string; source: 'BASE' | 'CALENDAR' }[] | null;
  subtotal?: string;
  discountAmount?: string;
  voucher?: { code: string; title: string } | null;
  id?: string;
  bookingId?: string;
  code: string;
  status: 'PENDING_PAYMENT';
  holdToken: string;
  holdExpiresAt: string;
  remainingSeconds: number;
  totalAmount: string;
  currency: string;
}

export interface CreateBookingHoldResponse {
  message: string;
  hold: BookingHold;
}

export interface ConfirmBookingRequest {
  holdToken: string;
  paymentMethod: PaymentMethod;
}

export interface ConfirmBookingResponse {
  message: string;
  booking: {
    id: string;
    code: string;
    status: BookingStatus;
    totalAmount: string;
    currency: string;
  };
}

export interface CreateVnpayUrlResponse {
  paymentUrl: string;
}

export interface BookingHotel {
  id: string;
  name: string;
  slug: string;
  addressLine: string;
}

export interface BookingRoom {
  id: string;
  roomNumber: string;
  floor: number | null;
}

export interface BookingRoomType {
  id: string;
  name: string;
  slug: string;
  thumbnail: {
    id?: string;
    url: string;
    altText?: string | null;
  } | null;
}

export interface BookingPayment {
  id: string;
  method: PaymentMethod;
  status: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  amount: string;
  currency: string;
  paidAt: string | null;
  createdAt: string;
}

export interface CustomerBooking {
  roomCount?: number;
  rooms?: Array<{
    bookingDetailId: string;
    guestName: string;
    guestEmail: string;
    guestPhone: string;
    isPrimaryContact: boolean;
    room: BookingRoom;
    roomType: BookingRoomType;
  }>;

  id: string;
  code: string;
  status: BookingStatus;
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  nights: number;
  totalAmount: string;
  currency: string;
  holdToken: string | null;
  holdExpiresAt: string | null;
  remainingSeconds: number;
  confirmedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  hotel: BookingHotel;
  room: BookingRoom;
  roomType: BookingRoomType;
  latestPayment: BookingPayment | null;
}

export interface MyBookingsResponse {
  data: CustomerBooking[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface GetMyBookingsParams {
  page?: number;
  limit?: number;
  status?: BookingStatus;
  group?: 'CURRENT' | 'COMPLETED' | 'CLOSED';
}