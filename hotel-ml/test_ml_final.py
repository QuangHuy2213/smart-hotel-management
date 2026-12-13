"""Unit fixtures only, never written into production model/data directories."""
import hashlib,json,tempfile,unittest,uuid
from pathlib import Path
from unittest.mock import patch
import numpy as np
from public_benchmark import Fold
from final_benchmark import als,knn,adaptive,measure
from catalog_match import audit
import model_registry as registry
from datetime import date

def model(schema):
    ids=[str(uuid.UUID(int=i+1)) for i in range(3)]
    items={k:v for k,v in zip(ids,[[1.0,0.0],[0.0,1.0],[0.6,0.8]])}
    p={'source':'database','schemaVersion':schema,'algorithm':'implicit-svd','items':items,'dimensions':2}
    if schema==3:p.update(alpha=.5,catalog={i:{'province':'X','price':100.,'amenities':[]} for i in ids})
    digest=hashlib.sha256(json.dumps(p if schema==3 else items,sort_keys=True).encode()).hexdigest()[:12]
    return {**p,'version':f'hybrid-svd-v{schema}-{digest}','trainedAt':'2026-01-01T00:00:00Z'}
def report(m):
    return {'source':'database','schemaVersion':3,'status':'ok','trainingStatus':'ok','truncated':False,'validationUsers':10,'evaluatedUsers':10,'modelVersion':m['version'],'metrics':{a:{k:.1 for k in ('precision','recall','ndcg','hitRate','coverage')} for a in ('popularity','content','svd','hybrid')}}
class RegistryTests(unittest.TestCase):
    def test_activate_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); folder=root/'backend/ml-model'; ml=root/'hotel-ml'
            with patch.multiple(registry,ROOT=ml,FOLDER=folder,REGISTRY=folder/'registry'):
                old,new=model(1),model(3); r=report(new)
                registry.save_json(folder/'model.json',old)
                registry.save_json(folder/'evaluation-v3.json',r);registry.save_json(ml/'candidates/model-v3.json',new)
                key=registry.register_candidate();self.assertIsNotNone(key)
                self.assertEqual(registry.switch(key,'activate'),new['version']);self.assertEqual(registry.active()[0],new)
                backups=[p.name for p in registry.REGISTRY.iterdir() if registry.read(p/'meta.json')['kind']=='backup'];self.assertEqual(len(backups),1)
                self.assertEqual(registry.switch(backups[0],'rollback'),old['version']);self.assertEqual(registry.active()[0],old)
    def test_reject_public_and_tampered_model(self):
        m=model(3);m['source']='public'
        with self.assertRaises(ValueError):registry.validate_model(m)
        m=model(3);m['alpha']=.25
        with self.assertRaises(ValueError):registry.validate_model(m)
    def test_reject_missing_eval_and_truncation(self):
        m=model(3);r=report(m);r['evaluatedUsers']=0;self.assertFalse(registry.valid_report(r,m,True));r=report(m);r['truncated']=True;self.assertFalse(registry.valid_report(r,m,True))
    def test_stale_candidate_cannot_switch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); folder=root/'backend/ml-model'; ml=root/'hotel-ml'
            with patch.multiple(registry,ROOT=ml,FOLDER=folder,REGISTRY=folder/'registry'):
                old,new=model(1),model(3);r=report(new);registry.save_json(folder/'model.json',old)
                registry.save_json(folder/'evaluation-v3.json',r);registry.save_json(ml/'candidates/model-v3.json',new)
                key=registry.register_candidate();registry.save_json(folder/'evaluation-v3.json',{'status':'insufficient'})
                with self.assertRaises(ValueError):registry.switch(key,'activate')
                self.assertEqual(registry.active()[0],old)
class ResearchTests(unittest.TestCase):
    def test_match_ambiguous(self):
        counts,_=audit([{'name':'Khách sạn A','location':'Đà Lạt'},{'name':'Khách sạn A','location':'Huế'}],[{'name':'Khach san A','addressLine':'Đà Lạt','province':{'name':'Lâm Đồng'},'status':'ACTIVE'}]);self.assertEqual(counts['ambiguous'],1)
    def test_knn_als_and_hybrid_finite(self):
        hotels={'a':'x','b':'x','c':'y','d':'z'}; day=date(2020,1,1)
        past=[(day,u,h,9.,'x') for u,h in [('u1','a'),('u2','a'),('u2','b'),('u3','c'),('u3','d')]]
        future=[(date(2020,2,1),'u1','b',9.,'x')];f=Fold(past,future,hotels)
        for scores in (knn(f,2,2),als(f,2,.1,2),adaptive(f,f.content,knn(f,2,2),3.)):
            self.assertTrue(np.isfinite(scores).all());r=measure(f,scores,2,True);self.assertTrue(0<=r['ndcg']<=1)
            self.assertEqual(r['users'],1)
if __name__=='__main__':unittest.main()
