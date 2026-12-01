/**
 * VOYNESTA - CURRENT Vietnam administrative data, 2026, 2 levels.
 * No districts exist in current Vietnam administration. The existing Prisma District
 * model is reused as an *adapter* to store commune/ward/special-zone code (5 digits)
 * in Hotel.districtCode. The database schema and existing hotel data stay unchanged.
 *
 * source: https://diachiviet.com/du-lieu-mo/ (CC BY 4.0), version through 20/09/2026.
 * DRY RUN by default; --apply requires VOYNESTA_LOCATION_IMPORT=YES.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const URL = 'https://diachiviet.com/api/v1/';
const RELEVANT = new Set(['01', '46', '48', '56', '68', '79', '91']);
const APPLY = process.argv.includes('--apply');
type ProvinceRow = { ma_tinh: string; ten: string; ten_day_du: string; loai: string };
type WardRow = { ma_xa: string; ten: string; ma_tinh: string; loai: string };
type ApiResponse<T> = { dong: T[]; ngay?: string; du_lieu_den?: string; giay_phep?: string };
function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message + ' — KHÔNG GHI DATABASE');
}
async function getJson<T>(path: string): Promise<ApiResponse<T>> {
  const resp = await fetch(URL + path, {
    signal: AbortSignal.timeout(35_000),
    headers: { 'Accept':'application/json' },
  });
  check(resp.ok, `Không tải được ${path}, HTTP ${resp.status}`);
  const payload: unknown = await resp.json();
  check(payload && typeof payload === 'object' && 'dong' in payload &&
    Array.isArray((payload as ApiResponse<T>).dong), `Sai cấu trúc ${path}`);
  return payload as ApiResponse<T>;
}
function name(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length>0 && x.length<=120;
}
function norm(s: string): string {
  return s.toLocaleLowerCase('vi-VN').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, ' ').trim();
}
async function main() {
  const extra = process.argv.slice(2).filter(x=>x!=='--apply');
  check(extra.length===0, `Tham số không hỗ trợ: ${extra.join(' ')}`);
  check(!APPLY || (process.env.NODE_ENV!=='production' && process.env.VOYNESTA_LOCATION_IMPORT==='YES'),
    'Không cho phép ghi. Cần DB demo, VOYNESTA_LOCATION_IMPORT=YES và --apply');
  check(!!process.env.DATABASE_URL, 'Thiếu DATABASE_URL');
  console.log('Đọc danh mục hiện hành (2026), KHÔNG đọc API v1 lịch sử.');
  const [pRes,wRes] = await Promise.all([
    getJson<ProvinceRow>('tinh.json'), getJson<WardRow>('xa.json'),
  ]);
  check(pRes.dong.length===34, `Số tỉnh bất thường: ${pRes.dong.length}`);
  check(wRes.dong.length===3321, `Số xã/phường bất thường: ${wRes.dong.length}`);
  check(pRes.giay_phep==='CC BY 4.0' && wRes.giay_phep==='CC BY 4.0', 'Nguồn chưa rõ giấy phép');
  console.log(`Nguồn dựng ngày ${pRes.ngay||'không rõ'}; văn bản đến ${pRes.du_lieu_den||'không rõ'}`);
  console.log('Nguồn: diachiviet.com, CC BY 4.0');
  const selected = pRes.dong.filter(x=>RELEVANT.has(x.ma_tinh));
  check(selected.length===RELEVANT.size, 'Danh sách tỉnh của 8 điểm du lịch không đầy đủ');
  check(selected.every(x=>/^\d{2}$/.test(x.ma_tinh) && name(x.ten_day_du || x.ten)), 'Mã/tên tỉnh không hợp lệ');
  const provinceData = selected.map(p=>({ code:p.ma_tinh, name:p.ten_day_du || p.ten }));
  const wardData = wRes.dong.filter(w=>RELEVANT.has(w.ma_tinh)).map(w=>({
    code:w.ma_xa, name:w.ten, provinceCode:w.ma_tinh,
  }));
  check(wardData.length>600 && wardData.length<900, `Số xã/phường của 7 tỉnh lạ: ${wardData.length}`);
  check(wardData.every(w=>/^\d{5}$/.test(w.code) && /^\d{2}$/.test(w.provinceCode) && name(w.name)),
    'Mã cấp xã phải là 5 chữ số, mã tỉnh 2 chữ số');
  check(new Set(wardData.map(w=>w.code)).size===wardData.length, 'Trùng mã xã trong nguồn');
  // Keep downloaded *current* data for audit. Never read legacy v1 cache.
  const cache = resolve('data/imports/vietnam/cache');
  mkdirSync(cache, {recursive:true});
  writeFileSync(resolve(cache,'admin_current_2026_province_ward_preview.json'), JSON.stringify({
    source:URL, retrieved_at:new Date().toISOString(), publication_date:pRes.ngay,
    law_effective_through:pRes.du_lieu_den, provinces:provinceData, wards:wardData,
  },null,2),'utf8');

  const prisma = new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL!})});
  try {
    await prisma.$connect();
    const [pExisting,wExisting] = await Promise.all([
      prisma.province.findMany({where:{code:{in:provinceData.map(x=>x.code)}},select:{code:true,name:true}}),
      prisma.district.findMany({where:{code:{in:wardData.map(x=>x.code)}},select:{code:true,name:true,provinceCode:true}}),
    ]);
    const pm = new Map(pExisting.map(x=>[x.code,x]));
    const wm = new Map(wExisting.map(x=>[x.code,x]));
    for (const p of provinceData) {
      const old=pm.get(p.code);
      if (old && norm(old.name)!==norm(p.name)) throw new Error(`Mã tỉnh ${p.code} đang có tên "${old.name}" khác nguồn hiện hành "${p.name}". CẦN RÀ SOÁT DB, KHÔNG GHI.`);
    }
    for (const w of wardData) {
      const old=wm.get(w.code);
      if (old && (old.provinceCode!==w.provinceCode || norm(old.name)!==norm(w.name)))
        throw new Error(`Mã xã ${w.code} đã tồn tại nhưng tên/mã tỉnh không khớp. CẦN RÀ SOÁT DB, KHÔNG GHI.`);
    }
    const needP=provinceData.filter(x=>!pm.has(x.code));
    const needW=wardData.filter(x=>!wm.has(x.code));
    const counts=new Map<string,number>();
    for(const w of wardData)counts.set(w.provinceCode,(counts.get(w.provinceCode)||0)+1);
    console.table(provinceData.map(p=>({tinh_hien_hanh:p.name,ma_tinh:p.code,xa_phuong:counts.get(p.code),da_co:wExisting.filter(w=>w.provinceCode===p.code).length})));
    console.log(`CẦN THÊM: ${needP.length} tỉnh, ${needW.length} xã/phường/đặc khu.`);
    console.log(`Đã có dữ liệu lịch sử: GIỮ NGUYÊN; chưa xóa, chưa sửa.`);
    console.log(`Lưu ý kỹ thuật: dùng bảng District cũ để chứa mã đơn vị CẤP XÃ 5 chữ số, KHÔNG phải huyện.`);
    if (!APPLY) { console.log('[XEM TRƯỚC] CHƯA ghi database.'); return; }
    const res = await prisma.$transaction(async tx=>({
      provinces:needP.length ? (await tx.province.createMany({data:needP,skipDuplicates:true})).count : 0,
      wards:needW.length ? (await tx.district.createMany({data:needW,skipDuplicates:true})).count : 0,
    }), {timeout:60000});
    console.log(`[HOÀN TẤT] Đã thêm ${res.provinces} tỉnh + ${res.wards} xã/phường/đặc khu hiện hành.`);
    console.log('Tiếp theo chạy CHAY_4_TAO_BANG_DUYET.bat mới, xác minh mã xã cho từng khách sạn.');
  } finally { await prisma.$disconnect(); }
}
main().catch(err => { console.error('[LỖI]',err instanceof Error ? err.message : String(err)); process.exitCode=1; });
