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
        if not isinstance(row,dict) or set(row) not in ({'price','province','amenities'},{'price','province','amenities','zone','stars'}): raise ValueError('Invalid catalog')
        if type(row['price']) not in (float,int) or not 0<=row['price']<=1e15: raise ValueError('Invalid price')
        if type(row['province'])!=int or not 0<=row['province']<107: raise ValueError('Invalid province')
        for key,limit in [('zone',106),('stars',5)]:
            if type(row.get(key,0))!=int or not 0<=row.get(key,0)<=limit: raise ValueError('Invalid category')
        a=row['amenities']
        if not isinstance(a,list) or len(a)>300 or any(type(i)!=int or not 0<=i<40000 for i in a): raise ValueError('Invalid amenities')

def generate(data):
    validate(data)
    rng=random.Random(data['seed'])
    cat={f'{j:03}':item for j,item in enumerate(data['catalog'])}
    ids=list(cat)
    # Shared preferences allow collaborative structure without inserting fake bookings.
    groups=[set(rng.sample(ids,rng.randint(6,15))) for _ in range(9)]
    appeal={i:rng.uniform(.65,1.45) for i in ids}
    sequences=[]
    for u in range(1,data['users']+1):
        anchor=cat[rng.choice(ids)]
        second=cat[rng.choice(ids)]
        group=rng.choice(groups)
        budget=max(1,anchor['price']*rng.uniform(.65,1.45))
        prefs=set(rng.sample(anchor['amenities'],min(3,len(anchor['amenities']))))
        location=rng.uniform(.35,3.0)
        importance=rng.uniform(.4,3.2)
        social=rng.uniform(.2,2.8)
        curiosity=rng.uniform(.05,.32)
        sequence=[]
        fav=set()
        for phase in range(3):
            focus=second if phase and rng.random()<.3 else anchor
            def affinity(i):
                h=cat[i]
                match=len(prefs.intersection(h['amenities']))/max(1,len(prefs))
                price=math.exp(-abs(math.log(max(1,h['price'])/budget)))
                return (location*(h['province']==focus['province'])+social*(i in group)
                        +importance*price+1.5*match+rng.uniform(-.45,.45))
            strength={i:math.exp(affinity(i))*appeal[i] for i in ids}
            mean=sum(strength.values())/len(ids)
            for _ in range(rng.randint(4,13)):
                seen={i for i,_ in sequence}
                options=[i for i in ids if i not in seen] if rng.random()<.65 else ids
                h=rng.choices(options,weights=[strength[i] for i in options])[0] if rng.random()>curiosity else rng.choice(options)
                interest=strength[h]/(strength[h]+mean)
                sequence.append((h,'VIEW'))
                if rng.random()<.35+.55*interest: sequence.append((h,'CLICK'))
                if h not in fav and rng.random()<.10+.55*interest:
                    sequence.append((h,'FAVORITE'));fav.add(h)
                if h in fav and rng.random()<.16:
                    sequence.append((h,'UNFAVORITE'));fav.remove(h)
                if rng.random()<.03+.25*interest:
                    sequence.append((h,'BOOKING'))
                    if rng.random()<.55:sequence.append((h,'REVIEW'))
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
    # Extend the categorical set only in the sandbox. Keep real V3 code untouched.
    rich={}
    for i,h in cat.items():
        tokens=list(h['amenities'])
        if h.get('stars'): tokens.append('stars:'+str(h['stars']))
        if 'zone' in h: tokens.append('zone:'+str(h['zone']))
        rich[i]=dict(h,amenities=tokens)
    report,model=v.train_real({'source':'synthetic'},events,rich)
    if not model: return {'source':'synthetic','status':'insufficient','reason':report.get('reason')}
    ids=sorted(cat)
    vectors=list(model['items'])
    arr=np.array(list(model['items'].values()))
    weights=v.profile(events)
    alpha=model['alpha']
    profiles=[]
    similarities=np.array([[v.pair(rich[i],rich[j]) for j in ids] for i in ids])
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
                            contribution=round(100*content[k]*(1 if np.isnan(ml[k]) else 1-alpha),4),
                            learned=round(0 if np.isnan(ml[k]) else 100*alpha*ml[k],4),
                            score=round(100*scores[k],2),seen=h in hist))
        profiles.append(dict(distinct=len({round(float(x)*100,2) for x in scores}),place=provinces.most_common(1)[0][0],
            budget=round(float(np.average([cat[h]['price'] for h in hist],weights=w))),
            amenities=[a for a,_ in amenities.most_common(3)],top=top,
            events=dict(Counter(e['type'] for e in events if e['user']==u))))
    keys=('source','status','schemaVersion','totalEvents','users','catalogHotels','trainEvents',
          'validationEvents','testEvents','validationUsers','evaluatedUsers','dimensions',
          'alpha','metrics','eventCounts','modelHotels','tuning','validationNdcg')
    return {**{k:report[k] for k in keys},'seed':data['seed'],'profiles':profiles}

if __name__=='__main__':
    print(json.dumps(simulate(json.load(sys.stdin)),allow_nan=False))
