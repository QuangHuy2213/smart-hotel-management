"""Copy aggregate real evaluation report alongside production model; no raw events."""
import json
from pathlib import Path
from train import save_json

if __name__ == '__main__':
    folder=Path('../hotel-backend/ml-model')
    report=json.loads(Path('reports/evaluation.json').read_text(encoding='utf-8'))
    model=json.loads((folder/'model.json').read_text(encoding='utf-8'))
    if report.get('source')!='database' or model.get('source')!='database' or report.get('trainingStatus')!='ok' or report.get('modelVersion')!=model.get('version'):
        raise SystemExit('Report does not match a successfully trained database model. Nothing published.')
    fields=('source','status','trainingStatus','modelVersion','totalEvents','users','hotels','positivePairs','dimensions','trainEvents','testEvents','evaluatedUsers','k','coldUsersExcluded','coldItemPairsExcluded','reason','protocol','cutoff','metrics')
    save_json(folder/'evaluation.json',{k:report[k] for k in fields if k in report})
    print('Published aggregate evaluation.json; restart backend after retraining.')
