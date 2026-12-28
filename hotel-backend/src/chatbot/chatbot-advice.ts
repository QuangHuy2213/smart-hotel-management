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
// Canonical vocabulary used for both user criteria and the existing amenity catalogue.
const amenityAliases: Record<string, string[]> = {
  'Hồ bơi': ['ho boi', 'be boi', 'swimming pool', 'pool'],
  'Wi-Fi': ['wifi', 'internet'],
  'Bãi đỗ xe': ['bai do xe', 'bai dau xe', 'cho do xe', 'cho dau xe', 'parking'],
  'Bữa sáng': ['bua sang', 'an sang', 'breakfast'],
  'Lễ tân 24h': ['le tan 24h', 'le tan 24 gio', 'le tan 24 7', 'reception 24h'],
  'Spa': ['spa'],
  'Phòng gym': ['phong gym', 'phong tap', 'gym', 'fitness'],
};
const aliasEntries = Object.entries(amenityAliases).flatMap(([name, aliases]) =>
  aliases.map(alias => ({name, alias}))).sort((a,b)=>b.alias.length-a.alias.length);
const aliasPattern = aliasEntries.map(x=>x.alias).join('|');
const boundedAlias = (value:string, alias:string) => (' '+key(value)+' ').includes(' '+alias+' ');
export const amenityKey = (value:string) =>
  aliasEntries.find(x=>boundedAlias(value,x.alias))?.name ?? key(value);
export const amenityMatches = (name:string, requested:string) => {
  const canonical = amenityKey(requested);
  return (amenityAliases[canonical]?.some(alias=>boundedAlias(name,alias)) ?? false) ||
    amenityKey(name) === canonical || boundedAlias(name, key(requested));
};

type AmenityMode = 'require' | 'exclude' | 'remove';
type AmenityEdit = { name:string; mode:AmenityMode; explicit:boolean };
const removePattern = 'khong can(?: phai)?(?: co)?|khong bat buoc(?: co)?|bo(?: yeu cau| tieu chi)?|khong quan trong';
const excludePattern = 'khong co|khong muon(?: co)?|khong thich|tranh|loai(?: bo)?|khong';
const requirePattern = 'bat buoc(?: co)?|can(?: co)?|muon(?: co)?|phai co|co|them|uu tien';
const modPattern = removePattern+'|'+excludePattern+'|'+requirePattern;

// Each modifier applies to its own amenity and a following list joined with "và".
// "không cần" relaxes a filter, while "không có" excludes that amenity.
export function amenityEdits(message:string): AmenityEdit[] {
  const q=key(message);
  const result: AmenityEdit[]=[];
  let previousEnd=0;
  let previousMode: AmenityMode='require';
  for (const m of q.matchAll(new RegExp('\\b('+aliasPattern+')\\b','g'))) {
    const start=m.index!;
    const before=q.slice(previousEnd,start).trim();
    const modifier=before.match(new RegExp('(?:^| )('+modPattern+')$'))?.[1];
    let mode: AmenityMode='require';
    let explicit=Boolean(modifier);
    if(modifier) {
      mode = new RegExp('^(?:'+removePattern+')$').test(modifier) ? 'remove'
        : new RegExp('^(?:'+excludePattern+')$').test(modifier) ? 'exclude' : 'require';
    } else if(result.length && /^(va|hoac|cung nhu|cung|voi)?$/.test(before)) {
      mode=previousMode; explicit=result[result.length-1].explicit;
    }
    result.push({name:amenityKey(m[0]),mode,explicit});
    previousEnd=start+m[0].length;
    previousMode=mode;
  }
  return result;
}

