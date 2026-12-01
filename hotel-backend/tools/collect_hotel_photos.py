#!/usr/bin/env python3
"""VOYNESTA: enrich pre-existing OSM hotel data with LICENSED Wikimedia Commons photo CANDIDATES.

No unauthorized scraping, no changes to PostgreSQL, no fabricated hotel prices/rooms.
Uses only the official public Wikimedia Commons Action API, fetches copyright metadata.
Requires human review before marking a candidate as an image of the listed hotel.
Python >= 3.9, standard library only.
"""

import argparse
import os
import csv
import hashlib
import html
import json
import re
import sys
import time
import datetime
import email.utils
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API = 'https://commons.wikimedia.org/w/api.php'
PROGRESS_FILE = 'VOYNESTA_TIM_ANH_TIEND0.json'  # Checkpoint: resume without requesting same hotel again
STOPWORDS = {'khach','san','hotel','hotels','resort','homestay','guesthouse', 'hostel',
             'dalat','da','lat','lam','dong','the','a','and','&','villa','house','home','of','at'}
COLUMNS = [
    'osm_key', 'hotel_name', 'image_file', 'image_url', 'thumbnail_url',
    'file_page', 'license', 'license_url', 'author', 'author_html',
    'credit_html', 'description', 'match_score', 'review_status',
]


def plain_html(value):
    """Convert HTML-ish Wikimedia attribution text to plain text."""
    value = re.sub(r'<(script|style)[^>]*>.*?</\1>', '', str(value or ''), flags=re.S | re.I)
    value = re.sub(r'<[^>]+>', ' ', value)
    return ' '.join(html.unescape(value).split())


def field(meta, key):
    value = (meta or {}).get(key) or {}
    return value.get('value', '') if isinstance(value, dict) else ''


def normalize(s):
    s = unicodedata.normalize('NFKD', str(s or '').lower().replace('đ', 'd'))
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9 ]+', ' ', s).strip()


def distinct_name_tokens(s):
    return set(normalize(s).split()) - STOPWORDS


def image_match_score(hotel, title, description):
    """Textual relevance only: NOT image identity proof."""
    tokens = distinct_name_tokens(hotel)
    if not tokens:
        return 0
    title_n = normalize(title.replace('File:', ''))
    desc_n = normalize(description)
    title_tokens = set(title_n.split())
    desc_tokens = set(desc_n.split())
    title_match = len(tokens & title_tokens) / len(tokens)
    desc_match = len(tokens & desc_tokens) / len(tokens)
    exact_fragment = normalize(hotel) in title_n or normalize(hotel) in desc_n
    score = round(min(1, 0.78 * title_match + 0.15 * desc_match + 0.07 * exact_fragment), 3)
    # Generic hotel names should never look convincingly matched on one word alone.
    if len(tokens) == 1:
        score = min(score, 0.6)
    return score


def license_is_allowed(meta):
    short = plain_html(field(meta, 'LicenseShortName')).strip()
    short_n = normalize(short)
    no_hyphens = short_n.replace(' ', '')
    allowed = (short_n.startswith('cc by ') or short_n == 'cc by'
               or short_n.startswith('cc by sa ')
               or short_n.startswith('cc0') or short_n.startswith('public domain')
               or short_n.startswith('pd ') or short_n == 'pd')
    forbidden = (' nc ' in f' {short_n} ' or ' nd ' in f' {short_n} '
                 or ' noncommercial' in short_n or 'noderivatives' in no_hyphens)
    return bool(allowed and not forbidden), short


class RateLimited(RuntimeError):
    """Stop the batch and preserve progress when Wikimedia asks us to slow down."""

    def __init__(self, seconds=None):
        self.seconds = seconds
        extra = f' Sau ít nhất {seconds} giây hãy thử lại.' if seconds is not None else ' Hãy thử lại sau.'
        super().__init__('Wikimedia Commons giới hạn yêu cầu (429).' + extra)


