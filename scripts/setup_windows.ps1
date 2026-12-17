#Requires -Version 5.1
<#
.SYNOPSIS
    Install the Python, PlatformIO, and frontend dependencies for the Smart Irrigation System.
.DESCRIPTION
    Run from any folder:
        powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup_windows.ps1

    The script is idempotent: it reuses .venv, .pio-venv, .tools\node, and node_modules when present.
    It installs Python packages into project-local virtual environments and builds the frontend
    into frontend\dist so the FastAPI backend can serve the complete app on http://127.0.0.1:8000.
#>
param(
    [switch]$SkipFirmwareTool
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Find-Uv {
    $cmd = Get-Command uv -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $fallback = Join-Path $env:USERPROFILE ".local\bin\uv.exe"
    if (Test-Path $fallback) { return $fallback }
    return $null
}

$Uv = Find-Uv
if ($Uv) {
    Write-Host "Using uv at $Uv"
} else {
    Write-Host "uv not found; falling back to python -m venv and pip." -ForegroundColor Yellow
}

# ---------------------------------------------------------------------------
# 1. Backend virtual environment and Python packages
# ---------------------------------------------------------------------------
Write-Step "Backend Python environment (.venv)"
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    if ($Uv) {
        & $Uv venv .venv
    } else {
        python -m venv .venv
    }
    if ($LASTEXITCODE -ne 0) { throw "Could not create .venv. Install Python 3.11 or 3.12 and retry." }
} else {
    Write-Host ".venv already exists; reusing it."
}

if ($Uv) {
    & $Uv pip install --python ".venv\Scripts\python.exe" -r "backend\requirements-dev.txt"
} else {
    & ".venv\Scripts\python.exe" -m pip install --upgrade pip
    & ".venv\Scripts\python.exe" -m pip install -r "backend\requirements-dev.txt"
}
if ($LASTEXITCODE -ne 0) { throw "Python dependency installation failed." }

# ---------------------------------------------------------------------------
# 2. PlatformIO virtual environment (firmware toolchain driver)
# ---------------------------------------------------------------------------
if (-not $SkipFirmwareTool) {
    Write-Step "PlatformIO environment (.pio-venv)"
    if (-not (Test-Path ".pio-venv\Scripts\platformio.exe")) {
        if ($Uv) {
            & $Uv venv .pio-venv
            & $Uv pip install --python ".pio-venv\Scripts\python.exe" "platformio==6.2.0"
        } else {
            python -m venv .pio-venv
            & ".pio-venv\Scripts\python.exe" -m pip install "platformio==6.2.0"
        }
        if ($LASTEXITCODE -ne 0) { throw "PlatformIO installation failed." }
    } else {
        Write-Host ".pio-venv already exists; reusing it."
    }
    Write-Host "Note: the first firmware build downloads the ESP32 toolchain for platform espressif32@6.10.0."
    Write-Host "That download is large; use scripts\flash_firmware.ps1 when you are ready to build and upload."
}

# ---------------------------------------------------------------------------
# 3. Node/npm and frontend build
# ---------------------------------------------------------------------------
Write-Step "Frontend dependencies and production build"
$NodeDir = Join-Path $Root ".tools\node"
if (Test-Path (Join-Path $NodeDir "npm.cmd")) {
    $env:Path = "$NodeDir;$env:Path"
    $Npm = Join-Path $NodeDir "npm.cmd"
    Write-Host "Using project-local Node from $NodeDir"
} else {
    $npmCmd = Get-Command npm -ErrorAction SilentlyContinue
    if (-not $npmCmd) {
        throw "npm was not found. Install Node.js 20 LTS or newer, or place a portable Node in .tools\node and retry."
    }
    $Npm = $npmCmd.Source
}

Push-Location (Join-Path $Root "frontend")
try {
    & $Npm install --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm install failed." }
    & $Npm run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
} finally {
    Pop-Location
}

# ---------------------------------------------------------------------------
# 4. Environment file and database folder
# ---------------------------------------------------------------------------
Write-Step "Environment file and data folder"
if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
    Write-Host "Created .env from .env.example (defaults are fine for local use)."
} else {
    Write-Host ".env already exists; leaving it unchanged."
}
New-Item -ItemType Directory -Force -Path "backend\data" | Out-Null

Write-Host ""
Write-Host "Setup complete." -ForegroundColor Green
Write-Host "Start the app with: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run_app.ps1"
Write-Host "Run backend tests with: .venv\Scripts\python.exe -m pytest -q"
