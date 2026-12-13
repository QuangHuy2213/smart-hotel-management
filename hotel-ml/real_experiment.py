"""V3: real database export only. No DB writes; no synthetic CLI mode."""
import argparse
import hashlib
import json
import math
import re
from collections import defaultdict, Counter
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
import numpy as np
from train import fit, profile, parse_time, save_json

MIN_USERS = 10  # project-level minimum, not a statistical guarantee
K = 5
ALPHAS = (0., .25, .5, .75, 1.)
DIMS = (2, 4, 8, 16, 32)
KINDS = {'VIEW', 'CLICK', 'FAVORITE', 'UNFAVORITE', 'BOOKING', 'REVIEW'}
ROOT = Path(__file__).resolve().parent
PROTOCOL = ('Global time split 70/15/15; ties stay together. Tune NDCG@5 on validation, '
            'refit train+validation, evaluate test once. Targets: new hotels with BOOKING, REVIEW or final FAVORITE; '
            'current catalog snapshot (not historical inventory); same scoring and province diversity as unfiltered V3 API on snapshot; seen hotels remain candidates. '
            'Cold item SVD fallback to content; cold users excluded. Full fit after evaluation.')


def load(path):
    data = json.loads(path.read_text(encoding='utf-8'))
    if data.get('schemaVersion') != 3 or data.get('source') != 'database':
        raise ValueError('Expected schemaVersion=3 database export. Synthetic input is not supported.')
    events = data['events']
    catalog = {}
    for h in data['catalog']:
        if (not re.fullmatch(r'[0-9a-f-]{36}', h['id'], re.I) or h['id'] in catalog or
                not isinstance(h['province'], str) or not h['province'] or
                not math.isfinite(h['price']) or h['price'] < 0 or
                not isinstance(h['amenities'], list) or not all(isinstance(a,str) for a in h['amenities'])):
            raise ValueError('Invalid hotel feature')
        catalog[h['id']] = {k:h[k] for k in ('province','price','amenities')}
    if len(catalog) > 300 or len(events) > 100000:
        raise ValueError('Unexpected export size')
    for e in events:
        if (not isinstance(e['user'], int) or e['user'] < 1 or e['type'] not in KINDS or
                not re.fullmatch(r'[0-9a-f-]{36}', e['hotel'], re.I) or parse_time(e['at']).tzinfo is None):
            raise ValueError('Invalid interaction')
    return data, sorted(events,key=lambda e:parse_time(e['at'])), catalog


def split(events):
    if len(events) < 3:
        return events, [], [], None, None
    a,b = (parse_time(events[int(len(events)*r)]['at']) for r in (.70,.85))
    return ([e for e in events if parse_time(e['at']) < a],
            [e for e in events if a <= parse_time(e['at']) < b],
            [e for e in events if parse_time(e['at']) >= b], a.isoformat(), b.isoformat())


def pair(a,b):
    x,y = set(a['amenities']),set(b['amenities'])
    return (.45 * (a['province']==b['province']) +
            .30 * math.exp(-abs(math.log(max(1,a['price'])/max(1,b['price'])))) +
            .25 * (len(x&y)/len(x|y) if x|y else 0))


def targets_for(events):
    # BOOKING is the logged booking action, not necessarily a completed stay.
    # Final favorite state within the holdout window; UNFAVORITE removes favorite-only target.
    fav, strong = {}, set()
    for e in events:
        key = (e['user'],e['hotel'])
        if e['type'] in ('FAVORITE','UNFAVORITE'):
            fav[key] = e['type'] == 'FAVORITE'
        if e['type'] in ('BOOKING','REVIEW'):
            strong.add(key)
    return strong | {key for key,value in fav.items() if value}


