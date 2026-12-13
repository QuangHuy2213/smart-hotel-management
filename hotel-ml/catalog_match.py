"""Name/location match audit only: no merging or transfer to production."""
import csv,json,re,unicodedata
from collections import defaultdict
from datetime import datetime,timezone
from pathlib import Path
from final_benchmark import write
ROOT=Path(__file__).resolve().parent

def norm(s):
    s=unicodedata.normalize('NFD',str(s).casefold().replace('đ','d'))
    return ' '.join(re.sub(r'[^a-z0-9]+',' ',''.join(c for c in s if not unicodedata.combining(c))).split())

def contains(text,part): return (' '+part+' ') in (' '+text+' ') if part else False

def audit(public,local):
    byname=defaultdict(list)
    for row in public: byname[norm(row['name'])].append(row)
    matches=[]; counts=defaultdict(int)
    for h in local:
        candidates=byname.get(norm(h['name']),[])
        loc=norm(str(h.get('addressLine') or '')+' '+str((h.get('province') or {}).get('name') or ''))
        exact=[r for r in candidates if contains(loc,norm(r['location']))]
        status='unique_name_location' if len(exact)==1 and len(candidates)==1 else 'ambiguous' if candidates else 'no_exact_name'
        counts[status]+=1
        if candidates: matches.append({'voynestaName':h['name'],'status':status,'hotelStatus':h['status'],'publicNames':[{'name':r['name'],'location':r['location']} for r in candidates[:10]]})
    return dict(counts),matches

if __name__=='__main__':
    folder=ROOT/'data/public/ViHoRec'; p=folder/'hotels.csv'
    if not p.exists(): p=folder/'hotels.csv.csv'
    with p.open(encoding='utf-8-sig',newline='') as f: public=list(csv.DictReader(f))
    local=json.loads((ROOT/'data/voynesta-match-catalog.json').read_text(encoding='utf-8'))
    if local.get('source')!='database': raise ValueError('Invalid catalog source')
    counts,matches=audit(public,local['hotels'])
    report={'source':'public-match-audit','createdAt':datetime.now(timezone.utc).isoformat(),'catalogExportedAt':local['exportedAt'],'truncated':local['truncated'],'publicHotels':len(public),'voynestaHotels':len(local['hotels']),'counts':counts,'matches':matches,'note':'Exact normalized name and textual city evidence only. All matches require manual verification; no transfer, no imports, no rating or booking changes. Missing matches do not prove distinct properties.'}
    for path in (ROOT/'reports/catalog-match.json',ROOT.parent/'hotel-backend/ml-model/catalog-match.json'): write(path,report)
    print(json.dumps(counts))
