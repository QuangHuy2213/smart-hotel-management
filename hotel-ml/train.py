"""Train weighted implicit-feedback matrix factorization (truncated SVD).
Run from hotel-ml. Evaluation uses a global chronological split, no test events in fit.
"""
import argparse
import hashlib
import json
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
import numpy as np
from scipy.sparse import csr_matrix
from sklearn.utils.extmath import randomized_svd

WEIGHTS = {'VIEW': .25, 'CLICK': .4, 'BOOKING': 6., 'REVIEW': 2.}


def parse_time(value):
    return datetime.fromisoformat(value.replace('Z', '+00:00'))


def profile(events):
    """Same aggregation as NestJS: cap browsing, keep latest favorite state."""
    pairs = defaultdict(lambda: [0., 0., 0.])
    for e in events:
        v = pairs[(e['user'], e['hotel'])]
        kind = e['type']
        if kind in ('VIEW', 'CLICK'):
            v[0] = min(3., v[0] + WEIGHTS[kind])
        elif kind in ('FAVORITE', 'UNFAVORITE'):
            v[1] = 5. if kind == 'FAVORITE' else 0.
        elif kind in ('BOOKING', 'REVIEW'):
            v[2] = min(30., v[2] + WEIGHTS[kind])
    return {p: sum(v) for p, v in pairs.items() if sum(v) > 0}


def fit(events, dimensions):
    pairs = profile(events)
    users = sorted({u for u, _ in pairs})
    items = sorted({i for _, i in pairs})
    if len(users) < 3 or len(items) < 3 or len(pairs) < 6:
        raise ValueError('Not enough data: need at least 3 users, 3 hotels and 6 positive user-hotel pairs.')
    uidx = {u: j for j, u in enumerate(users)}
    iidx = {i: j for j, i in enumerate(items)}
    coords = [(uidx[u], iidx[i], np.log1p(w)) for (u, i), w in pairs.items()]
    x = csr_matrix(([c[2] for c in coords], ([c[0] for c in coords], [c[1] for c in coords])), shape=(len(users), len(items)))
    k = min(dimensions, min(x.shape) - 1)
    _, singular, vt = randomized_svd(x, n_components=k, random_state=42, n_iter=7)
    vectors = vt.T * np.sqrt(np.maximum(singular, 0))
    norms = np.linalg.norm(vectors, axis=1, keepdims=True)
    vectors = np.divide(vectors, norms, out=np.zeros_like(vectors), where=norms > 1e-10)
    return items, vectors, pairs


def evaluate(events, dimensions, k=5):
    if len(events) < 10:
        return {'status': 'insufficient', 'reason': 'Fewer than 10 events'}
    cutoff = parse_time(events[int(len(events) * .8)]['at'])
    train = [e for e in events if parse_time(e['at']) < cutoff]
    test = [e for e in events if parse_time(e['at']) >= cutoff]
    try:
        items, vectors, pairs = fit(train, dimensions)
    except ValueError as exc:
        return {'status': 'insufficient', 'reason': str(exc), 'trainEvents': len(train), 'testEvents': len(test)}
    item_index = {i: j for j, i in enumerate(items)}
    histories = defaultdict(dict)
    popularity = defaultdict(float)
    for (u, i), w in pairs.items():
        histories[u][i] = w
        popularity[i] += np.log1p(w)
    targets = defaultdict(set)
    cold_targets = 0
    unseen_users = set()
    for (u, i), w in profile(test).items():
        if u not in histories:
            unseen_users.add(u)
            continue
        if i not in item_index:
            cold_targets += 1
            continue
        if i not in histories[u]:
            targets[u].add(i)
    metrics = {n: np.zeros(4) for n in ('svd', 'popularity')}
    count = 0
    for u, truth in targets.items():
        seen = histories[u]
        vector = sum((np.log1p(w) * vectors[item_index[i]] for i, w in seen.items()), np.zeros(vectors.shape[1]))
        norm = np.linalg.norm(vector)
        if norm < 1e-10:
            continue
        scores = vectors @ (vector / norm)
        candidates = [i for i in items if i not in seen]
        if not candidates:
            continue
        count += 1
        rankings = {'svd': sorted(candidates, key=lambda i: (-scores[item_index[i]], i)),
                    'popularity': sorted(candidates, key=lambda i: (-popularity[i], i))}
        for name, ranked in rankings.items():
            top = ranked[:k]
            hits = [int(i in truth) for i in top]
            dcg = sum(v / np.log2(j + 2) for j, v in enumerate(hits))
            ideal = sum(1 / np.log2(j + 2) for j in range(min(k, len(truth))))
            metrics[name] += [sum(hits) / k, sum(hits) / len(truth), dcg / ideal, int(any(hits))]
    result = {'status': 'ok' if count else 'insufficient', 'cutoff': cutoff.isoformat(), 'trainEvents': len(train), 'testEvents': len(test), 'evaluatedUsers': count, 'coldItemPairsExcluded': cold_targets, 'coldUsersExcluded': len(unseen_users), 'k': k, 'protocol': 'global chronological holdout; warm users/items; new positive hotels only; full warm candidate set excluding seen; SVD component vs interaction popularity (not full production hybrid)'}
    if count:
        result['metrics'] = {n: dict(zip(('precision', 'recall', 'ndcg', 'hitRate'), (float(x) for x in vals / count))) for n, vals in metrics.items()}
    else:
        result['reason'] = 'No eligible held-out positive hotel for warm users'
    return result


