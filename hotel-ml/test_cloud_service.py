import copy, hashlib, json, os, tempfile, unittest, uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch
from fastapi.testclient import TestClient
import cloud_service as c
import httpx
from contextlib import redirect_stdout
from io import StringIO

class RestTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            'SUPABASE_URL':' https://test.supabase.co/rest/v1/ ',
            'SUPABASE_SERVICE_ROLE_KEY':' sb_secret_private ',
            'ML_SERVICE_SECRET':'x'*32}))
        self.client=TestClient(c.app)
        self.requests=[]
        self.responses=[]
        def handle(request):
            self.requests.append(request)
            return self.responses.pop(0)
        transport=httpx.MockTransport(handle)
        original=httpx.Client
        self.enterContext(patch.object(c.httpx,'Client',lambda **kw:original(transport=transport,**kw)))
        self.state={'files':{},'history':[],'current':None}

    def test_headers_and_revision(self):
        for key in ('sb_secret_private','legacy.jwt.signature'):
            os.environ['SUPABASE_SERVICE_ROLE_KEY']=key
            self.responses=[httpx.Response(200,json=[{'revision':0,'state':self.state}]),
                            httpx.Response(200,json=[{'revision':1}]),httpx.Response(200,json=[])]
            store=c.Store()
            rev,state=store.read()
            self.assertTrue(store.cas(rev,state))
            self.assertFalse(store.cas(rev,state))
            for req in self.requests[-3:]:
                self.assertEqual(req.url.path,'/rest/v1/ml_cloud_state')
                self.assertEqual(req.headers['apikey'],key)
                self.assertEqual(req.headers.get('authorization'),None if key.startswith('sb_secret_') else 'Bearer '+key)
            req=self.requests[-1]
            self.assertEqual(req.url.params['revision'],'eq.0')
            self.assertEqual(req.url.params['select'],'revision')
            self.assertEqual(json.loads(req.content)['revision'],1)

    def test_readiness(self):
        self.assertEqual(self.client.get('/health').status_code,200)
        self.assertFalse(self.requests)
        self.responses=[httpx.Response(200,json=[{'revision':0,'state':self.state}]),
                        httpx.Response(200,json=[])]
        self.assertEqual(self.client.get('/ready').status_code,200)
        self.assertEqual(self.client.get('/ready').status_code,503)
        self.state['current']={'status':'running','leaseUntil':(c.now()+timedelta(seconds=60)).isoformat()}
        self.responses.append(httpx.Response(200,json=[{'revision':1,'state':self.state}]))
        self.assertEqual(self.client.get('/ready').status_code,503)
        self.assertEqual([r.method for r in self.requests],['GET']*3)

    def test_safe_job_errors(self):
        for method,status,code,expected in [('GET',404,'PGRST205','PGRST205'),('PATCH',403,'42501','42501'),
                                             ('GET',401,'sb_secret_private','unknown'),('GET',502,None,'unknown')]:
            if method=='PATCH':
                self.responses.append(httpx.Response(200,json=[{'revision':0,'state':self.state}]))
            self.responses.append(httpx.Response(status,json={'code':code,'message':'customer private model'})
                                  if code else httpx.Response(status,text='private gateway error'))
            out=StringIO()
            with redirect_stdout(out):
                resp=self.client.post('/jobs',headers={'Authorization':'Bearer '+'x'*32},
                    json={'action':'benchmark','seed':{'model.json':raw(model())}})
            self.assertEqual(resp.status_code,503)
            self.assertEqual(out.getvalue().splitlines(),[
                f'ML Supabase method={method} path=/rest/v1/ml_cloud_state status={status} code={expected}',
                'ML claim failed: StoreError'])
            self.assertEqual(resp.json(),{'detail':'Cloud state unavailable'})

def model(schema=1):
    ids=[str(uuid.UUID(int=i+1)) for i in range(3)]
    items={k:v for k,v in zip(ids,[[1.0,0.0],[0.0,1.0],[0.6,0.8]])}
    p={'source':'database','schemaVersion':schema,'algorithm':'implicit-svd','items':items,'dimensions':2}
    if schema==3:p.update(alpha=.5,catalog={i:{'province':'X','price':100.,'amenities':[]} for i in ids})
    digest=hashlib.sha256(json.dumps(p if schema==3 else items,sort_keys=True).encode()).hexdigest()[:12]
    return {**p,'version':f'hybrid-svd-v{schema}-{digest}','trainedAt':'2026-01-01T00:00:00Z'}
def raw(x):return json.dumps(x,ensure_ascii=False,indent=2,allow_nan=False)
def report(m):return {'source':'database','schemaVersion':3,'status':'ok','trainingStatus':'ok','truncated':False,'validationUsers':10,'evaluatedUsers':10,'modelVersion':m['version'],'metrics':{a:{k:.1 for k in ('precision','recall','ndcg','hitRate','coverage')} for a in ('popularity','content','svd','hybrid')}}
class FakeStore:
    def __init__(self,files=None):self.rev=0;self.state={'files':files or {},'current':None,'history':[]}
    def read(self):return self.rev,copy.deepcopy(self.state)
    def cas(self,rev,state):
        if rev!=self.rev:return False
        c.validate_state(state);self.rev+=1;self.state=copy.deepcopy(state);return True
