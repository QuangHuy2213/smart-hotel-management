"""Explicit activation only; back up existing files. Run locally, then restart API."""
import json
import hashlib
import shutil
from pathlib import Path
from datetime import datetime, timezone
from train import save_json
ROOT=Path(__file__).resolve().parent
if __name__=='__main__':
    report=json.loads((ROOT/'reports/evaluation-v3.json').read_text(encoding='utf-8'))
    if report.get('status')!='ok' or report.get('trainingStatus')!='ok' or report.get('source')!='database':
        raise SystemExit('Latest V3 attempt is insufficient; no activation.')
    model=json.loads((ROOT/'candidates/model-v3.json').read_text(encoding='utf-8'))
    payload={k:v for k,v in model.items() if k not in ('version','trainedAt')}
    version='hybrid-svd-v3-'+hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()[:12]
    if model.get('schemaVersion')!=3 or model.get('source')!='database' or model.get('version')!=version or report.get('modelVersion')!=version:
        raise SystemExit('Candidate/report mismatch; no activation.')
    folder=ROOT.parent/'hotel-backend/ml-model'
    backup=Path.home()/'Voynesta-backups'/('ml-v3-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S-%f'))
    backup.mkdir(parents=True)
    for name in ('model.json','evaluation.json','evaluation-active-v3.json'):
        if (folder/name).exists(): shutil.copy2(folder/name,backup/name)
    # Save report first; a mismatch is always shown as such by dashboard.
    save_json(folder/'evaluation-active-v3.json',report)
    save_json(folder/'model.json',model)
    print(f'Activated {version}. Backup: {backup}. Restart backend to load. To rollback, restore model.json from backup (or remove newly created model if no previous model), then restart.')
