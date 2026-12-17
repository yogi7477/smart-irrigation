#Requires -Version 5.1
<#
.SYNOPSIS
    Build the ESP32 firmware and optionally upload it over USB.
.DESCRIPTION
    Build only:
        powershell -NoProfile -ExecutionPolicy Bypass -File scripts\flash_firmware.ps1

    Build and upload to a specific port:
        powershell -NoProfile -ExecutionPolicy Bypass -File scripts\flash_firmware.ps1 -Port COM5

    The first run downloads the ESP32 Arduino toolchain (several hundred MB). Close the
    Arduino IDE Serial Monitor and this app's USB connection before uploading.
#>
param(
    [string]$Port = "",
    [switch]$Monitor
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Firmware = Join-Path $Root "firmware"
$Pio = Join-Path $Root ".pio-venv\Scripts\platformio.exe"

if (-not (Test-Path $Pio)) {
    Write-Host "PlatformIO not found at .pio-venv. Run scripts\setup_windows.ps1 first." -ForegroundColor Red
    exit 1
}

Set-Location $Firmware

if ($Port) {
    Write-Host "Building and uploading firmware to $Port..." -ForegroundColor Cyan
    & $Pio run -t upload --upload-port $Port
} else {
    Write-Host "Building firmware (no upload requested)..." -ForegroundColor Cyan
    & $Pio run
}

if ($LASTEXITCODE -ne 0) {
    Write-Host "Firmware build/upload failed. See docs\TROUBLESHOOTING.md." -ForegroundColor Red
    exit $LASTEXITCODE
}

if ($Port -and $Monitor) {
    Write-Host "Opening serial monitor at 115200 baud. Press Ctrl+C to exit." -ForegroundColor Cyan
    & $Pio device monitor --port $Port --baud 115200
}