def demo_data():
    rng = np.random.default_rng(42)
    events = []
    start = datetime(2025, 1, 1, tzinfo=timezone.utc)
    for u in range(60):
        group = u % 4
        chosen = rng.choice(np.arange(group * 8, group * 8 + 8), 5, replace=False)
        for j, i in enumerate(chosen):
            day = j * 2 + int(rng.integers(0, 2)) if j < 4 else 20 + int(rng.integers(0, 3))
            events.append({'user': u, 'hotel': f'demo-hotel-{i:02}', 'type': 'FAVORITE' if j % 2 else 'BOOKING', 'at': (start + timedelta(days=day, seconds=u)).isoformat()})
    return {'schemaVersion': 1, 'source': 'synthetic', 'events': events}


def save_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + '.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')
    tmp.replace(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--input', type=Path, default=Path('data/interactions.json'))
    ap.add_argument('--output', type=Path, default=Path('../hotel-backend/ml-model/model.json'))
    ap.add_argument('--report', type=Path, default=Path('reports/evaluation.json'))
    ap.add_argument('--dimensions', type=int, default=16)
    ap.add_argument('--demo', action='store_true')
    args = ap.parse_args()
    if not 2 <= args.dimensions <= 64:
        ap.error('dimensions must be between 2 and 64')
    if args.demo:
        # Intentionally never overwrite production artifact.
        data = demo_data()
        args.output = Path('demo-output/model.json')
        args.report = Path('demo-output/evaluation.json')
    else:
        data = json.loads(args.input.read_text(encoding='utf-8'))
        if data.get('source') != 'database' or data.get('schemaVersion') != 1:
            ap.error('Expected a database export with schemaVersion=1')
    events = sorted(data['events'], key=lambda e: parse_time(e['at']))
    result = evaluate(events, args.dimensions)
    result.update(source=data['source'], totalEvents=len(events))
    try:
        items, vectors, pairs = fit(events, args.dimensions)
    except ValueError as exc:
        result.update(trainingStatus='insufficient', trainingError=str(exc))
        save_json(args.report, result)
        raise SystemExit(f'{exc} Existing model, if any, was not replaced. Use fallback or disable ML.')
    features = {i: [round(float(v), 9) for v in vector] for i, vector in zip(items, vectors) if np.linalg.norm(vector) > 1e-8}
    version = 'hybrid-svd-v1-' + hashlib.sha256(json.dumps(features, sort_keys=True).encode()).hexdigest()[:12]
    model = {'schemaVersion': 1, 'source': data['source'], 'algorithm': 'implicit-svd', 'version': version, 'trainedAt': datetime.now(timezone.utc).isoformat(), 'dimensions': vectors.shape[1], 'items': features}
    result.update(trainingStatus='ok', modelVersion=version, users=len({u for u, _ in pairs}), hotels=len(features), positivePairs=len(pairs), dimensions=vectors.shape[1])
    save_json(args.output, model)
    save_json(args.report, result)
    print(json.dumps(result, ensure_ascii=False, indent=2))
    print(f'Model: {args.output}; evaluation: {args.report}')


if __name__ == '__main__':
    main()