export function applyAmenityEdits(intent:ChatIntent, edits:AmenityEdit[]):ChatIntent {
  let required=[...intent.amenities], excluded=[...intent.excludedAmenities];
  for(const {name,mode} of edits) {
    required=required.filter(a=>amenityKey(a)!==name);
    excluded=excluded.filter(a=>amenityKey(a)!==name);
    if(mode==='require') required.push(name);
    if(mode==='exclude') excluded.push(name);
  }
  // A negative criterion takes precedence even if the classifier returned conflicting fields.
  const unique=(items:string[])=>[...new Map(items.map(a=>[amenityKey(a),a])).values()].slice(0,5);
  excluded=unique(excluded);
  required=unique(required).filter(a=>!excluded.some(b=>amenityKey(a)===amenityKey(b)));
  return {...intent,amenities:required,excludedAmenities:excluded};
}
export const shiftDay = (s: string, days: number) =>
  new Date(Date.parse(s) + days * 86400000).toISOString().slice(0, 10);

export function stayOf(i: ChatIntent): Stay {
  return { checkIn: i.checkIn, checkOut: i.checkOut, adults: i.adults, children: i.children, roomCount: i.roomCount };
}

export function criteriaOf(i: ChatIntent) {
  return [i.destination, i.hotelName, i.roomTypeName,
    i.maxPrice ? 'Tối đa ' + money(i.maxPrice) + '/phòng/đêm' : '',
    ...i.amenities.map(a=>'Có '+a),
    ...i.excludedAmenities.map(a=>'Không ghi nhận '+a),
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
  const amenityOnly = new RegExp('^(?:(?:'+modPattern+') )?(?:'+aliasPattern+')(?: (?:va |hoac |nhung )?(?:(?:'+modPattern+') )?(?:'+aliasPattern+'))*$').test(q);
  if (amenityOnly) return applyAmenityEdits({...base,intent:'search'},amenityEdits(message));
  const guestOnly = /^(cho )?\d+ (nguoi lon|tre em|phong)$/.test(q);
  if (previous?.intent==='travel_advice' && /^(tim|goi y) khach san( phu hop)?$/.test(q)) return {...base,intent:'search'};
  if (!allowSearch && !(previous && (budgetOnly || amenityOnly || guestOnly))) return null;
  if (/\b(so sanh|doi chieu)\b/.test(q))
    return {...base, intent:'compare', hotelName:'', hotelNames:[], productQuery:''};
  if (/\b(san pham|dich vu|co ban|nuoc suoi|do an|an sang|giat ui)\b/.test(q) && /\b(co|xem|liet ke|san pham|dich vu)\b/.test(q))
    return {...base, intent:'products', hotelName:'', hotelNames:[], productQuery:''};
  const travel = allowSearch && /\b(muon di|di du lich|chuyen di|tu van|lich trinh|nghi duong|di choi|di cung|di voi)\b/.test(q)
    && !/\b(khach san|hang phong|gia phong|phong trong|dat phong|giu phong|thue phong)\b/.test(q);
  if (!travel && !/\b(tim|goi y|khach san|phong|ngan sach|duoi|toi da|ho boi|gia)\b/.test(q) && !previous) return null;
  // Limited fallback: only accept explicit common criteria; don't silently reinterpret unknown places.
  const travelSearch = previous?.intent==='travel_advice' && /^(tim|goi y) khach san( phu hop)?$/.test(q);
  const follow = travelSearch || /^(duoi|toi da|ngan sach|khong qua|tam |khoang |tang|giam|co |them |bo |khong |tranh |loai |cho |doi |va |con |\d)/.test(q);
  let out = {...(follow && previous ? base : parseIntent({intent:'search'})), intent: (/\b(goi y|phu hop voi toi)\b/.test(q) ? 'recommend' : 'search') as ChatIntent['intent']};
  let recognized = Boolean(travelSearch && previous?.destination);
  const places = ['Nha Trang','Khánh Hòa','Đà Nẵng','Hà Nội','Hồ Chí Minh','Sài Gòn','Đà Lạt','Lâm Đồng','Phú Quốc','Kiên Giang','Hội An','Quảng Nam','Huế'];
  const place = places.find(p => (' '+q+' ').includes(' '+key(p)+' '));
  if (place) { out.destination = place; recognized = true; }
  if (travel) {
    if (!place) return null; // Unknown destination needs clarification, not nationwide search.
    out.intent='travel_advice';
    if (/\b(ban gai|ban trai|nguoi yeu|vo|chong|hai nguoi|cap doi)\b/.test(q)) out.adults=2;
  }
  const digits = normalize(message).match(/(?:duoi|toi da|ngan sach|khong qua|tam|khoang)\s*(\d+(?:[.,]\d+)?(?:[.,]\d{3})?)\s*(trieu|tr\b|k\b|nghin|ngan|vnd|dong|d\b)?/);
  if (digits) {
    const raw = digits[1], suffix = digits[2] || '';
    const multiplier = /trieu|^tr$/.test(suffix) ? 1e6 : /k|nghin|ngan/.test(suffix) ? 1000 : 1;
    const value = multiplier === 1 ? Number(raw.replace(/[.,]/g,'')) : Number(raw.replace(',','.'))*multiplier;
    if (Number.isSafeInteger(value) && value>0 && value<=1e9) {out.maxPrice=value;recognized=true;}
  }
  const edits=amenityEdits(message);
  if(edits.length) {out=applyAmenityEdits(out,edits);recognized=true;}
  const roomType = q.match(/\b(?:hang phong|phong) (standard|deluxe|suite|superior|family|executive)\b/);
  if (roomType) { out.roomTypeName=roomType[1]; recognized=true; }
  const dates = [...message.matchAll(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4})\b/g)].map(m => {
    const x=m[1].split('/'); return x.length===3 ? x[2]+'-'+x[1].padStart(2,'0')+'-'+x[0].padStart(2,'0') : m[1];
  });
  if (dates.length) {out.checkIn=dates[0];out.checkOut=dates[1]??'';recognized=true;}
  const tomorrowNights=q.match(/\b(\d{1,2}) dem\b/);
  if (/\bngay mai\b/.test(q) && tomorrowNights && +tomorrowNights[1]>=1 && +tomorrowNights[1]<=30) {
    out.checkIn=shiftDay(vietnamToday(),1);out.checkOut=shiftDay(out.checkIn,+tomorrowNights[1]);recognized=true;
  }
  for (const [re, field, min,max] of [[/(\d+) nguoi lon/, 'adults',1,20],[/(\d+) tre em/, 'children',0,20],[/(\d+) phong/, 'roomCount',1,10]] as const) {
    const m=q.match(re); if(m && +m[1]>=min && +m[1]<=max) {out[field]=+m[1];recognized=true;}
  }
  // Do not interpret an unrecognized location as a nationwide search.
  if (!place && /\b(o|tai) (?!day\b|do\b)/.test(q) && !follow) return null;
  return recognized ? out : null;
}

