/**
 * VOYNESTA — mở rộng bước 8/9 cho các khách sạn OSM DRAFT đã có trong DB.
 * Giữ lệnh cũ (--create/--publish/--hide) cho 5 khách sạn; thêm --all-drafts
 * để chọn danh sách READY đã xác minh. Không import, không xóa, không mở INACTIVE.
 * Chỉ dành cho DB demo tách biệt, thanh toán sandbox, không nhận đặt phòng thật.
 */
import 'dotenv/config';
import { statSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  BedType,
  BookingStatus,
  HotelStatus,
  PartnerStatus,
  Prisma,
  PrismaClient,
  RoomStatus,
  UserRole,
  UserStatus,
} from '../src/generated/prisma/client.js';

type Mode = 'create' | 'publish' | 'hide';
const SITES = [
  {city:'hcm',       name:'CHOWA HOME by DNM Hospitality'},
  {city:'hanoi',     name:'Conifer Boutique Hotel'},
  {city:'danang',    name:'Sontra Sea Hotel'},
  {city:'dalat',     name:'LeCloud Đà lạt Hotel'},
  {city:'nhatrang',  name:'Ha Van Hotel Nha Trang'},
] as const;

type SampleRoom = {
  key: 'standard' | 'deluxe' | 'suite';
  name: string;
  slug: string;
  price: string;
  maxAdults: number;
  maxChildren: number;
  bedType: BedType;
  bedCount: number;
  areaSqm: string;
  floor: number;
  count: number;
  photos: readonly number[];
};

const ROOM_PLANS: readonly SampleRoom[] = [
  {key:'standard',name:'Phòng Standard (Demo)',slug:'voynesta-demo-standard',price:'650000',maxAdults:2,maxChildren:1,
   bedType:BedType.QUEEN,bedCount:1,areaSqm:'24',floor:1,count:5,photos:[4455836,6186810,19045889]},
  {key:'deluxe',name:'Phòng Deluxe (Demo)',slug:'voynesta-demo-deluxe',price:'950000',maxAdults:2,maxChildren:1,
   bedType:BedType.KING,bedCount:1,areaSqm:'32',floor:2,count:5,photos:[6186822,17948132,8082564]},
  {key:'suite',name:'Phòng Suite (Demo)',slug:'voynesta-demo-suite',price:'1500000',maxAdults:3,maxChildren:2,
   bedType:BedType.KING,bedCount:2,areaSqm:'48',floor:3,count:3,photos:[34672504,16436911,16436912]},
] as const;


type ReadyRow = {
  osm_key: string; city_key: string; name: string;
  province_code_db?: string; district_code_db?: string;
  location_review?: string;
};
type MapRow = {
  osm_key: string; city_key: string;
  images: {url:string; alt_text:string; is_illustration:boolean}[];
};
type Candidate = {slug:string; row:ReadyRow; images:MapRow['images']};
type Options = {mode:Mode;apply:boolean;all:boolean;limit:number};
const DATA_ROOT='data/imports/vietnam/prepared';
const IMAGE_ROOT=resolve(process.cwd(),'..','hotel-frontend','public','demo-hotels');
const DEMO_NOTICE = '[DEMO ĐỒ ÁN — KHÔNG NHẬN ĐẶT PHÒNG THẬT]';
const IMPORT_NOTICE = '[DỮ LIỆU THAM KHẢO / DEMO — CHƯA XÁC MINH ĐỐI TÁC]';
const SHORT_NOTICE = 'Dữ liệu và ảnh minh họa phục vụ đồ án; không nhận đặt phòng thật. Nguồn: © OpenStreetMap contributors (ODbL), Pexels.';
const CITY_TEXT: Record<string, string> = {
  hcm: 'TP. Hồ Chí Minh, phù hợp làm điểm tham khảo khi khám phá thành phố',
  hanoi: 'Hà Nội, phù hợp làm điểm tham khảo khi khám phá thủ đô',
  danang: 'Đà Nẵng, phù hợp làm điểm tham khảo khi khám phá thành phố biển',
  dalat: 'Đà Lạt, phù hợp làm điểm tham khảo cho hành trình khám phá thành phố cao nguyên',
  nhatrang: 'Nha Trang, phù hợp làm điểm tham khảo cho hành trình khám phá thành phố biển',
  phuquoc: 'Phú Quốc, phù hợp làm điểm tham khảo khi lên kế hoạch khám phá đảo',
  hue: 'Huế, phù hợp làm điểm tham khảo cho hành trình khám phá cố đô',
  hoian: 'Hội An, phù hợp làm điểm tham khảo cho hành trình khám phá phố cổ',
};
function shortDescription(name: string, city: string, original: string | null): string {
  const text = (original || '').split(/\r?\n/).filter(line => {
    const t = line.trim();
    return t !== DEMO_NOTICE && t !== IMPORT_NOTICE && t !== SHORT_NOTICE &&
      t !== 'Ảnh minh họa, hạng phòng, giá và tình trạng còn phòng được giả lập để kiểm thử; không phải dịch vụ thực tế hoặc đối tác đã xác minh.' &&
      t !== 'Nguồn tên/vị trí: © OpenStreetMap contributors (ODbL). Ảnh minh họa: Pexels.' &&
      !/^Nguồn OpenStreetMap contributors \(ODbL\): https:\/\/www\.openstreetmap\.org\/(?:node|way|relation)\/\d+$/.test(t) &&
      t !== 'Nguồn OpenStreetMap contributors (ODbL):' &&
      t !== 'Địa chỉ/điện thoại/sao có thể lỗi thời. Không có phòng, giá và tình trạng nhận đặt phòng thật.';
  }).join('\n').trim();
  const intro = text || `${name} nằm tại ${CITY_TEXT[city] || 'Việt Nam, phù hợp làm điểm tham khảo khi lên kế hoạch du lịch'}.`;
  return `${intro}\n\n${SHORT_NOTICE}`;
}
const CITY_FACTOR:Record<string,number>={hcm:1.15,hanoi:1.1,danang:1,dalat:0.9,nhatrang:1,phuquoc:1.25,hue:0.85,hoian:0.95};

