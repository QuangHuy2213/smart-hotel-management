/**
 * VOYNESTA: Chỉ cập nhật mô tả của 5 khách sạn OSM dùng trình diễn.
 * Sử dụng Prisma 7 generator ở src/generated/prisma, PrismaPg adapter.
 *
 * Từ hotel-backend:
 *   npx tsx tools/cleanup_demo_hotel_text.ts            # xem trước (không ghi)
 *   $env:VOYNESTA_DESCRIPTION_UPDATE='YES'
 *   npx tsx tools/cleanup_demo_hotel_text.ts --apply    # ghi sau khi đã sao lưu
 *   Remove-Item Env:\VOYNESTA_DESCRIPTION_UPDATE
 *
 * Các ảnh/giá/phòng vẫn là dữ liệu mô phỏng. Hãy giữ ghi chú nguồn
 * dữ liệu/ảnh ở khu vực thích hợp khi trình diễn hoặc công bố.
 */
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const TARGETS = [
  {
    cityKey: 'hcm',
    name: 'CHOWA HOME by DNM Hospitality',
    description: 'Không gian lưu trú hiện đại, phù hợp cho chuyến đi công tác và nghỉ ngơi ngắn ngày tại TP.HCM.',
  },
  {
    cityKey: 'hanoi',
    name: 'Conifer Boutique Hotel',
    description: 'Khách sạn boutique ấm cúng giữa trung tâm Hà Nội, thuận tiện khám phá phố cổ và các điểm tham quan nổi bật.',
  },
  {
    cityKey: 'danang',
    name: 'Sontra Sea Hotel',
    description: 'Điểm dừng chân gần biển tại Đà Nẵng, phù hợp cho kỳ nghỉ thư giãn với không gian thoáng đãng và tiện nghi.',
  },
  {
    cityKey: 'dalat',
    name: 'LeCloud Đà lạt Hotel',
    description: 'Khách sạn mang phong cách nhẹ nhàng tại Đà Lạt, thích hợp cho chuyến nghỉ dưỡng và khám phá thành phố sương mù.',
  },
  {
    cityKey: 'nhatrang',
    name: 'Ha Van Hotel Nha Trang',
    description: 'Khách sạn thuận tiện tại Nha Trang, phù hợp cho du khách muốn kết hợp nghỉ dưỡng và khám phá thành phố biển.',
  },
] as const;

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--apply') || args.filter(arg => arg === '--apply').length > 1) {
    throw new Error('Cú pháp: npx tsx tools/cleanup_demo_hotel_text.ts [--apply]');
  }
  const apply = args.includes('--apply');
  if (apply && process.env.NODE_ENV === 'production') {
    throw new Error('Không chạy trên NODE_ENV=production. Chỉ sử dụng database demo nội bộ.');
  }
  if (apply && process.env.VOYNESTA_DESCRIPTION_UPDATE !== 'YES') {
    throw new Error('Chưa cho phép ghi. Cần VOYNESTA_DESCRIPTION_UPDATE=YES cùng --apply.');
  }
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('Thiếu DATABASE_URL trong hotel-backend/.env');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    await prisma.$connect();

    const updates: Array<{
      id: string; slug: string; name: string; status: string;
      oldDescription: string | null; newDescription: string;
    }> = [];

    // Tìm theo cả tên chính xác + tiền tố slug OSM theo địa điểm, không đụng khách sạn khác.
    for (const target of TARGETS) {
      const found = await prisma.hotel.findMany({
        where: {
          name: target.name,
          slug: { startsWith: `vn-osm-${target.cityKey}-` },
        },
        select: { id: true, slug: true, name: true, description: true, status: true },
        take: 3,
      });
      if (found.length !== 1) {
        throw new Error(`${target.name}: cần đúng 1 khách sạn OSM, tìm thấy ${found.length}; dừng, chưa ghi gì.`);
      }
      const hotel = found[0];
      // Chỉ sửa mô tả gốc của pipeline hoặc mô tả đã sửa bằng chính tool này.
      // Tránh ghi đè nếu người quản trị đã biên tập một mô tả riêng.
      const sourceDescription = hotel.description ?? '';
      const importedDescription = sourceDescription.includes('[DỮ LIỆU THAM KHẢO / DEMO')
        && sourceDescription.includes('OpenStreetMap');
      if (!importedDescription && sourceDescription !== target.description) {
        throw new Error(`${hotel.name}: mô tả đã được chỉnh ngoài pipeline, không tự ghi đè. Dừng an toàn.`);
      }
      updates.push({
        id: hotel.id, slug: hotel.slug, name: hotel.name, status: hotel.status,
        oldDescription: hotel.description,
        newDescription: target.description,
      });
    }

    console.log(`\nVOYNESTA | ${apply ? 'GHI DATABASE' : 'XEM TRƯỚC (KHÔNG GHI)'} | Chỉ sửa mô tả 5 khách sạn`);
    console.table(updates.map(x => ({
      hotel: x.name, status: x.status,
      action: x.oldDescription === x.newDescription ? 'ĐÃ ĐÚNG - BỎ QUA' : 'THAY MÔ TẢ',
    })));
    const changed = updates.filter(x => x.oldDescription !== x.newDescription);
    console.log(`Cần cập nhật: ${changed.length}/5. Không thay đổi ảnh, phòng, giá, trạng thái hoặc STAFF.`);
    if (!apply) {
      console.log('CHƯA GHI SUPABASE. Sau khi kiểm tra: VOYNESTA_DESCRIPTION_UPDATE=YES + --apply');
      return;
    }
    if (!changed.length) {
      console.log('[OK] Mô tả của cả 5 khách sạn đã đúng, không cần ghi lại.');
      return;
    }

    // Sao lưu nguyên bản ngay trước khi ghi để có thể khôi phục nếu cần.
    const backupDir = resolve('data', 'imports', 'vietnam', 'prepared', 'description_backups');
    mkdirSync(backupDir, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = resolve(backupDir, `VOYNESTA_MO_TA_TRUOC_CAP_NHAT_${timestamp}.json`);
    writeFileSync(backupPath, JSON.stringify({
      savedAt: new Date().toISOString(),
      source: 'cleanup_demo_hotel_text.ts',
      hotels: updates.map(({ id, slug, name, status, oldDescription, newDescription }) => ({
        id, slug, name, status, oldDescription, newDescription,
      })),
    }, null, 2), { encoding: 'utf8', flag: 'wx' });
    console.log(`[ĐÃ SAO LƯU] ${backupPath}`);

    // Transaction: chỉ cập nhật khi mô tả chưa bị thay đổi kể từ lần xem trước.
    await prisma.$transaction(async (tx) => {
      for (const x of changed) {
        const result = await tx.hotel.updateMany({
          where: { id: x.id, description: x.oldDescription },
          data: { description: x.newDescription },
        });
        if (result.count !== 1) {
          throw new Error(`${x.name}: mô tả đã thay đổi đồng thời; hủy toàn bộ giao dịch.`);
        }
      }
    }, { timeout: 30000 });

    console.log(`[HOÀN TẤT] Đã thay mô tả ${changed.length}/5 khách sạn trong Supabase.`);
    console.log('Ảnh và giá phòng vẫn là dữ liệu minh họa; giữ thông tin nguồn ở khu vực thích hợp.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(err => {
  console.error('[DỪNG]', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
