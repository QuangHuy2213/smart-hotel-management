
export type Intent =
  | 'search'
  | 'recommend'
  | 'compare'
  | 'products'
  | 'alternatives'
  | 'booking_help'
  | 'payment_help'
  | 'support'
  | 'greeting'
  | 'travel_advice'
  | 'conversation'
  | 'other';

export type ChatIntent = {
  intent: Intent;
  destination: string;
  hotelName: string;
  hotelNames: string[];
  roomTypeName: string;
  productQuery: string;
  maxPrice: number;
  amenities: string[];
  excludedAmenities: string[];
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  roomCount: number;
};

const intents: Intent[] = [
  'search',
  'recommend',
  'compare',
  'products',
  'alternatives',
  'booking_help',
  'payment_help',
  'support',
  'greeting',
  'travel_advice',
  'conversation',
  'other',
];

export const intentSchema = {
  type: 'object',
  properties: {
    intent: {
      type: 'string',
      enum: intents,
    },
    destination: { type: 'string' },
    hotelName: { type: 'string' },
    hotelNames: { type: 'array', items: { type: 'string' } },
    roomTypeName: { type: 'string' },
    productQuery: { type: 'string' },
    maxPrice: { type: 'integer' },
    amenities: {
      type: 'array',
      items: { type: 'string' },
    },
    excludedAmenities: { type: 'array', items: { type: 'string' } },
    checkIn: { type: 'string' },
    checkOut: { type: 'string' },
    adults: { type: 'integer' },
    children: { type: 'integer' },
    roomCount: { type: 'integer' },
  },
  required: [
    'intent',
    'destination',
    'hotelName',
    'hotelNames',
    'roomTypeName',
    'productQuery',
    'maxPrice',
    'amenities',
    'excludedAmenities',
    'checkIn',
    'checkOut',
    'adults',
    'children',
    'roomCount',
  ],
};

export const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .trim();

const text = (v: unknown, limit: number) =>
  typeof v === 'string'
    ? v.trim().slice(0, limit)
    : '';

const bounded = (
  v: unknown,
  min: number,
  max: number,
  fallback: number,
) =>
  typeof v === 'number' &&
  Number.isSafeInteger(v) &&
  v >= min &&
  v <= max
    ? v
    : fallback;

export function parseIntent(raw: unknown): ChatIntent {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw)
  ) {
    throw new Error('Invalid intent');
  }

  const r = raw as Record<string, unknown>;

  if (!intents.includes(r.intent as Intent)) {
    throw new Error('Invalid intent');
  }

  return {
    intent: r.intent as Intent,
    destination: text(r.destination, 100),
    hotelName: text(r.hotelName, 150),
    hotelNames: Array.isArray(r.hotelNames) ? r.hotelNames.slice(0, 3).map(x => text(x, 150)).filter(Boolean) : [],
    roomTypeName: text(r.roomTypeName, 100),
    productQuery: text(r.productQuery, 100),
    maxPrice: bounded(r.maxPrice, 0, 1000000000, 0),

    amenities: Array.isArray(r.amenities)
      ? r.amenities
          .slice(0, 5)
          .map(x => text(x, 80))
          .filter(Boolean)
      : [],

    excludedAmenities: Array.isArray(r.excludedAmenities)
      ? r.excludedAmenities.slice(0, 5).map(x => text(x, 80)).filter(Boolean)
      : [],

    checkIn: text(r.checkIn, 10),
    checkOut: text(r.checkOut, 10),
    adults: bounded(r.adults, 1, 20, 1),
    children: bounded(r.children, 0, 20, 0),
    roomCount: bounded(r.roomCount, 1, 10, 1),
  };
}

export function validStay(
  checkIn: string,
  checkOut: string,
  today: string,
) {
  const valid = (s: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s;

  if (!valid(checkIn) || !valid(checkOut)) {
    return false;
  }

  const nights =
    (Date.parse(checkOut) - Date.parse(checkIn)) /
    86400000;

  return (
    checkIn >= today &&
    nights > 0 &&
    nights <= 30
  );
}

export function vietnamToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts();

  const part = (type: string) =>
    parts.find(p => p.type === type)?.value ?? '';

  return `${part('year')}-${part('month')}-${part('day')}`;
}
