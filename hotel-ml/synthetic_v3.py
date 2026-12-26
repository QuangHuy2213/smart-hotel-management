"""Synthetic behaviour only, using anonymous catalog indices. No DB or model-store access."""
import json, math, random, sys
from collections import Counter
from datetime import datetime, timedelta, timezone

def validate(data):
    if not isinstance(data,dict) or set(data)!={'catalog','users','seed'}: raise ValueError('Invalid request')
    users,seed,rows=data['users'],data['seed'],data['catalog']
    if type(users)!=int or users not in (30,60,100,150,200) or type(seed)!=int or not 0<=seed<=2147483647: raise ValueError('Invalid size or seed')
    if not isinstance(rows,list) or len(rows)!=107: raise ValueError('Expected 107 hotels')
    for row in rows:
        if not isinstance(row,dict) or set(row)!={'price','province','amenities'}: raise ValueError('Invalid catalog')
        if type(row['price']) not in (float,int) or not 0<=row['price']<=1e15: raise ValueError('Invalid price')
        if type(row['province'])!=int or not 0<=row['province']<107: raise ValueError('Invalid province')
        a=row['amenities']
        if not isinstance(a,list) or len(a)>300 or any(type(i)!=int or not 0<=i<40000 for i in a): raise ValueError('Invalid amenities')

def generate(data):
    validate(data)
    rng=random.Random(data['seed'])
    cat={f'{j:03}':item for j,item in enumerate(data['catalog'])}
    ids=list(cat)
    sequences=[]
    for u in range(1,data['users']+1):
        anchor=cat[rng.choice(ids)]
        second=cat[rng.choice(ids)]
        budget=max(1,anchor['price']*rng.uniform(.7,1.35))
        prefs=set(rng.sample(anchor['amenities'],min(3,len(anchor['amenities']))))
        location=rng.uniform(.6,2.8)
        importance=rng.uniform(.6,2.5)
        def affinity(h):
            match=len(prefs.intersection(h['amenities']))/max(1,len(prefs))
            price=math.exp(-abs(math.log(max(1,h['price'])/budget)))
            return (location*(h['province']==anchor['province'])+.6*(h['province']==second['province'])
                    +importance*price+1.4*match+rng.uniform(-.5,.5))
        strength={i:math.exp(affinity(cat[i])) for i in ids}
        sequence=[]
        for phase in range(3):
            # Vary session length and outcome. Targets are not selected using model scores.
            for _ in range(rng.randint(5,10)):
                options=ids
                if phase and rng.random()<.72:
                    seen={i for i,_ in sequence}
                    options=[i for i in ids if i not in seen]
                h=rng.choices(options,weights=[strength[i] for i in options])[0] if rng.random()<.86 else rng.choice(options)
                sequence.append((h,'VIEW'))
                if rng.random()<.74:sequence.append((h,'CLICK'))
                if rng.random()<.46:
                    sequence.append((h,'FAVORITE'))
                    if rng.random()<.12:sequence.append((h,'UNFAVORITE'))
                if rng.random()<.16:
                    sequence.append((h,'BOOKING'))
                    if rng.random()<.5:sequence.append((h,'REVIEW'))
        sequences.append(sequence)
    events=[]
    start=datetime(2026,1,1,tzinfo=timezone.utc)
    timeline=sorted(((j+rng.random())/len(seq),u,h,kind) for u,seq in enumerate(sequences,1) for j,(h,kind) in enumerate(seq))
    for j,(_,u,h,kind) in enumerate(timeline):
        events.append(dict(user=u,hotel=h,type=kind,at=(start+timedelta(minutes=j*3)).isoformat()))
    return cat,events

def simulate(data):
    import real_experiment as v
    import numpy as np
    cat,events=generate(data)
    report,model=v.train_real({'source':'synthetic'},events,cat)
    if not model: return {'source':'synthetic','status':'insufficient','reason':report.get('reason')}
    ids=sorted(cat)
    vectors=list(model['items'])
    arr=np.array(list(model['items'].values()))
    weights=v.profile(events)
    alpha=model['alpha']
    profiles=[]
    similarities=np.array([[v.pair(cat[i],cat[j]) for j in ids] for i in ids])
    for u in range(1,data['users']+1):
        hist={h:w for (user,h),w in weights.items() if user==u}
        ml=v.learned_scores(hist,ids,arr,vectors)
        w=np.log1p(list(hist.values()))
        content=w @ similarities[[int(h) for h in hist]]/w.sum()
        scores=np.where(np.isnan(ml),content,(1-alpha)*content+alpha*ml)
        provinces=Counter()
        amenities=Counter()
        for h,weight in zip(hist,w):
            provinces[cat[h]['province']]+=weight
            for a in cat[h]['amenities']:amenities[a]+=weight
        top=[]
        for h in v.rank(ids,scores,cat):
            k=int(h)
            top.append(dict(index=k,content=round(100*content[k],2),
                            cosine=None if np.isnan(ml[k]) else round(2*ml[k]-1,6),
                            score=round(100*scores[k],2),seen=h in hist))
        profiles.append(dict(place=provinces.most_common(1)[0][0],
            budget=round(float(np.average([cat[h]['price'] for h in hist],weights=w))),
            amenities=[a for a,_ in amenities.most_common(3)],top=top,
            events=dict(Counter(e['type'] for e in events if e['user']==u))))
    keys=('source','status','schemaVersion','totalEvents','users','catalogHotels','trainEvents',
          'validationEvents','testEvents','validationUsers','evaluatedUsers','dimensions',
          'alpha','metrics','eventCounts','modelHotels','tuning','validationNdcg')
    return {**{k:report[k] for k in keys},'seed':data['seed'],'profiles':profiles}

if __name__=='__main__':
    print(json.dumps(simulate(json.load(sys.stdin)),allow_nan=False))
