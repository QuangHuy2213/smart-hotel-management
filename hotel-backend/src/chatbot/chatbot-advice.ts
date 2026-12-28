import { normalize, parseIntent, vietnamToday } from './chatbot-intent.js';
import type { ChatIntent } from './chatbot-intent.js';

export type Stay = Pick<ChatIntent, 'checkIn' | 'checkOut' | 'adults' | 'children' | 'roomCount'>;
export type Context = {
  intent?: ChatIntent;
  hotels: { id: string; name: string }[];
  focusedId?: string;
  until: number;
};
export const money = (n: number) => n.toLocaleString('vi-VN') + ' đ';
export const key = (s: string) => normalize(s).replace(/[^a-z0-9]+/g, ' ').replace(/\bwi fi\b/g,'wifi').trim();
export const shiftDay = (s: string, days: number) =>
  new Date(Date.parse(s) + days * 86400000).toISOString().slice(0, 10);

export function stayOf(i: ChatIntent): Stay {
  return { checkIn: i.checkIn, checkOut: i.checkOut, adults: i.adults, children: i.children, roomCount: i.roomCount };
}

export function criteriaOf(i: ChatIntent) {
  return [i.destination, i.hotelName, i.roomTypeName,
    i.maxPrice ? 'Tối đa ' + money(i.maxPrice) + '/phòng/đêm' : '',
    ...i.amenities,
    i.checkIn || i.checkOut ? (i.checkIn || '?') + ' → ' + (i.checkOut || '?') : '',
    i.adults + ' người lớn, ' + i.children + ' trẻ em/phòng · ' + i.roomCount + ' phòng'
  ].filter(Boolean).join(' · ');
}

