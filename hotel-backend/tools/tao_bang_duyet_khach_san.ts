/**
 * VOYNESTA — Tạo bảng duyệt địa phương cho dữ liệu khách sạn OSM.
 * CHỈ ĐỌC DB (Province/District); không ghi vào Supabase.
 * Kết quả: data/imports/vietnam/prepared/VOYNESTA_DUYET_DIA_PHUONG.html
 * Chạy từ hotel-backend: npx tsx tools/tao_bang_duyet_khach_san.ts
 */
import 'dotenv/config';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const ROOT = 'data/imports/vietnam/prepared';
const SOURCE = resolve(ROOT, 'VOYNESTA_VIETNAM_STAGING.json');
const REVIEW = resolve(ROOT, 'VOYNESTA_VIETNAM_REVIEW_120.csv');
const OUT = resolve(ROOT, 'VOYNESTA_DUYET_DIA_PHUONG.html');
// Tỉnh thành của 8 điểm du lịch hiện nay (7 tỉnh do Hội An, Đà Nẵng cùng TP Đà Nẵng).
const CURRENT_PROVINCE_CODES = new Set(['01','46','48','56','68','79','91']);

function htmlSafe(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c] ?? c));
}
function jsSafe(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}
function parseCsv(csv: string): Record<string, string>[] {
  const lines: string[][] = [];
  let row: string[] = [], cell = '', quotes = false;
  const data = csv.replace(/^\uFEFF/, '');
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === '"') {
      if (quotes && data[i + 1] === '"') { cell += '"'; i++; }
      else quotes = !quotes;
    } else if (c === ',' && !quotes) { row.push(cell); cell = ''; }
    else if ((c === '\n' || c === '\r') && !quotes) {
      if (c === '\r' && data[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(Boolean)) lines.push(row);
      row = [];
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); lines.push(row); }
  const fields = lines.shift() || [];
  return lines.map(r => Object.fromEntries(fields.map((field, i) => [field, r[i] ?? ''])));
}