// Advice is deterministic and intentionally avoids claims about local attractions,
// price, opening hours, or available rooms until the real search runs.
export function localTravelReply(intent:ChatIntent,message:string):string {
  const q=key(message);
  const couple=/\b(ban gai|ban trai|nguoi yeu|vo|chong|hai nguoi|cap doi)\b/.test(q);
  const intro=intent.destination ? 'Với chuyến đi '+intent.destination : 'Với chuyến đi của bạn';
  const tip=couple
    ? ', mình gợi ý hai bạn chọn nơi lưu trú thuận tiện di chuyển, ưu tiên phòng riêng, không gian yên tĩnh và kiểm tra chính sách hủy trước khi đặt.'
    : ', bạn nên chọn khu vực lưu trú thuận tiện di chuyển, xác định ngân sách mỗi đêm và kiểm tra tiện nghi cần thiết trước khi đặt.';
  const missing=[!intent.checkIn||!intent.checkOut?'ngày nhận và trả phòng':'',!intent.maxPrice?'ngân sách tối đa mỗi đêm':''].filter(Boolean);
  return intro+tip+' '+(missing.length?'Bạn cho mình biết '+missing.join(' và ')+' nhé.':'Bạn có thể nhắn “Tìm khách sạn” kèm các tiêu chí để kiểm tra lựa chọn trên website.')
    +' Đây là tư vấn chung; chưa kiểm tra giá hoặc phòng trống.';
}

export function rankMatches<T extends {id:string}>(items:T[], scores:Map<string,number>):T[] {
  return [...items].sort((a,b)=>(scores.get(b.id)??-1)-(scores.get(a.id)??-1));
}
