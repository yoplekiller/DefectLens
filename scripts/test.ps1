# Run every test suite. Exit code != 0 if any fails.
$root = Split-Path -Parent $PSScriptRoot
$failed = @()

Push-Location "$root\backend"
.\.venv\Scripts\python.exe -m pytest; if ($LASTEXITCODE) { $failed += "pytest" }
Pop-Location

Push-Location "$root\frontend"
npm run typecheck; if ($LASTEXITCODE) { $failed += "typecheck" }
npx vitest run; if ($LASTEXITCODE) { $failed += "vitest" }
npx playwright test; if ($LASTEXITCODE) { $failed += "playwright" }
Pop-Location

Push-Location $root
& "$root\backend\.venv\Scripts\python.exe" scripts\check_repo_hygiene.py; if ($LASTEXITCODE) { $failed += "hygiene" }
Pop-Location

if ($failed.Count) { Write-Host "FAILED: $($failed -join ', ')" -ForegroundColor Red; exit 1 }
Write-Host "ALL PASSED" -ForegroundColor Green
