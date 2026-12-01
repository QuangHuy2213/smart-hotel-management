/**
 * VOYNESTA - GIAI DOAN 8/9: TẠO 5 KHÁCH SẠN DEMO CÓ PHÒNG VÀ HIỂN THỊ TRANG CHỦ
 * Chỉ tác động vào 5 khách sạn OSM được chọn chính xác theo tên + tiền tố slug.
 * Không phụ thuộc mô tả có chứa chữ DEMO (cho phép chỉnh mô tả hiển thị).
 *
 * Tại hotel-backend:
 *   npx tsx tools/tao_5_khach_san_demo.ts --create            (preview)
 *   VOYNESTA_DEMO_ROOMS=YES npx tsx tools/tao_5_khach_san_demo.ts --create --apply
 *   npx tsx tools/tao_5_khach_san_demo.ts --publish           (preview)
 *   VOYNESTA_DEMO_PUBLISH=LOCAL_ONLY npx tsx tools/tao_5_khach_san_demo.ts --publish --apply
 *   npx tsx tools/tao_5_khach_san_demo.ts --hide              (preview)
 *   VOYNESTA_DEMO_PUBLISH=LOCAL_ONLY npx tsx tools/tao_5_khach_san_demo.ts --hide --apply
 *
 * GIÁ/PHÒNG/ẢNH ĐỀU LÀ GIẢ LẬP. Chỉ dùng trên hệ thống demo không mở cho khách thật.
 */
import 'dotenv/config';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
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

function parseArgs(): {mode:Mode; apply:boolean} {
  const args=process.argv.slice(2);
  const found=args.filter(v=>['--create','--publish','--hide'].includes(v));
  if(found.length!==1 || args.some(v=>!['--create','--publish','--hide','--apply'].includes(v)) ||
    args.filter(v=>v==='--apply').length>1) {
    throw new Error('Cú pháp: --create | --publish | --hide (tùy chọn --apply)');
  }
  return {mode:found[0].slice(2) as Mode,apply:args.includes('--apply')};
}
function assertWriteAllowed(mode:Mode, apply:boolean) {
  if(!apply) return;
  if(process.env.NODE_ENV==='production') throw new Error('CẤM chạy trên NODE_ENV=production');
  if(mode==='create' && process.env.VOYNESTA_DEMO_ROOMS!=='YES')
    throw new Error('Thiếu VOYNESTA_DEMO_ROOMS=YES, chưa ghi database');
  if(mode!=='create' && process.env.VOYNESTA_DEMO_PUBLISH!=='LOCAL_ONLY')
    throw new Error('Thiếu VOYNESTA_DEMO_PUBLISH=LOCAL_ONLY, chưa đổi trạng thái khách sạn');
}
function imageUrl(photoId:number):string {return `/demo-hotels/pexels-${photoId}.jpg`;}
function checkImageFiles() {
  const imageRoot=resolve(process.cwd(),'..','hotel-frontend','public','demo-hotels');
  const missing:string[]=[];
  for(const plan of ROOM_PLANS) for(const id of plan.photos) {
    const file=resolve(imageRoot,`pexels-${id}.jpg`);
    try {if(statSync(file).size<15_000)missing.push(file);} catch {missing.push(file);}
  }
  if(missing.length)throw new Error(`Thiếu/ảnh không hợp lệ trong frontend/public/demo-hotels:\n${missing.join('\n')}`);
}
function getRoomNumber(plan:SampleRoom, index:number) {
  return `DM${plan.floor}${String(index+1).padStart(2,'0')}`;  // DM101..DM105 etc.
}

