"""ViHoRec offline research benchmark. Never writes a serving model or database."""
from __future__ import annotations
import argparse
import csv
import hashlib
import json
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
import numpy as np
from scipy.sparse import csr_matrix
from sklearn.decomposition import TruncatedSVD
import sklearn
import scipy

ROOT = Path(__file__).resolve().parent
K = 5
MIN_USERS = 10
THRESHOLD = 8.0
SEED = 42
DIMS = (2, 4, 8, 16, 32)
ALPHAS = (0.0, .25, .5, .75, 1.0)


def load(folder):
    tables, hashes = {}, {}
    required = {'interactions': {'user_id','hotel_id','rating','date','source'}, 'hotels': {'hotel_id','name','location'}, 'users': {'user_id','n_interactions'}}
    for name, columns in required.items():
        p = folder / (name + '.csv')
        if not p.exists():
            p = folder / (name + '.csv.csv')
        if not p.exists():
            raise ValueError(f'Missing {name}.csv in {folder}')
        hashes[name] = hashlib.sha256(p.read_bytes()).hexdigest()
        with p.open(encoding='utf-8-sig', newline='') as f:
            reader = csv.DictReader(f)
            if not columns.issubset(reader.fieldnames or []):
                raise ValueError(f'Unexpected columns in {name}.csv')
            rows = list(reader)
        if not rows or any(not row.get(key,'').strip() for row in rows for key in columns):
            raise ValueError(f'Empty table or required field in {name}.csv')
        tables[name] = rows
    hotels = {r['hotel_id']: r['location'] for r in tables['hotels']}
    users = {r['user_id']: int(r['n_interactions']) for r in tables['users']}
    if len(hotels)!=len(tables['hotels']) or len(users)!=len(tables['users']):
        raise ValueError('Duplicate catalog IDs')
    rows = []
    for r in tables['interactions']:
        u,h,v,d,s = r['user_id'],r['hotel_id'],float(r['rating']),date.fromisoformat(r['date']),r['source']
        if not np.isfinite(v) or not 1 <= v <= 10 or u not in users or h not in hotels:
            raise ValueError('Invalid rating or foreign key')
        rows.append((d,u,h,v,s))
    if Counter(r[1] for r in rows) != users:
        raise ValueError('users.csv interaction counts do not match interactions.csv')
    unique = sorted(set(rows))
    return unique, hotels, users, hashes, len(rows)-len(unique)


def split(rows):
    # Global time split; a review date is never shared across folds.
    days = sorted(Counter(r[0] for r in rows).items())
    totals = np.cumsum([n for _,n in days]); n = len(rows)
    if len(days)<3: raise ValueError('Need at least three distinct review dates')
    i = min(range(len(days)-2),key=lambda j: abs(totals[j]-.7*n))
    j = min(range(i+1,len(days)-1),key=lambda k: abs(totals[k]-.85*n))
    a,b = days[i][0], days[j][0]
    return ([r for r in rows if r[0]<=a], [r for r in rows if a<r[0]<=b], [r for r in rows if r[0]>b],a,b)


def latest(rows):
    # Same-date reviews for the same pair use mean rating, not arbitrary source order.
    pairs = {}
    for day,u,h,r,_ in rows:
        old = pairs.get((u,h))
        if old is None or day>old[0]: pairs[u,h]=(day,r,1)
        elif day==old[0]: pairs[u,h]=(day,old[1]+r,old[2]+1)
    return {p:s/n for p,(_,s,n) in pairs.items()}


def normalize(v):
    n=np.linalg.norm(v,axis=1,keepdims=True)
    return np.divide(v,n,out=np.zeros_like(v),where=n>0)


class Fold:
    def __init__(self, past, future, hotels):
        known=latest(past); goals=latest(future)
        weights={p:r/10 for p,r in known.items() if r>=THRESHOLD}
        self.items=sorted({h for _,h in weights}); self.users=sorted({u for u,_ in weights})
        ix={h:i for i,h in enumerate(self.items)}; ux={u:i for i,u in enumerate(self.users)}
        self.matrix=csr_matrix(([v for v in weights.values()],([ux[u] for u,h in weights],[ix[h] for u,h in weights])),shape=(len(ux),len(ix)),dtype=np.float64)
        seen=defaultdict(set)
        for u,h in known: seen[u].add(h)
        targets=defaultdict(set); excluded=Counter()
        for (u,h),r in goals.items():
            if r<THRESHOLD: continue
            if h in seen[u]: excluded['seenPairs']+=1
            elif u not in ux: excluded['coldUserPairs']+=1
            elif h not in ix: excluded['coldItemPairs']+=1
            else: targets[u].add(ix[h])
        self.eval_users=sorted(targets); self.targets=[targets[u] for u in self.eval_users]
        self.indices=[ux[u] for u in self.eval_users]
        self.mask=np.ones((len(targets),len(ix)),dtype=bool)
        for i,u in enumerate(self.eval_users):
            self.mask[i,[ix[h] for h in seen[u] if h in ix]]=False
        self.excluded=dict(excluded)
        self.profile=self.matrix[self.indices,:]
        locations=sorted({hotels[h] for h in self.items}); loc_ix={l:i for i,l in enumerate(locations)}
        loc=np.zeros((len(ix),len(locations))); loc[np.arange(len(ix)),[loc_ix[hotels[h]] for h in self.items]]=1
        popularity=np.asarray((self.matrix>0).sum(axis=0)).ravel().astype(float)
        if popularity.size and popularity.max()>0: popularity/=popularity.max()
        self.popularity=np.broadcast_to(popularity,self.mask.shape)
        self.content=normalize(self.profile@loc)@loc.T
    def svd(self,dim):
        svd=TruncatedSVD(n_components=dim,random_state=SEED,n_iter=7)
        svd.fit(self.matrix)
        vectors=normalize(svd.components_.T * svd.singular_values_)
        profile=normalize(self.profile@vectors)
        return np.clip((profile@vectors.T+1)/2,0,1)
    def evaluate(self,scores):
        if not self.targets: raise ValueError('No evaluable users')
        ranks=np.argsort(-np.where(self.mask,scores,-np.inf),axis=1,kind='stable')[:,:K]
        sums=np.zeros(4); recommended=set(); total_targets=0
        for i,truth in enumerate(self.targets):
            ranked=[int(h) for h in ranks[i] if self.mask[i,h]]
            recommended.update(ranked); total_targets+=len(truth)
            rel=[int(h in truth) for h in ranked]; hits=sum(rel)
            dcg=sum(v/np.log2(j+2) for j,v in enumerate(rel))
            idcg=sum(1/np.log2(j+2) for j in range(min(K,len(truth))))
            sums += [hits/K,hits/len(truth),dcg/idcg,float(hits>0)]
        m=dict(zip(('precision','recall','ndcg','hitRate'),map(float,sums/len(self.targets))))
        m['coverage']=len(recommended)/len(self.items)
        return m
    def summary(self):
        return {'usersWithProfile':len(self.users),'candidateHotels':len(self.items),'evaluatedUsers':len(self.targets),'targetPairs':sum(map(len,self.targets)),'excluded':self.excluded}


