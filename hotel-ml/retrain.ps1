# Run from any directory. Never restarts a production server or runs a synthetic model.
$ErrorActionPreference = 'Stop'
$ml = $PSScriptRoot
$backend = Join-Path $ml '..\hotel-backend'
$python = Join-Path $ml '.venv\Scripts\python.exe'
if (!(Test-Path $python)) { throw 'Create .venv and install requirements first.' }
Push-Location $backend
try {
  & npx.cmd tsx scripts/export-ml-data.ts
  if ($LASTEXITCODE -ne 0) { throw 'Export failed; training skipped.' }
} finally { Pop-Location }
Push-Location $ml
try {
  & $python train.py
  if ($LASTEXITCODE -ne 0) { throw 'Training failed; previous model retained.' }
  & $python publish_report.py
  if ($LASTEXITCODE -ne 0) { throw 'Publishing evaluation failed.' }
  Write-Host 'Training complete. Restart backend to load model.'
} finally { Pop-Location }