type SelectedHotel = Awaited<ReturnType<typeof pickHotels>>[number];
async function pickHotels(prisma:PrismaClient) {
  const chosen=[];
  for(const spec of SITES) {
    const hotels=await prisma.hotel.findMany({where:{
      name:spec.name, slug:{startsWith:`vn-osm-${spec.city}-`},
      status:{in:[HotelStatus.DRAFT,HotelStatus.ACTIVE]},
    },select:{id:true,name:true,slug:true,description:true,partnerId:true,status:true,
      partner:{select:{status:true}},images:{select:{url:true}},
    }});
    if(hotels.length!==1)throw new Error(`${spec.name}: yêu cầu chính xác 1 khách sạn OSM; tìm thấy ${hotels.length}. Không tự chọn khách sạn khác.`);
    const hotel=hotels[0];
    if(!hotel.slug.startsWith(`vn-osm-${spec.city}-`) || !hotel.partnerId ||
      hotel.partner?.status!==PartnerStatus.APPROVED)
      throw new Error(`${hotel.name}: không khớp dữ liệu mẫu hoặc Partner chưa APPROVED`);
    if(!hotel.images.length) throw new Error(`${hotel.name}: chưa có ảnh khách sạn`);
    const links=await prisma.hotelStaff.findMany({where:{hotelId:hotel.id,isActive:true},select:{userId:true}});
    if(!links.length)throw new Error(`${hotel.name}: chưa có STAFF đang được gán`);
    const valid=await prisma.partnerMember.findFirst({where:{
      partnerId:hotel.partnerId,isActive:true,userId:{in:links.map(x=>x.userId)},
      user:{is:{role:UserRole.STAFF,status:UserStatus.ACTIVE}},
    },select:{id:true}});
    if(!valid)throw new Error(`${hotel.name}: không có STAFF ACTIVE thuộc Partner`);
    chosen.push(hotel);
  }
  return chosen;
}

function formatTable(rows:{hotel:string;status:string;types:number;rooms:number;images:number}[]){
  console.table(rows);
}
async function brief(prisma:PrismaClient, chosen:SelectedHotel[]) {
  const rows=[];
  for(const h of chosen) {
    const types=await prisma.roomType.findMany({where:{hotelId:h.id,slug:{in:ROOM_PLANS.map(p=>p.slug)}},
      select:{id:true,slug:true,isActive:true,basePrice:true,
        images:{select:{url:true}},rooms:{select:{id:true,isActive:true,status:true}}}});
    rows.push({hotel:h.name,status:h.status,types:types.length,
      rooms:types.reduce((sum,x)=>sum+x.rooms.length,0),images:types.reduce((sum,x)=>sum+x.images.length,0)});
  }
  formatTable(rows);
}

async function createForHotel(prisma:PrismaClient, hotel:SelectedHotel):Promise<{types:number;rooms:number;images:number}> {
  if(hotel.status!==HotelStatus.DRAFT) throw new Error(`${hotel.name} không còn DRAFT; không tự thêm phòng`);
  return prisma.$transaction(async tx=>{
    const check=await tx.hotel.findUnique({where:{id:hotel.id},select:{status:true,partnerId:true}});
    if(check?.status!==HotelStatus.DRAFT || check.partnerId!==hotel.partnerId)
      throw new Error('Hotel đã thay đổi trong lúc tạo phòng');
    let types=0,rooms=0,images=0;
    for(const def of ROOM_PLANS) {
      const where={hotelId_slug:{hotelId:hotel.id,slug:def.slug}};
      let roomType=await tx.roomType.findUnique({where});
      if(roomType) {
        if(roomType.name!==def.name || String(roomType.basePrice)!==def.price || !roomType.isActive)
          throw new Error(`Hạng ${def.slug} tồn tại với thông tin khác. Không ghi đè.`);
      } else {
        roomType=await tx.roomType.create({data:{hotelId:hotel.id,name:def.name,slug:def.slug,
          description:`DỮ LIỆU DEMO: phòng, giá và ảnh đều là thông tin giả lập để thử nghiệm VOYNESTA; không phải dịch vụ lưu trú thực tế của ${hotel.name}.`,
          basePrice:new Prisma.Decimal(def.price),maxAdults:def.maxAdults,maxChildren:def.maxChildren,
          bedType:def.bedType,bedCount:def.bedCount,areaSqm:new Prisma.Decimal(def.areaSqm),isActive:true,
        }});
        types++;
      }
      const imagesAlready=await tx.roomTypeImage.findMany({where:{roomTypeId:roomType.id},select:{url:true}});
      const urls=new Set(imagesAlready.map(x=>x.url));
      for(let j=0;j<def.photos.length;j++){
        const url=imageUrl(def.photos[j]);
        if(!urls.has(url)) {
          await tx.roomTypeImage.create({data:{roomTypeId:roomType.id,url,sortOrder:j,
            altText:`Ảnh minh họa phòng ${def.name} (Pexels) - không phải ảnh phòng thật của ${hotel.name}`.slice(0,255),
          }});
          images++;
        }
      }
      for(let i=0;i<def.count;i++){
        const roomNumber=getRoomNumber(def,i);
        const exists=await tx.room.findUnique({where:{hotelId_roomNumber:{hotelId:hotel.id,roomNumber}}});
        if(exists) {
          if(exists.roomTypeId!==roomType.id) throw new Error(`Phòng ${roomNumber} thuộc hạng phòng khác; không sửa dữ liệu hiện có.`);
          continue;
        }
        await tx.room.create({data:{hotelId:hotel.id,roomTypeId:roomType.id,roomNumber,
          floor:def.floor,status:RoomStatus.AVAILABLE,isActive:true,
          notes:'PHÒNG DEMO - không phải tồn phòng thực tế của khách sạn',
          imageUrls:def.photos.map(imageUrl),
        }});
        rooms++;
      }
    }
    return {types,rooms,images};
  },{timeout:30000,maxWait:10000});
}