def retry_after_seconds(header):
    if not header:
        return None
    try:
        return max(0, int(header.strip()))
    except (TypeError, ValueError):
        try:
            dt = email.utils.parsedate_to_datetime(header)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=datetime.timezone.utc)
            return max(0, int((dt - datetime.datetime.now(datetime.timezone.utc)).total_seconds()) + 1)
        except (TypeError, ValueError, OverflowError):
            return None


def api_request(params, timeout, agent, tries=3):
    url = API + '?' + urllib.parse.urlencode(params)
    req = urllib.request.Request(url, headers={
        'User-Agent': agent,
        'Accept': 'application/json',
        'Accept-Encoding': 'identity',
    })
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = json.loads(resp.read().decode('utf-8'))
                if 'error' in body:
                    raise RuntimeError('Commons API: ' + str(body['error']))
                return body
        except urllib.error.HTTPError as exc:
            if exc.code == 429:
                # Respect Retry-After. Do NOT keep hammering the API.
                raise RateLimited(retry_after_seconds(exc.headers.get('Retry-After'))) from exc
            if exc.code not in (502, 503, 504) or attempt == tries - 1:
                raise RuntimeError(f'Commons API: HTTP {exc.code}') from exc
            delay = retry_after_seconds(exc.headers.get('Retry-After'))
            time.sleep(delay if delay is not None else min(30, 5 * (attempt + 1)))
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt == tries - 1:
                raise RuntimeError(f'Commons API: {exc}') from exc
            time.sleep(5 * (attempt + 1))
    raise RuntimeError('Không truy cập được Commons API')


def search_photo_candidates(hotel, city, agent, timeout, per_hotel):
    # Wikimedia API: allowed public metadata access, not scraping hotel booking platforms.
    # More tolerant than searching for the whole Vietnamese hotel name plus city.
    # Examples: 'Khách sạn Nikko Saigon' -> 'Nikko Saigon'. Manual validation is mandatory.
    query_name = re.sub(r'^(?:khách\s*sạn|khach\s*san)\s+', '', hotel, flags=re.I).strip()
    query_name = query_name or hotel
    search_phrase = query_name if len(distinct_name_tokens(query_name)) >= 2 else query_name + ' ' + city
    data = api_request({
        'action': 'query', 'generator': 'search',
        'gsrsearch': search_phrase, 'gsrnamespace': 6,
        'gsrlimit': min(15, per_hotel * 3),
        'prop': 'imageinfo', 'iiprop': 'url|extmetadata|size|mime',
        'iiurlwidth': 900, 'format': 'json', 'formatversion': 2,
        'maxlag': 5, 'iiextmetadatafilter': 'LicenseShortName|LicenseUrl|Artist|Credit|ImageDescription',
    }, timeout, agent)

    pages = data.get('query', {}).get('pages', [])
    result = []
    for page in pages:
        title = page.get('title', '')
        infos = page.get('imageinfo') or []
        if not infos or not title.startswith('File:'):
            continue
        info = infos[0]
        mime = info.get('mime', '')
        if mime not in ('image/jpeg', 'image/png', 'image/webp'):
            continue
        md = info.get('extmetadata') or {}
        allowed, short_license = license_is_allowed(md)
        if not allowed:
            continue
        img_url = info.get('url', '')
        thumb_url = info.get('thumburl') or img_url
        if not img_url.startswith('https://upload.wikimedia.org/'):
            continue
        description = plain_html(field(md, 'ImageDescription'))[:450]
        score = image_match_score(hotel, title, description)
        if score < 0.50:
            continue
        result.append({
            'image_file': title,
            'image_url': img_url,
            'thumbnail_url': thumb_url,
            'file_page': info.get('descriptionurl') or 'https://commons.wikimedia.org/wiki/' + urllib.parse.quote(title.replace(' ', '_')),
            'license': short_license,
            'license_url': plain_html(field(md, 'LicenseUrl')),
            'author': plain_html(field(md, 'Artist'))[:350],
            'author_html': str(field(md, 'Artist'))[:1500],
            'credit_html': str(field(md, 'Credit'))[:1500],
            'description': description,
            'match_score': score,
            'review_status': 'CAN_XAC_MINH_ANH',
        })
    result.sort(key=lambda r: r['match_score'], reverse=True)
    return result[:per_hotel]


