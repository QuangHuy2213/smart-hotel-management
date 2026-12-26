"""Single-job cloud coordinator. CAS state in Supabase; raw input only in temporary files."""
from __future__ import annotations
import asyncio, copy, hmac, json, os, re, shutil, subprocess, sys, tempfile, threading, time, uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path
from urllib.parse import quote, urlsplit
from cloud_validate import validate_model
import httpx
from fastapi import FastAPI, HTTPException, Request

ROOT=Path(__file__).resolve().parent
FILES={'model.json','evaluation.json','evaluation-v3.json','evaluation-active-v3.json','public-vihorec.json','public-final.json','catalog-match.json'}
ID=r'hybrid-svd-v[13]-[a-f0-9]{12}-\d{20}'
HISTORY=r'history-v3/evaluation-v3-\d{8}T\d{12}Z\.json'
REGISTRY=rf'registry/{ID}/(?:model|report|meta)\.json'
ACTIONS={'train','benchmark','match','activate','rollback'}
MAX_BODY=20*1024*1024
MAX_STATE=12*1024*1024
LEASE_SECONDS=900
TIMEOUT=600
app=FastAPI(title='Voynesta ML',docs_url=None,redoc_url=None,openapi_url=None)

class Busy(Exception): pass
class StoreError(Exception): pass

