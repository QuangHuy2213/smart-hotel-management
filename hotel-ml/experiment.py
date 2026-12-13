"""Controlled synthetic experiment, never writes a production model or database."""
import argparse
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
import numpy as np
from train import fit, profile, save_json, parse_time


def generate(users, hotels, seed):
    rng = np.random.default_rng(seed)
    groups = 4
    catalog = {}
    for i in range(hotels):
        # Known catalog features, independent of the held-out events.
        group = i % groups
        tags = rng.integers(0, 2, 6).astype(float)
        tags[group] = 1
        feature = np.r_[np.eye(groups)[group], tags, rng.uniform(0, 1)]
        catalog[f'sim-{i:04}'] = feature / np.linalg.norm(feature)
    events = []
    start = datetime(2025, 1, 1, tzinfo=timezone.utc)
    ids = list(catalog)
    for u in range(users):
        group = u % groups
        # Preferences are intentionally generated; this is not evidence of real-world accuracy.
        preference = np.r_[np.eye(groups)[group] * 2.5, rng.uniform(0, 1, 6), rng.uniform(0, 1)]
        logits = np.array([preference @ catalog[i] for i in ids])
        weights = np.exp((logits - logits.max()) * 3)
        chosen = rng.choice(ids, size=6, replace=False, p=weights/weights.sum())
        for j, hotel in enumerate(chosen):
            # 5 historical choices, 1 globally later held-out choice per user.
            at = start + timedelta(days=j*2 if j<5 else 20, seconds=u)
            for t, kind in enumerate(('VIEW', 'CLICK', 'FAVORITE' if j%2 else 'BOOKING')):
                events.append(dict(user=u, hotel=str(hotel), type=kind, at=(at+timedelta(seconds=t)).isoformat()))
    return sorted(events, key=lambda e: parse_time(e['at'])), catalog, start+timedelta(days=20)


def evaluate_experiment(events, catalog, cutoff, k=5):
    train = [e for e in events if parse_time(e['at']) < cutoff]
    test = [e for e in events if parse_time(e['at']) >= cutoff]
    items, vectors, pairs = fit(train, 16)
    idx = {i:j for j,i in enumerate(items)}
    histories, targets = defaultdict(dict), defaultdict(set)
    pop = defaultdict(float)
    for (u,i), w in pairs.items():
        histories[u][i] = w
        pop[i] += np.log1p(w)
    cold = 0
    for u,i in profile(test):
        if u not in histories or i not in idx:
            cold += 1
        elif i not in histories[u]:
            targets[u].add(i)
    methods = ('popularity','content','svd','hybrid')
    totals = {m:np.zeros(4) for m in methods}
    n = 0
    for u, truth in targets.items():
        history = histories[u]
        candidates = [i for i in items if i not in history]
        if not candidates: continue
        latent = sum(np.log1p(w)*vectors[idx[i]] for i,w in history.items())
        content = sum(np.log1p(w)*catalog[i] for i,w in history.items())
        latent /= max(np.linalg.norm(latent), 1e-12)
        content /= max(np.linalg.norm(content), 1e-12)
        scores = {'popularity': np.array([pop[i] for i in candidates]),
                  'content': np.array([catalog[i]@content for i in candidates]),
                  'svd': np.array([vectors[idx[i]]@latent for i in candidates])}
        # Experimental blend, not the production rules+SVD formula.
        scores['hybrid'] = .5*scores['content'] + .5*scores['svd']
        n += 1
        for method in methods:
            order = sorted(range(len(candidates)), key=lambda j: (-scores[method][j], candidates[j]))[:k]
            hits = [int(candidates[j] in truth) for j in order]
            dcg = sum(h/np.log2(j+2) for j,h in enumerate(hits))
            ideal = sum(1/np.log2(j+2) for j in range(min(k,len(truth))))
            totals[method] += [sum(hits)/k, sum(hits)/len(truth), dcg/ideal, int(any(hits))]
    result = dict(source='synthetic', status='ok' if n else 'insufficient', totalEvents=len(events),
                  trainEvents=len(train),testEvents=len(test),users=len(histories),hotels=len(items),
                  positivePairs=len(profile(events)),dimensions=vectors.shape[1],evaluatedUsers=n,k=k,
                  coldItemPairsExcluded=cold,cutoff=cutoff.isoformat(),
                  protocol='Synthetic catalog; global chronological holdout; warm candidates excluding seen; hybrid = equal content cosine + SVD cosine (not production hybrid).')
    if n:
        result['metrics'] = {m:dict(zip(('precision','recall','ndcg','hitRate'),map(float,totals[m]/n))) for m in methods}
    else: result['reason']='No eligible test targets'
    return result

if __name__ == '__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--users',type=int,default=100)
    p.add_argument('--hotels',type=int,default=40)
    p.add_argument('--seed',type=int,default=42)
    args=p.parse_args()
    if not 10 <= args.users <= 10000 or not 12 <= args.hotels <= 500:
        p.error('users: 10-10000; hotels: 12-500')
    events,catalog,cutoff=generate(args.users,args.hotels,args.seed)
    result=evaluate_experiment(events,catalog,cutoff)
    result['seed']=args.seed
    save_json(Path('demo-output/experiment-data.synthetic.json'),dict(source='synthetic',schemaVersion=1,events=events,catalog={i:v.tolist() for i,v in catalog.items()}))
    save_json(Path('demo-output/experiment.synthetic.json'),result)
    save_json(Path('../hotel-backend/ml-model/experiment.synthetic.json'),result)
    import json
    print(json.dumps(result,indent=2))
