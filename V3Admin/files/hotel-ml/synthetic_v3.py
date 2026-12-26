"""One synthetic run. No I/O except the final aggregate JSON on stdout."""
import json, random, uuid
from datetime import datetime, timedelta, timezone

def generate(seed):
    rng=random.Random(seed)
    cities=['TP.HCM','Đà Lạt','Nha Trang','Đà Nẵng','Hà Nội','Phú Quốc']
    labels=['Sài Gòn 01','Sài Gòn 02','Sài Gòn 03']
    cat={}; names={}; pools=[]
    for j,c in enumerate(cities):
        group=[];pools.append(group)
        for k in range(12):
            i=str(uuid.uuid5(uuid.NAMESPACE_URL,'voynesta:synthetic:'+str(j*12+k)))
            group.append(i);names[i]=labels[k] if j==0 and k<3 else f'{c} • KS {k+1:02d}'
            cat[i]=dict(province=c,price=400000+250000*(k%4)+rng.randrange(10)*20000,amenities=['wifi']+rng.sample(['pool','gym','spa','parking','breakfast','shuttle'],2))
    start=datetime(2026,1,1,tzinfo=timezone.utc);events=[]
    used={u:set() for u in range(1,61)}
    for n in range(40):
        order=list(used);rng.shuffle(order)
        for u in order:
            group=pools[(u-1)%6]
            if n in (28,34) or n%3==0:
                choices=[i for i in cat if i not in used[u]]
                local=[i for i in group if i not in used[u]]
                h=rng.choice(local if local and rng.random()<.68 else choices)
            else:h=rng.choice(sorted(used[u]))
            used[u].add(h)
            kind=rng.choice(['FAVORITE','BOOKING','REVIEW']) if n in (28,34) else rng.choice(['VIEW']*5+['CLICK']*3+['FAVORITE','BOOKING'])
            events.append(dict(user=u,hotel=h,type=kind,at=(start+timedelta(minutes=15*len(events))).isoformat()))
    return dict(source='synthetic',schemaVersion=3,seed=seed,events=events,catalog=[dict(id=i,name=names[i],**c) for i,c in cat.items()]),cat,names

def simulate(seed=42):
    import real_experiment as v
    import numpy as np
    data,cat,names=generate(seed)
    report,model=v.train_real(data,data['events'],cat)
    if model is None:raise RuntimeError(report.get('reason'))
    assert model['source']==report['source']=='synthetic'
    model['version']=report['modelVersion']='DEMO-'+model['version']
    report['protocol']='Synthetic 70/15/15. Generated new targets in both holdouts. Demonstration only.'
    report['seed']=seed
    ids=sorted(cat);vec=list(model['items']);arr=np.array(list(model['items'].values()))
    weights=v.profile(data['events']);profiles=[]
    for u in range(1,61):
        hist={h:w for (user,h),w in weights.items() if user==u}
        ml=v.learned_scores(hist,ids,arr,vec)
        content=np.array([np.average([v.pair(cat[h],cat[i]) for h in hist],weights=np.log1p(list(hist.values()))) for i in ids])
        alpha=model['alpha'];scores=np.where(np.isnan(ml),content,(1-alpha)*content+alpha*ml)
        profiles.append([[names[i],round(100*content[k],2),None if np.isnan(ml[k]) else round(2*ml[k]-1,3),round(100*scores[k],2)] for i in v.rank(ids,scores,cat) for k in [ids.index(i)]])

    keys = ('source','status','schemaVersion','totalEvents','users','catalogHotels','trainEvents',
            'validationEvents','testEvents','validationUsers','evaluatedUsers','dimensions',
            'alpha','metrics','seed')
    return {**{k:report[k] for k in keys}, 'profiles':profiles}

if __name__ == '__main__':
    print(json.dumps(simulate(),ensure_ascii=True,allow_nan=False))