def now(): return datetime.now(timezone.utc)
def iso(): return now().isoformat()
def valid_path(p): return p in FILES or p=='candidate.json' or bool(re.fullmatch(HISTORY,p) or re.fullmatch(REGISTRY,p))
def size(v): return len(json.dumps(v,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode())
def validate_state(s):
    if not isinstance(s,dict) or not isinstance(s.get('files'),dict) or not isinstance(s.get('history'),list): raise StoreError('invalid state')
    if any(not valid_path(p) or not isinstance(v,str) for p,v in s['files'].items()) or size(s)>MAX_STATE: raise StoreError('invalid artifacts')
    return s

def config():
    url=os.environ.get('SUPABASE_URL','').strip().rstrip('/').removesuffix('/rest/v1')
    key=os.environ.get('SUPABASE_SERVICE_ROLE_KEY','').strip()
    secret=os.environ.get('ML_SERVICE_SECRET','')
    try:
        parts=urlsplit(url)
        _=parts.port  # Validate an explicit port before building requests.
    except ValueError:
        raise StoreError('invalid cloud URL') from None
    if (parts.scheme!='https' or not parts.hostname or parts.username is not None
            or parts.path or parts.query or parts.fragment or not key or key.startswith('sb_publishable_')
            or not key.isascii() or not key.isprintable() or ' ' in key or len(secret)<32):
        raise StoreError('invalid cloud configuration')
    # Legacy service_role JWT requires Bearer; newer sb_secret keys use apikey only.
    headers={'apikey':key,'Content-Type':'application/json'}
    if not key.startswith('sb_secret_'): headers['Authorization']='Bearer '+key
    return url,headers,secret

STATE_PATH='/rest/v1/ml_cloud_state'

def check_response(response,method,path):
    if response.is_success:
        return
    # Never log the URL, headers, body, exception text or arbitrary error fields.
    code='unknown'
    try:
        data=response.json()
        value=data.get('code') if isinstance(data,dict) else None
        if isinstance(value,str) and re.fullmatch(r'PGRST[0-9X]{3}|[0-9A-Z]{5}',value):
            code=value
    except ValueError:
        pass
    print(f'ML Supabase method={method} path={path} status={response.status_code} code={code}',flush=True)
    raise StoreError('Supabase request failed')

class Store:
    def __init__(self):
        url,self.headers,_=config();self.url=url+STATE_PATH
    def read(self):
        with httpx.Client(timeout=20,follow_redirects=False) as c:
            r=c.get(self.url,params={'id':'eq.1','select':'revision,state'},headers={**self.headers,'Accept-Profile':'public'})
            check_response(r,'GET',STATE_PATH)
            rows=r.json()
        if (not isinstance(rows,list) or len(rows)!=1 or not isinstance(rows[0],dict)
                or type(rows[0].get('revision')) is not int or rows[0]['revision']<0):
            raise StoreError('invalid state row')
        return rows[0]['revision'],validate_state(rows[0]['state'])
    def cas(self,rev,state):
        validate_state(state)
        with httpx.Client(timeout=30,follow_redirects=False) as c:
            r=c.patch(self.url,params={'id':'eq.1','revision':f'eq.{rev}','select':'revision'},
                      headers={**self.headers,'Content-Profile':'public','Prefer':'return=representation'},
                      json={'revision':rev+1,'state':state,'updated_at':iso()})
            check_response(r,'PATCH',STATE_PATH)
            rows=r.json()
        if rows==[]: return False
        if rows!=[{'revision':rev+1}]: raise StoreError('invalid revision response')
        return True

def expired(job): return job and job.get('status')=='running' and datetime.fromisoformat(job['leaseUntil'])<=now()
def with_history(state,job):
    state['current']=job
    state['history']=[job]+[j for j in state['history'] if j['id']!=job['id']][:29]

def claim(store,action,target,seed):
    rev,state=store.read(); state=copy.deepcopy(state); cur=state.get('current')
    if cur and cur.get('status')=='running':
        if not expired(cur): raise Busy()
        cur.update(status='failed',stage='Kết thúc',finishedAt=iso(),message='Worker bị gián đoạn hoặc hết hạn. Chạy lại tác vụ.')
        with_history(state,cur)
    if not state['files']:
        # Only the trusted NestJS backend sends this deployment's initial model/reports.
        if not isinstance(seed,dict) or any(k not in FILES or not isinstance(v,str) for k,v in seed.items()) or 'model.json' not in seed: raise StoreError('missing initial database model')
        m=json.loads(seed['model.json']);validate_model(m)
        if m.get('source')!='database' or m.get('algorithm')!='implicit-svd' or m.get('schemaVersion') not in (1,3): raise StoreError('invalid seed')
        state['files']=seed
    if action=='train': state['files'].pop('candidate.json',None)
    job={'id':str(uuid.uuid4()),'action':action,'status':'running','stage':'Đang xử lý trên Python Cloud','startedAt':iso(),'leaseUntil':(now()+timedelta(seconds=LEASE_SECONDS)).isoformat()}
    if target:job['target']=target
    with_history(state,job)
    if not store.cas(rev,state): raise Busy()
    return rev+1,state,job

def publish(store,rev,state,job,files,status,message):
    # A stale worker cannot overwrite newer jobs or an activated model.
    if expired(job): return False
    job={**job,'status':status,'stage':'Kết thúc','finishedAt':iso(),'message':message}
    result={**state,'files':files};with_history(result,job)
    return store.cas(rev,result)

def dataset(dest,action):
    url,headers,_=config();bucket=os.environ.get('ML_DATASET_BUCKET','ml-datasets')
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,80}',bucket): raise StoreError('invalid bucket')
    dest.mkdir(parents=True,exist_ok=True)
    names=['hotels.csv'] if action=='match' else ['interactions.csv','hotels.csv','users.csv']
    with httpx.Client(timeout=30,follow_redirects=False) as c:
        for name in names:
            with c.stream('GET',url+'/storage/v1/object/authenticated/'+quote(bucket,safe='')+'/ViHoRec/'+name,headers=headers) as r:
                r.raise_for_status(); total=0
                with (dest/name).open('wb') as f:
                    for chunk in r.iter_bytes():
                        total+=len(chunk)
                        if total>10*1024*1024: raise StoreError('dataset too large')
                        f.write(chunk)

def restore(work,files):
    ml=work/'hotel-ml'; folder=work/'hotel-backend/ml-model';ml.mkdir(parents=True);folder.mkdir(parents=True)
    for name in ('train.py','real_experiment.py','model_registry.py','public_benchmark.py','final_benchmark.py','catalog_match.py','cloud_task.py'):
        shutil.copy2(ROOT/name,ml/name)
    for name,val in files.items():
        if not valid_path(name): raise StoreError('invalid artifact path')
        path=ml/'candidates/model-v3.json' if name=='candidate.json' else folder/name
        path.parent.mkdir(parents=True,exist_ok=True);path.write_text(val,encoding='utf-8')
    return ml,folder

