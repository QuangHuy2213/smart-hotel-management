"""Run from hotel-ml with python -B -m unittest test_demo_v3."""
import os
from unittest import TestCase
from unittest.mock import patch
from fastapi.testclient import TestClient
import cloud_service as svc

class DemoTest(TestCase):
    def test_private_and_ephemeral(self):
        secret='test-only-'+'a'*35
        with patch.dict(os.environ,{'ML_SERVICE_SECRET':secret}), patch.object(svc,'config',side_effect=AssertionError('DB config accessed')), TestClient(svc.app) as c:
            self.assertEqual(c.post('/demo-v3').status_code,403)
            headers={'Authorization':'Bearer '+secret}
            with svc._demo_gate:
                self.assertEqual(c.post('/demo-v3',headers=headers).status_code,409)
            with patch.object(svc.subprocess,'run',wraps=svc.subprocess.run) as command:
                r=c.post('/demo-v3',headers=headers)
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
            self.assertTrue(all(len(v)==5 for v in x['profiles']))
            self.assertNotEqual(x['profiles'][0],x['profiles'][4])
            self.assertEqual([x[k] for k in ('trainEvents','validationEvents','testEvents')],[1680,360,360])
