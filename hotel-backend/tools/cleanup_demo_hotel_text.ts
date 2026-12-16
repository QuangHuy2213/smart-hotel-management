/**
 * VOYNESTA — Rút gọn mô tả các khách sạn OSM đã nhập.
 * Xem trước mặc định. Chỉ cập nhật trường description, không thay đổi trạng thái.
 * Giữ mô tả đã viết tay; chỉ dọn các khối cảnh báo cũ do công cụ import/8/9 tạo.
 */
import 'dotenv/config';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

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

type Row = {osm_key:string; city_key:string; name:string};
async function main(){
  const args=process.argv.slice(2);
  if(args.length>1||args.some(a=>a!=='--apply'))throw new Error('Chỉ hỗ trợ --apply.');
  const apply=args.includes('--apply');
  if(apply&&(process.env.NODE_ENV==='production'||process.env.VOYNESTA_DESCRIPTION_UPDATE!=='YES'))
    throw new Error('Chỉ ghi trên database demo với VOYNESTA_DESCRIPTION_UPDATE=YES.');
  const url=process.env.DATABASE_URL;
  if(!url)throw new Error('Thiếu DATABASE_URL trong hotel-backend/.env');
  const root=resolve('data/imports/vietnam/prepared');
  const ready=JSON.parse(readFileSync(resolve(root,'VOYNESTA_VIETNAM_READY.json'),'utf8').replace(/^\uFEFF/,'')) as {records:Row[]};
  if(!Array.isArray(ready.records)||ready.records.length>120)throw new Error('READY sai định dạng.');
  const candidates=new Map<string,Row>();
  for(const row of ready.records){
    if(!row.name?.trim()||!Object.prototype.hasOwnProperty.call(CITY_TEXT,row.city_key)||
       !/^(node|way|relation)\/\d+$/.test(row.osm_key))throw new Error('Bản ghi READY không hợp lệ.');
    const slug=`vn-osm-${row.city_key}-${row.osm_key.replace('/','-')}`;
    if(candidates.has(slug))throw new Error('Trùng slug trong READY: '+slug);
    candidates.set(slug,row);
  }
  const db=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  try{
    const hotels=await db.hotel.findMany({where:{slug:{in:[...candidates.keys()]}},
      select:{id:true,slug:true,name:true,status:true,description:true}});
    const changes=hotels.flatMap(h=>{
      const row=candidates.get(h.slug)!;
      if(h.name!==row.name.trim().slice(0,180))return [];
      const old=h.description||'';
      if(!old.includes(DEMO_NOTICE)&&!old.includes(IMPORT_NOTICE))return [];
      const next=shortDescription(h.name,row.city_key,h.description);
      return next===h.description?[]:[{...h,next}];
    });
    console.table(changes.map(h=>({hotel:h.name,status:h.status,description:h.next.split('\n')[0]})));
    console.log(`Khớp DB: ${hotels.length}; cần sửa: ${changes.length}; giữ nguyên: ${hotels.length-changes.length}.`);
    if(!apply){console.log('XEM TRƯỚC - chưa ghi DB.');return;}
    if(!changes.length){console.log('Không có mô tả cần sửa.');return;}
    const dir=resolve(root,'description-backups');
    mkdirSync(dir,{recursive:true});
    const backup=resolve(dir,`hotel-description-${new Date().toISOString().replace(/[:.]/g,'-')}.json`);
    writeFileSync(backup,JSON.stringify(changes,null,2),{encoding:'utf8',flag:'wx'});
    console.log('Sao lưu mô tả:',backup);
    let count=0, skipped=0;
    for(const h of changes){
      const r=await db.hotel.updateMany({where:{id:h.id,slug:h.slug,name:h.name,status:h.status,description:h.description},data:{description:h.next}});
      if(r.count===1)count++;
      else{skipped++;console.warn('Bỏ qua do dữ liệu đã thay đổi:',h.name);}
    }
    console.log(`Đã cập nhật ${count}; bỏ qua ${skipped}. Không đổi trạng thái khách sạn.`);
    if(skipped)process.exitCode=1;
  }finally{await db.$disconnect();}
}
main().catch(e=>{console.error('[LOI]',e instanceof Error?e.message:String(e));process.exitCode=1;});
