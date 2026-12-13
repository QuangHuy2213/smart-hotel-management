"""Local registry for database models only. Invoked by the ADMIN job runner."""
from __future__ import annotations
import argparse, hashlib, json, math, re, shutil, tempfile, uuid
from pathlib import Path
from datetime import datetime, timezone
from train import save_json
ROOT=Path(__file__).resolve().parent
FOLDER=ROOT.parent/'hotel-backend/ml-model'
REGISTRY=FOLDER/'registry'
VERSION=re.compile(r'hybrid-svd-v[13]-[a-f0-9]{12}')

def read(path):
    if path.stat().st_size>64*1024*1024: raise ValueError('File too large')
    return json.loads(path.read_text(encoding='utf-8'))

def finite(x): return type(x) in (int,float) and math.isfinite(x)
def validate_model(model):
    v=model.get('version',''); schema=model.get('schemaVersion'); dim=model.get('dimensions'); items=model.get('items')
    if not isinstance(v,str) or not VERSION.fullmatch(v) or schema not in (1,3) or model.get('source')!='database' or model.get('algorithm')!='implicit-svd': raise ValueError('Invalid database model')
    if type(dim)!=int or not 2<=dim<=64 or not isinstance(items,dict) or not 3<=len(items)<=100000: raise ValueError('Invalid dimensions/items')
    for key,vec in items.items():
        uuid.UUID(key)
        if not isinstance(vec,list) or len(vec)!=dim or any(not finite(x) or abs(x)>1.000001 for x in vec) or abs(math.sqrt(sum(x*x for x in vec))-1)>=.001: raise ValueError('Invalid vector')
    if schema==3:
        a=model.get('alpha'); c=model.get('catalog')
        if not finite(a) or not 0<=a<=1 or not isinstance(c,dict) or not 3<=len(c)<=300: raise ValueError('Invalid catalog')
        for key,h in c.items():
            uuid.UUID(key)
            if not isinstance(h,dict) or not isinstance(h.get('province'),str) or not h['province'] or not finite(h.get('price')) or h['price']<0 or not isinstance(h.get('amenities'),list) or not all(isinstance(x,str) for x in h['amenities']): raise ValueError('Invalid hotel features')
        payload={k:x for k,x in model.items() if k not in ('version','trainedAt')}
    else: payload=items
    expected='hybrid-svd-v'+str(schema)+'-'+hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()[:12]
    if v!=expected: raise ValueError('Version digest mismatch')
    return v

def valid_report(report,model,require_ok=False):
    if not isinstance(report,dict) or report.get('source')!='database' or report.get('modelVersion')!=model['version'] or report.get('trainingStatus')!='ok': return False
    if not require_ok: return report.get('status') in ('ok','insufficient')
    if report.get('schemaVersion')!=3 or report.get('status')!='ok' or report.get('truncated') is not False: return False
    if not all(type(report.get(k))==int and report[k]>=10 for k in ('validationUsers','evaluatedUsers')): return False
    metrics=report.get('metrics',{})
    return all(isinstance(metrics.get(a),dict) and all(finite(metrics[a].get(k)) and 0<=metrics[a][k]<=1 for k in ('precision','recall','ndcg','hitRate','coverage')) for a in ('popularity','content','svd','hybrid'))

def archive(model,report,kind):
    version=validate_model(model); REGISTRY.mkdir(parents=True,exist_ok=True)
    # Unique snapshot IDs even when a refit produces identical vectors but different report.
    key=version+'-'+datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S%f')
    path=REGISTRY/key
    with tempfile.TemporaryDirectory(dir=REGISTRY,prefix='.tmp-') as d:
        staging=Path(d)/'entry'; staging.mkdir(); save_json(staging/'model.json',model)
        if report is not None: save_json(staging/'report.json',report)
        save_json(staging/'meta.json',{'id':key,'version':version,'kind':kind,'createdAt':datetime.now(timezone.utc).isoformat(),'dimensions':model['dimensions'],'hotels':len(model['items']),'alpha':model.get('alpha'),'ndcg':((report or {}).get('metrics') or {}).get('hybrid',{}).get('ndcg'),'status':(report or {}).get('status')})
        staging.rename(path)
    return key

def active():
    path=FOLDER/'model.json'
    if not path.exists(): return None,None
    model=read(path); validate_model(model)
    rp=FOLDER/('evaluation-active-v3.json' if model['schemaVersion']==3 else 'evaluation.json')
    report=read(rp) if rp.exists() else None
    return model,report if valid_report(report,model) else None

def register_candidate():
    path=ROOT/'candidates/model-v3.json'; report=read(FOLDER/'evaluation-v3.json')
    if not path.exists() or report.get('status')!='ok': return None
    model=read(path); validate_model(model)
    if not valid_report(report,model,True): raise ValueError('Candidate report not eligible')
    return archive(model,report,'candidate')

def switch(key,action):
    if not re.fullmatch(r'hybrid-svd-v[13]-[a-f0-9]{12}-\d{20}',key): raise ValueError('Invalid registry ID')
    path=REGISTRY/key; meta=read(path/'meta.json'); model=read(path/'model.json'); validate_model(model)
    report=read(path/'report.json') if (path/'report.json').exists() else None
    if meta.get('id')!=key or meta.get('version')!=model['version']: raise ValueError('Registry mismatch')
    if action=='activate':
        latest=read(FOLDER/'evaluation-v3.json')
        current=read(ROOT/'candidates/model-v3.json')
        if meta.get('kind')!='candidate' or not valid_report(report,model,True) or latest!=report or current!=model: raise ValueError('Not the latest valid database candidate')
    elif meta.get('kind')!='backup': raise ValueError('Rollback requires a previous active snapshot')
    old,old_report=active()
    if old: archive(old,old_report,'backup')
    files=('model.json','evaluation.json','evaluation-active-v3.json')
    FOLDER.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=FOLDER,prefix='.switch-') as d:
        backup=Path(d)
        for n in files:
            if (FOLDER/n).exists(): shutil.copy2(FOLDER/n,backup/n)
        try:
            rp=FOLDER/('evaluation-active-v3.json' if model['schemaVersion']==3 else 'evaluation.json')
            if report is not None and valid_report(report,model): save_json(rp,report)
            else: rp.unlink(missing_ok=True)
            save_json(FOLDER/'model.json',model)
        except Exception:
            for n in files:
                if (backup/n).exists(): (backup/n).replace(FOLDER/n)
                else: (FOLDER/n).unlink(missing_ok=True)
            raise
    return model['version']

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('action',choices=['register','activate','rollback']);p.add_argument('id',nargs='?');args=p.parse_args()
    try:
        result=register_candidate() if args.action=='register' else switch(args.id or '',args.action)
        print(json.dumps({'result':result}))
    except Exception as exc:
        # No raw paths, data or credentials in logs.
        print('Registry operation failed: '+type(exc).__name__);raise SystemExit(1)
