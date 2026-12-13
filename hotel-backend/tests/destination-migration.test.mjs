// Optional offline test. Uses PGlite if installed in the backend dependency tree.
// No connection to .env or Supabase.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { test } from 'node:test';
const sql = await readFile(new URL('../prisma/migrations/20261213060000_destination_catalog/migration.sql', import.meta.url), 'utf8');
const urls = ["https://lh3.googleusercontent.com/aida-public/AB6AXuCSWyC6d_7LFFVje1xd_MaVi63Kjq8ah92jAiX25lVt8O305EOebYt3usQpw9z1BM4AdBQg0VBL2O5vS49IdOC-FoG15UcMhJpmLvoAhC6UzfCulyl2k8_RFDlTZkL-YTT_HREYPhb_gsDdH9-CcfK0V_ks_x0x-Cj29OQ4JPFCbX3fBwzWESDwEUyebFqT4w4-fZo1uqsic303lPYiS9k_leUcWqZmM-zonekMaH84mWXvkIIxEqHf", "https://lh3.googleusercontent.com/aida-public/AB6AXuB9mFxBLcOJXAyQyLO2MP7bKnfMw_bXXRHLQfHo064_PM3wujKWU_YqAAylfW_SqA5ON_N9GQDiOWEp5Oev5N3Jdz8SpKIPYmbc2UrrGkqS5Q6GEeLVkkH58NE-yQlc8kErAhEp_c0vcgtzHl7DVgFB-1BifxKjLN0VkzH24J-RG9vdfEyoIffnOxquoa_61dNrU3RZbK61CyAUNDFDefyaCkHzU6gqQMl7HsiCi0-6XPf2pSP0F-_Y", "https://lh3.googleusercontent.com/aida-public/AB6AXuBZqLsXwIs-a_ioO-MiESPbqTWYCCCuuegdsC1Z6tnUArjxogLxRf25gUVM0TM9piIKKAY9LKnD1IjJ_RhE0ldsCYLVlE9WprwmYWMtbGDx3gOu7Fv753JXLrfI9bpE8n8qiFfyrz8qNEMK6wWHi4zEWQcDRcMUngKcvC_7_RjLeJS4y0LUGuUgQ_T5NpPK7LvtjEewcIwAt4sN70RHrTvnxFnKPpqXa-AVTLMrUeiYpuhoE33hIHgc", "https://lh3.googleusercontent.com/aida-public/AB6AXuBCF5hJb2DuAjZwepZxc5rA7qqP7YaWPH-j_QzLwvD1PiAShULdQYIeK4MH1-1xS27I4Dp2J75FxT8C8-OVG2HzG514PcNp0eH7W6dEj86ukRzo4n1y8_oIanqAfoDH2-w7bnfd5mHBGtl5lfQGKT3uuRlrNEh8RzQnqXAXVwbElOgdkwPfIdzZjFsi0OTMyIB7VZaAwiahC8UEWLL2BMpau40_nk9VcO36_cRjSSAKyh8z4eDiGLPw", "https://lh3.googleusercontent.com/aida-public/AB6AXuDNB-JSIPh0aLxxWaZhMTNlV6kUCEL0C6AMIycEK0d3iUwKD3MuhjKEc1n2LTAZSJrZLnPoBM8amX3nI3ba0wXopwO8QElQbTq5Y5whpFawBtLmcVU9UfbkClpMym1hi87lxgRZ5eHKNxP9ehNBkxqf3trNO37ETI4hfPfbyX52cnMb7xrSlqUaELAOgqzVMcCMDPL8mITTFEWztkUDDmzW-2B6nUWkNhzhRS6ECFMSBb71TP2Mx97x"];
const preferred = ['da nang','ho chi minh','ha noi','kien giang','lam dong','khanh hoa'];
const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase();
const rank = s => {const i=preferred.findIndex(v=>normalize(s).includes(v));return i<0?preferred.length:i};
function picture(s,i){const n=normalize(s);return urls[n.includes('da nang')?0:n.includes('ho chi minh')?1:n.includes('ha noi')?2:n.includes('kien giang')||n.includes('phu quoc')?3:n.includes('lam dong')||n.includes('da lat')?4:i%5]}
async function verify(provinces) {
  const db=new PGlite();
  try {
    await db.exec(`CREATE TABLE provinces(code varchar(20) PRIMARY KEY,name varchar(120) NOT NULL,center_name text);
      CREATE TABLE districts(code varchar(20) PRIMARY KEY,province_code varchar(20) REFERENCES provinces(code),name varchar(120), UNIQUE(code,province_code));
      CREATE TABLE hotels(id int PRIMARY KEY,province_code varchar(20) REFERENCES provinces(code),district_code varchar(20) REFERENCES districts(code));`);
    for(const [code,name] of provinces) await db.query('INSERT INTO provinces VALUES ($1,$2,$3)',[code,name,'Mốc cũ']);
    if(provinces.length){await db.query('INSERT INTO districts VALUES ($1,$2,$3)',['district-1',provinces[0][0],'Huyện cũ']);await db.query('INSERT INTO hotels VALUES (1,$1,$2)',[provinces[0][0],'district-1']);}
    const snap=async()=> Promise.all(['provinces','districts','hotels'].map(async t=>(await db.query(`SELECT * FROM ${t} ORDER BY 1`)).rows));
    const before=await snap();
    const old=(await db.query('SELECT code,name FROM provinces ORDER BY name,code')).rows.sort((a,b)=>rank(a.name)-rank(b.name)).slice(0,5);
    await db.exec(sql);
    const all=(await db.query('SELECT * FROM destinations ORDER BY sort_order, name')).rows;
    assert.equal(all.length,provinces.length);
    assert.equal(new Set(all.map(r=>r.slug)).size,all.length);
    assert.equal(new Set(all.map(r=>r.province_code)).size,all.length);
    assert.ok(all.every(r=>r.district_code===null && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(r.slug) && r.slug.length<=180));
    const visible=all.filter(r=>r.status==='ACTIVE');
    assert.deepEqual(visible.map(r=>r.province_code),old.map(r=>r.code));
    visible.forEach((r,i)=>{assert.equal(r.featured,true);assert.equal(r.image_url,picture(old[i].name,i));assert.equal(r.name,old[i].name.replace(/^(Tỉnh|Thành phố)\s+/i,''));});
    assert.ok(all.filter(r=>r.status!=='ACTIVE').every(r=>r.status==='HIDDEN'&&!r.featured&&r.image_url===null));
    assert.deepEqual(await snap(),before);
    assert.equal((await db.query("SELECT relrowsecurity FROM pg_class WHERE relname='destinations'")).rows[0].relrowsecurity,true);
    if(all.length){await assert.rejects(db.query("INSERT INTO destinations(id,slug,name,province_code) VALUES(gen_random_uuid(),'bad','Bad','missing')"));}
  } finally {await db.close();}
}
test('inherit all provinces and preserve original five images/order',()=>verify([['48','Thành phố Đà Nẵng'],['79','Thành phố Hồ Chí Minh'],['01','Thành phố Hà Nội'],['91','Tỉnh Kiên Giang'],['68','Tỉnh Lâm Đồng'],['56','Tỉnh Khánh Hòa'],['02','Tỉnh Hà Giang'],['x-1','Tỉnh Bình Định'],['003','Tỉnh Đắk Lắk']]));
test('missing preferred province: use same old fallback pictures',()=>verify([['01','Thành phố Hà Nội'],['02','Tỉnh Hà Giang'],['03','Tỉnh Cao Bằng'],['04','Tỉnh Bắc Kạn'],['05','Tỉnh Tuyên Quang'],['06','Tỉnh Lào Cai']]));
test('empty catalog remains empty',()=>verify([]));