class CloudTests(unittest.TestCase):
    def seed(self):return {'model.json':raw(model())}
    def test_claim_and_conflict(self):
        s=FakeStore();r,state,j=c.claim(s,'train',None,self.seed());self.assertEqual(r,1)
        with self.assertRaises(c.Busy):c.claim(s,'match',None,None)
        self.assertTrue(c.publish(s,r,state,j,state['files'],'insufficient','not enough'));self.assertEqual(s.state['current']['status'],'insufficient')
    def test_cas_conflict(self):
        s=FakeStore();s.cas=lambda *_:False
        with self.assertRaises(c.Busy):c.claim(s,'train',None,self.seed())
    def test_expired_and_stale_result(self):
        s=FakeStore();r,state,j=c.claim(s,'train',None,self.seed());s.state['current']['leaseUntil']=(c.now()-timedelta(seconds=1)).isoformat()
        r2,state2,j2=c.claim(s,'train',None,None);self.assertGreater(r2,r);self.assertEqual(state2['history'][1]['status'],'failed')
        self.assertFalse(c.publish(s,r,state,j,state['files'],'ok','old result'))
    def test_invalid_seed(self):
        s=FakeStore();m=model();m['source']='public'
        with self.assertRaises(ValueError):c.claim(s,'train',None,{'model.json':raw(m)})
        self.assertEqual(s.rev,0)
    def test_path_allowlist(self):
        with self.assertRaises(c.StoreError):c.validate_state({'files':{'../../secret':'{}'},'history':[]})
    def test_insufficient_real_pipeline(self):
        s=FakeStore();r,state,j=c.claim(s,'train',None,self.seed());c.execute(s,r,state,j,{'source':'database','schemaVersion':3,'events':[],'catalog':[],'truncated':False})
        self.assertEqual(s.state['current']['status'],'insufficient');self.assertEqual(s.state['files']['model.json'],self.seed()['model.json']);self.assertNotIn('candidate.json',s.state['files']);self.assertEqual(json.loads(s.state['files']['evaluation-v3.json'])['status'],'insufficient')
        self.assertFalse(any('real-v3.json' in k for k in s.state['files']))
    def test_activation_and_rollback(self):
        old,new=model(),model(3);r=report(new);key=new['version']+'-20261213010101000000';base='registry/'+key+'/'
        s=FakeStore({'model.json':raw(old),'candidate.json':raw(new),'evaluation-v3.json':raw(r),base+'model.json':raw(new),base+'report.json':raw(r),base+'meta.json':raw({'id':key,'kind':'candidate','version':new['version']})})
        rev,state,j=c.claim(s,'activate',key,None);c.execute(s,rev,state,j,None);self.assertEqual(s.state['current']['status'],'ok');self.assertEqual(json.loads(s.state['files']['model.json']),new)
        backup=[json.loads(v)['id'] for k,v in s.state['files'].items() if k.endswith('/meta.json') and json.loads(v).get('kind')=='backup'][0]
        rev,state,j=c.claim(s,'rollback',backup,None);c.execute(s,rev,state,j,None);self.assertEqual(s.state['current']['status'],'ok');self.assertEqual(json.loads(s.state['files']['model.json']),old)
    def test_failed_job_keeps_seed_and_invalidates_candidate(self):
        s=FakeStore({**self.seed(),'candidate.json':raw(model(3))});r,state,j=c.claim(s,'train',None,None)
        c.execute(s,r,state,j,{'source':'database','schemaVersion':1});self.assertEqual(s.state['current']['status'],'failed');self.assertNotIn('candidate.json',s.state['files']);self.assertEqual(s.state['files']['model.json'],self.seed()['model.json'])
    def test_http_auth_validation(self):
        with patch.dict(os.environ,{'SUPABASE_URL':'https://test.supabase.co','SUPABASE_SERVICE_ROLE_KEY':'test','ML_SERVICE_SECRET':'x'*32}):
            client=TestClient(c.app);self.assertEqual(client.get('/health').status_code,200);self.assertEqual(client.post('/jobs',json={'action':'train'}).status_code,403)
            self.assertEqual(client.post('/jobs',headers={'Authorization':'Bearer '+'x'*32},json={'action':'exec'}).status_code,400)
            self.assertEqual(client.post('/jobs',headers={'Authorization':'Bearer '+'x'*32},json={'action':'rollback','target':'../bad'}).status_code,400)
    def test_dataset_match_isolation(self):
        s=FakeStore();r,state,j=c.claim(s,'match',None,self.seed())
        def fake_dataset(dest,action):dest.mkdir(parents=True);(dest/'hotels.csv').write_text('name,location\nHotel X,Hue\n')
        with patch.object(c,'dataset',fake_dataset):c.execute(s,r,state,j,{'source':'database','exportedAt':'2026-12-13','truncated':False,'hotels':[{'name':'Hotel X','addressLine':'Hue','province':{'name':'Hue'},'status':'ACTIVE'}]})
        self.assertEqual(s.state['current']['status'],'ok');self.assertEqual(json.loads(s.state['files']['catalog-match.json'])['counts']['unique_name_location'],1)
        self.assertEqual(s.state['files']['model.json'],self.seed()['model.json'])
if __name__=='__main__':unittest.main()
