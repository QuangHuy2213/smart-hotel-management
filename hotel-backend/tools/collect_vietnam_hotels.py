#!/usr/bin/env python3
"""Collect 8-city Vietnamese OSM hotels into a reviewable VOYNESTA staging dataset.

Python >=3.9 standard library. Read-only preparation: never writes to PostgreSQL.
Overpass endpoint is public; respect its quota, robots/terms, no scraping booking sites.
An OSM location is approximate/crowdsourced and NOT proof of a hotel's current operation.
"""
from __future__ import annotations
import argparse
import csv
import json
import re
import sys
import time
import unicodedata
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

# name, province (source-city descriptive only), bbox (south,west,north,east), quota
CITIES = {
 'hcm': {'city':'TP.HCM','province':'TP. Hồ Chí Minh','bbox':[10.72,106.62,10.89,106.81],'quota':20},
 'hanoi': {'city':'Hà Nội','province':'Hà Nội','bbox':[20.97,105.76,21.11,105.92],'quota':20},
 'danang': {'city':'Đà Nẵng','province':'Đà Nẵng','bbox':[15.98,108.15,16.13,108.28],'quota':20},
 'dalat': {'city':'Đà Lạt','province':'Lâm Đồng','bbox':[11.90,108.37,12.05,108.54],'quota':15},
 'nhatrang': {'city':'Nha Trang','province':'Khánh Hòa','bbox':[12.18,109.14,12.32,109.23],'quota':15},
 'phuquoc': {'city':'Phú Quốc','province':'An Giang (hiện hành; kiểm tra mã DB)','bbox':[9.88,103.82,10.40,104.11],'quota':15},
 'hue': {'city':'Huế','province':'TP. Huế','bbox':[16.40,107.51,16.53,107.65],'quota':8},
 'hoian': {'city':'Hội An','province':'Đà Nẵng (hiện hành; kiểm tra mã DB)','bbox':[15.85,108.29,15.95,108.43],'quota':7},
}
# Administrative names above are hints for present-day structure, NOT mappings to user's DB.
# A 2026 installation may contain historic district/province lists; the importer requires exact DB codes.
DEFAULT_URL = 'https://overpass-api.de/api/interpreter'


def nrm(value):
 s = unicodedata.normalize('NFD',str(value or '').casefold().replace('đ','d'))
 return re.sub(r'[^a-z0-9]+',' ', ''.join(c for c in s if not unicodedata.combining(c))).strip()


def get_query(cfg):
 south,west,north,east = cfg['bbox']
 return f'[out:json][timeout:50];nwr["tourism"="hotel"]["name"]({south},{west},{north},{east});out center;'


def fetch(args):
 cache = args.cache
 cache.mkdir(parents=True,exist_ok=True)
 keys = list(CITIES) if args.city == 'all' else [args.city]
 for key in keys:
  file = cache/f'{key}.json'
  if file.exists() and not args.force:
   print(f'[CACHE] {key}: {file} (giữ nguyên; --force để tải lại)')
   continue
  if args.offline:
   print(f'[OFFLINE] chưa có {file}',file=sys.stderr)
   continue
  body = urlencode({'data':get_query(CITIES[key])}).encode('utf8')
  request = Request(args.endpoint,data=body,headers={
    'User-Agent':args.user_agent, 'Accept':'application/json',
    'Content-Type':'application/x-www-form-urlencoded'},method='POST')
  for trial in range(3):
   try:
    with urlopen(request,timeout=100) as resp:
     raw = resp.read(16_000_000)
     obj = json.loads(raw)
     if not isinstance(obj.get('elements'),list) or obj.get('remark'):
      raise ValueError(f'Phản hồi Overpass không hợp lệ: {str(obj.get("remark",""))[:150]}')
     file.write_text(json.dumps(obj,ensure_ascii=False,indent=2),encoding='utf8')
     print(f'[OK] {key}: {len(obj["elements"])} OSM entries → {file}')
     break
   except (HTTPError,URLError,TimeoutError,ValueError) as e:
    print(f'[RETRY {trial+1}/3] {key}: {e}',file=sys.stderr)
    if trial==2: print(f'[SKIP] {key}: chưa tải được, không tạo dữ liệu giả',file=sys.stderr)
    else: time.sleep(5*(trial+1))
  time.sleep(max(1.5,args.delay))


