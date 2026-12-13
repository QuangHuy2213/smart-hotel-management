"""Exploratory follow-up to V3.2. Public research only; no serving artifacts."""
from __future__ import annotations
import argparse, json, time
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
import scipy, sklearn
from scipy.stats import rankdata
from public_benchmark import load, split, Fold, normalize, SEED, MIN_USERS
ROOT=Path(__file__).resolve().parent
KS=(5,10,20)

def write(path, value):
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix('.tmp'); temp.write_text(json.dumps(value,ensure_ascii=False,indent=2,allow_nan=False),encoding='utf-8'); temp.replace(path)

def measure(f,scores,k,ci=False,rows=None):
    selected=np.arange(len(f.targets)) if rows is None else np.asarray(rows,dtype=int)
    if not len(selected): return None
    ranks=np.argsort(-np.where(f.mask,scores,-np.inf),axis=1,kind='stable')[:,:k]
    values=[]; shown=set()
    for i in selected:
        truth=f.targets[i]; top=[int(h) for h in ranks[i] if f.mask[i,h]]
        shown.update(top); rel=[int(h in truth) for h in top]; hits=sum(rel)
        dcg=sum(v/np.log2(j+2) for j,v in enumerate(rel)); ideal=sum(1/np.log2(j+2) for j in range(min(k,len(truth))))
        values.append([hits/k,hits/len(truth),dcg/ideal,float(hits>0)])
    values=np.asarray(values); result=dict(zip(('precision','recall','ndcg','hitRate'),map(float,values.mean(axis=0))))
    result.update(coverage=len(shown)/len(f.items),users=len(selected))
    if ci:
        rng=np.random.default_rng(SEED); means=values[rng.integers(0,len(values),(1000,len(values))),2].mean(axis=1)
        result['ndcgCI95']=[float(x) for x in np.quantile(means,[.025,.975])]
    return result

def knn(f,neighbors,shrink):
    x=f.matrix; unit=normalize(x.T.toarray()); sim=unit@unit.T
    binary=(x>0).astype(float); overlap=(binary.T@binary).toarray()
    sim*=overlap/(overlap+shrink); np.fill_diagonal(sim,0)
    order=np.argsort(-sim,axis=1,kind='stable')[:,neighbors:]
    np.put_along_axis(sim,order,0,axis=1)
    return np.asarray(f.profile@sim)

def als(f,dim,reg,iterations=8):
    # Implicit confidence objective; positive ratings from past only.
    x=f.matrix.tocsr(); xt=x.T.tocsr(); rng=np.random.default_rng(SEED)
    y=rng.normal(0,.01,(x.shape[1],dim)); identity=np.eye(dim)*reg
    def update(a,other):
        base=other.T@other+identity; out=np.zeros((a.shape[0],dim))
        for i in range(a.shape[0]):
            start,end=a.indptr[i:i+2]; ids=a.indices[start:end]; w=a.data[start:end]*20
            if len(ids):
                z=other[ids]; out[i]=np.linalg.solve(base+(z.T*w)@z,z.T@(1+w))
        return out
    for _ in range(iterations):
        u=update(x,y); y=update(xt,u)
    u=update(x,y)
    return u[f.indices]@y.T

def rank_scale(f,scores):
    result=np.zeros_like(scores,dtype=float)
    for i in range(len(scores)):
        mask=f.mask[i]; count=int(mask.sum())
        if count: result[i,mask]=(rankdata(scores[i,mask],method='average')-.5)/count
    return result

def adaptive(f,content,collab,tau):
    count=np.asarray((f.profile>0).sum(axis=1)).ravel(); alpha=count/(count+tau)
    return (1-alpha[:,None])*rank_scale(f,content)+alpha[:,None]*rank_scale(f,collab)