export function localAdvice(message: string, previous?: ChatIntent, allowSearch = false): ChatIntent | null {
  const q = key(message);
  const base = previous ?? parseIntent({ intent:'search' });
  if (/^(goi y|tim) khach san phu hop voi toi$/.test(q))
    return parseIntent({ intent:'recommend' });
  // Well-defined commands, and deterministic fallback when Gemini is unavailable.
  if (/^(so sanh|doi chieu) (hai|2|ba|3) (khach san|lua chon) dau/.test(q))
    return { ...base, intent:'compare', hotelNames:[], hotelName:'', productQuery:'' };
  if (/^(xem|liet ke) (san pham|dich vu|tien nghi) (khach san nay|tai day)$/.test(q))
    return { ...base, intent:'products', hotelNames:[], hotelName:'', productQuery:'' };
  if (/^(tim lua chon khac|tim hang phong khac|goi y thay the|con lua chon nao khac)$/.test(q) && previous)
    return { ...base, intent:'alternatives' };
  if (/^(thu|tim) (lich|ngay) (hom sau|ke tiep|sau do)$/.test(q) && previous?.checkIn && previous.checkOut) {
    if (!Number.isFinite(Date.parse(previous.checkIn)) || !Number.isFinite(Date.parse(previous.checkOut))) return null;
    return { ...base, intent: 'search', checkIn:shiftDay(base.checkIn,1), checkOut:shiftDay(base.checkOut,1) };
  }
  // Deterministic single-field follow-ups must not discard earlier dates/criteria.
  const budgetOnly = /^(duoi|toi da|ngan sach|khong qua|tam|khoang) +\d+(?:[.,]\d+)* *(?:trieu|tr|k|nghin|ngan|vnd|dong|d)?[.!?]*$/i.test(normalize(message));
  const amenityOnly = /^(co|them|bo|khong can) (ho boi|wifi|bai do xe|bua sang|spa)$/.test(q);
  const guestOnly = /^(cho )?\d+ (nguoi lon|tre em|phong)$/.test(q);
  if (!allowSearch && !(previous && (budgetOnly || amenityOnly || guestOnly))) return null;
  if (/\b(so sanh|doi chieu)\b/.test(q))
    return {...base, intent:'compare', hotelName:'', hotelNames:[], productQuery:''};
  if (/\b(san pham|dich vu|co ban|nuoc suoi|do an|an sang|giat ui)\b/.test(q) && /\b(co|xem|liet ke|san pham|dich vu)\b/.test(q))
    return {...base, intent:'products', hotelName:'', hotelNames:[], productQuery:''};
  if (!/\b(tim|goi y|khach san|phong|ngan sach|duoi|toi da|ho boi|gia)\b/.test(q) && !previous) return null;
  // Limited fallback: only accept explicit common criteria; don't silently reinterpret unknown places.
  const follow = /^(duoi|toi da|ngan sach|khong qua|tam |khoang |tang|giam|co |them |bo |khong can|cho |doi |va |con |\d)/.test(q);
  const out = {...(follow && previous ? base : parseIntent({intent:'search'})), intent: (/\b(goi y|phu hop voi toi)\b/.test(q) ? 'recommend' : 'search') as ChatIntent['intent']};
  let recognized = false;
  const places = ['nha trang','khanh hoa','da nang','ha noi','ho chi minh','sai gon','da lat','lam dong','phu quoc','kien giang','hoi an','quang nam','hue'];
  const place = places.find(p => q.includes(p));
  if (place) { out.destination = place; recognized = true; }
  const digits = normalize(message).match(/(?:duoi|toi da|ngan sach|khong qua|tam|khoang)\s*(\d+(?:[.,]\d+)?(?:[.,]\d{3})?)\s*(trieu|tr\b|k\b|nghin|ngan|vnd|dong|d\b)?/);
  if (digits) {
    const raw = digits[1], suffix = digits[2] || '';
    const multiplier = /trieu|^tr$/.test(suffix) ? 1e6 : /k|nghin|ngan/.test(suffix) ? 1000 : 1;
    const value = multiplier === 1 ? Number(raw.replace(/[.,]/g,'')) : Number(raw.replace(',','.'))*multiplier;
    if (Number.isSafeInteger(value) && value>0 && value<=1e9) {out.maxPrice=value;recognized=true;}
  }
  const amenities = ['ho boi','wifi','bai do xe','bua sang','le tan 24h','spa'];
  for (const a of amenities) if (q.includes(a)) {
    out.amenities = /\b(bo|khong can)\b/.test(q) ? out.amenities.filter(x=>key(x)!==a) : [...new Set([...out.amenities,a])].slice(0,5);
    recognized=true;
  }
  const roomType = q.match(/\b(?:hang phong|phong) (standard|deluxe|suite|superior|family|executive)\b/);
  if (roomType) { out.roomTypeName=roomType[1]; recognized=true; }
  const dates = [...message.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/g)].map(m => {
    const x=m[1].split('/'); return x.length===3 ? x[2]+'-'+x[1].padStart(2,'0')+'-'+x[0].padStart(2,'0') : m[1];
  });
  if (dates.length) {out.checkIn=dates[0];out.checkOut=dates[1]??'';recognized=true;}
  if (/\bngay mai\b/.test(q) && /\b1 dem\b/.test(q)) {out.checkIn=shiftDay(vietnamToday(),1);out.checkOut=shiftDay(out.checkIn,1);recognized=true;}
  for (const [re, field, min,max] of [[/(\d+) nguoi lon/, 'adults',1,20],[/(\d+) tre em/, 'children',0,20],[/(\d+) phong/, 'roomCount',1,10]] as const) {
    const m=q.match(re); if(m && +m[1]>=min && +m[1]<=max) {out[field]=+m[1];recognized=true;}
  }
  // Do not interpret an unrecognized location as a nationwide search.
  if (!place && /\b(o|tai) (?!day\b|do\b)/.test(q) && !follow) return null;
  return recognized ? out : null;
}

export function rankMatches<T extends {id:string}>(items:T[], scores:Map<string,number>):T[] {
  return [...items].sort((a,b)=>(scores.get(b.id)??-1)-(scores.get(a.id)??-1));
}