def benchmark(folder):
    rows,hotels,users,hashes,duplicates=load(folder)
    train,val,test,a,b=split(rows)
    counts=Counter(r[4] for r in rows)
    report={'source':'public','dataset':'ViHoRec','schemaVersion':1,'status':'insufficient','createdAt':datetime.now(timezone.utc).isoformat(), 'datasetUrl':'https://huggingface.co/datasets/MinhDS/ViHoRec','fileSha256':hashes,'totalEvents':len(rows),'users':len(users),'hotels':len(hotels),'uniquePairs':len({(u,h) for _,u,h,_,_ in rows}),'duplicateRowsRemoved':duplicates,'sourceCounts':dict(counts),'locations':len(set(hotels.values())), 'dateRange':[str(rows[0][0]),str(rows[-1][0])], 'trainEvents':len(train),'validationEvents':len(val),'testEvents':len(test),'trainThrough':str(a),'validationThrough':str(b),'k':K,'ratingThreshold':THRESHOLD,'minimumEvaluatedUsers':MIN_USERS,'metrics':{},'libraries':{'numpy':np.__version__,'scipy':scipy.__version__,'sklearn':sklearn.__version__},'seed':SEED,'protocol':'Global chronological 70/15/15 (nearest day boundaries); latest rating per pair, same-day mean; positive rating >= 8/10; candidates have positive training history; exclude all previously reviewed items and cold users/items; content = location cosine; SVD = normalized item latent cosine; tune dimensions and alpha on validation NDCG@5, refit train+validation, test once; equal scores ordered by hotel ID; macro averages; Precision denominator fixed K; coverage among warm candidate hotels. All results are ViHoRec offline, not Voynesta serving performance.'}
    v=Fold(train,val,hotels); t=Fold(train+val,test,hotels)
    report.update(validation=v.summary(),test=t.summary())
    dims=[d for d in DIMS if d<min(v.matrix.shape) and d<min(t.matrix.shape)]
    if len(v.targets)<MIN_USERS or len(t.targets)<MIN_USERS or not dims or min(len(v.items),len(t.items))<K:
        report['reason']='Not enough warm users/items for a chronological benchmark.';return report
    svd_trials=[]; hybrid_trials=[]
    for d in dims:
        score=v.svd(d)
        svd_trials.append({'dimensions':d,'ndcg':v.evaluate(score)['ndcg']})
        for alpha in ALPHAS:
            hybrid_trials.append({'dimensions':d,'alpha':alpha,'ndcg':v.evaluate((1-alpha)*v.content+alpha*score)['ndcg']})
    best_svd=max(svd_trials,key=lambda r:r['ndcg']); best_hybrid=max(hybrid_trials,key=lambda r:r['ndcg'])
    print('Validation users:',len(v.targets),'Test users:',len(t.targets),flush=True)
    print('Selected SVD:',best_svd,'Hybrid:',best_hybrid,flush=True)
    sv=t.svd(best_svd['dimensions']); hv=sv if best_hybrid['dimensions']==best_svd['dimensions'] else t.svd(best_hybrid['dimensions']); alpha=best_hybrid['alpha']
    report.update(status='ok', bestSvd=best_svd,bestHybrid=best_hybrid,svdTrials=svd_trials,hybridTrials=hybrid_trials,metrics={name:t.evaluate(s) for name,s in [('popularity',t.popularity),('content',t.content),('svd',sv),('hybrid',(1-alpha)*t.content+alpha*hv)]})
    return report


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--data',type=Path,default=ROOT/'data/public/ViHoRec');p.add_argument('--output',type=Path,default=ROOT/'reports/public-vihorec.json');args=p.parse_args()
    report=benchmark(args.data)
    # Research output only. Never write model.json, evaluation-v3.json or Supabase.
    output=args.output.resolve()
    if output.name!='public-vihorec.json': raise ValueError('Output filename must be public-vihorec.json')
    for path in (output,ROOT.parent/'hotel-backend/ml-model/public-vihorec.json'):
        path.parent.mkdir(parents=True,exist_ok=True); tmp=path.with_suffix('.json.tmp');tmp.write_text(json.dumps(report,ensure_ascii=False,indent=2,allow_nan=False),encoding='utf-8');tmp.replace(path)
    print(json.dumps(report,ensure_ascii=False,indent=2));print('Public benchmark only; active model unchanged.')

if __name__=='__main__': main()
