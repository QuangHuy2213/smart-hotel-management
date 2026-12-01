#!/usr/bin/env python3
"""VOYNESTA: tự gán cấp xã 2026 cho khách sạn từ tọa độ OSM + đa giác GIS.

Chỉ tạo/sửa CSV cục bộ khi --write; KHÔNG dùng Prisma và KHÔNG ghi Supabase.
Yêu cầu Python 3.9+, thư viện chuẩn. Chạy từ thư mục hotel-backend.
Nguồn GIS (CC BY 4.0): https://www.tinhthanhpho.com/api-docs
Nguồn mã địa phương đã nhập: file cache của bước 4A (diachiviet.com, CC BY 4.0).
OSM coordinates © OpenStreetMap contributors (ODbL).
"""
from __future__ import annotations
import argparse
import csv
import json
import math
import shutil
import sys
import time
from collections import Counter
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

ROOT = Path('data/imports/vietnam')
PREPARED = ROOT / 'prepared'
STAGING = PREPARED / 'VOYNESTA_VIETNAM_STAGING.json'
REVIEW = PREPARED / 'VOYNESTA_VIETNAM_REVIEW_120.csv'
ADMIN = ROOT / 'cache/admin_current_2026_province_ward_preview.json'
GIS_CACHE = ROOT / 'cache/ward_boundaries_2026'
REPORT = PREPARED / 'VOYNESTA_TU_GAN_DIA_PHUONG_BAO_CAO.csv'
REPORT_JSON = PREPARED / 'VOYNESTA_TU_GAN_DIA_PHUONG_BAO_CAO.json'
CITY_PROVINCES = {
    'hcm':'79','hanoi':'01','danang':'48','dalat':'68',
    'nhatrang':'56','phuquoc':'91','hue':'46','hoian':'48',
}
COLS=['osm_key','city_key','city','province','name','address_provisional','district_hint_osm',
    'latitude','longitude','score','staff_key','osm_url','province_code_db','district_code_db',
    'location_review','data_review','photo_review','image_url_verified','notes']
SOURCES = [
    'https://www.tinhthanhpho.com/data/wards-{province}.geojson',
    'https://tinhthanhpho.com/data/wards-{province}.geojson',
]


def assert_condition(check, message):
    if not check:
        raise ValueError(message)


def norm_code(value, n):
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, float):
        if not value.is_integer(): return None
        value = int(value)
    t = str(value).strip()
    if t.endswith('.0') and t[:-2].isdigit(): t=t[:-2]
    if not t.isdigit() or len(t)>n: return None
    return t.zfill(n)


def extract_code(feature):
    prop = feature.get('properties') or {}
    # Tên khoá thay đổi giữa các nguồn GeoJSON; chỉ lấy mã có trong danh mục bước 4A.
    for k in ('ma_xa','ward_code','wardCode','maXa','code','CODE',
              'MaXa','MA_XA','ward_id','ma_dvhc','admin_code','id'):
        candidate = norm_code(prop.get(k),5)
        if candidate: return candidate
    return norm_code(feature.get('id'),5)


def extract_name(feature):
    prop = feature.get('properties') or {}
    for k in ('ten','ten_xa','ward_name','wardName','name','NAME','TenXa'):
        if isinstance(prop.get(k),str) and prop[k].strip(): return prop[k].strip()
    return ''


def valid_geometry(geom):
    if not isinstance(geom,dict): return False
    typ=geom.get('type')
    return typ in ('Polygon','MultiPolygon') and isinstance(geom.get('coordinates'),list)


def iter_rings(geom):
    arr=geom['coordinates']
    polys=[arr] if geom['type']=='Polygon' else arr
    for poly in polys:
        if not isinstance(poly,list) or not poly: continue
        yield poly


def bbox_of(geom):
    lo_x=lo_y=float('inf'); hi_x=hi_y=float('-inf')
    for poly in iter_rings(geom):
        for ring in poly:
            for p in ring:
                if not isinstance(p,(list,tuple)) or len(p)<2: continue
                x,y=float(p[0]),float(p[1])
                lo_x=min(lo_x,x);hi_x=max(hi_x,x);lo_y=min(lo_y,y);hi_y=max(hi_y,y)
    if not math.isfinite(lo_x): raise ValueError('Đa giác không có tọa độ hợp lệ')
    return lo_x,lo_y,hi_x,hi_y