function parseArgs():Options {
  const args=process.argv.slice(2);
  const found=args.filter(x=>['--create','--publish','--hide'].includes(x));
  let limit=120;
  for(let i=0;i<args.length;i++){
    const a=args[i];
    if(a==='--limit'){
      limit=Number(args[++i]);
      if(!Number.isSafeInteger(limit)||limit<1||limit>120)throw new Error('--limit phải từ 1 đến 120');
    }else if(!['--create','--publish','--hide','--apply','--all-drafts'].includes(a)){
      throw new Error('Tham số không hợp lệ: '+a);
    }
  }
  if(found.length!==1 || args.filter(x=>x==='--limit').length>1 ||
    args.filter(x=>x==='--apply').length>1 || args.filter(x=>x==='--all-drafts').length>1)
    throw new Error('Cú pháp: --create | --publish | --hide [--all-drafts] [--limit N] [--apply]');
  const mode=found[0].slice(2) as Mode, all=args.includes('--all-drafts');
  if(mode==='hide' && all)throw new Error('Không hỗ trợ ẩn hàng loạt. --hide chỉ dùng cho 5 khách sạn cũ.');
  return {mode,apply:args.includes('--apply'),all,limit};
}
function assertWriteAllowed(opt:Options){
  if(!opt.apply)return;
  if(process.env.NODE_ENV==='production')throw new Error('CẤM ghi trên NODE_ENV=production');
  if(opt.all && process.env.VOYNESTA_DEMO_BATCH!=='ISOLATED_DEMO_ONLY')
    throw new Error('Thiếu xác nhận VOYNESTA_DEMO_BATCH=ISOLATED_DEMO_ONLY');
  if(opt.mode==='create' && process.env.VOYNESTA_DEMO_ROOMS!=='YES')
    throw new Error('Thiếu VOYNESTA_DEMO_ROOMS=YES');
  if(opt.mode!=='create' && process.env.VOYNESTA_DEMO_PUBLISH!=='LOCAL_ONLY')
    throw new Error('Thiếu VOYNESTA_DEMO_PUBLISH=LOCAL_ONLY');
}
function slugOf(r:{city_key:string;osm_key:string}){
  if(!Object.prototype.hasOwnProperty.call(CITY_FACTOR,r.city_key)||!/^(node|way|relation)\/\d+$/.test(r.osm_key))
    throw new Error('OSM/city key không hợp lệ: '+r.city_key+'/'+r.osm_key);
  return `vn-osm-${r.city_key}-${r.osm_key.replace('/','-')}`;
}
function imageUrl(id:number){return `/demo-hotels/pexels-${id}.jpg`;}
function localImageOk(url:string){
  if(!/^\/demo-hotels\/pexels-\d+\.jpg$/.test(url))return false;
  try{
    const file=resolve(IMAGE_ROOT,url.split('/').pop()!);
    return statSync(file).isFile() && statSync(file).size>=15000;
  }catch{return false;}
}
function loadCandidates(opt:Options):Candidate[]{
  const ready=JSON.parse(readFileSync(resolve(DATA_ROOT,'VOYNESTA_VIETNAM_READY.json'),'utf8').replace(/^\uFEFF/,'')) as {records:ReadyRow[]};
  const mapping=JSON.parse(readFileSync(resolve(DATA_ROOT,'VOYNESTA_DEMO_IMAGE_MAP.json'),'utf8').replace(/^\uFEFF/,'')) as {data_type:string;records:MapRow[]};
  if(!Array.isArray(ready.records)||ready.records.length>120 ||
    mapping.data_type!=='VOYNESTA_HOTEL_DEMO_IMAGE_MAPPING'||!Array.isArray(mapping.records))
    throw new Error('File READY / DEMO_IMAGE_MAP không đúng định dạng.');
  const images=new Map<string,MapRow['images']>();
  for(const r of mapping.records){
    const slug=slugOf(r);
    if(images.has(slug))throw new Error('Trùng slug trong file ảnh: '+slug);
    if(!Array.isArray(r.images))throw new Error('Thiếu mảng ảnh: '+slug);
    images.set(slug,r.images.filter(x=>x.is_illustration===true && localImageOk(x.url)));
  }
  const all=new Map<string,Candidate>();
  let unverified=0;
  for(const row of ready.records){
    const slug=slugOf(row);
    if(all.has(slug))throw new Error('Trùng slug trong READY: '+slug);
    if(row.location_review!=='DA_XAC_MINH'||!row.province_code_db?.trim()||!row.district_code_db?.trim()){
      unverified++;continue;
    }
    all.set(slug,{slug,row,images:images.get(slug)||[]});
  }
  console.log(`READY: ${ready.records.length} bản ghi; đủ dấu xác minh: ${all.size}; bỏ qua chưa xác minh: ${unverified}.`);
  if(opt.all)return [...all.values()];
  return SITES.map(s=>{
    const matches=[...all.values()].filter(c=>c.row.city_key===s.city&&c.row.name===s.name);
    if(matches.length!==1)throw new Error('Không xác định đúng khách sạn mẫu: '+s.name);
    return matches[0];
  });
}
const hotelSelect={
  id:true,name:true,slug:true,description:true,partnerId:true,status:true,
  provinceCode:true,districtCode:true,addressLine:true,latitude:true,longitude:true,
  partner:{select:{status:true}},images:{select:{url:true,sortOrder:true}},
} satisfies Prisma.HotelSelect;
type HotelRow=Prisma.HotelGetPayload<{select:typeof hotelSelect}>;
type Db=Prisma.TransactionClient;
function expectedName(c:Candidate){return c.row.name.trim().slice(0,180);}
async function checkHotel(db:Db,c:Candidate,h:HotelRow,mode:Mode){
  const errors:string[]=[];
  if(h.name!==expectedName(c)||h.slug!==c.slug)errors.push('Tên/slug không khớp READY');
  if(h.provinceCode!==c.row.province_code_db?.trim()||h.districtCode!==c.row.district_code_db?.trim())
    errors.push('Mã địa phương trong DB khác READY');
  if(mode==='hide'){
    if(h.status!==HotelStatus.ACTIVE)errors.push('Không phải ACTIVE');
    return errors;
  }
  if(h.status!==HotelStatus.DRAFT)errors.push('Không phải DRAFT (không sửa ACTIVE/INACTIVE)');
  if(!h.partnerId||h.partner?.status!==PartnerStatus.APPROVED)errors.push('Partner chưa APPROVED');
  if(!h.addressLine.trim()||h.latitude===null||h.longitude===null||
    !Number.isFinite(Number(h.latitude))||!Number.isFinite(Number(h.longitude))||
    Math.abs(Number(h.latitude))>90||Math.abs(Number(h.longitude))>180)
    errors.push('Thiếu địa chỉ/tọa độ hợp lệ');
  if(h.partnerId){
    const links=await db.hotelStaff.findMany({where:{hotelId:h.id,isActive:true},select:{userId:true}});
    const member=await db.partnerMember.findFirst({where:{
      partnerId:h.partnerId,isActive:true,userId:{in:links.map(x=>x.userId)},
      user:{is:{role:UserRole.STAFF,status:UserStatus.ACTIVE}},
    },select:{id:true}});
    if(!member)errors.push('Không có STAFF ACTIVE hợp lệ');
  }
  return errors;
}