async function readyForPublish(prisma:PrismaClient, hotel:SelectedHotel): Promise<string[]> {
  const reasons:string[]=[];
  const list=await prisma.roomType.findMany({where:{hotelId:hotel.id,slug:{in:ROOM_PLANS.map(x=>x.slug)}},
    select:{slug:true,isActive:true,images:{select:{url:true}},rooms:{select:{isActive:true,status:true}}}});
  for(const plan of ROOM_PLANS) {
    const type=list.find(x=>x.slug===plan.slug);
    if(!type) {reasons.push(`Thiếu ${plan.name}`);continue;}
    if(!type.isActive) reasons.push(`${plan.name} chưa kích hoạt`);
    if(type.images.length<2)reasons.push(`${plan.name} thiếu ảnh`);
    if(type.rooms.filter(r=>r.isActive && r.status===RoomStatus.AVAILABLE).length<plan.count)
      reasons.push(`${plan.name}: thiếu phòng AVAILABLE (cần ${plan.count})`);
  }
  return reasons;
}
async function publish(prisma:PrismaClient,hotel:SelectedHotel) {
  const reasons=await readyForPublish(prisma,hotel);
  if(reasons.length)throw new Error(`${hotel.name}: ${reasons.join('; ')}`);
  if(hotel.status===HotelStatus.ACTIVE) return false;
  const res=await prisma.hotel.updateMany({where:{id:hotel.id,status:HotelStatus.DRAFT},data:{status:HotelStatus.ACTIVE}});
  if(res.count!==1)throw new Error(`${hotel.name}: thay đổi trạng thái đồng thời; cần chạy lại xem trước`);
  return true;
}
async function hide(prisma:PrismaClient, hotel:SelectedHotel) {
  if(hotel.status===HotelStatus.DRAFT)return false;
  const openBookings=await prisma.booking.count({where:{hotelId:hotel.id,
    status:{in:[BookingStatus.CONFIRMED,BookingStatus.CHECKED_IN,BookingStatus.PENDING_PAYMENT]}}});
  if(openBookings>0)throw new Error(`${hotel.name}: đang có ${openBookings} booking mở; không tự ẩn`);
  const res=await prisma.hotel.updateMany({where:{id:hotel.id,status:HotelStatus.ACTIVE},data:{status:HotelStatus.DRAFT}});
  if(res.count!==1)throw new Error(`${hotel.name}: không đổi trạng thái (có thể đã thay đổi)`);
  return true;
}

