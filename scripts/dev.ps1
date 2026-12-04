# Development: backend (new window, :8765) + Vite dev server with hot reload (:5173).
$root = Split-Path -Parent $PSScriptRoot
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$root\backend'; .\.venv\Scripts\python.exe -m defectlens"
Push-Location "$root\frontend"
try { npm run dev } finally { Pop-Location }