def benchmark(folder):
    rows,hotels,users,hashes,duplicates=load(folder); tr,va,te,a,b=split(rows)
    v=Fold(tr,va,hotels); t=Fold(tr+va,te,hotels)
    report={'source':'public','dataset':'ViHoRec','schemaVersion':2,'status':'insufficient','createdAt':datetime.now(timezone.utc).isoformat(),'fileSha256':hashes,'totalEvents':len(rows),'users':len(users),'hotels':len(hotels),'uniquePairs':len({(u,h) for _,u,h,_,_ in rows}),'duplicateRowsRemoved':duplicates,'trainEvents':len(tr),'validationEvents':len(va),'testEvents':len(te),'trainThrough':str(a),'validationThrough':str(b),'validation':v.summary(),'test':t.summary(),'seed':SEED,'libraries':{'numpy':np.__version__,'scipy':scipy.__version__,'sklearn':sklearn.__version__},'sparsity':1-len({(u,h) for _,u,h,_,_ in rows})/(len(users)*len(hotels)), 'protocol':'Exploratory reuse of the V3.2 already viewed chronological test. Validation NDCG@5 selects parameters; refit on train+validation. Warm users/items only, previously reviewed hotels excluded; rating >=8. Midrank normalization for adaptive hybrid; 1000 user bootstrap replicates for descriptive NDCG intervals (not confirmatory). No Voynesta deployment or transfer.','metrics':{},'selected':{},'trials':{},'timings':{},'coldStart':{'validation':v.excluded,'test':t.excluded}}
    if min(len(v.targets),len(t.targets))<MIN_USERS or min(len(v.items),len(t.items))<max(KS):
        report['reason']='Insufficient warm users/items for all K'; return report
    specs={'svd':[{'dimensions':d} for d in (2,4,8,16,32) if d<min(*v.matrix.shape,*t.matrix.shape)],'knn':[{'neighbors':k,'shrink':s} for k in (10,30,60) for s in (2,10)],'als':[{'dim':d,'reg':r} for d in (8,16) for r in (.1,1.)]}
    methods={'svd':lambda f,p:f.svd(p['dimensions']),'knn':lambda f,p:knn(f,**p),'als':lambda f,p:als(f,**p)}
    vs={}; ts={'popularity':t.popularity,'content':t.content}
    for name,params in specs.items():
        if not params: raise ValueError('No valid dimensions')
        trials=[]; best=None; start=time.perf_counter()
        for p in params:
            s=methods[name](v,p); n=measure(v,s,5)['ndcg']; trial={'params':p,'ndcg':n}; trials.append(trial)
            if best is None or n>best['ndcg']: best=trial; vs[name]=s
        report['selected'][name]=best; report['trials'][name]=trials
        report['timings'][name]={'validationSeconds':time.perf_counter()-start}; start=time.perf_counter(); ts[name]=methods[name](t,best['params']); report['timings'][name]['refitScoreSeconds']=time.perf_counter()-start
        print(name,best,flush=True)
    trials=[]
    for name,s in vs.items():
        for tau in (1.,3.,5.,10.):
            n=measure(v,adaptive(v,v.content,s,tau),5)['ndcg']; trials.append({'params':{'collaborative':name,'tau':tau},'ndcg':n})
    best=max(trials,key=lambda r:r['ndcg']); report['selected']['adaptive']=best; report['trials']['adaptive']=trials
    ts['adaptive']=adaptive(t,t.content,ts[best['params']['collaborative']],best['params']['tau'])
    report['metrics']={str(k):{name:measure(t,s,k,True) for name,s in ts.items()} for k in KS}
    counts=np.asarray((t.profile>0).sum(axis=1)).ravel(); groups={'1':np.where(counts==1)[0],'2-4':np.where((counts>=2)&(counts<=4))[0],'5+':np.where(counts>=5)[0]}
    report['groups']={name:{'users':len(ids),'metrics':{algo:measure(t,s,5,False,ids) for algo,s in ts.items()}} for name,ids in groups.items()}
    report['status']='ok'; return report

if __name__=='__main__':
    ap=argparse.ArgumentParser(); ap.add_argument('--data',type=Path,default=ROOT/'data/public/ViHoRec'); args=ap.parse_args()
    report=benchmark(args.data)
    for path in (ROOT/'reports/public-final.json',ROOT.parent/'hotel-backend/ml-model/public-final.json'): write(path,report)
    print(json.dumps({'status':report['status'],'metrics':report['metrics']},indent=2)); print('Research only. Active model unchanged.')
