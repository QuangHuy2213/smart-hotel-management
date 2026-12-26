import { BadRequestException, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import {createHash} from 'node:crypto';
import type {PrismaService} from '../prisma/prisma.service.js';
import {bookableHotelWhere} from '../hotel-access/hotel-booking-policy.js';
import {ML_ROOM_WHERE} from './ml-data-source.js';

export async function demoCatalog(prisma:PrismaService){
  const rows=await prisma.hotel.findMany({
    where:{...bookableHotelWhere(),roomTypes:{some:ML_ROOM_WHERE}},
    orderBy:[{reviewCount:'desc'},{averageRating:'desc'},{id:'asc'}],take:108,
    select:{id:true,name:true,districtCode:true,starRating:true,provinceCode:true,province:{select:{name:true}},
      images:{orderBy:[{sortOrder:'asc'},{id:'asc'}],take:1,select:{url:true}},
      amenities:{select:{amenityId:true,amenity:{select:{name:true}}}},
      roomTypes:{where:ML_ROOM_WHERE,orderBy:[{basePrice:'asc'},{id:'asc'}],select:{basePrice:true,amenities:{select:{amenityId:true,amenity:{select:{name:true}}}}}}
    }
  });
  const districts:string[]=[],places:string[]=[],features:string[]=[],placeCodes:string[]=[],ids:string[]=[];
  const hotels=rows.slice(0,107).sort((a,b)=>a.id.localeCompare(b.id)).map(h=>{
    if(!placeCodes.includes(h.provinceCode)){placeCodes.push(h.provinceCode);places.push(h.province.name);}
    const district=h.districtCode;
    if(!districts.includes(district))districts.push(district);
    const all=new Map(h.amenities.map(a=>[a.amenityId,a]));
    for(const room of h.roomTypes)for(const a of room.amenities)all.set(a.amenityId,a);
    const amenities=[...all.values()].sort((a,b)=>a.amenityId.localeCompare(b.amenityId)).map(a=>{
      if(!ids.includes(a.amenityId)){ids.push(a.amenityId);features.push(a.amenity.name);}
      return ids.indexOf(a.amenityId);
    });
    const price=Number(h.roomTypes[0]?.basePrice);
    if(!Number.isFinite(price)||price<0) throw new ConflictException('Giá phòng thay đổi. Vui lòng thử lại.');
    const url=h.images[0]?.url??'';
    const roomOnly=amenities.filter(idx=>!h.amenities.some(a=>a.amenityId===ids[idx]));
    return {id:h.id,roomOnly,zone:districts.indexOf(district),stars:h.starRating,name:h.name,photo:/^(https:\/\/|\/(?!\/))/.test(url)?url:null,price,province:placeCodes.indexOf(h.provinceCode),amenities};
  });
  const catalog=hotels.map(({price,province,amenities,zone,stars})=>({price,province,amenities,zone,stars}));
  const version=createHash('sha256').update(JSON.stringify([rows.slice(0,107).map(h=>h.id),catalog])).digest('hex');
  const audit=hotels.map(h=>({name:h.name,hotel:h.amenities.length-h.roomOnly.length,room:h.roomOnly.length}));
  return {audit,hotels,catalog,places,features,version,count:hotels.length,extra:rows.length>107};
}

export async function runSyntheticV3(prisma:PrismaService,body:unknown) {
  if(!body || typeof body!=='object')throw new BadRequestException('Thiếu tham số mô phỏng.');
  const {users,seed,version}=body as Record<string,unknown>;
  if(typeof users!=='number'||![30,60,100,150,200].includes(users)||typeof seed!=='number'||!Number.isInteger(seed)||seed<0||seed>2147483647)
    throw new BadRequestException('Số hồ sơ hoặc mã mẫu không hợp lệ.');
  const snapshot=await demoCatalog(prisma);
  if(snapshot.count!==107||version!==snapshot.version)throw new ConflictException('Danh mục đã thay đổi hoặc chưa đủ 107 khách sạn. Hãy tải lại danh mục.');
  const {hotels,catalog,places,features}=snapshot;
  const secret = process.env.ML_SERVICE_SECRET ?? '';
  const url = process.env.ML_SERVICE_URL?.trim() ?? '';
  if (!URL.canParse(url) || secret.length < 32) {
    throw new ServiceUnavailableException('Kiểm tra ML_SERVICE_URL và ML_SERVICE_SECRET trên backend.');
  }
  const base = new URL(url);
  const local = process.env.NODE_ENV !== 'production' && base.protocol === 'http:' &&
    ['localhost','127.0.0.1'].includes(base.hostname);
  if ((!local && base.protocol !== 'https:') || base.username || base.password ||
      base.pathname !== '/' || base.search || base.hash) {
    throw new ServiceUnavailableException('Địa chỉ dịch vụ ML không hợp lệ.');
  }
  try {
    const res = await fetch(new URL('/demo-v3',base), {
      method:'POST', redirect:'error', body:JSON.stringify({users,seed,catalog}),headers:{'Content-Type':'application/json',Authorization:'Bearer '+secret},
      signal:AbortSignal.timeout(125000),
    });
    if (res.status === 409) throw new ConflictException('Đang có lượt mô phỏng khác. Vui lòng thử lại sau.');
    if (res.status === 404) throw new ServiceUnavailableException('Dịch vụ Python chưa có /demo-v3. Hãy cập nhật hotel-ml.');
    if (res.status === 403) throw new ServiceUnavailableException('Kiểm tra khóa kết nối giữa backend và ML.');
    if (res.status===422) throw new ConflictException('Mẫu chưa đủ hồ sơ hợp lệ. Hãy tăng số khách hoặc đổi mã mẫu.');
    if (!res.ok) throw new Error('ML unavailable');
    const r = await res.json() as Record<string,unknown>;
    if (r.source !== 'synthetic' || r.schemaVersion !== 3 || r.status !== 'ok' ||
        !Array.isArray(r.profiles) || r.profiles.length !== users || r.seed!==seed || r.catalogHotels!==107 || r.users!==users || !r.metrics) throw new Error('Bad demo');
    return {...r,hotels,places,features,version};
  } catch (error) {
    if (error instanceof ConflictException || error instanceof ServiceUnavailableException) throw error;
    throw new ServiceUnavailableException('Không chạy được mô phỏng. Kiểm tra dịch vụ ML và thử lại.');
  }
}
