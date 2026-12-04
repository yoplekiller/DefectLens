# One-time setup on Windows. Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "[1/4] Python venv + backend dependencies"
Push-Location "$root\backend"
if (-not (Test-Path .venv)) { python -m venv .venv }
.\.venv\Scripts\python.exe -m pip install -q -r requirements-dev.txt
Pop-Location

Write-Host "[2/4] Frontend dependencies"
Push-Location "$root\frontend"
npm ci
Write-Host "[3/4] Playwright Chromium (E2E tests only)"
npx playwright install chromium
Write-Host "[4/4] Build frontend"
npm run build
Pop-Location

Write-Host "[hook] pre-commit: block evidence/secret commits"
if (Test-Path "$root\.git") {
  $hook = "$root\.git\hooks\pre-commit"
  Set-Content -Path $hook -Encoding ascii -Value "#!/bin/sh`nexec backend/.venv/Scripts/python.exe scripts/check_repo_hygiene.py --staged"
}
Write-Host "Done. Start with: powershell -File scripts\start.ps1"
