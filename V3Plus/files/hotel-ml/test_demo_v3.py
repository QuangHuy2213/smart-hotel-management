"""Run from hotel-ml with python -B -m unittest test_demo_v3."""
import os
from unittest import TestCase
from unittest.mock import patch
from fastapi.testclient import TestClient
import cloud_service as svc

def fixture(n=60,seed=42):
    return dict(users=n,seed=seed,catalog=[dict(price=400000+(i%7)*170000,province=i%9,zone=i%25,stars=1+i%5,amenities=[1,2+i%11,i%5+20]) for i in range(107)])

class DemoTest(TestCase):
    def test_private_and_ephemeral(self):
        secret='test-only-'+'a'*35
        with patch.dict(os.environ,{'ML_SERVICE_SECRET':secret}), patch.object(svc,'config',side_effect=AssertionError('DB config accessed')), TestClient(svc.app) as c:
            self.assertEqual(c.post('/demo-v3').status_code,403)
            headers={'Authorization':'Bearer '+secret}
            with svc._demo_gate:
                self.assertEqual(c.post('/demo-v3',headers=headers,json=fixture()).status_code,409)
            with patch.object(svc.subprocess,'run',wraps=svc.subprocess.run) as command:
                r=c.post('/demo-v3',headers=headers,json=fixture())
                kw=command.call_args.kwargs
                self.assertFalse(svc.Path(kw['cwd']).exists())
                self.assertNotIn('ML_SERVICE_SECRET',kw['env'])
                self.assertNotIn('SUPABASE_SERVICE_ROLE_KEY',kw['env'])
            self.assertEqual(r.status_code,200)
            self.assertEqual(r.headers['cache-control'],'no-store')
            x=r.json()
            self.assertEqual(x['source'],'synthetic')
            self.assertFalse({'events','catalog','model','items'} & x.keys())
            self.assertEqual(len(x['profiles']),60)
            self.assertTrue(all(len(v['top'])==5 for v in x['profiles']))
            self.assertNotEqual(x['profiles'][0],x['profiles'][4])
            self.assertEqual(sum(x[k] for k in ('trainEvents','validationEvents','testEvents')),x['totalEvents'])
            self.assertEqual(x['catalogHotels'],107)
            self.assertEqual(c.post('/demo-v3',headers=headers,json=fixture(999)).status_code,400)
            self.assertEqual(c.post('/demo-v3',headers=headers,json=dict(fixture(),events=[])).status_code,400)
            self.assertEqual(c.post('/demo-v3',headers=headers,json=dict(fixture(),catalog=[])).status_code,400)

    def test_samples(self):
        from synthetic_v3 import generate, simulate
        self.assertEqual(generate(fixture()),generate(fixture()))
        self.assertNotEqual(generate(fixture()),generate(fixture(seed=9)))
        for n in [30,100,150,200]:
            result=simulate(fixture(n))
            self.assertEqual(result['status'],'ok')
            self.assertEqual(len(result['profiles']),n)
            self.assertTrue(all(len(p['top'])==5 for p in result['profiles']))

    def test_selection(self):
        from synthetic_v3 import simulate
        for seed in (42,100,2026):
            r=simulate(fixture(60,seed))
            best=min(r['tuning'],key=lambda t:(-t['ndcg'],t['alpha'],t['dimensions']))
            self.assertEqual((best['alpha'],best['dimensions']),(r['alpha'],r['dimensions']))
            self.assertEqual(len(r['tuning']),25)
            for p in r['profiles']:
                for t in p['top']:
                    self.assertAlmostEqual(t['score'],t['learned']+t['contribution'],delta=.0052)
        bad=fixture();bad['catalog'][0]['stars']=9
        from synthetic_v3 import validate
        with self.assertRaises(ValueError):validate(bad)