def collect(ml,folder):
    out={}
    for p in folder.rglob('*.json'):
        key=p.relative_to(folder).as_posix()
        if valid_path(key) and key!='candidate.json':
            if p.stat().st_size>MAX_STATE: raise StoreError('artifact too large')
            out[key]=p.read_text(encoding='utf-8')
    p=ml/'candidates/model-v3.json'
    if p.exists(): out['candidate.json']=p.read_text(encoding='utf-8')
    # Keep 30 reports and 20 registry snapshots, always preserving the newest candidate.
    ids=sorted({k.split('/')[1] for k in out if k.startswith('registry/')},reverse=True,key=lambda k:k.rsplit('-',1)[1])
    candidates=[k for k in ids if json.loads(out.get(f'registry/{k}/meta.json','{}')).get('kind')=='candidate' and json.loads(out.get(f'registry/{k}/model.json','null'))==json.loads(out.get('candidate.json','null')) and json.loads(out.get(f'registry/{k}/report.json','null'))==json.loads(out.get('evaluation-v3.json','null'))]
    keep=set(ids[:20]+candidates[:1]); hist=sorted((k for k in out if k.startswith('history-v3/')),reverse=True)[:30]
    return {k:v for k,v in out.items() if (not k.startswith('registry/') or k.split('/')[1] in keep) and (not k.startswith('history-v3/') or k in hist)}

def execute(store,rev,state,job,payload):
    status='failed';message='Tác vụ thất bại. Kiểm tra cấu hình, dữ liệu hoặc giới hạn tài nguyên Render.';files=state['files']
    try:
        with tempfile.TemporaryDirectory(prefix='voynesta-ml-') as d:
            ml,folder=restore(Path(d),files);action=job['action']
            if action in ('train','match'):
                p=ml/'data'/('real-v3.json' if action=='train' else 'voynesta-match-catalog.json');p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(payload,allow_nan=False),encoding='utf-8')
            if action in ('benchmark','match'): dataset(ml/'data/public/ViHoRec',action)
            # Child needs no Supabase or service credentials. Do not expose raw logs.
            env={k:os.environ[k] for k in ('PATH','HOME','SYSTEMROOT','WINDIR','TEMP','TMP','LD_LIBRARY_PATH') if k in os.environ}
            env.update(OPENBLAS_NUM_THREADS='1',OMP_NUM_THREADS='1',MKL_NUM_THREADS='1',PYTHONUNBUFFERED='1')
            subprocess.run([sys.executable,str(ml/'cloud_task.py'),action,job.get('target','')],cwd=ml,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True,timeout=TIMEOUT)
            new=collect(ml,folder)
            if action=='train':
                report=json.loads(new['evaluation-v3.json']);status='insufficient' if report.get('status')=='insufficient' else 'ok'
                message='Chưa đủ dữ liệu. Mô hình đang chạy không thay đổi.' if status=='insufficient' else 'Đã lưu ứng viên. Chưa kích hoạt.'
            elif action=='benchmark':
                status='ok' if json.loads(new['public-final.json'])['status']=='ok' else 'insufficient';message='Thực nghiệm công khai; không thay đổi mô hình đang chạy.'
            elif action=='match':status='ok';message='Đối chiếu hoàn thành; không tự ghép dữ liệu.'
            else:status='ok';message='Đã lưu phiên bản đang hoạt động vào Supabase.'
            files=new
    except Exception as e:
        print('ML job failed:',type(e).__name__,flush=True)
    try:
        if not publish(store,rev,state,job,files,status,message): print('ML result discarded: stale revision/lease',flush=True)
    except Exception as e:
        print('ML state publish failed:',type(e).__name__,flush=True)
        # Best effort failure publication with old artifacts; no stale model activation.
        try:publish(store,rev,state,job,state['files'],'failed','Không lưu được kết quả. Mô hình cũ giữ nguyên.')
        except Exception:pass

@app.get('/health')
def health(): return {'ok':True,'service':'voynesta-ml'}