def valid_gps(lat,lon,bbox):
 try:
  lat,lon=float(lat),float(lon)
  return bbox[0]<=lat<=bbox[2] and bbox[1]<=lon<=bbox[3]
 except (TypeError,ValueError): return False


def address_of(tags,city):
 pieces=[]
 for key in ('addr:housenumber','addr:street'):
  if tags.get(key): pieces.append(str(tags[key]).strip())
 street=', '.join(pieces)
 return f'{street}, {city}' if street else city


def score_of(tags):
 s=3
 if tags.get('addr:street'): s+=7
 if tags.get('addr:housenumber'): s+=3
 if tags.get('website') or tags.get('contact:website'): s+=5
 if tags.get('phone') or tags.get('contact:phone'): s+=3
 if tags.get('stars'): s+=2
 if tags.get('rooms'): s+=2
 if tags.get('email'): s+=1
 if tags.get('wikidata') or tags.get('wikimedia_commons'): s+=4
 if tags.get('image'): s+=2
 if any(x in nrm(tags.get('name')) for x in ('guest house','hostel','nhà nghỉ','homestay')): s-=4
 if tags.get('fixme'): s-=10
 return s


def geo_km(a,b):
 import math
 p=math.pi/180
 y=(a['latitude']-b['latitude'])*111.2
 x=(a['longitude']-b['longitude'])*111.2*math.cos((a['latitude']+b['latitude'])/2*p)
 return (x*x+y*y)**0.5


def normalize_region(key,raw):
 cfg=CITIES[key]
 rawitems=raw.get('elements',[])
 best=[]
 unique_keys=set()
 for e in rawitems:
  t=e.get('tags') or {}
  if t.get('tourism')!='hotel' or not (t.get('name:vi') or t.get('name')):continue
  lat=e.get('lat',(e.get('center') or {}).get('lat'))
  lon=e.get('lon',(e.get('center') or {}).get('lon'))
  if not valid_gps(lat,lon,cfg['bbox']):continue
  source_key=f'{e.get("type")}/{e.get("id")}'
  if not re.fullmatch(r'(node|way|relation)/\d+',source_key) or source_key in unique_keys: continue
  unique_keys.add(source_key)
  name=str(t.get('name:vi') or t.get('name')).strip()
  if not name or len(name)>180:continue
  # OSM image tag is never assumed to be a reusable licensed image.
  best.append({
   'osm_key':source_key,'osm_url':f'https://www.openstreetmap.org/{source_key}',
   'name':name,'name_osm':str(t.get('name') or name),
   'city_key':key,'city':cfg['city'],'province':cfg['province'],
   'latitude':float(lat),'longitude':float(lon),
   'address_provisional':address_of(t,cfg['city']),
   'street_osm':str(t.get('addr:street') or ''),
   'house_number_osm':str(t.get('addr:housenumber') or ''),
   'district_hint_osm':str(t.get('addr:district') or t.get('addr:subdistrict') or ''),
   'phone_unverified':str(t.get('phone') or t.get('contact:phone') or ''),
   'website_unverified':str(t.get('website') or t.get('contact:website') or ''),
   'email_unverified':str(t.get('email') or ''),
   'stars_osm':str(t.get('stars') or ''),'rooms_osm':str(t.get('rooms') or ''),
   'description_osm':str(t.get('description') or '')[:1000],
   'wikidata':str(t.get('wikidata') or ''),'wikimedia_commons':str(t.get('wikimedia_commons') or ''),
   'image_link_osm':str(t.get('image') or ''),'image_url_verified':'',
   'image_license':'','image_author':'','image_credit_url':'',
   'photo_review':'CHUA_TIM_ANH', 'approved_photos':[],
   'province_code_db':'','district_code_db':'',
   'location_review':'CHUA_XAC_MINH','data_review':'CHUA_XAC_MINH',
   'suggested_hotel_status':'DRAFT', 'room_prices_are_demo':'YES',
   'score':score_of(t),'source_license':'ODbL',
  })
 best.sort(key=lambda r:(-r['score'],nrm(r['name']),r['osm_key']))
 dedup=[]
 for r in best:
  if any(nrm(r['name']) == nrm(pr['name']) and geo_km(r,pr)<0.18 for pr in dedup):
   continue
  dedup.append(r)
 return dedup


