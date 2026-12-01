#!/usr/bin/env python3
"""VOYNESTA: tải ảnh minh họa được cấp phép từ Pexels và lập bảng phân bổ cho khách sạn OSM.
Không crawl Traveloka. Không sửa schema, không ghi database, không sửa dữ liệu gốc.
Chạy tại thư mục hotel-backend: python tools/tao_thu_vien_anh_demo.py
"""
import argparse
import csv
import hashlib
import json
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

# Các trang ảnh công khai đã được kiểm tra trên Pexels: https://www.pexels.com/photo/...-ID/
# Lưu nguồn để đối chiếu giấy phép: https://www.pexels.com/license/
PHOTOS = [
    (6130052, 'resort', 'Hồ bơi khu nghỉ dưỡng nhiệt đới'),
    (6130048, 'resort', 'Hồ bơi khu nghỉ dưỡng'),
    (6130047, 'resort', 'Resort nhiệt đới'),
    (14024060, 'resort', 'Hồ bơi nhiệt đới'),
    (14024023, 'resort', 'Resort và hồ bơi'),
    (14022381, 'resort', 'Sân trong khu nghỉ dưỡng'),
    (15173125, 'resort', 'Hồ bơi bên sườn núi'),
    (9400881, 'resort', 'Khu phức hợp hồ bơi'),
    (14025913, 'lobby', 'Sảnh tiếp tân khu nghỉ dưỡng'),
    (14022368, 'lobby', 'Sảnh khách sạn'),
    (6876607, 'lobby', 'Quầy lễ tân'),
    (4455836, 'room', 'Phòng ngủ khách sạn'),
    (19045889, 'room', 'Phòng nghỉ nội thất gỗ'),
    (16436911, 'room', 'Phòng ngủ khu nghỉ dưỡng'),
    (16436912, 'room', 'Phòng nghỉ tiện nghi'),
    (6186822, 'room', 'Phòng ngủ hiện đại'),
    (6186810, 'room', 'Phòng ngủ sáng'),
    (8082564, 'room', 'Phòng nghỉ sang trọng'),
    (17948132, 'room', 'Phòng ngủ nội thất hiện đại'),
    (34672504, 'room', 'Phòng nghỉ cao cấp'),
]

BASE_DIR = Path(__file__).resolve().parents[2]
INPUT = BASE_DIR / 'hotel-backend/data/imports/vietnam/prepared/VOYNESTA_VIETNAM_STAGING.json'
FRONT_PUBLIC = BASE_DIR / 'hotel-frontend/public/demo-hotels'
OUTPUT = BASE_DIR / 'hotel-backend/data/imports/vietnam/prepared'


def download_image(photo_id: int, out_path: Path, width: int = 1100) -> bool:
    if out_path.exists() and out_path.stat().st_size > 15_000:
        return True
    link = f'https://images.pexels.com/photos/{photo_id}/pexels-photo-{photo_id}.jpeg?auto=compress&cs=tinysrgb&w={width}'
    req = Request(link, headers={'User-Agent': 'VOYNESTA-EducationalDemo/1.0 (photo source: Pexels)', 'Accept': 'image/jpeg,image/*;q=0.8'})
    for attempt in range(2):
        try:
            with urlopen(req, timeout=35) as res:
                ctype = res.headers.get('Content-Type', '').lower()
                data = res.read(3_000_001)
                # Chỉ nhận JPG/PNG/WebP đúng định dạng; không lưu HTML lỗi thành .jpg.
                jpeg = data.startswith(b'\xff\xd8\xff')
                if 'image/' not in ctype or len(data) < 15_000 or len(data) > 3_000_000 or not jpeg:
                    print(f'  [BO QUA] {photo_id}: không phải JPEG hợp lệ ({ctype}, {len(data)} bytes)')
                    return False
                out_path.write_bytes(data)
                return True
        except HTTPError as exc:
            print(f'  [HTTP {exc.code}] ảnh {photo_id}, lượt {attempt + 1}')
            if exc.code in (403, 404, 429):
                return False
        except (URLError, TimeoutError, OSError) as exc:
            print(f'  [LOI MANG] ảnh {photo_id}: {str(exc)[:150]}')
        if attempt == 0:
            time.sleep(3)
    return False


def choose(rows, category, seed, how_many):
    if not rows:
        return []
    start = int.from_bytes(hashlib.sha256(seed.encode('utf-8')).digest()[:4], 'big') % len(rows)
    return [rows[(start + i) % len(rows)] for i in range(min(how_many, len(rows)))]