@app.get('/ready')
def ready():
    # Read-only probe. Only a real conditional update can confirm write access.
    try:
        _,state=Store().read()
        current=state.get('current')
        busy=bool(current and current.get('status')=='running' and not expired(current))
    except Exception as e:
        print('ML readiness failed:',type(e).__name__,flush=True)
        raise HTTPException(503,'Cloud state unavailable') from None
    if busy: raise HTTPException(503,'Worker busy')
    return {'ready':True,'supabaseRead':True}

@app.post('/jobs',status_code=202)
async def jobs(request:Request):
    try: _,_,secret=config()
    except StoreError: raise HTTPException(503,'Cloud configuration missing')
    if not hmac.compare_digest(request.headers.get('authorization',''),'Bearer '+secret): raise HTTPException(403,'Forbidden')
    raw=bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw)>MAX_BODY: raise HTTPException(413,'Payload too large')
    try: body=json.loads(raw);action=body['action'];target=body.get('target');payload=body.get('payload');seed=body.get('seed')
    except Exception: raise HTTPException(400,'Invalid body')
    if not isinstance(action,str) or action not in ACTIONS or (action in ('activate','rollback') and (not isinstance(target,str) or not re.fullmatch(ID,target))) or (action not in ('activate','rollback') and target is not None): raise HTTPException(400,'Invalid action')
    if action in ('train','match') and (not isinstance(payload,dict) or payload.get('source')!='database'): raise HTTPException(400,'Invalid export')
    try:
        store=Store();rev,state,job=await asyncio.to_thread(claim,store,action,target,seed)
    except Busy: raise HTTPException(409,'Another ML job is running')
    except Exception as e:
        print('ML claim failed:',type(e).__name__,flush=True);raise HTTPException(503,'Cloud state unavailable')
    threading.Thread(target=execute,args=(store,rev,state,job,payload),daemon=True).start()
    return {'id':job['id'],'status':'running'}

# Separate from /jobs. Never calls Store, claim, publish, restore or collect.
_demo_gate = threading.Lock()

@app.post('/demo-v3')
async def demo_v3(request: Request):
    from fastapi.responses import JSONResponse
    secret = os.environ.get('ML_SERVICE_SECRET', '')
    if len(secret) < 32 or not hmac.compare_digest(
        request.headers.get('authorization', '').encode(), ('Bearer '+secret).encode()
    ):
        raise HTTPException(403, 'Forbidden')
    from synthetic_v3 import validate
    raw=bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw)>300000: raise HTTPException(413,'Catalog too large')
    try: validate(json.loads(raw))
    except (ValueError,TypeError,RecursionError): raise HTTPException(400,'Invalid demo catalog')
    return await asyncio.to_thread(_simulate_once, bytes(raw))

def _simulate_once(payload):
    from fastapi.responses import JSONResponse
    if not _demo_gate.acquire(blocking=False):
        raise HTTPException(409, 'Demo busy')
    try:
        with tempfile.TemporaryDirectory(prefix='voynesta-synthetic-') as tmp:
            for name in ('synthetic_v3.py','real_experiment.py','train.py'):
                shutil.copyfile(ROOT/name, Path(tmp)/name)
            env={k:os.environ[k] for k in ('PATH','SYSTEMROOT','WINDIR','LD_LIBRARY_PATH') if k in os.environ}
            env.update(OPENBLAS_NUM_THREADS='1', OMP_NUM_THREADS='1', MKL_NUM_THREADS='1',
                       HOME=tmp,TEMP=tmp,TMP=tmp,TMPDIR=tmp,PYTHONNOUSERSITE='1')
            proc=subprocess.run([sys.executable,'-B','synthetic_v3.py'], cwd=tmp, env=env,input=payload,
                                stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=90,check=True)
            result=json.loads(proc.stdout)
            if result.get('status')=='insufficient': raise HTTPException(422,'Insufficient data')
            if result.get('source')!='synthetic' or result.get('status')!='ok':
                raise ValueError('Unexpected demo output')
        return JSONResponse(result,headers={'Cache-Control':'no-store'})
    except (ValueError,OSError,subprocess.SubprocessError) as exc:
        raise HTTPException(503,'Demo V3 failed') from exc
    finally:
        _demo_gate.release()