async function main(){
  const {mode,apply}=parseArgs();
  assertWriteAllowed(mode,apply);
  const url=process.env.DATABASE_URL;
  if(!url) throw new Error('Thiếu DATABASE_URL trong hotel-backend/.env');
  if(mode==='create')checkImageFiles();
  const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  try {
    await prisma.$connect();
    const selected=await pickHotels(prisma);
    console.log(`\nVOYNESTA | ${mode.toUpperCase()} | ${apply?'GHI DATABASE':'XEM TRƯỚC - KHÔNG GHI'} | 5 khách sạn OSM demo`);
    await brief(prisma,selected);
    if(!apply) {
      if(mode==='create')console.log('DỰ KIẾN: 15 hạng phòng, 65 phòng vật lý, 45 ảnh hạng phòng (chỉ tạo bản ghi chưa tồn tại).');
      else if(mode==='publish') {
        for(const h of selected) {
          const errors=await readyForPublish(prisma,h);
          console.log(`${h.name}: ${errors.length?'CHƯA SẴN SÀNG - '+errors.join('; '):'ĐỦ ĐIỀU KIỆN HIỂN THỊ'}`);
        }
      } else console.log('Xem trước trả các khách sạn này về DRAFT; không thay đổi dữ liệu phòng.');
      console.log('CHƯA GHI SUPABASE. Chỉ chạy bước BAT khi đã kiểm tra.');return;
    }
    // Tiền kiểm toàn bộ 5 khách sạn: tránh đổi ACTIVE/DRAFT một phần
    // nếu khách sạn phía sau chưa đủ điều kiện.
    if(mode==='publish') {
      const problems:string[]=[];
      for(const hotel of selected) {
        const reasons=await readyForPublish(prisma,hotel);
        if(reasons.length)problems.push(`${hotel.name}: ${reasons.join('; ')}`);
      }
      if(problems.length)throw new Error(`Chưa cho kích hoạt vì dữ liệu chưa đầy đủ:\n${problems.join('\n')}`);
    }
    if(mode==='hide') {
      for(const hotel of selected) {
        const open=await prisma.booking.count({where:{hotelId:hotel.id,
          status:{in:[BookingStatus.CONFIRMED,BookingStatus.CHECKED_IN,BookingStatus.PENDING_PAYMENT]}}});
        if(open>0)throw new Error(`${hotel.name}: có ${open} booking chưa kết thúc. Không ẩn hàng loạt.`);
      }
    }
    let totalTypes=0,totalRooms=0,totalImages=0,changed=0;
    for(const hotel of selected){
      if(mode==='create') {
        const result=await createForHotel(prisma,hotel);
        totalTypes+=result.types;totalRooms+=result.rooms;totalImages+=result.images;
        console.log(`[OK] ${hotel.name}: +${result.types} hạng; +${result.rooms} phòng; +${result.images} ảnh`);
      } else if(mode==='publish') {
        if(await publish(prisma,hotel))changed++;
        console.log(`[OK] ${hotel.name}: ACTIVE`);
      } else {
        if(await hide(prisma,hotel))changed++;
        console.log(`[OK] ${hotel.name}: DRAFT`);
      }
    }
    if(mode==='create')console.log(`TỔNG KẾT: mới ${totalTypes} RoomType, ${totalRooms} Room, ${totalImages} RoomTypeImage; CHƯA mở trang chủ.`);
    else console.log(`TỔNG KẾT: đổi trạng thái ${changed}/5 khách sạn. ${mode==='publish'?'ACTIVE':'DRAFT'}.`);
    await brief(prisma,await pickHotels(prisma));
    console.log('ĐỀU LÀ DỮ LIỆU GIẢ LẬP DÙNG DEMO, KHÔNG CÔNG BỐ LÀ GIÁ/PHÒNG THẬT.');
  } finally {await prisma.$disconnect();}
}
main().catch(e=>{console.error('[DỪNG]',e instanceof Error?e.message:e);process.exitCode=1;});
