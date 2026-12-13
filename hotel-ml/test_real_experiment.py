"""Unit tests only. In-memory fixtures never published, exported or activated."""
import json
import tempfile
import unittest
from pathlib import Path
from datetime import datetime, timezone, timedelta
import numpy as np
from real_experiment import load, split, train_real, targets_for, prepare, pair, rank


def fixture():
    ids=[f'00000000-0000-4000-8000-{i:012d}' for i in range(10)]
    catalog={i:{'province':str(j%3),'price':100000*(j+1),'amenities':[str(j%2), 'wifi']} for j,i in enumerate(ids)}
    events=[]
    def add(u,i,kind):
        events.append({'user':u,'hotel':ids[i],'type':kind,'at':(datetime(2025,1,1,tzinfo=timezone.utc)+timedelta(minutes=len(events))).isoformat()})
    for u in range(1,13):
        for j in range(4): add(u,(u+j)%8,'FAVORITE')
    for u in range(1,9): add(u,u%8,'VIEW')
    for u in range(1,13): add(u,(u+4)%8,'BOOKING')
    for u in range(1,13): add(u,(u+6)%8,'REVIEW')
    return {'source':'unit-test'},events,catalog


class RealPipelineTests(unittest.TestCase):
    def test_full_pipeline(self):
        report,model=train_real(*fixture())
        self.assertEqual(report['status'],'ok')
        self.assertEqual(report['source'],'unit-test')
        self.assertEqual((report['trainEvents'],report['validationEvents'],report['testEvents']),(56,12,12))
        self.assertEqual((report['validationUsers'],report['evaluatedUsers']),(12,12))
        self.assertEqual(set(report['metrics']),{'content','popularity','svd','hybrid'})
        self.assertTrue(all(0<=v<=1 for r in report['metrics'].values() for v in r.values()))
        self.assertEqual(report['modelVersion'],model['version'])
        self.assertEqual(model['source'],'unit-test')
        self.assertTrue(all(abs(np.linalg.norm(v)-1)<.001 for v in model['items'].values()))
    def test_insufficient(self):
        data,events,catalog=fixture()
        report,model=train_real(data,events[:5],catalog)
        self.assertEqual(report['status'],'insufficient')
        self.assertEqual(report['metrics'],{})
        self.assertIsNone(model)
    def test_no_split_tie_leak(self):
        _,events,_=fixture()
        events[55]['at']=events[56]['at']
        a,b,c,_,_=split(events)
        self.assertLess(a[-1]['at'],b[0]['at'])
        self.assertLess(b[-1]['at'],c[0]['at'])
        self.assertEqual(len(a)+len(b)+len(c),len(events))
    def test_final_favorite_state(self):
        _,events,_=fixture(); a=events[0]
        self.assertEqual(targets_for([a,{**a,'type':'UNFAVORITE'}]),set())
        self.assertEqual(targets_for([a,{**a,'type':'BOOKING'},{**a,'type':'UNFAVORITE'}]),{(a['user'],a['hotel'])})
    def test_reject_synthetic_input(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'test.json'; p.write_text(json.dumps({'source':'synthetic','schemaVersion':3}))
            with self.assertRaises(ValueError): load(p)
    def test_train_validation_no_test_influence(self):
        data,events,catalog=fixture()
        r1,_=train_real(data,events,catalog)
        changed=events[:68]+[{**e,'hotel':list(catalog)[8]} for e in events[68:]]
        r2,_=train_real(data,changed,catalog)
        self.assertEqual(r1['tuning'],r2['tuning'])
        self.assertEqual(r1['alpha'],r2['alpha'])
    def test_province_diversity(self):
        _,_,catalog=fixture(); ids=list(catalog)
        for i in ids[:5]: catalog[i]['province']='same'
        self.assertEqual(rank(ids,np.arange(10,0,-1)/10,catalog)[:5],ids[:3]+ids[5:7])

if __name__=='__main__': unittest.main()