def render_gallery(rows, path):
    """Static review gallery, no remote scripts and no automatic approval."""
    css = '''body{font:15px/1.6 system-ui,sans-serif;max-width:1150px;margin:24px auto;padding:0 20px;background:#f0f6f7;color:#163448}h1{font-size:28px}p.note{background:#e1f0ee;padding:12px 16px;border-radius:12px}article{margin:14px 0;padding:16px;border:1px solid #d4e5e9;border-radius:16px;background:white;display:grid;grid-template-columns:240px 1fr;gap:16px;box-shadow:0 5px 18px #0b3e4f0b}img{width:100%;max-height:175px;object-fit:contain;background:#eff5f5;border-radius:10px}h2{font-size:18px;margin:0 0 8px}small{color:#547181}a{color:#007f7c;overflow-wrap:anywhere}code{overflow-wrap:anywhere}@media(max-width:650px){article{grid-template-columns:1fr}}'''
    body = [f'<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VOYNESTA - Duyệt ảnh ứng viên</title><style>{css}</style><h1>VOYNESTA · Ảnh khách sạn cần duyệt</h1><p class="note"><strong>Chưa xác minh ảnh.</strong> Điểm khớp chỉ đo tên ảnh; phải kiểm tra ảnh thật đúng khách sạn, giấy phép và tác giả trước khi sử dụng. Đánh dấu <code>DUYET</code> trong CSV sau khi kiểm tra.</p>']
    for r in rows:
        e = lambda s: html.escape(str(s), quote=True)
        body.append(f'''<article><a target="_blank" rel="noopener noreferrer" href="{e(r['file_page'])}"><img loading="lazy" src="{e(r['thumbnail_url'])}" alt="Ảnh cần kiểm tra"></a><div><h2>{e(r['hotel_name'])}</h2><div>File ảnh: {e(r['image_file'])}</div><div>Giấy phép: <strong>{e(r['license'])}</strong></div><div>Tác giả: {e(r['author'])}</div><div>Điểm tương đồng tên: {e(r['match_score'])}</div><small>OSM: {e(r['osm_key'])}</small><p><a href="{e(r['file_page'])}" target="_blank" rel="noopener noreferrer">Mở nguồn ảnh và kiểm tra</a></p></div></article>''')
    body.append('</html>')
    path.write_text('\n'.join(body), encoding='utf-8')


def hotel_info_csv(records, path):
    """Export hotel profile + verified/candidate photo count for easy review."""
    cols = [
        'osm_key', 'name', 'address_provisional', 'city', 'province',
        'latitude', 'longitude', 'stars_osm', 'rooms_osm',
        'phone_unverified', 'website_unverified', 'image_url_verified',
        'approved_photo_count', 'photo_candidate_count', 'data_review',
    ]
    with path.open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=cols)
        writer.writeheader()
        for r in records:
            approved = r.get('approved_photos') or []
            writer.writerow({**{key: r.get(key, '') for key in cols},
                             'approved_photo_count': len(approved) + int(bool(r.get('image_url_verified'))),
                             'photo_candidate_count': len(r.get('photo_candidates') or []),
                             'image_url_verified': r.get('image_url_verified') or (approved[0].get('image_url') if approved else '')})


