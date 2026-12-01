/** VOYNESTA: gắn ảnh minh họa vào các khách sạn OSM đã import ở trạng thái DRAFT.
 * DRY-RUN mặc định; không sửa khách sạn đang có ảnh và không gắn vào khách sạn ACTIVE.
 * Lệnh: npx tsx tools/gan_anh_demo_vao_khach_san.ts
 * Khi đã kiểm tra và muốn ghi: $env:VOYNESTA_DEMO_IMAGES='YES'; npx tsx tools/gan_anh_demo_vao_khach_san.ts --apply
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { HotelStatus, PrismaClient } from '../src/generated/prisma/client.js';

type Mapping = {
  osm_key: string;
  city_key: string;
  name: string;
  images: { url: string; alt_text: string; is_illustration: boolean }[];
};
type Input = {data_type:string;records:Mapping[]};
const FILE='data/imports/vietnam/prepared/VOYNESTA_DEMO_IMAGE_MAP.json';
const apply=process.argv.includes('--apply');
if (process.argv.slice(2).some(a=>a!=='--apply')) throw Error('Chỉ hỗ trợ tham số --apply');
if (apply && (process.env.VOYNESTA_DEMO_IMAGES!=='YES' || process.env.NODE_ENV==='production')) {
  throw Error('Chỉ cho ghi dữ liệu demo khi VOYNESTA_DEMO_IMAGES=YES và không ở môi trường production');
}
const url=process.env.DATABASE_URL;
if (!url) throw Error('Thiếu DATABASE_URL ở hotel-backend/.env');
const data:Input=JSON.parse(readFileSync(resolve(FILE),'utf8'));
if (data.data_type!=='VOYNESTA_HOTEL_DEMO_IMAGE_MAPPING' || !Array.isArray(data.records)) {
  throw Error('File danh sách ảnh demo sai định dạng');
}
async function main() {
  const prisma=new PrismaClient({adapter:new PrismaPg({connectionString:url!})});
  let matched=0,skipped=0,photos=0;
  try {
    for(const record of data.records) {
      if(!/^(node|way|relation)\/\d+$/.test(record.osm_key) || !/^[a-z]+$/.test(record.city_key)) {
        skipped++;continue;
      }
      const slug=`vn-osm-${record.city_key}-${record.osm_key.replace('/','-')}`;
      const h=await prisma.hotel.findUnique({
        where:{slug},select:{id:true,name:true,status:true,images:{select:{id:true}}},
      });
      // Không gắn ảnh minh họa vào khách sạn thật, ACTIVE hoặc đã có ảnh thực tế.
      if(!h || h.status!==HotelStatus.DRAFT || h.images.length) {skipped++;continue;}
      const selected=record.images.filter(i=>i.is_illustration &&
        /^\/demo-hotels\/pexels-\d+\.jpg$/.test(i.url)).slice(0,3);
      if(!selected.length) {skipped++;continue;}
      matched++;
      console.log(`${apply?'GHI':'DU KIEN'}: ${h.name} -> ${selected.length} ảnh minh họa`);
      if(apply) {
        await prisma.hotelImage.createMany({data:selected.map((im,index)=>({
          hotelId:h.id,url:im.url,
          altText:im.alt_text.substring(0,255), sortOrder:index,
        }))});
        photos+=selected.length;
      }
    }
    console.log(`\n${apply?'DA GAN':'DU KIEN GAN'}: ${matched} khách sạn. Bỏ qua ${skipped}. ${apply?'Đã ghi '+photos+' ảnh.':'Chưa ghi DB.'}`);
    console.log('Ảnh chỉ minh họa. Không được quảng cáo là ảnh thật hoặc mở đặt phòng ở khách sạn DRAFT.');
  } finally {await prisma.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