REVIEW_COLS=['osm_key','city_key','city','province','name','address_provisional','district_hint_osm',
 'latitude','longitude','score','staff_key','osm_url','province_code_db','district_code_db',
 'location_review','data_review','photo_review','image_url_verified','notes']


def write_csv(file, rows,cols):
 file.parent.mkdir(parents=True,exist_ok=True)
 with file.open('w',encoding='utf-8-sig',newline='') as handle:
  wr=csv.DictWriter(handle,fieldnames=cols,extrasaction='ignore')
  wr.writeheader();wr.writerows(rows)


def prepare(args):
 selected=[];report={};city_index={}
 for key,cfg in CITIES.items():
  p=args.cache/f'{key}.json'
  if not p.exists():
   report[key]={'city':cfg['city'],'quota':cfg['quota'],'loaded':0,'selected':0,'status':'MISSING_RAW_DATA'}
   continue
  raw=json.loads(p.read_text(encoding='utf8'))
  normalized=normalize_region(key,raw)
  # Reuse prior manually verified Commons photo for Dalat Palace, when a vetted
  # local reference file exists. Do not trust arbitrary OSM image links.
  if key=='dalat':
   reference=args.cache.parent/'VOYNESTA_DALAT_STAGING_REFERENCE.json'
   if reference.exists():
    previous=json.loads(reference.read_text(encoding='utf8'))
    confirmed={r['osm_key']:r for r in previous.get('records',[])
      if r.get('photo_review')=='DA_XAC_MINH_ANH' and r.get('image_url_verified')
      and r.get('image_credit_url') and r.get('image_license')}
    for r in normalized:
     old=confirmed.get(r['osm_key'])
     if old:
      for field in ('image_url_verified','image_credit_url','image_author','image_license','photo_review'):
       r[field]=old.get(field,'')
      r['score']+=26
    normalized.sort(key=lambda r:(-r['score'],nrm(r['name']),r['osm_key']))
  pick=normalized[:cfg['quota']]
  city_index[key]=pick
  report[key]={'city':cfg['city'],'quota':cfg['quota'],'loaded':len(raw.get('elements',[])),
   'valid_unique':len(normalized),'selected':len(pick),
   'status':'OK' if len(pick)==cfg['quota'] else 'INSUFFICIENT'}
 # Alternate STAFF A/B globally, deterministic by ordered 8 region keys.
 for key,pick in city_index.items():
  for r in pick:
   r['staff_key']='A' if len(selected)%2==0 else 'B'
   selected.append(r)
 assert len(selected)<=120
 payload={
  'data_type':'VOYNESTA_VIETNAM_STAGING_NOT_VERIFIED',
  'source':'OpenStreetMap / Overpass API','source_license':'ODbL',
  'warning':'STAFF allocation is a DEMO arrangement, not real hotel authorization. No room prices or availability. Verify province/district for EACH record and photos before public use.',
  'quotas':{key:cfg['quota'] for key,cfg in CITIES.items()},
  'records':selected,
 }
 out=args.out
 out.mkdir(parents=True,exist_ok=True)
 (out/'VOYNESTA_VIETNAM_STAGING.json').write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding='utf8')
 write_csv(out/'VOYNESTA_VIETNAM_REVIEW_120.csv',selected,REVIEW_COLS)
 report['summary']={
  'expected':120,'selected':len(selected), 'remaining':120-len(selected),
  'staff_A':sum(r['staff_key']=='A' for r in selected),
  'staff_B':sum(r['staff_key']=='B' for r in selected),
  'missing_region_keys':[k for k in CITIES if k not in city_index],
  'photos_verified':sum(r.get('photo_review')=='DA_XAC_MINH_ANH' for r in selected),
  'database_imported':False,
 }
 (out/'VOYNESTA_COVERAGE_REPORT.json').write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf8')
 print('\nĐÃ CHUẨN BỊ DỮ LIỆU — chưa nhập DB, ảnh chưa xác minh')
 for key,c in CITIES.items():
  rr=report[key]
  print(f'{c["city"]:<12}: {rr["selected"]:>2}/{c["quota"]}  {rr["status"]}')
 print('TỔNG:',len(selected),'/120 | STAFF A:',report['summary']['staff_A'],
       '| STAFF B:',report['summary']['staff_B'])
 print('File:',out/'VOYNESTA_VIETNAM_STAGING.json')