const EXTRA_ROOM_PHOTOS:Record<SampleRoom['key'],readonly number[]>={"standard": [28011238, 35213047, 33753444, 14025037, 14917463, 15456203], "deluxe": [14022458, 6876822, 14025024, 6876834, 32764943, 33636637], "suite": [14917460, 19425327, 36916382, 14645130, 14036241, 35831703]};
function photosFor(c:Candidate,plan:SampleRoom):readonly number[]{
  const pool=EXTRA_ROOM_PHOTOS[plan.key].filter(id=>localImageOk(imageUrl(id)));
  if(pool.length<2)return plan.photos;
  const start=createHash('sha256').update(c.slug+plan.key).digest().readUInt32BE(0)%pool.length;
  return [...plan.photos,pool[start],pool[(start+1)%pool.length]];
}

const planSlugs=ROOM_PLANS.map(x=>x.slug);
function roomNumber(plan:SampleRoom,i:number){return `DM${plan.floor}${String(i+1).padStart(2,'0')}`;}
function priceFor(c:Candidate,p:SampleRoom){
  // Giá mô phỏng, không phải báo giá của khách sạn thực.
  const original=SITES.some(s=>s.city===c.row.city_key&&s.name===c.row.name);
  const factor=original?1:CITY_FACTOR[c.row.city_key];
  return new Prisma.Decimal(Math.round(Number(p.price)*factor/10000)*10000);
}
async function typesOf(db:Db,h:HotelRow){
  return db.roomType.findMany({where:{hotelId:h.id},select:{
    id:true,slug:true,name:true,isActive:true,basePrice:true,description:true,
    images:{select:{url:true,sortOrder:true}},
    rooms:{select:{id:true,roomNumber:true,isActive:true,status:true}},
  }});
}
function hotelLocalCount(h:HotelRow,c:Candidate,includePlan:boolean){
  const urls=h.images.map(x=>x.url).filter(localImageOk);
  if(includePlan)urls.push(...c.images.map(x=>x.url).filter(localImageOk));
  return new Set(urls).size;
}
async function inspect(db:Db,c:Candidate,h:HotelRow,mode:Mode){
  const reasons=await checkHotel(db,c,h,mode);
  if(reasons.length)return reasons;
  if(mode==='hide'){
    const open=await db.booking.count({where:{hotelId:h.id,status:{in:[
      BookingStatus.CONFIRMED,BookingStatus.CHECKED_IN,BookingStatus.PENDING_PAYMENT,
    ]}}});
    if(open)reasons.push(`Có ${open} booking chưa kết thúc`);
    return reasons;
  }
  // Chỉ thao tác trên bộ phòng mẫu; không trộn với hạng phòng do người dùng tạo.
  const types=await typesOf(db,h);
  if(types.some(t=>!planSlugs.includes(t.slug)))reasons.push('Có hạng phòng ngoài bộ demo; xử lý thủ công');
  if(h.images.some(x=>x.url.startsWith('/demo-hotels/')&&!localImageOk(x.url)))
    reasons.push('Có đường dẫn ảnh khách sạn demo bị thiếu; cần bổ sung file ảnh');
  if(hotelLocalCount(h,c,mode==='create')<3)
    reasons.push('Thiếu tối thiểu 3 ảnh khách sạn demo có file cục bộ');
  for(const plan of ROOM_PLANS){
    const type=types.find(x=>x.slug===plan.slug);
    if(mode==='create'&&plan.photos.some(id=>!localImageOk(imageUrl(id))))
      reasons.push(`Thiếu file ảnh mẫu của ${plan.name}`);
    if(type&&(type.name!==plan.name||!type.isActive||Number(type.basePrice)<=0))
      reasons.push(`${plan.slug}: tên/trạng thái/giá đã khác bộ demo; không ghi đè`);
    if(type&&type.images.some(x=>x.url.startsWith('/demo-hotels/')&&!localImageOk(x.url)))
      reasons.push(`${plan.name}: có ảnh demo bị thiếu file`);
    if(mode==='publish'){
      if(!type){reasons.push('Thiếu '+plan.name);continue;}
      if(new Set(type.images.map(x=>x.url).filter(localImageOk)).size<2)
        reasons.push(`${plan.name}: thiếu ảnh hợp lệ`);
      if(type.rooms.filter(r=>r.isActive&&r.status===RoomStatus.AVAILABLE).length<plan.count)
        reasons.push(`${plan.name}: thiếu phòng AVAILABLE (cần ${plan.count})`);
    }
  }
  if(mode==='create'){
    const rooms=await db.room.findMany({where:{hotelId:h.id},select:{roomNumber:true,roomTypeId:true}});
    for(const plan of ROOM_PLANS){
      const type=types.find(x=>x.slug===plan.slug);
      for(let i=0;i<plan.count;i++){
        const r=rooms.find(x=>x.roomNumber===roomNumber(plan,i));
        if(r&&r.roomTypeId!==type?.id)reasons.push(`Trùng số phòng ${r.roomNumber} ở hạng khác`);
      }
    }
  }
  return reasons;
}
function descriptionWithNotice(h:HotelRow,c:Candidate){
  return shortDescription(h.name,c.row.city_key,h.description);
}
async function createForHotel(db:Db,c:Candidate,h:HotelRow){
  let hotelImages=0,types=0,rooms=0,roomImages=0;
  const hotelUrls=new Set(h.images.map(x=>x.url));
  let order=Math.max(-1,...h.images.map(x=>x.sortOrder))+1;
  // Không thay ảnh đã có. Chỉ bổ sung những ảnh trong map có file.
  for(const im of c.images){
    if([...hotelUrls].filter(localImageOk).length>=5)break;
    if(hotelUrls.has(im.url))continue;
    await db.hotelImage.create({data:{hotelId:h.id,url:im.url,sortOrder:order++,
      altText:(im.alt_text||'Ảnh minh họa đồ án, không phải ảnh thật').slice(0,255)}});
    hotelUrls.add(im.url);hotelImages++;
  }
  for(const def of ROOM_PLANS){
    const where={hotelId_slug:{hotelId:h.id,slug:def.slug}};
    let type=await db.roomType.findUnique({where});
    if(!type){
      type=await db.roomType.create({data:{
        hotelId:h.id,name:def.name,slug:def.slug,
        description:`DỮ LIỆU DEMO: phòng, giá và ảnh là giả lập; không phải dịch vụ thực tế của ${h.name}.`,
        basePrice:priceFor(c,def),maxAdults:def.maxAdults,maxChildren:def.maxChildren,
        bedType:def.bedType,bedCount:def.bedCount,areaSqm:new Prisma.Decimal(def.areaSqm),isActive:true,
      }});
      types++;
    }
    const existing=await db.roomTypeImage.findMany({where:{roomTypeId:type.id},select:{url:true,sortOrder:true}});
    const urls=new Set(existing.map(x=>x.url));
    let pos=Math.max(-1,...existing.map(x=>x.sortOrder))+1;
    for(const photo of photosFor(c,def)){
      if([...urls].filter(localImageOk).length>=5)break;
      const url=imageUrl(photo);
      if(!urls.has(url)){
        await db.roomTypeImage.create({data:{roomTypeId:type.id,url,sortOrder:pos++,
          altText:`Ảnh minh họa ${def.name} (Pexels), không phải ảnh phòng thật`.slice(0,255)}});
        urls.add(url);roomImages++;
      }
    }
    for(let i=0;i<def.count;i++){
      const number=roomNumber(def,i);
      const existing=await db.room.findUnique({where:{hotelId_roomNumber:{hotelId:h.id,roomNumber:number}}});
      if(existing){
        if(existing.roomTypeId!==type.id)throw new Error(`Trùng phòng ${number}`);
        continue;
      }
      await db.room.create({data:{
        hotelId:h.id,roomTypeId:type.id,roomNumber:number,floor:def.floor,status:RoomStatus.AVAILABLE,
        isActive:true,notes:'PHÒNG DEMO - không phải tồn phòng thực tế',imageUrls:photosFor(c,def).map(imageUrl),
      }});
      rooms++;
    }
  }
  const desc=descriptionWithNotice(h,c);
  if(desc!==h.description)await db.hotel.update({where:{id:h.id},data:{description:desc}});
  return {hotelImages,types,rooms,roomImages};
}
async function applyOne(prisma:PrismaClient,c:Candidate,expected:HotelRow,opt:Options){
  return prisma.$transaction(async tx=>{
    const current=await tx.hotel.findUnique({where:{slug:c.slug},select:hotelSelect});
    if(!current||current.id!==expected.id||current.partnerId!==expected.partnerId)
      throw new Error('Khách sạn/đối tác đã thay đổi sau xem trước');
    const issues=await inspect(tx,c,current,opt.mode);
    if(issues.length)throw new Error(issues.join('; '));
    if(opt.mode==='create')return await createForHotel(tx,c,current);
    const status=opt.mode==='publish'?HotelStatus.ACTIVE:HotelStatus.DRAFT;
    const updated=await tx.hotel.updateMany({where:{id:current.id,status:current.status,partnerId:current.partnerId},
      data:{status,...(opt.mode==='publish'?{description:descriptionWithNotice(current,c)}:{})}});
    if(updated.count!==1)throw new Error('Trạng thái thay đổi đồng thời');
    return {status};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:45000,maxWait:15000});
}
async function main(){
  const opt=parseArgs();assertWriteAllowed(opt);
  const candidates=loadCandidates(opt);
  const url=process.env.DATABASE_URL;
  if(!url)throw new Error('Thiếu DATABASE_URL trong hotel-backend/.env');
  const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  try{
    console.log(`\n${opt.apply?'GHI DB DEMO':'XEM TRƯỚC - KHÔNG GHI DB'} | ${opt.mode.toUpperCase()} | ${opt.all?'READY đã xác minh':'5 khách sạn cũ'}`);
    const current=await prisma.hotel.findMany({where:{slug:{in:candidates.map(c=>c.slug)}},select:hotelSelect});
    const bySlug=new Map(current.map(h=>[h.slug,h]));
    const selected:{candidate:Candidate;hotel:HotelRow}[]=[];
    const skipped:{hotel:string;reason:string}[]=[];
    for(const candidate of candidates){
      const h=bySlug.get(candidate.slug);
      if(!h){skipped.push({hotel:candidate.row.name,reason:'Chưa nhập DB; không tự import'});continue;}
      const target=opt.mode==='hide'?HotelStatus.ACTIVE:HotelStatus.DRAFT;
      if(h.status!==target){skipped.push({hotel:h.name,reason:'Giữ nguyên '+h.status});continue;}
      const reasons=await inspect(prisma,candidate,h,opt.mode);
      if(reasons.length){skipped.push({hotel:h.name,reason:reasons.join('; ')});continue;}
      if(selected.length<opt.limit)selected.push({candidate,hotel:h});
      else skipped.push({hotel:h.name,reason:'Ngoài giới hạn --limit'});
    }
    console.table(selected.map(x=>({hotel:x.hotel.name,slug:x.hotel.slug,status:x.hotel.status})));
    if(skipped.length)console.table(skipped);
    console.log(`Đủ điều kiện: ${selected.length}; bỏ qua: ${skipped.length}.`);
    if(opt.mode==='create')console.log('Tối đa mỗi khách sạn: 3 hạng, 13 phòng, tối đa 15 ảnh hạng; chỉ thêm dữ liệu còn thiếu.');
    if(!opt.apply){console.log('KHÔNG GHI DB. Kiểm tra danh sách trên trước khi xác nhận.');return;}
    let ok=0,failed=0;
    const totals={hotelImages:0,types:0,rooms:0,roomImages:0};
    for(const entry of selected){
      try{
        const result=await applyOne(prisma,entry.candidate,entry.hotel,opt);
        console.log('[OK]',entry.hotel.name,JSON.stringify(result));ok++;
        if('types' in result && typeof result.types==='number'){
          totals.types+=result.types;totals.rooms+=result.rooms!;
          totals.hotelImages+=result.hotelImages!;totals.roomImages+=result.roomImages!;
        }
      }catch(e){
        failed++;console.error('[BỎ QUA]',entry.hotel.name,e instanceof Error?e.message:String(e));
      }
    }
    console.log(`TỔNG KẾT: thành công ${ok}; lỗi ${failed}; bỏ qua ${skipped.length}.`,totals);
    if(failed)process.exitCode=1;
    console.log('Chỉ dùng dữ liệu giả lập cho demo; không nhận đặt phòng hoặc thanh toán thật.');
  }finally{await prisma.$disconnect();}
}
main().catch(e=>{console.error('[DỪNG]',e instanceof Error?e.message:String(e));process.exitCode=1;});
