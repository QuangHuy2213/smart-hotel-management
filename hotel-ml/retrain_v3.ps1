$ErrorActionPreference = 'Stop'
$ml = $PSScriptRoot
$backend = Join-Path $ml '..\hotel-backend'
$python = Join-Path $ml '.venv\Scripts\python.exe'
if (!(Test-Path $python)) { throw 'Create .venv and install requirements.txt first.' }
# Invalidate the old candidate before a new attempt; never touch active model.json.
$oldCandidate = Join-Path $ml 'candidates\model-v3.json'
if (Test-Path $oldCandidate) { Remove-Item -LiteralPath $oldCandidate }
Push-Location $backend
try {
  & npx.cmd --no-install tsx scripts/export-ml-real.ts
  if ($LASTEXITCODE -ne 0) { throw 'Export failed; evaluation skipped.' }
} finally { Pop-Location }
Push-Location $ml
try {
  & $python real_experiment.py
  if ($LASTEXITCODE -ne 0) { throw 'Evaluation failed; active model unchanged.' }
} finally { Pop-Location }
