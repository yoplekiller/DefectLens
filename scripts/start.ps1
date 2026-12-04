# Run DefectLens (API + built UI) on http://127.0.0.1:8765 and open the browser.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not (Test-Path "$root\frontend\dist\index.html")) {
  Push-Location "$root\frontend"; npm run build; Pop-Location
}
$port = if ($env:DEFECTLENS_PORT) { $env:DEFECTLENS_PORT } else { "8765" }
Start-Job -ScriptBlock { param($p) Start-Sleep 2; Start-Process "http://127.0.0.1:$p/#image-editor" } -ArgumentList $port | Out-Null
Push-Location "$root\backend"
try { .\.venv\Scripts\python.exe -m defectlens } finally { Pop-Location }
