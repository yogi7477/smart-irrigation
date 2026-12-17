#Requires -Version 5.1
<#
.SYNOPSIS
    Start the Smart Irrigation System locally: FastAPI backend + built React frontend.
.DESCRIPTION
    Run from any folder:
        powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run_app.ps1

    This binds only to 127.0.0.1 (this computer). Press Ctrl+C in this window to stop.
    The backend serves the built frontend at http://127.0.0.1:8000 and the WebSocket at /ws.
#>
param(
    [int]$Port = 8000,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$Python = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    Write-Host "Python environment not found at .venv. Run scripts\setup_windows.ps1 first." -ForegroundColor Red
    exit 1
}

# Build the frontend if the static bundle is missing.
if (-not (Test-Path (Join-Path $Root "frontend\dist\index.html"))) {
    Write-Host "Frontend build not found; building it now..." -ForegroundColor Yellow
    $NodeDir = Join-Path $Root ".tools\node"
    if (Test-Path (Join-Path $NodeDir "npm.cmd")) {
        $env:Path = "$NodeDir;$env:Path"
        $Npm = Join-Path $NodeDir "npm.cmd"
    } else {
        $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
        if (-not $npmCmd) {
            Write-Host "npm not found. Run scripts\setup_windows.ps1 to install/build the frontend." -ForegroundColor Red
            exit 1
        }
        $Npm = $npmCmd.Source
    }
    Push-Location (Join-Path $Root "frontend")
    try {
        if (-not (Test-Path "node_modules")) { & $Npm install --no-audit --no-fund }
        & $Npm run build
        if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
    } finally {
        Pop-Location
    }
}

if (-not (Test-Path (Join-Path $Root ".env"))) {
    Copy-Item (Join-Path $Root ".env.example") (Join-Path $Root ".env")
    Write-Host "Created .env from .env.example."
}

$Url = "http://127.0.0.1:$Port"
if (-not $NoBrowser) {
    # Open the browser a moment after uvicorn starts. Failure to open a browser is not fatal.
    Start-Job -ScriptBlock {
        param($Target)
        Start-Sleep -Seconds 2
        try { Start-Process $Target } catch { }
    } -ArgumentList $Url | Out-Null
}

Write-Host ""
Write-Host "Smart Irrigation System" -ForegroundColor Green
Write-Host "  App and API docs: $Url"
Write-Host "  API documentation: $Url/api/docs"
Write-Host "  Press Ctrl+C to stop the server."
Write-Host ""

& $Python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port $Port