def prepare(history, holdout, catalog):
    ids = sorted(catalog)
    idx = {i:j for j,i in enumerate(ids)}
    matrix = np.array([[pair(catalog[i],catalog[j]) for j in ids] for i in ids])
    # Production reads at most 10,000 recent events per customer.
    recent = defaultdict(list)
    for e in reversed(history):
        if len(recent[e['user']]) < 10000: recent[e['user']].append(e)
    weights = profile(e for rows in recent.values() for e in reversed(rows))
    by_user = defaultdict(dict)
    pop = np.zeros(len(ids))
    for (u,i),w in weights.items():
        by_user[u][i] = w
        if i in idx: pop[idx[i]] += np.log1p(w)
    truth = defaultdict(set)
    cold_users, cold_items, seen = set(), 0, 0
    for u,i in sorted(targets_for(holdout)):
        if i not in idx:
            cold_items += 1
        elif i in by_user[u]:
            seen += 1
        elif not any(h in idx for h in by_user[u]):
            cold_users.add(u)
        else:
            truth[u].add(i)
    rows = []
    for u,t in sorted(truth.items()):
        hist = by_user[u]
        top = sorted(((i,w) for i,w in hist.items() if i in idx),key=lambda v:(-v[1],v[0]))[:100]
        weights2 = np.log1p([w for i,w in top])
        c = weights2 @ matrix[[idx[i] for i,w in top]] / weights2.sum()
        rows.append((hist,t,c))
    return ids, rows, pop, {'evaluatedUsers':len(rows),'coldUsersExcluded':len(cold_users),
                            'coldItemPairsExcluded':cold_items,'seenTargetPairsExcluded':seen,
                            'targetPairs':sum(len(t) for _,t,_ in rows)}


def learned_scores(hist, ids, vectors, vector_ids):
    idx = {i:j for j,i in enumerate(vector_ids)}
    p = sum((np.log1p(w)*vectors[idx[i]] for i,w in hist.items() if i in idx), np.zeros(vectors.shape[1]))
    norm = np.linalg.norm(p)
    out = np.full(len(ids), np.nan)
    if norm > 1e-10:
        for j,i in enumerate(ids):
            if i in idx: out[j] = (np.clip(vectors[idx[i]] @ (p/norm),-1,1)+1)/2
    return out


def rank(ids, scores, catalog):
    # API uses a 0–100 score rounded to 2 decimal places, then id; province cap of 3.
    order = sorted(range(len(ids)), key=lambda j:(-Decimal.from_float(float(scores[j])*100).quantize(Decimal('0.01'),rounding=ROUND_HALF_UP),ids[j]))
    chosen, deferred, counts = [], [], Counter()
    for j in order:
        i = ids[j]; province = catalog[i]['province']
        if counts[province] >= 3: deferred.append(i)
        else: chosen.append(i); counts[province] += 1
    return (chosen+deferred)[:K]


def evaluate(prepared, catalog, model, alphas):
    ids,rows,pop,meta = prepared
    vector_ids,vectors,_ = model
    # Round exported vectors before evaluation to mirror runtime artifact precision.
    keep = np.linalg.norm(vectors,axis=1)>1e-8
    vector_ids = [i for i,k in zip(vector_ids,keep) if k]
    vectors = np.round(vectors[keep],9)
    keys = ['popularity','content','svd']+[f'hybrid:{a}' for a in alphas]
    sums = {k:np.zeros(4) for k in keys}; shown = {k:set() for k in keys}
    pop = pop / max(1,float(pop.max()))
    for hist,truth,c in rows:
        ml = learned_scores(hist,ids,vectors,vector_ids)
        scores = {'popularity':pop,'content':c,'svd':np.where(np.isnan(ml),c,ml)}
        scores.update({f'hybrid:{a}':np.where(np.isnan(ml),c,(1-a)*c+a*ml) for a in alphas})
        for key,v in scores.items():
            top = rank(ids,v,catalog); shown[key].update(top)
            hits = [int(i in truth) for i in top]
            ideal = sum(1/math.log2(j+2) for j in range(min(K,len(truth))))
            sums[key] += [sum(hits)/K,sum(hits)/len(truth),sum(h/math.log2(j+2) for j,h in enumerate(hits))/ideal,int(any(hits))]
    return {key:{**dict(zip(('precision','recall','ndcg','hitRate'),map(float,sums[key]/len(rows)))),
                 'coverage':len(shown[key])/len(ids)} for key in keys} if rows else {}