def prepare(args):
    data = json.loads(args.input.read_text(encoding='utf-8'))
    records = data.get('records', [])
    if not isinstance(records, list):
        raise ValueError('JSON cần có trường records là danh sách')
    shortlisted = [r for r in records if r.get('osm_key') and (r.get('name') or r.get('name_osm'))]
    shortlisted = shortlisted[:args.limit] if args.limit > 0 else shortlisted
    args.output.mkdir(parents=True, exist_ok=True)
    progress_file = args.output / PROGRESS_FILE
    progress = {}
    if progress_file.exists():
        saved = json.loads(progress_file.read_text(encoding='utf-8'))
        progress = saved.get('processed', {})
        if not isinstance(progress, dict):
            raise ValueError('Checkpoint không hợp lệ')
    total = len(shortlisted)
    attempted_in_batch = 0
    was_limited = False
    errors = []

    # Save after EACH hotel so Ctrl+C, connection failures or rate limiting do not lose results.
    for n, hotel in enumerate(shortlisted, 1):
        key = str(hotel['osm_key'])
        name = hotel.get('name') or hotel.get('name_osm') or ''
        existing = progress.get(key)
        if existing and (not args.retry_empty or existing.get('candidates')):
            continue
        if args.batch_size > 0 and attempted_in_batch >= args.batch_size:
            break
        print(f'[{n}/{total}] Tìm ảnh: {name}', flush=True)
        try:
            photos = search_photo_candidates(name, hotel.get('city', ''), args.user_agent, args.timeout, args.max_photos)
            progress[key] = {'hotel_name': name, 'candidates': photos, 'status': 'success'}
            attempted_in_batch += 1
            print(f'    -> {len(photos)} ảnh ứng viên CHƯA DUYỆT', flush=True)
        except RateLimited as exc:
            was_limited = True
            errors.append({'osm_key': key, 'hotel_name': name, 'error': str(exc)})
            print(f'    -> DỪNG AN TOÀN: {exc}', file=sys.stderr, flush=True)
            break
        except Exception as exc:
            errors.append({'osm_key': key, 'hotel_name': name, 'error': str(exc)})
            print(f'    -> LỖI: {exc} (không đánh dấu đã xong; lần sau thử lại)', file=sys.stderr, flush=True)
            # If a service is failing, do not continue sending many failed requests.
            break
        finally:
            progress_file.write_text(json.dumps({'processed': progress}, ensure_ascii=False, indent=2), encoding='utf-8')
        time.sleep(max(0, args.delay))

    row_map = {str(r['osm_key']): r for r in records if r.get('osm_key')}
    new_rows = []
    for key, entry in progress.items():
        for candidate in entry.get('candidates', []):
            if key not in row_map:
                continue
            new_rows.append({'osm_key': key, 'hotel_name': entry.get('hotel_name', ''), **candidate})
    photos_csv = args.output / 'VOYNESTA_ANH_UNG_VIEN_DUYET.csv'
    # Do not erase any manual DUYET review from a previous batch.
    prior_approved = set()
    if photos_csv.exists():
        with photos_csv.open(encoding='utf-8-sig', newline='') as old_file:
            for old_row in csv.DictReader(old_file):
                if old_row.get('review_status', '').strip().upper() == 'DUYET':
                    prior_approved.add((old_row.get('osm_key'), old_row.get('image_file')))
    for row in new_rows:
        if (row.get('osm_key'), row.get('image_file')) in prior_approved:
            row['review_status'] = 'DUYET'
    with photos_csv.open('w', encoding='utf-8-sig', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=COLUMNS)
        writer.writeheader()
        writer.writerows(new_rows)
    render_gallery(new_rows, args.output / 'VOYNESTA_XEM_ANH.html')
    original_with_candidates = []
    grouped = {}
    for row in new_rows:
        grouped.setdefault(row['osm_key'], []).append(row)
    for record in records:
        copy = dict(record)
        copy['photo_candidates'] = grouped.get(str(record.get('osm_key')), [])
        copy['photo_review'] = copy.get('photo_review', 'CHUA_TIM_ANH')
        original_with_candidates.append(copy)
    enriched = {**data, 'records': original_with_candidates,
                'enrichment': {'source': 'Wikimedia Commons Action API',
                               'photos_are_unverified_candidates': True,
                               'hotels_queried': len(progress),
                               'photo_candidates': len(new_rows), 'errors_last_run': errors}}
    hotel_info_csv(original_with_candidates, args.output / 'VOYNESTA_THONG_TIN_VA_ANH.csv')
    (args.output / 'VOYNESTA_VIETNAM_CO_ANH_UNG_VIEN.json').write_text(
        json.dumps(enriched, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'\nHoàn tất lượt này: {attempted_in_batch} khách sạn mới')
    print(f'Đã kiểm tra tổng cộng: {len(progress)}/{total} khách sạn')
    print(f'Ảnh ứng viên tìm được: {len(new_rows)} (chưa duyệt)')
    print(f'Báo cáo: {args.output / "VOYNESTA_XEM_ANH.html"}')
    if was_limited:
        print('Đã ngừng yêu cầu do lỗi 429. Đừng chạy lại ngay; tôn trọng thời gian Retry-After.')
    elif len(progress) < total:
        print('Hãy chạy lại file .bat sau để tiếp tục từ khách sạn chưa xử lý.')
    else:
        print('Đã kiểm tra hết danh sách; ảnh ứng viên cần được duyệt thủ công.')
    print('KHÔNG ghi database. Chỉ DUYỆT ảnh thực sự đúng khách sạn và có giấy phép phù hợp.')


def apply_approved(args):
    data = json.loads(args.input.read_text(encoding='utf-8'))
    records = data.get('records')
    if not isinstance(records, list):
        raise ValueError('JSON cần có danh sách records')
    existing = {r.get('osm_key'): r for r in records}
    accepted = 0
    with args.approved.open(encoding='utf-8-sig', newline='') as file:
        for row in csv.DictReader(file):
            if row.get('review_status', '').strip().upper() != 'DUYET':
                continue
            record = existing.get(row.get('osm_key'))
            if not record:
                continue
            if not row.get('image_url','').startswith('https://upload.wikimedia.org/'):
                continue
            # Never turn a hotel candidate into a photo from a different hotel without manual approval.
            photo = {k: row.get(k,'') for k in COLUMNS if k not in ('osm_key','hotel_name','review_status')}
            photo['source'] = 'Wikimedia Commons'
            photo['verified_by_user'] = True
            old = record.get('approved_photos') or []
            if all(p.get('image_url') != photo['image_url'] for p in old):
                record['approved_photos'] = old + [photo]
                accepted += 1
            record['photo_review'] = 'NGUOI_DUNG_DA_DUYET'
    args.output.mkdir(parents=True, exist_ok=True)
    target = args.output / 'VOYNESTA_VIETNAM_ANH_DA_DUYET.json'
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    hotel_info_csv(records, args.output / 'VOYNESTA_THONG_TIN_VA_ANH_DA_DUYET.csv')
    print(f'Đã gộp {accepted} ảnh được duyệt vào {target}; CHƯA import database.')


def download_approved(args):
    """Download ONLY approved, licensed Commons assets; keep attribution manifest."""
    data = json.loads(args.input.read_text(encoding='utf-8'))
    records = data.get('records')
    if not isinstance(records, list):
        raise ValueError('JSON phải có records')
    args.output.mkdir(parents=True, exist_ok=True)
    manifest = []
    attempted = 0
    errors = []
    for hotel in records:
        for photo in (hotel.get('approved_photos') or []):
            if not photo.get('verified_by_user'):
                continue
            url = photo.get('thumbnail_url') or photo.get('image_url') or ''
            parts = urllib.parse.urlsplit(url)
            if parts.scheme != 'https' or parts.hostname != 'upload.wikimedia.org':
                errors.append(f'{hotel.get("name")}: không phải URL Wikimedia HTTPS')
                continue
            attempted += 1
            photo_type = Path(parts.path).suffix.lower()
            if photo_type not in ('.jpg','.jpeg','.png','.webp'):
                # Wikimedia resized images sometimes append a width before extension.
                photo_type = '.jpg'
            key = re.sub(r'[^a-zA-Z0-9_-]', '_', hotel.get('osm_key','hotel'))
            token = hashlib.sha256(url.encode()).hexdigest()[:12]
            filename = f'{key}_{token}{photo_type}'
            path = args.output / filename
            part = path.with_name(path.name + '.part')
            try:
                if not path.exists():
                    req = urllib.request.Request(url, headers={'User-Agent': args.user_agent})
                    with urllib.request.urlopen(req, timeout=args.timeout) as resp:
                        mime = resp.headers.get('Content-Type','').split(';')[0].strip()
                        if mime not in ('image/jpeg','image/png','image/webp'):
                            raise ValueError('Phản hồi không phải ảnh JPEG/PNG/WEBP')
                        total = 0
                        with part.open('wb') as file:
                            while True:
                                chunk = resp.read(65536)
                                if not chunk:
                                    break
                                total += len(chunk)
                                if total > args.max_bytes:
                                    raise ValueError('Ảnh quá giới hạn kích thước tải')
                                file.write(chunk)
                    part.replace(path)
                photo['local_path'] = str(path)
                manifest.append({'osm_key':hotel.get('osm_key'), 'hotel_name':hotel.get('name'),
                                 'local_path':str(path), 'file_page':photo.get('file_page'),
                                 'author':photo.get('author'), 'license':photo.get('license'),
                                 'license_url':photo.get('license_url'), 'original_url':url})
                print(f'Đã tải {filename}', flush=True)
                time.sleep(args.delay)
            except Exception as exc:
                if part.exists():
                    part.unlink()
                errors.append(f'{hotel.get("name")}: {exc}')
    (args.output / 'ANH_DA_TAI_VA_GHI_NGUON.json').write_text(
        json.dumps({'images':manifest,'errors':errors},ensure_ascii=False,indent=2),encoding='utf-8')
    (args.output / 'VOYNESTA_VIETNAM_ANH_DA_TAI.json').write_text(
        json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    print(f'Ảnh đã tải / tồn tại: {len(manifest)}; lượt thử: {attempted}; lỗi: {len(errors)}')
    print('Ảnh lưu ở thư mục bạn chọn; chưa tự gắn vào frontend hoặc database.')


def main():
    p = argparse.ArgumentParser(description='VOYNESTA Vietnam OSM + Wikimedia Commons photo enrichment')
    sub = p.add_subparsers(dest='action')
    collect = sub.add_parser('collect', help='Tìm ảnh ứng viên qua Commons API')
    collect.add_argument('--input', type=Path, required=True)
    collect.add_argument('--output', type=Path, default=Path('data/imports/vietnam/prepared/photos_review'))
    collect.add_argument('--limit', type=int, default=30, help='0 = toàn bộ khách sạn đã chọn')
    collect.add_argument('--max-photos', type=int, default=5)
    collect.add_argument('--batch-size', type=int, default=10, help='Số khách sạn MỚI xử lý mỗi lượt; 0 = không giới hạn')
    collect.add_argument('--retry-empty', action='store_true', help='Thử lại những khách sạn đã trả về 0 ảnh')
    collect.add_argument('--timeout', type=int, default=20)
    collect.add_argument('--delay', type=float, default=8.0)
    collect.add_argument('--user-agent', default='VOYNESTAStudentDemo/1.0 (educational, licensed-media research)',
                         help='Nên điền địa chỉ liên hệ thật của bạn theo khuyến nghị Wikimedia')
    approve = sub.add_parser('approve', help='Gộp ảnh trong CSV đã duyệt vào JSON; không import DB')
    approve.add_argument('--input', type=Path, required=True)
    approve.add_argument('--approved', type=Path, required=True)
    approve.add_argument('--output', type=Path, default=Path('data/imports/vietnam/prepared/photos_review'))
    download = sub.add_parser('download', help='Tải ảnh Commons đã duyệt về máy, giữ manifest ghi nguồn')
    download.add_argument('--input', type=Path, required=True)
    download.add_argument('--output', type=Path, default=Path('data/imports/vietnam/prepared/photos_review/photos'))
    download.add_argument('--timeout', type=int, default=30)
    download.add_argument('--max-bytes', type=int, default=10_000_000)
    download.add_argument('--delay', type=float, default=1.2)
    download.add_argument('--user-agent', default='VOYNESTAStudentDemo/1.0 (educational, licensed-media research)')
    args = p.parse_args()
    if args.action == 'collect':
        contact = os.environ.get('VOYNESTA_CONTACT_EMAIL', '').strip()
        if contact:
            args.user_agent = f'VOYNESTAStudentDemo/2.0 (contact: {contact})'
        if not contact:
            print('Lưu ý: chưa có VOYNESTA_CONTACT_EMAIL; dùng tốc độ chậm để tránh vượt hạn mức API.')
        prepare(args)
    elif args.action == 'approve':
        apply_approved(args)
    elif args.action == 'download':
        download_approved(args)
    else:
        p.print_help()


if __name__ == '__main__':
    main()