def merge_reviews(args):
 payload=json.loads(args.input.read_text(encoding='utf8'))
 records=payload.get('records',[])
 if payload.get('data_type')!='VOYNESTA_VIETNAM_STAGING_NOT_VERIFIED' or not isinstance(records,list):
  raise ValueError('Sai định dạng staging toàn quốc')
 by_key={r['osm_key']:r for r in records}
 changes=0
 with args.review_csv.open(encoding='utf-8-sig',newline='') as fd:
  rows=list(csv.DictReader(fd))
 for row in rows:
  r=by_key.get(row.get('osm_key'))
  if r is None:continue
  if row.get('city_key') != r.get('city_key') or row.get('staff_key') != r.get('staff_key'):
   raise ValueError('CSV bị sửa city_key/staff_key; ngừng để tránh gán sai quyền')
  # Only user-reviewed admin location code flags may transfer.
  for field in ('province_code_db','district_code_db','location_review','data_review'):
   r[field]=row.get(field,'').strip()
  changes+=1
 args.output.parent.mkdir(parents=True,exist_ok=True)
 args.output.write_text(json.dumps(payload,ensure_ascii=False,indent=2),encoding='utf8')
 print('Đã hợp nhất',changes,'dòng; chưa import DB; file:',args.output)


def main():
 root=Path('data/imports/vietnam')
 p=argparse.ArgumentParser(description='VOYNESTA: thu thập khách sạn Việt Nam ở 8 địa điểm, giới hạn 120')
 sub=p.add_subparsers(dest='cmd',required=True)
 f=sub.add_parser('fetch',help='Tải 8 vùng từ Overpass API (đã cache không tải lại)')
 f.add_argument('--city',choices=['all',*CITIES],default='all')
 f.add_argument('--cache',type=Path,default=root/'cache')
 f.add_argument('--endpoint',default=DEFAULT_URL)
 f.add_argument('--delay',type=float,default=3.0)
 f.add_argument('--force',action='store_true')
 f.add_argument('--offline',action='store_true')
 f.add_argument('--user-agent',default='VOYNESTA-Demo/1.0 (student hotel-data research; contact via project owner)')
 pr=sub.add_parser('prepare',help='Chọn tối đa 120 hotel, chia đều STAFF A/B; KHÔNG nhập DB')
 pr.add_argument('--cache',type=Path,default=root/'cache')
 pr.add_argument('--out',type=Path,default=root/'prepared')
 m=sub.add_parser('merge-reviews',help='Gộp mã địa phương đã kiểm tra vào staging')
 m.add_argument('--input',type=Path,default=root/'prepared/VOYNESTA_VIETNAM_STAGING.json')
 m.add_argument('--review-csv',type=Path,default=root/'prepared/VOYNESTA_VIETNAM_REVIEW_120.csv')
 m.add_argument('--output',type=Path,default=root/'prepared/VOYNESTA_VIETNAM_READY.json')
 a=p.parse_args()
 if a.cmd=='fetch':fetch(a)
 elif a.cmd=='prepare':prepare(a)
 elif a.cmd=='merge-reviews':merge_reviews(a)

if __name__=='__main__':
 try:main()
 except Exception as e:
  print('LỖI:',str(e),file=sys.stderr);sys.exit(1)