def main():
    ap = argparse.ArgumentParser(description='Tạo bộ ảnh minh họa VOYNESTA từ ảnh Pexels được cấp phép')
    ap.add_argument('--input', default=str(INPUT), help='JSON staging 120 khách sạn đã có')
    ap.add_argument('--limit-images', type=int, default=20, help='Số ảnh nguồn tối đa được tải (mặc định 20)')
    ap.add_argument('--offline', action='store_true', help='Không tải mạng; chỉ dùng ảnh đã tồn tại')
    args = ap.parse_args()
    input_path = Path(args.input).resolve()
    if not input_path.exists():
        raise SystemExit(f'[LOI] Chưa có dữ liệu: {input_path}. Hãy chạy CHAY_1_THU_THAP.bat trước.')
    staging = json.loads(input_path.read_text(encoding='utf-8'))
    records = staging.get('records')
    if not isinstance(records, list) or not records:
        raise SystemExit('[LOI] staging.records trống hoặc sai định dạng')
    FRONT_PUBLIC.mkdir(parents=True, exist_ok=True)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    downloaded = []
    for idx, (photo_id, category, caption) in enumerate(PHOTOS[:max(0, args.limit_images)], 1):
        name = f'pexels-{photo_id}.jpg'
        f = FRONT_PUBLIC / name
        print(f'[{idx}/{min(len(PHOTOS), args.limit_images)}] {name} - {caption}', flush=True)
        success = f.is_file() and f.stat().st_size > 15_000 if args.offline else download_image(photo_id, f)
        if success:
            downloaded.append({'id':photo_id, 'category':category, 'caption':caption,
                               'url':f'/demo-hotels/{name}',
                               'source_url':f'https://www.pexels.com/search/hotel/',
                               'photo_page':f'https://www.pexels.com/photo/{photo_id}/',
                               'license':'Pexels License', 'filename':name})
            print('   [OK]')
        if not args.offline:
            time.sleep(1.2)
    if not downloaded:
        raise SystemExit('[LOI] Không tải được ảnh nào. Kiểm tra Internet hoặc mở trang https://www.pexels.com/ trên trình duyệt.')
    by_type = {t: [p for p in downloaded if p['category'] == t] for t in ('resort', 'lobby', 'room')}
    mapping = []
    for r in records:
        key = str(r.get('osm_key', ''))
        if not key or not r.get('city_key'):
            continue
        hotel_images = []
        # Hình tổng quan + phòng + sảnh; lặp hình trong bộ thư viện demo là có chủ đích.
        for cat in ('resort', 'room', 'lobby'):
            pool = by_type[cat] or downloaded
            for p in choose(pool, cat, key + cat, 1):
                if any(x['url'] == p['url'] for x in hotel_images):
                    continue
                hotel_images.append({
                    'url': p['url'], 'source_url': p['photo_page'],
                    'license': p['license'], 'photo_id': p['id'],
                    'is_illustration': True,
                    'alt_text': 'Ảnh minh họa phục vụ đồ án; không phải ảnh xác thực của ' + str(r.get('name','khách sạn')),
                })
        mapping.append({'osm_key':key, 'city_key':r['city_key'], 'name':r.get('name',''), 'images':hotel_images})
    payload = {
        'data_type': 'VOYNESTA_HOTEL_DEMO_IMAGE_MAPPING',
        'warning': 'ALL PHOTOS HERE ARE ILLUSTRATIONS, NOT VERIFIED IMAGES OF REAL NAMED HOTELS. KEEP DRAFT AND LABEL DEMO.',
        'license': 'https://www.pexels.com/license/',
        'hotel_count':len(mapping), 'unique_photo_count':len(downloaded), 'records':mapping,
        'photo_library':downloaded,
    }
    out_json = OUTPUT / 'VOYNESTA_DEMO_IMAGE_MAP.json'
    out_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')
    out_csv = OUTPUT / 'VOYNESTA_DEMO_IMAGE_MAP.csv'
    with out_csv.open('w', encoding='utf-8-sig', newline='') as f:
        w=csv.writer(f); w.writerow(['OSM_KEY','THANH_PHO','KHACH_SAN','ANH_1','ANH_2','ANH_3','GHI_CHU'])
        for r in mapping:
            urls=[x['url'] for x in r['images']]
            w.writerow([r['osm_key'],r['city_key'],r['name'],*(urls+['','',''])[:3], 'Ảnh minh họa Pexels - không phải ảnh thật của khách sạn'])
    print(f'\n[HOAN TAT] {len(downloaded)} ảnh đã tải; {len(mapping)} khách sạn được phân ảnh minh họa.')
    print(f'Ảnh: {FRONT_PUBLIC}\nBảng: {out_csv}\nJSON: {out_json}')
    print('CHƯA ghi vào Supabase. Sau khi import khách sạn DRAFT mới chạy công cụ attach TypeScript.')

if __name__ == '__main__':
    main()