def on_segment(x,y,x1,y1,x2,y2):
    cross=(x-x1)*(y2-y1)-(y-y1)*(x2-x1)
    return abs(cross)<1e-11 and min(x1,x2)-1e-10<=x<=max(x1,x2)+1e-10 and min(y1,y2)-1e-10<=y<=max(y1,y2)+1e-10


def ring_contains(x,y,ring):
    inside=False
    if len(ring)<3:return False
    p1=ring[-1]
    for p2 in ring:
        x1,y1=float(p1[0]),float(p1[1]);x2,y2=float(p2[0]),float(p2[1])
        if on_segment(x,y,x1,y1,x2,y2): return True
        if (y1>y)!=(y2>y) and x < (x2-x1)*(y-y1)/(y2-y1)+x1:
            inside=not inside
        p1=p2
    return inside


def polygon_contains(x,y,geom):
    for polygon in iter_rings(geom):
        if not polygon or not ring_contains(x,y,polygon[0]): continue
        if any(ring_contains(x,y,hole) for hole in polygon[1:]): continue
        return True
    return False


def boundary_m(x,y,geom):
    # Khoảng cách gần đúng từ GPS tới cạnh ranh giới, dùng phát hiện điểm sát ranh.
    sx=111_320*math.cos(y*math.pi/180); sy=111_320
    shortest=float('inf')
    for polygon in iter_rings(geom):
        for ring in polygon:
            if len(ring)<2: continue
            a=ring[-1]
            for b in ring:
                ax=(float(a[0])-x)*sx; ay=(float(a[1])-y)*sy
                bx=(float(b[0])-x)*sx; by=(float(b[1])-y)*sy
                dx=bx-ax;dy=by-ay
                dot=dx*dx+dy*dy
                t=max(0.0,min(1.0, -(ax*dx+ay*dy)/dot)) if dot>0 else 0
                d=math.hypot(ax+dx*t,ay+dy*t)
                shortest=min(shortest,d)
                a=b
    return shortest


def get_json(url):
    request=Request(url,headers={'User-Agent':'VOYNESTA-EducationalDemo/1.0 (GeoJSON admin lookup)', 'Accept':'application/geo+json, application/json'})
    with urlopen(request, timeout=45) as response:
        raw=response.read(35_000_001)
        assert_condition(len(raw)<=35_000_000,'Tệp GeoJSON vượt 35 MB')
    return json.loads(raw.decode('utf-8-sig'))


def extract_features(obj):
    if isinstance(obj,dict) and obj.get('type')=='FeatureCollection':
        return obj.get('features') or []
    if isinstance(obj,dict) and obj.get('type')=='Feature':return [obj]
    return []