def train_real(data, events, catalog):
    train,val,test,cut1,cut2 = split(events)
    pairs = profile(events)
    report = {'source':data['source'],'schemaVersion':3,'status':'insufficient','trainingStatus':'insufficient',
              'protocol':PROTOCOL,'exportedAt':data.get('exportedAt'),'truncated':bool(data.get('truncated')),
              'totalEvents':len(events),'users':len({e['user'] for e in events}),'hotels':len({e['hotel'] for e in events}),
              'catalogHotels':len(catalog),'positivePairs':len(pairs),'eventCounts':dict(Counter(e['type'] for e in events)),
              'trainEvents':len(train),'validationEvents':len(val),'testEvents':len(test),'cutoff':cut1,'testCutoff':cut2,
              'k':K,'minimumEvaluatedUsers':MIN_USERS,'metrics':{}}
    if len(catalog)<K or not train or not val or not test:
        report['reason']='Need at least five candidate hotels and three nonempty chronological partitions.'
        return report,None
    validation = prepare(train,val,catalog)
    report.update(validationUsers=validation[3]['evaluatedUsers'])
    if validation[3]['evaluatedUsers']<MIN_USERS:
        report['reason']=f'Need at least {MIN_USERS} eligible validation users (project minimum). Collect more distinct real interactions.'
        return report,None
    options=[]
    for dim in DIMS:
        try: model=fit(train,dim)
        except ValueError as exc:
            report['reason']=str(exc); return report,None
        actual=model[1].shape[1]
        if any(o['dimensions']==actual for o in options): continue
        metrics=evaluate(validation,catalog,model,ALPHAS)
        for a in ALPHAS:
            options.append({'dimensions':actual,'alpha':a,'ndcg':metrics[f'hybrid:{a}']['ndcg']})
    best=min(options,key=lambda o:(-o['ndcg'],o['alpha'],o['dimensions']))
    selected=best['dimensions']; alpha=best['alpha']
    testing = prepare(train+val,test,catalog)
    report.update(testing[3])
    if testing[3]['evaluatedUsers']<MIN_USERS:
        report['reason']=f'Need at least {MIN_USERS} eligible test users (project minimum). No test metrics published.'
        return report,None
    try:
        test_model=fit(train+val,selected)
        measured=evaluate(testing,catalog,test_model,[alpha])
        final_ids,final_vectors,_=fit(events,selected)
    except ValueError as exc:
        report['reason']=str(exc); return report,None
    measured['hybrid']=measured.pop(f'hybrid:{alpha}')
    features={i:[round(float(v),9) for v in vec] for i,vec in zip(final_ids,final_vectors) if np.linalg.norm(vec)>1e-8}
    if len(features)<3:
        report['reason']='Too few nonzero item vectors'; return report,None
    payload={'schemaVersion':3,'source':data['source'],'algorithm':'implicit-svd','dimensions':final_vectors.shape[1],
             'alpha':alpha,'items':features,'catalog':catalog}
    version='hybrid-svd-v3-'+hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()[:12]
    model={**payload,'version':version,'trainedAt':datetime.now(timezone.utc).isoformat()}
    report.update(status='ok',trainingStatus='ok',modelVersion=version,dimensions=payload['dimensions'],alpha=alpha,
                  modelHotels=len(features),validationNdcg=best['ndcg'],tuning=options,metrics=measured)
    return report,model


def main():
    ap=argparse.ArgumentParser(); ap.add_argument('--input',type=Path,default=ROOT/'data/real-v3.json'); args=ap.parse_args()
    report,model=train_real(*load(args.input))
    # Only aggregate results reach Backend. Existing active model/evaluation are untouched.
    save_json(ROOT/'reports/evaluation-v3.json',report)
    save_json(ROOT.parent/'hotel-backend/ml-model/evaluation-v3.json',report)
    if model: save_json(ROOT/'candidates/model-v3.json',model)
    else: (ROOT/'candidates/model-v3.json').unlink(missing_ok=True)
    # Archive only aggregate reports. History is local to the backend filesystem.
    # Archive failure does not invalidate a completed evaluation or active model.
    try:
        stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
        save_json(ROOT.parent/'hotel-backend/ml-model/history-v3'/f'evaluation-v3-{stamp}.json', report)
    except OSError:
        print('Warning: evaluation completed, but history archive could not be written.')
    print(json.dumps(report,ensure_ascii=False,indent=2))
    print('Candidate saved; activate explicitly.' if model else 'Insufficient data. Active model unchanged. An old candidate must not be activated.')

if __name__=='__main__': main()