async function main() {
  if (!existsSync(SOURCE)) throw new Error(`Không tìm thấy ${SOURCE}. Hãy chạy CHAY_1_THU_THAP.bat trước.`);
  const payload = JSON.parse(readFileSync(SOURCE, 'utf8')) as {data_type?: string; records?: Record<string, unknown>[]};
  if (payload.data_type !== 'VOYNESTA_VIETNAM_STAGING_NOT_VERIFIED' || !Array.isArray(payload.records)) {
    throw new Error('Staging JSON sai định dạng. Hãy chạy lại bước prepare.');
  }
  const db = process.env.DATABASE_URL;
  if (!db) throw new Error('Thiếu DATABASE_URL trong hotel-backend/.env');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: db }) });
  try {
    await prisma.$connect();
    const [allProvinces, allDistricts] = await Promise.all([
      prisma.province.findMany({ select: { code: true, name: true }, orderBy: {name:'asc'} }),
      prisma.district.findMany({ select: { code: true, name: true, provinceCode: true }, orderBy: {name:'asc'} }),
    ]);
    // Schema cũ gọi đơn vị cấp hai là District; bản 2026 lưu mã xã/phường 5 chữ số.
    const provinces = allProvinces.filter(p => CURRENT_PROVINCE_CODES.has(p.code));
    const districts = allDistricts.filter(d => CURRENT_PROVINCE_CODES.has(d.provinceCode) && /^\d{5}$/.test(d.code));
    const currentWard = new Set(districts.map(d => `${d.provinceCode}:${d.code}`));
    const prior = existsSync(REVIEW)
      ? parseCsv(readFileSync(REVIEW, 'utf8'))
      : [];
    const priorById = new Map(prior.map(row => [String(row.osm_key), row]));
    const records = payload.records.map((r) => {
      const previous = priorById.get(String(r.osm_key)) || {};
      const rawProvinceCode = String(previous.province_code_db || r.province_code_db || '');
      const rawWardCode = String(previous.district_code_db || r.district_code_db || '');
      // Không vô tình giữ lại trạng thái đã duyệt nếu CSV cũ chứa quận/huyện.
      const valid = CURRENT_PROVINCE_CODES.has(rawProvinceCode) && currentWard.has(`${rawProvinceCode}:${rawWardCode}`);
      return {
        osm_key: String(r.osm_key ?? ''), osm_url: String(r.osm_url ?? ''),
        city_key: String(r.city_key ?? ''), city: String(r.city ?? ''), province: String(r.province ?? ''),
        name: String(r.name ?? ''), address_provisional: String(r.address_provisional ?? ''),
        district_hint_osm: String(r.district_hint_osm ?? ''),
        staff_key: String(r.staff_key ?? ''),
        latitude: r.latitude, longitude: r.longitude,
        province_code_db: valid ? rawProvinceCode : '',
        district_code_db: valid ? rawWardCode : '',
        location_review: valid ? String(previous.location_review || r.location_review || 'CHUA_XAC_MINH') : 'CHUA_XAC_MINH',
        data_review: valid ? String(previous.data_review || r.data_review || 'CHUA_XAC_MINH') : 'CHUA_XAC_MINH',
        photo_review: String(r.photo_review ?? ''),
        image_url_verified: String(r.image_url_verified ?? ''),
        notes: String(previous.notes || ''),
        score: String(r.score ?? ''),
      };
    });
    const dataset = jsSafe({records,provinces,districts});
    const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>VOYNESTA — Duyệt địa phương khách sạn</title>
<style>
:root {font-family:'Segoe UI',system-ui,sans-serif;color:#173848;background:#eff6f7;}
*{box-sizing:border-box}body{margin:0}.header{background:linear-gradient(120deg,#083748,#007c79);color:white;padding:24px 30px;box-shadow:0 6px 22px #0a36452e}
h1{font-size:23px;margin:0 0 8px}.header p{margin:0;color:#d1ece9;font-size:13px;max-width:900px;line-height:1.6}
.wrap{padding:20px;max-width:1600px;margin:auto}.actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:14px}
select,input[type=search]{font-size:13px;padding:8px 10px;border-radius:9px;border:1px solid #c9dfe3;background:white;color:#213e50}
button{border:0;border-radius:9px;background:#007e7b;color:#fff;padding:9px 15px;cursor:pointer;font-weight:650}button:hover{background:#006760}.secondary{background:#e4f1f3;color:#0c5967}.secondary:hover{background:#d4e9eb}
.panel{background:#fff;border:1px solid #d9e7e9;border-radius:13px;box-shadow:0 6px 20px #1a536312;padding:12px;margin:0 0 14px}.panel p{font-size:12px;line-height:1.6;color:#526c7a;margin:5px 0}
.summary{font-weight:700;color:#006c65}.table-box{max-height:68vh;overflow:auto;background:#fff;border:1px solid #d5e4e7;border-radius:12px;box-shadow:0 9px 26px #13485a15}
table{border-collapse:collapse;width:100%;font-size:12px;min-width:1160px}th{position:sticky;top:0;z-index:2;background:#eaf4f4;color:#2e5f65;font-size:11px;text-align:left;padding:11px 10px;border-bottom:1px solid #cce1e3}td{padding:9px 10px;border-bottom:1px solid #edf2f2;vertical-align:middle}tbody tr:hover{background:#f7fbfc}tbody tr.done{background:#f0faf5}
td select{width:100%;max-width:230px}td.city{font-weight:700;color:#157776;white-space:nowrap}td.name{min-width:190px;max-width:300px;font-weight:650}td .sub{font-size:11px;color:#6a838d;margin-top:4px;line-height:1.4;font-weight:400}a{color:#087e86}.tiny{font-size:11px;color:#627c85}
.badge{display:inline-block;font-size:11px;background:#e3f2f0;color:#066c66;padding:4px 7px;border-radius:6px}.warn{color:#a4540a}.review{width:18px;height:18px;accent-color:#007e7b;cursor:pointer}
@media(max-width:700px){.wrap{padding:12px}.header{padding:20px 14px}}
</style></head><body>
<header class="header"><h1>VOYNESTA — Duyệt tỉnh và xã/phường hiện hành (2026) của 120 khách sạn</h1>
<p>Đây là công cụ <b>chỉ xem và xuất CSV trên máy</b>. Không ghi database. Dữ liệu OSM có thể cũ; chỉ đánh dấu đã xác minh khi bạn kiểm tra đúng địa chỉ khách sạn. Không điền đại một mã phường cho cả thành phố.</p></header>
<div class="wrap">
<div class="panel"><div class="actions">
<label>Địa điểm <select id="cityFilter"><option value="">Tất cả địa điểm</option></select></label>
<label>Tìm kiếm <input id="search" type="search" placeholder="Tên / địa chỉ / OSM..." /></label>
<span class="summary" id="count"></span>
<button id="download">Xuất CSV sau khi duyệt</button>
</div>
<div class="actions"><label>Gán tỉnh cho các dòng đang lọc <select id="massProvince"><option value="">-- Chọn tỉnh --</option></select></label><button class="secondary" id="massApply">Áp dụng tỉnh (KHÔNG xác minh)</button></div>
<p><b>Hướng dẫn:</b> Chọn tỉnh → chọn xã/phường/đặc khu đúng địa chỉ cho từng khách sạn → kiểm tra vị trí trên OSM → đánh dấu xác minh → nhấn Xuất CSV. Nếu không chắc địa giới, để nguyên và bỏ qua: import sẽ không nhập khách sạn chưa duyệt.</p>
<p class="warn">Mã cấp xã 5 chữ số hiện được lưu trong trường district_code_db chỉ để tương thích schema cũ; KHÔNG phải mã quận/huyện. Đối chiếu OSM trước khi xác minh.</p>
<p class="warn">Quan trọng: hình ảnh hiện là ảnh minh họa cho demo; không thay thế ảnh thật, không tự mở đặt phòng. Nhớ sao lưu CSV cũ khi thay thế.</p>
</div>
<div class="table-box"><table><thead><tr><th>#</th><th>Địa điểm / STAFF</th><th>Khách sạn / địa chỉ OSM</th><th>Tỉnh (DB)</th><th>Xã / phường / đặc khu (DB)</th><th>Xác minh</th><th>Ghi chú</th></tr></thead><tbody id="tableBody"></tbody></table></div>
<p class="tiny">Nguồn tên/vị trí: © OpenStreetMap contributors (ODbL). Mã địa phương lấy qua Prisma từ database của bạn. File CSV không chứa mật khẩu hoặc thông tin đăng nhập.</p>
</div>
<script id="data" type="application/json">${dataset}</script>
<script>
const DATA=JSON.parse(document.getElementById('data').textContent);
const ROWS=DATA.records;const PROVINCES=DATA.provinces;const DISTRICTS=DATA.districts;
const COLS=['osm_key','city_key','city','province','name','address_provisional','district_hint_osm','latitude','longitude','score','staff_key','osm_url','province_code_db','district_code_db','location_review','data_review','photo_review','image_url_verified','notes'];
function norm(x){return String(x||'').normalize('NFD').replace(/[\\u0300-\\u036f]/g,'').replace(/đ/g,'d').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()}
function opt(parent,v,label){const el=document.createElement('option');el.value=v;el.textContent=label;parent.appendChild(el)}
function provinceSelect(r){const sel=document.createElement('select');opt(sel,'','-- Chọn tỉnh --');for(const p of PROVINCES)opt(sel,p.code,p.name+' ('+p.code+')');sel.value=r.province_code_db;sel.onchange=()=>{r.province_code_db=sel.value;r.district_code_db='';r.location_review='CHUA_XAC_MINH';render()};return sel}
function districtSelect(r){const sel=document.createElement('select');opt(sel,'','-- Chọn xã/phường/đặc khu --');for(const d of DISTRICTS.filter(x=>x.provinceCode===r.province_code_db))opt(sel,d.code,d.name+' ('+d.code+')');sel.value=r.district_code_db;sel.onchange=()=>{r.district_code_db=sel.value;r.location_review='CHUA_XAC_MINH';render()};return sel}
function match(row){const f=document.getElementById('cityFilter').value;const q=norm(document.getElementById('search').value);return (!f||row.city_key===f)&&(!q||norm([row.name,row.address_provisional,row.osm_key].join(' ')).includes(q))}
function label(r){const root=document.createElement('div');const title=document.createElement('div');title.textContent=r.name;root.append(title);const s=document.createElement('div');s.className='sub';s.textContent=r.address_provisional+(r.district_hint_osm?' · OSM: '+r.district_hint_osm:'');root.append(s);const a=document.createElement('a');a.href=r.osm_url;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Mở vị trí OSM';root.append(a);return root}
function render(){const body=document.getElementById('tableBody');body.replaceChildren();let index=0;for(const row of ROWS){if(!match(row))continue;index++;const tr=document.createElement('tr');if(row.location_review==='DA_XAC_MINH')tr.className='done';
const c1=tr.insertCell();c1.textContent=String(index);
const c2=tr.insertCell();c2.className='city';c2.textContent=row.city+' · STAFF '+row.staff_key;
const c3=tr.insertCell();c3.className='name';c3.append(label(row));
tr.insertCell().append(provinceSelect(row));tr.insertCell().append(districtSelect(row));
const c6=tr.insertCell();const ck=document.createElement('input');ck.type='checkbox';ck.className='review';ck.title='Đã kiểm tra địa chỉ và mã địa phương';ck.checked=row.location_review==='DA_XAC_MINH';ck.onchange=()=>{if(ck.checked&&(!row.province_code_db||!row.district_code_db)){alert('Phải chọn đúng tỉnh và xã/phường/đặc khu trước!');ck.checked=false;return}row.location_review=ck.checked?'DA_XAC_MINH':'CHUA_XAC_MINH';if(ck.checked)row.data_review='DA_XAC_MINH';render()};c6.append(ck);
const c7=tr.insertCell();const note=document.createElement('input');note.type='search';note.style.width='100%';note.value=row.notes||'';note.placeholder='Ghi chú';note.onchange=()=>{row.notes=note.value};c7.append(note);
body.appendChild(tr)}
const confirmed=ROWS.filter(x=>x.location_review==='DA_XAC_MINH').length;document.getElementById('count').textContent=confirmed+'/'+ROWS.length+' đã duyệt';}
for(const city of [...new Set(ROWS.map(r=>r.city_key))]){const r=ROWS.find(x=>x.city_key===city);opt(document.getElementById('cityFilter'),city,r?.city||city)}
for(const p of PROVINCES)opt(document.getElementById('massProvince'),p.code,p.name+' ('+p.code+')');
document.getElementById('cityFilter').onchange=render;document.getElementById('search').oninput=render;
document.getElementById('massApply').onclick=()=>{const code=document.getElementById('massProvince').value;const city=document.getElementById('cityFilter').value;if(!code||!city){alert('Hãy lọc một địa điểm và chọn tỉnh trước khi áp dụng.');return}for(const r of ROWS.filter(x=>x.city_key===city)){r.province_code_db=code;r.district_code_db='';r.location_review='CHUA_XAC_MINH';r.data_review='CHUA_XAC_MINH'}render()};
function csvQuote(x){const s=String(x??'');return '"'+s.replace(/"/g,'""')+'"'}
document.getElementById('download').onclick=()=>{const NL=String.fromCharCode(13,10);const content=String.fromCharCode(0xFEFF)+COLS.map(csvQuote).join(',')+NL+ROWS.map(r=>COLS.map(c=>csvQuote(r[c]??'')).join(',')).join(NL);const blob=new Blob([content],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='VOYNESTA_VIETNAM_REVIEW_120.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)};
render();
</script></body></html>`;
    mkdirSync(dirname(OUT), { recursive: true });
    writeFileSync(OUT, html, 'utf8');
    console.log(`\nĐÃ TẠO BẢNG DUYỆT: ${OUT}`);
    console.log(`Khách sạn: ${records.length} / Tỉnh hiện hành: ${provinces.length} / Xã-phường-đặc khu: ${districts.length}`);
    console.log('Mở file HTML, chọn đúng mã tỉnh 2 số và xã/phường 5 số. CHƯA GHI SUPABASE.');
  } finally { await prisma.$disconnect(); }
}
main().catch(err => {
  console.error('LỖI:',err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