def load_gis(province,valid_codes,offline=False):
    GIS_CACHE.mkdir(parents=True,exist_ok=True)
    cached=GIS_CACHE / f'wards-{province}.geojson'
    datasets=[]
    if cached.exists():
        try:datasets.append((str(cached),json.loads(cached.read_text(encoding='utf-8'))))
        except (ValueError,UnicodeError) as err:
            print(f'  [CACHE LỖI] {province}: {err}')
    if not datasets and not offline:
        for template in SOURCES:
            u=template.format(province=province)
            try:
                print(f'  [TẢI] {province}: {u}')
                datasets.append((u,get_json(u)))
                break
            except (HTTPError,URLError,TimeoutError,ValueError) as err:
                print(f'  [THỬ NGUỒN KHÁC] {type(err).__name__}: {err}')
    if not datasets:return [],'KHÔNG TẢI ĐƯỢC'
    source,obj=datasets[0]
    features=extract_features(obj)
    index=[];seen=set()
    for f in features:
        if not isinstance(f,dict) or not valid_geometry(f.get('geometry')):continue
        c=extract_code(f)
        if not c or c not in valid_codes or c in seen:continue
        try:box=bbox_of(f['geometry'])
        except (ValueError,TypeError,IndexError):continue
        index.append({'code':c,'name':extract_name(f),'geometry':f['geometry'],'bbox':box})
        seen.add(c)
    coverage=len(index)/len(valid_codes)
    # Nếu mã không tương thích, không suy đoán/ghép bằng tên rồi ghi nhầm.
    if coverage<0.65:
        raise ValueError(f'GeoJSON {province} chỉ ghép được {len(index)}/{len(valid_codes)} mã cấp xã với bộ bước 4A. '
                         'Dữ liệu không tương thích, DỪNG để tránh gán sai mã. URL: '+source)
    if not cached.exists():
        cached.write_text(json.dumps(obj,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    print(f'  [GIS] {province}: {len(index)}/{len(valid_codes)} đa giác khớp mã; {source}')
    return index, source


def read_review():
    if not REVIEW.exists():return {}
    with REVIEW.open('r',encoding='utf-8-sig',newline='') as f:
        rows=list(csv.DictReader(f))
    return {r['osm_key']:r for r in rows if r.get('osm_key')}


def inspect_rows(staging,previous,ward_index,meta_wards,edge_distance):
    results=[];review_rows=[]
    for r in staging:
        osm=str(r.get('osm_key') or ''); city=str(r.get('city_key') or '')
        province=CITY_PROVINCES.get(city)
        assert_condition(province is not None,f'Không biết tỉnh của city_key={city}')
        old=previous.get(osm,{})
        assert_condition(not old or (old.get('city_key')==city and old.get('staff_key')==r.get('staff_key')),
                         f'CSV cũ đã thay city_key/staff_key của {osm}')
        out={col:old.get(col,r.get(col,'')) for col in COLS}
        out['osm_key']=osm;out['staff_key']=r.get('staff_key');out['city_key']=city
        # Duyệt thủ công từ trước được bảo toàn khi mã còn tồn tại trong danh mục hiện hành.
        old_p=norm_code(out.get('province_code_db'),2)
        old_w=norm_code(out.get('district_code_db'),5)
        if (out.get('location_review')=='DA_XAC_MINH' and old_p==province
                and old_w in meta_wards.get(province,{})
                and '[TU_DONG_GIS' not in str(old.get('notes') or '')):
            results.append({'osm_key':osm,'name':r.get('name'),'city':city,'status':'DA_DUYET_THU_CONG',
                            'province':old_p,'ward':old_w,'ward_name':meta_wards[province][old_w],
                            'distance_to_border_m':'','notes':'Giữ bản đã xác minh từ CSV trước'})
            review_rows.append(out);continue
        out['province_code_db']='';out['district_code_db']='';out['location_review']='CHUA_XAC_MINH'
        # Không tự xác minh dữ liệu doanh nghiệp/chất lượng nội dung.
        out['data_review']='CHUA_XAC_MINH'
        try:
            lat=float(r.get('latitude'));lon=float(r.get('longitude'))
            assert math.isfinite(lat) and math.isfinite(lon) and 8<lat<24 and 102<lon<110
        except (ValueError,TypeError,AssertionError):
            hits=[]; status='KHONG_CO_GPS';closest=None
        else:
            hits=[]
            for feat in ward_index.get(province,[]):
                minx,miny,maxx,maxy=feat['bbox']
                if minx<=lon<=maxx and miny<=lat<=maxy and polygon_contains(lon,lat,feat['geometry']):
                    hits.append(feat)
            if len(hits)==1:
                closest=boundary_m(lon,lat,hits[0]['geometry'])
                status='TU_GAN_GIS' if closest>=edge_distance else 'SAT_RANH_GIOI'
            elif len(hits)>1:
                status='CHONG_LAN_RANH_GIOI';closest=None
            else:
                status='KHONG_NAM_TRONG_GIS';closest=None
        ward='';ward_name=''
        if len(hits)==1:
            ward=hits[0]['code'];ward_name=meta_wards[province].get(ward,'')
            out['province_code_db']=province
            out['district_code_db']=ward
            # Bộ nhập cũ đòi DA_XAC_MINH; chỉ tự đánh dấu khi nằm sâu trong duy nhất 1 đa giác.
            # Ghi dấu phương pháp để không hiểu lầm là người đã đối chiếu địa chỉ.
            if status=='TU_GAN_GIS':
                out['location_review']='DA_XAC_MINH'
                msg=f'[TU_DONG_GIS 2026; KHONG_DUYET_TAY; cach_ranh={closest:.0f}m] '
            else:msg=f'[CAN_KIEM_TRA_GIS; cach_ranh={closest:.0f}m] '
            prior_note=str(old.get('notes') or '')
            if prior_note.startswith('[TU_DONG_GIS') or prior_note.startswith('[CAN_KIEM_TRA_GIS') or prior_note.startswith('[CHUA_GAN:'):
                prior_note=prior_note.split('] ',1)[-1] if '] ' in prior_note else ''
            out['notes']=(msg + prior_note).strip()[:700]
        else:
            prior_note=str(old.get('notes') or '')
            if prior_note.startswith('[TU_DONG_GIS') or prior_note.startswith('[CAN_KIEM_TRA_GIS') or prior_note.startswith('[CHUA_GAN:'):
                prior_note=prior_note.split('] ',1)[-1] if '] ' in prior_note else ''
            out['notes']=('[CHUA_GAN: '+status+'] '+prior_note).strip()[:700]
        results.append({'osm_key':osm,'name':r.get('name'),'city':city,'status':status,
                        'province':out.get('province_code_db',''),'ward':ward,'ward_name':ward_name,
                        'distance_to_border_m':round(closest) if closest is not None else '',
                        'notes':out['notes']})
        review_rows.append(out)
    return results, review_rows


def write_csv(path,rows,fields):
    path.parent.mkdir(parents=True,exist_ok=True)
    with path.open('w',newline='',encoding='utf-8-sig') as f:
        writer=csv.DictWriter(f,fieldnames=fields,extrasaction='ignore')
        writer.writeheader();writer.writerows(rows)


def test():
    square={'type':'Polygon','coordinates':[[[0,0],[2,0],[2,2],[0,2],[0,0]],[[0.5,0.5],[1.5,0.5],[1.5,1.5],[0.5,1.5],[0.5,0.5]]]}
    assert polygon_contains(0.25,0.25,square)
    assert not polygon_contains(1,1,square)
    assert not polygon_contains(3,3,square)
    assert abs(boundary_m(0.25,0.25,square)-0.25*111320)<500
    multi={'type':'MultiPolygon','coordinates':[square['coordinates'],[[[3,3],[4,3],[4,4],[3,4],[3,3]]]]}
    assert polygon_contains(3.5,3.5,multi)
    assert norm_code(79,2)=='79' and norm_code(123,5)=='00123'
    assert extract_code({'properties':{'ma_xa':'00004'}})=='00004'
    assert not polygon_contains(1,1,multi)
    print('[PASS] point-in-polygon, lỗ đa giác, MultiPolygon, mã 5 số')


def main():
    arg=argparse.ArgumentParser(description='VOYNESTA - Tu dong gan dia phuong 2026 (KHONG ghi DB)')
    arg.add_argument('--write',action='store_true',help='Ghi đè CSV duyệt trên máy, có sao lưu bản cũ')
    arg.add_argument('--offline',action='store_true',help='Chỉ dùng GeoJSON đã cache')
    arg.add_argument('--edge-m',type=float,default=70,help='Điểm cách ranh giới ít nhất bao nhiêu m để tự duyệt (mặc định 70m)')
    arg.add_argument('--self-test',action='store_true')
    opts=arg.parse_args()
    if opts.self_test:test();return
    assert_condition(10<=opts.edge_m<=500,'--edge-m phải từ 10 đến 500 mét')
    assert_condition(STAGING.exists(),'Thiếu VOYNESTA_VIETNAM_STAGING.json; không chạy lại thu thập nếu file đang có trên máy')
    assert_condition(ADMIN.exists(),'Thiếu cache địa phương bước 4A. Hãy chạy xong bước 4A hiện hành (2026) trước.')
    payload=json.loads(STAGING.read_text(encoding='utf-8-sig'))
    assert_condition(payload.get('data_type')=='VOYNESTA_VIETNAM_STAGING_NOT_VERIFIED','Staging sai định dạng')
    records=payload.get('records',[])
    assert_condition(isinstance(records,list) and len(records)>0,'Staging không có khách sạn')
    admin=json.loads(ADMIN.read_text(encoding='utf-8'))
    wards=admin.get('wards',[])
    assert_condition(len(wards)>=700,'Cache địa giới hiện hành không đủ cấp xã; không dùng dữ liệu lịch sử')
    by_province={p:{} for p in set(CITY_PROVINCES.values())}
    for w in wards:
        p=norm_code(w.get('provinceCode'),2);code=norm_code(w.get('code'),5)
        if p in by_province and code:by_province[p][code]=str(w.get('name') or '')
    assert_condition(all(len(v)>=30 for v in by_province.values()),'Cache có tỉnh thiếu mã xã; dừng để tránh gán sai')
    needed=set(CITY_PROVINCES[str(r.get('city_key'))] for r in records)
    ward_index={};failed=[]
    print(f'Khách sạn từ OSM: {len(records)}. Đối chiếu đa giác xã/phường 2026 tại {len(needed)} tỉnh...')
    for p in sorted(needed):
        try:ward_index[p],_ = load_gis(p,set(by_province[p]),offline=opts.offline)
        except (ValueError,UnicodeError,OSError,TypeError) as err:
            failed.append(p);ward_index[p]=[]
            print(f'  [DỪNG TỰ GÁN TỈNH {p}] {err}')
        if not ward_index[p]:failed.append(p)
    if len(failed)==len(needed):
        raise ValueError('Không tải/đọc được GeoJSON cho tỉnh nào; KHÔNG ghi CSV. Hãy kiểm tra kết nối hoặc nguồn dữ liệu.')
    prior=read_review()
    result,rows=inspect_rows(records,prior,ward_index,by_province,opts.edge_m)
    counts=Counter(x['status'] for x in result)
    print('\nKẾT QUẢ DỰ KIẾN (KHÔNG GHI SUPABASE):')
    for k,v in sorted(counts.items()):print(f'  {k}: {v}')
    uncertain=[r for r in result if r['status'] not in ('TU_GAN_GIS','DA_DUYET_THU_CONG')]
    if uncertain:
        print('\nMỘT SỐ KHÁCH SẠN CẦN KIỂM TRA:')
        for r in uncertain[:14]:print(f' - {r["name"]} ({r["city"]}) — {r["status"]} {r["ward_name"]}')
    if not opts.write:
        print('\n[CHẾ ĐỘ XEM TRƯỚC] Chưa sửa CSV hoặc database. Chạy --write để ghi CSV đã tự gán.')
        return
    if counts.get('TU_GAN_GIS',0)==0:
        raise ValueError('Không tự gán chắc chắn được khách sạn nào. DỪNG, KHÔNG ghi CSV.')
    if REVIEW.exists():
        backup=REVIEW.with_name(REVIEW.stem+'.backup-'+datetime.now().strftime('%Y%m%d-%H%M%S')+'.csv')
        shutil.copy2(REVIEW,backup)
        print(f'[SAO LƯU CSV CŨ] {backup}')
    write_csv(REVIEW,rows,COLS)
    write_csv(REPORT,result,['osm_key','name','city','status','province','ward','ward_name','distance_to_border_m','notes'])
    REPORT_JSON.write_text(json.dumps({'source':'https://www.tinhthanhpho.com/api-docs','source_license':'CC BY 4.0',
            'generated_at':datetime.now().isoformat(), 'counts':dict(counts),'records':result},ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'[ĐÃ GHI CSV] {REVIEW}')
    print(f'[BÁO CÁO] {REPORT}')
    print('CHƯA ghi Supabase. Bước tiếp theo: python tools/collect_vietnam_hotels.py merge-reviews')

if __name__=='__main__':
    try:main()
    except Exception as err:
        print('[LỖI] '+str(err),file=sys.stderr)
        sys.exit(1)
