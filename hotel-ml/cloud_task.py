"""Fixed command runner in isolated workspace. No cloud credentials."""
import json, runpy, sys
from pathlib import Path
from model_registry import validate_model, register_candidate, switch, read
ROOT=Path(__file__).resolve().parent
FOLDER=ROOT.parent/'hotel-backend/ml-model'

def main(action,target):
    model=read(FOLDER/'model.json');validate_model(model)
    if action=='train':
        (ROOT/'candidates/model-v3.json').unlink(missing_ok=True)
        sys.argv=['real_experiment.py'];runpy.run_path(str(ROOT/'real_experiment.py'),run_name='__main__')
        report=read(FOLDER/'evaluation-v3.json')
        if report.get('status')=='ok':
            if not register_candidate(): raise ValueError('missing candidate')
        elif report.get('status')!='insufficient': raise ValueError('invalid report')
    elif action=='benchmark':
        sys.argv=['final_benchmark.py'];runpy.run_path(str(ROOT/'final_benchmark.py'),run_name='__main__')
        r=read(FOLDER/'public-final.json')
        if r.get('source')!='public' or r.get('schemaVersion')!=2 or r.get('status') not in ('ok','insufficient'):raise ValueError('invalid benchmark')
    elif action=='match':
        sys.argv=['catalog_match.py'];runpy.run_path(str(ROOT/'catalog_match.py'),run_name='__main__')
        if read(FOLDER/'catalog-match.json').get('source')!='public-match-audit':raise ValueError('invalid match report')
    elif action in ('activate','rollback'):switch(target,action)
    else:raise ValueError('invalid action')
    validate_model(read(FOLDER/'model.json'))

if __name__=='__main__':main(sys.argv[1],sys.argv[2])
