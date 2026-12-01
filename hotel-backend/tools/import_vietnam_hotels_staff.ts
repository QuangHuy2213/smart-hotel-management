/**
 * VOYNESTA 8-region hotel import + A/B multi-hotel assignments.
 * Reuses the existing Hotel, HotelImage, HotelStaff, PartnerMember tables.
 * DRY RUN by default; every new hotel is DRAFT; never creates rooms/prices.
 * Requires manually verified province_code_db & district_code_db per hotel.
 * Never creates users/partners or reactivates denied staff assignments.
 * Run in hotel-backend: npx tsx tools/import_vietnam_hotels_staff.ts --inspect
 * npx tsx tools/import_vietnam_hotels_staff.ts --limit 20
 * $env:VOYNESTA_DEMO_IMPORT='YES'; npx tsx tools/import_vietnam_hotels_staff.ts --apply
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  HotelStatus, PartnerStatus, Prisma, PrismaClient, UserRole, UserStatus,
} from '../src/generated/prisma/client.js';

type StaffKey = 'A' | 'B';
type HotelRecord = {
  osm_key: string;
  osm_url?: string;
  name: string;
  city_key: string;
  city: string;
  province: string;
  latitude: number;
  longitude: number;
  address_provisional?: string;
  phone_unverified?: string;
  email_unverified?: string;
  stars_osm?: string;
  province_code_db?: string;
  district_code_db?: string;
  location_review?: string;
  data_review?: string;
  staff_key: StaffKey;
  suggested_hotel_status?: string;
  photo_review?: string;
  image_url_verified?: string;
  image_license?: string;
  image_author?: string;
  image_credit_url?: string;
  approved_photos?: {
    image_url?: string;
    file_page?: string;
    author?: string;
    license?: string;
    verified_by_user?: boolean;
  }[];
};
type Payload = { data_type: string; records: HotelRecord[] };
type StaffSpec = { email: string; partnerCode: string };
type StaffContext = StaffSpec & { userId: string; partnerId: string };
type Plan = {
  record: HotelRecord;
  slug: string;
  staff: StaffContext;
  provinceCode: string;
  districtCode: string;
};
const VALID_CITIES = new Set(['hcm','hanoi','danang','dalat','nhatrang','phuquoc','hue','hoian']);
const LOCATION_PROVINCE_HINTS: Record<string, string[]> = {
  hcm:['ho chi minh','sai gon'],
  hanoi:['ha noi'],
  danang:['da nang'],
  dalat:['lam dong'],
  nhatrang:['khanh hoa'],
  phuquoc:['kien giang','an giang'],
  hue:['hue'],
  hoian:['quang nam','da nang'],
};

function normalize(x: string) {
  return (x || '').toLocaleLowerCase('vi-VN').normalize('NFD')
    .replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d')
    .replace(/[^a-z0-9]+/g,' ').trim();
}
function slugFor(record: HotelRecord) {
  if (!VALID_CITIES.has(record.city_key) || !/^(node|way|relation)\/\d+$/.test(record.osm_key))
    throw new Error(`OSM/city key không hợp lệ: ${record.city_key}/${record.osm_key}`);
  return `vn-osm-${record.city_key}-${record.osm_key.replace('/','-')}`;
}
function getOptions() {
  const a = process.argv.slice(2);
  const staff: Partial<Record<StaffKey, StaffSpec>> = {};
  const config = {
    inspect:false, apply:false, limit:120,
    input:'data/imports/vietnam/prepared/VOYNESTA_VIETNAM_READY.json',
    staff,
  };
  for (let i=0;i<a.length;i++) {
    const opt=a[i];
    if (opt==='--inspect') config.inspect=true;
    else if (opt==='--apply') config.apply=true;
    else if (opt==='--input') config.input=a[++i]||'';
    else if (opt==='--limit') config.limit=Number(a[++i]);
    else if (opt==='--staff-a' || opt==='--staff-b') {
      const key: StaffKey=opt==='--staff-a'?'A':'B';
      const value=a[++i]||'';
      const pos=value.lastIndexOf(':');
      if (pos<=0 || pos===value.length-1) throw new Error(`${opt} phải là EMAIL:PARTNER_CODE`);
      staff[key]={email:value.slice(0,pos).trim(),partnerCode:value.slice(pos+1).trim()};
    } else throw new Error(`Tham số không hợp lệ: ${opt}`);
  }
  if (!Number.isSafeInteger(config.limit)||config.limit<=0 || config.limit>120)
    throw new Error('--limit phải là số nguyên từ 1 đến 120');
  for (const k of ['A','B'] as StaffKey[]) {
    const email=process.env[`SEED_STAFF_${k}_EMAIL`];
    if (!staff[k] && email) staff[k]={email:email.trim(),partnerCode:`SEED_PARTNER_${k}`};
  }
  return config;
}
function phone(value?: string) {
  const x=(value||'').split(/[;,]/)[0].trim();
  return x.length<=20 && /^[\d+(). \-]+$/.test(x) && x ? x : null;
}
function email(value?: string) {
  const x=(value||'').trim();
  return x.length<=255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x) ? x : null;
}
function stars(value?:string) {
  const x=Number(value);
  return Number.isInteger(x)&&x>=0&&x<=5 ? x:0;
}
function distanceKm(a:{latitude: Prisma.Decimal|null;longitude:Prisma.Decimal|null},b:HotelRecord) {
  if (a.latitude===null || a.longitude===null) return Infinity;
  const ay=Number(a.latitude), ax=Number(a.longitude), rad=Math.PI/180;
  const dLat=(ay-b.latitude)*rad,dLon=(ax-b.longitude)*rad;
  const k=Math.sin(dLat/2)**2+Math.cos(ay*rad)*Math.cos(b.latitude*rad)*Math.sin(dLon/2)**2;
  return 2*6371*Math.asin(Math.min(1,Math.sqrt(k)));
}
function photos(record: HotelRecord) {
  const urls:{url:string;altText:string}[]=[];
  const seen=new Set<string>();
  const verified=(record.approved_photos||[]).filter(x=>x.verified_by_user===true);
  if (record.photo_review==='DA_XAC_MINH_ANH' && record.image_url_verified &&
      record.image_license && record.image_credit_url) {
    verified.unshift({ image_url:record.image_url_verified, license:record.image_license,
      author:record.image_author, file_page:record.image_credit_url,verified_by_user:true });
  }
  for (const x of verified) {
    const url=x.image_url||'';
    if (!/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\//i.test(url))continue;
    if (!x.license || !x.file_page?.startsWith('https://commons.wikimedia.org/') || seen.has(url))continue;
    seen.add(url);
    urls.push({url,altText:`Ảnh ${record.name} • ${x.author||'Tác giả tại Wikimedia Commons'} • ${x.license} • ${x.file_page}`.slice(0,255)});
  }
  return urls.slice(0,6);
}
async function inspect(prisma:PrismaClient) {
  const [staff, partners, provinces]=await Promise.all([
    prisma.user.findMany({where:{role:UserRole.STAFF,status:UserStatus.ACTIVE},
      select:{email:true,fullName:true,hotelAssignments:{where:{isActive:true},select:{hotelId:true}}},take:100}),
    prisma.partner.findMany({where:{status:PartnerStatus.APPROVED},select:{code:true,name:true,
      members:{where:{isActive:true},select:{user:{select:{email:true}}}}},take:100}),
    prisma.province.findMany({include:{districts:{select:{code:true,name:true},orderBy:{name:'asc'}}},orderBy:{name:'asc'}}),
  ]);
  console.log('STAFF ACTIVE:');console.table(staff.map(x=>({email:x.email,name:x.fullName,hotels:x.hotelAssignments.length})));
  console.log('PARTNER APPROVED:');console.table(partners.map(x=>({code:x.code,name:x.name,members:x.members.map(m=>m.user.email).join(' | ')})));
  console.log('MÃ TỈNH / HUYỆN / PHƯỜNG ĐANG TỒN TẠI TRONG DB:');
  for (const province of provinces) {
    const name=normalize(province.name);
    if (!Object.values(LOCATION_PROVINCE_HINTS).flat().some(x=>name.includes(x)))continue;
    console.log(`${province.name} [province_code_db=${province.code}]:`);
    console.table(province.districts.map(d=>({district_code_db:d.code,name:d.name})));
  }
  console.log('Không tự gán một mã phường/quận chung cho mọi khách sạn; kiểm tra địa chỉ từng dòng CSV.');
}
async function staffContext(prisma:PrismaClient,key:StaffKey,spec?:StaffSpec):Promise<StaffContext> {
  if (!spec?.email || !spec.partnerCode)
    throw new Error(`Thiếu STAFF ${key}. Đặt SEED_STAFF_${key}_EMAIL hoặc --staff-${key.toLowerCase()} EMAIL:PARTNER_CODE`);
  const user=await prisma.user.findUnique({where:{email:spec.email}});
  if (!user || user.role!==UserRole.STAFF || user.status!==UserStatus.ACTIVE)
    throw new Error(`STAFF ${key} không tồn tại hoặc không ACTIVE`);
  const partner=await prisma.partner.findUnique({where:{code:spec.partnerCode}});
  if (!partner || partner.status!==PartnerStatus.APPROVED)
    throw new Error(`Partner ${spec.partnerCode} không tồn tại hoặc chưa APPROVED`);
  const member=await prisma.partnerMember.findUnique({
    where:{partnerId_userId:{partnerId:partner.id,userId:user.id}},
  });
  if (!member?.isActive)throw new Error(`STAFF ${key} không có membership ACTIVE trong ${partner.code}`);
  return {...spec,userId:user.id,partnerId:partner.id};
}
async function locationCheck(prisma:PrismaClient,rows:Plan[]) {
  const byCode=new Map<string,Set<string>>();
  for (const row of rows) {
    const name=`${row.provinceCode}|${row.districtCode}`;
    if (!byCode.has(name))byCode.set(name,new Set());
    byCode.get(name)!.add(row.record.city_key);
  }
  for (const [value,keys] of byCode) {
    const [provinceCode,districtCode]=value.split('|');
    const d=await prisma.district.findUnique({where:{code_provinceCode:{code:districtCode,provinceCode}},
      include:{province:{select:{name:true}}}});
    if (!d) throw new Error(`Mã tỉnh/huyện không có trong DB: ${value}`);
    for (const cityKey of keys) {
      const province=normalize(d.province.name);
      if (!LOCATION_PROVINCE_HINTS[cityKey]?.some(hint=>province.includes(hint)))
        throw new Error(`${value}: địa điểm ${cityKey} không khớp tỉnh ${d.province.name}; kiểm tra mã DB`);
    }
  }
}
async function run() {
  const options=getOptions();
  if(options.apply && process.env.NODE_ENV==='production')throw new Error('Cấm import data demo trong production');
  if(options.apply && process.env.VOYNESTA_DEMO_IMPORT!=='YES')
    throw new Error('Chỉ cho ghi DB khi VOYNESTA_DEMO_IMPORT=YES và --apply');
  const url=process.env.DATABASE_URL;
  if(!url)throw new Error('Thiếu DATABASE_URL tại hotel-backend/.env');
  const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  try {
    await prisma.$connect();
    if(options.inspect){await inspect(prisma);return;}
    const payload:Payload=JSON.parse(readFileSync(resolve(options.input),'utf8'));
    if(payload.data_type!=='VOYNESTA_VIETNAM_STAGING_NOT_VERIFIED'||!Array.isArray(payload.records))
      throw new Error('Sai định dạng VOYNESTA_VIETNAM_READY.json');
    const source=payload.records.slice(0,options.limit);
    const uniqueKeys=new Set<string>();
    for (const row of source) {
      if(uniqueKeys.has(row.osm_key))throw new Error(`Trùng mã OSM ${row.osm_key}`);
      uniqueKeys.add(row.osm_key);
      if(!['A','B'].includes(row.staff_key)||!VALID_CITIES.has(row.city_key) ||
          !Number.isFinite(row.latitude)||!Number.isFinite(row.longitude))
        throw new Error(`Dữ liệu record lỗi: ${row.osm_key}`);
    }
    const staff:Record<StaffKey,StaffContext>={
      A:await staffContext(prisma,'A',options.staff.A),
      B:await staffContext(prisma,'B',options.staff.B),
    };
    const notReviewed=source.filter(r=>r.location_review!=='DA_XAC_MINH'
      || !r.province_code_db?.trim() || !r.district_code_db?.trim());
    console.log(`Đã đọc ${source.length} khách sạn từ staging. Chưa duyệt địa giới: ${notReviewed.length}.`);
    if(notReviewed.length)console.table(notReviewed.slice(0,12).map(r=>({name:r.name,city:r.city,osm:r.osm_key})));
    const plan=source.filter(r=>r.location_review==='DA_XAC_MINH' && r.province_code_db?.trim() && r.district_code_db?.trim())
      .map(r=>({record:r,slug:slugFor(r),staff:staff[r.staff_key],
        provinceCode:r.province_code_db!.trim(),districtCode:r.district_code_db!.trim()}));
    if(plan.some(p=>p.record.suggested_hotel_status!=='DRAFT'))
      throw new Error('Nguồn yêu cầu status khác DRAFT: ngừng để tránh mở công khai khách sạn chưa xác minh');
    if(!plan.length){console.log('CHƯA CÓ BẢN GHI ĐỦ ĐIỀU KIỆN IMPORT. Điền mã tỉnh/huyện + location_review=DA_XAC_MINH trong CSV rồi merge-reviews.');return;}
    await locationCheck(prisma,plan);
    const existing=await prisma.hotel.findMany({where:{OR:[
      {slug:{in:plan.map(p=>p.slug)}},
      {provinceCode:{in:[...new Set(plan.map(p=>p.provinceCode))]}},
    ]},select:{id:true,name:true,slug:true,partnerId:true,latitude:true,longitude:true}});
    const bySlug=new Map(existing.map(h=>[h.slug,h]));
    const ready:Plan[]=[];
    const skipped:{hotel:string;reason:string}[]=[];
    for(const item of plan) {
      const same=bySlug.get(item.slug);
      if(same && same.partnerId!==item.staff.partnerId) {
        skipped.push({hotel:item.record.name,reason:'Hotel đang thuộc Partner khác'});continue;
      }
      if(!same && existing.some(e=>e.slug!==item.slug && normalize(e.name)===normalize(item.record.name)
        && distanceKm(e,item.record)<0.18)) {
        skipped.push({hotel:item.record.name,reason:'Trùng tên và vị trí với Hotel hiện có'});continue;
      }
      ready.push(item);
    }
    console.log(options.apply?'CHẾ ĐỘ GHI THẬT (DEMO DB)':'CHẾ ĐỘ XEM TRƯỚC, KHÔNG GHI DB');
    console.table(['A','B'].map(k=>({staff:k,email:staff[k as StaffKey].email,
      hotelCount:ready.filter(p=>p.record.staff_key===k).length,
      newCount:ready.filter(p=>p.record.staff_key===k&&!bySlug.has(p.slug)).length})));
    console.log('Số record bỏ qua:',skipped.length, skipped.slice(0,10));
    if(!options.apply){console.log('Mọi khách sạn mới sẽ là DRAFT. Để ghi: VOYNESTA_DEMO_IMPORT=YES + --apply.');return;}
    let created=0,assigned=0,photosCreated=0,unchanged=0,failed=0;
    for(const item of ready) {
      try {
        const result=await prisma.$transaction(async tx=>{
          const member=await tx.partnerMember.findUnique({
            where:{partnerId_userId:{partnerId:item.staff.partnerId,userId:item.staff.userId}},
            include:{user:{select:{role:true,status:true}},partner:{select:{status:true}}},
          });
          if(!member?.isActive||member.user.role!==UserRole.STAFF||member.user.status!==UserStatus.ACTIVE||member.partner.status!==PartnerStatus.APPROVED)
            throw new Error('Quyền STAFF không còn hợp lệ');
          let hotel=await tx.hotel.findUnique({where:{slug:item.slug}});
          let isNew=false;
          if(!hotel){
            hotel=await tx.hotel.create({data:{
              partnerId:item.staff.partnerId,
              provinceCode:item.provinceCode,districtCode:item.districtCode,
              name:item.record.name.trim().slice(0,180),slug:item.slug,
              description:`[DỮ LIỆU THAM KHẢO / DEMO — CHƯA XÁC MINH ĐỐI TÁC]\nNguồn OpenStreetMap contributors (ODbL): ${item.record.osm_url||''}\nĐịa chỉ/điện thoại/sao có thể lỗi thời. Không có phòng, giá và tình trạng nhận đặt phòng thật.`,
              addressLine:(item.record.address_provisional?.trim()||item.record.city).slice(0,255),
              latitude:new Prisma.Decimal(item.record.latitude),
              longitude:new Prisma.Decimal(item.record.longitude),
              phone:phone(item.record.phone_unverified),email:email(item.record.email_unverified),
              starRating:stars(item.record.stars_osm),
              checkInTime:new Date('1970-01-01T14:00:00.000Z'),
              checkOutTime:new Date('1970-01-01T12:00:00.000Z'),
              status:HotelStatus.DRAFT,
            }});
            isNew=true;
          } else if(hotel.partnerId!==item.staff.partnerId)throw new Error('Hotel thuộc Partner khác');
          const assignment=await tx.hotelStaff.findUnique({
            where:{hotelId_userId:{hotelId:hotel.id,userId:item.staff.userId}},
          });
          if(assignment&&!assignment.isActive)throw new Error('Assignment trước đã bị vô hiệu, không tự kích hoạt');
          if(!assignment)await tx.hotelStaff.create({data:{
            hotelId:hotel.id,userId:item.staff.userId,isActive:true,
            position:'Nhân viên quản lý dữ liệu khách sạn demo',
          }});
          const imageUrls=photos(item.record);
          let nImage=0;
          if(imageUrls.length){
            const present=new Set((await tx.hotelImage.findMany({where:{hotelId:hotel.id},select:{url:true}})).map(x=>x.url));
            for(const img of imageUrls)if(!present.has(img.url)) {
              await tx.hotelImage.create({data:{hotelId:hotel.id,url:img.url,altText:img.altText,sortOrder:nImage}});
              present.add(img.url);nImage++;
            }
          }
          return {isNew,assigned:!assignment,images:nImage};
        },{timeout:15000});
        created+=Number(result.isNew);assigned+=Number(result.assigned);photosCreated+=result.images;
        unchanged+=Number(!result.isNew);
        console.log('OK',item.slug,'→',item.staff.email,'DRAFT');
      } catch(e) {
        failed++;
        console.error('SKIP',item.slug,e instanceof Error?e.message:'Không rõ lỗi');
      }
    }
    console.log('TỔNG KẾT: mới',created,'giữ cũ',unchanged,'gán STAFF',assigned,'ảnh',photosCreated,'lỗi',failed);
    console.log('Không tạo RoomType/Room, không tự đổi ACTIVE; giữ khách sạn demo đặt phòng hiện có.');
  } finally {await prisma.$disconnect();}
}
run().catch(e=>{console.error('DỪNG IMPORT:',e instanceof Error?e.message:'Lỗi không xác định');process.exitCode=1;});
