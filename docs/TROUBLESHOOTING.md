# Troubleshooting Guide

This guide lists symptoms and fixes for the local backend, frontend, USB Serial, BLE, firmware build/upload,
calibration, and pump safety behavior. If a step asks you to edit a file, edit it in VS Code and restart the
affected process.

## 1. Backend and app startup

### "The backend is not reachable" in the browser
- Start the backend from the project root:
  ```powershell
  .venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
  ```
  or run `scripts\run_app.ps1`.
- Check `http://127.0.0.1:8000/api/health` in a browser; it should show `{"status":"ok",...}`.
- Port 8000 may already be in use by another process. Stop that process or start with `-Port 8001` and open `http://127.0.0.1:8001`.
- If the frontend has not been built, `http://127.0.0.1:8000/` shows a JSON hint instead of the app. Build it:
  ```powershell
  cd frontend
  ..\.tools\node\npm.cmd run build
  ```
  or run `scripts\setup_windows.ps1`.

### Setup script fails
- `scripts\setup_windows.ps1` uses project-local `.tools\node` when present, otherwise `npm` from PATH. Node 20+ is required.
- `uv` is optional. If `uv` is missing, the script falls back to `python -m venv` and `pip`.
- If Python is not found, install Python 3.11 or 3.12 and tick "Add Python to PATH", or let the setup script use an existing interpreter.
- A single package download failure is usually transient; rerun the script. It is safe to rerun.

### Old UI still shows after a rebuild
- The backend serves `frontend/dist`. Rebuild (`npm run build`) and hard-refresh the browser (`Ctrl+F5`).
- For live development, run the Vite dev server instead (`npm run dev` in `frontend`, proxy to backend on port 8000) and open `http://127.0.0.1:5173`.

### Database reset
- Stop the backend.
- Delete `backend/data/irrigation.db` (and any `-wal`/`-shm` files beside it) to start fresh.
- All hardware and simulation history, settings, calibration, and schedules in that file are deleted. Back it up first if needed.

## 2. USB Serial connection

### No serial ports detected
- Use a **data-capable** USB cable, not a charge-only cable.
- Check Windows Device Manager → Ports (COM & LPT) after plugging in the ESP32.
- Install the USB-UART bridge driver for your board: **CP210x** (Silicon Labs) or **CH340/CH343** (WCH).
  Some DevKit V1 boards use CP2102, others CH340; check the chip near the USB connector.
- Close the Arduino IDE Serial Monitor, PuTTY, or any other program that holds the COM port.
- Press "Scan ports" on **Device Connectivity**. Ports whose USB VID matches common ESP32 bridges are highlighted "ESP32 likely".

### "Access is denied" or the port opens then closes
- Another program owns the port. Close it and reconnect.
- If upload fails in the Arduino IDE/PlatformIO because the port is busy, disconnect the app's USB session first (Device Connectivity → Disconnect).

### Connected but no telemetry / "Waiting for first telemetry"
- Confirm the firmware is flashed and running. Open a serial monitor at **115200 baud**; after reset the firmware prints a banner such as `Smart Irrigation firmware 1.0.0` and pin values.
- If the monitor shows garbage, check the baud rate is 115200. If it shows nothing, press the board's EN/RST button once.
- Confirm the correct COM port is selected. On boards with two USB ports, try the other one.
- If telemetry was working and stopped, the app automatically tries to reconnect (1, 2, 4, 8, 15 s backoff). Press the board's reset button if needed.
- After three failed heartbeat pings (about 6 s), the backend forces a reconnect. Check the error log on **Analytics & Reports** and notifications for the reason.

### Serial disconnect stops my manual pump run
- Expected. In Manual mode the pump runs on a lease plus a 2 s heartbeat. If the link is lost, no pings arrive and the ESP32 stops the pump after the manual watchdog (default 5 s). Automatic and scheduled modes continue locally on the ESP32.

## 3. Bluetooth Low Energy

### Scan finds no devices
- Confirm this computer has a working Bluetooth adapter and Bluetooth is turned on in Windows Settings.
- Keep the ESP32 powered and within a few metres. Only one central connection at a time is practical; disconnect other apps (phone BLE scanners) that may connect to it.
- The ESP32 must be running this firmware and not already connected over USB Serial from this app. Stop the USB session, then scan again.
- The scan lists devices advertising the name prefix `SmartIrrigation` or the service UUID `6e400001-b5a3-f393-e0a9-e50e24dcca9e`; it can take several seconds.
- Restart the ESP32 (press EN/RST) and scan again.

### BLE connects then disconnects or commands time out
- BLE notifications are chunked into 20-byte pieces and reassembled by newline framing. Large telemetry frames take a moment; the firmware paces BLE transmission every 6 ms.
- Stay within range and avoid USB Serial connections from other programs at the same time.
- The app auto-reconnects to the same BLE address with backoff. If the device disappeared, stop the session and scan again (BLE addresses can change on some devices after reset).
- If commands time out repeatedly, try USB Serial to separate BLE adapter issues from firmware issues.

### USB and BLE sessions conflict
- Only one session can be active. Connecting over BLE closes the USB session first, and vice versa. Confirm the switch in the dialog. The previous link's manual pump run is stopped by the watchdog (or immediately for a BLE-controlled run).

## 4. Firmware build and upload (PlatformIO)

### First build downloads a lot / is slow
- `firmware/platformio.ini` pins `espressif32@6.10.0` because the newer 9.x platform pulls multi-gigabyte RISC-V toolchains unrelated to the classic ESP32. The pinned platform downloads an Xtensa toolchain and Arduino framework, which is still a large one-time download.
- If the download is interrupted, run the build again; PlatformIO resumes/reuses cached packages.
- Use `scripts\flash_firmware.ps1` to build (and optionally upload with `-Port COM5`).

### "Failed to connect to ESP32: Timed out waiting for packet header"
- Hold the **BOOT** button on the ESP32 DevKit while the upload starts, release it when writing begins, then press **EN/RST** after upload completes.
- Lower the upload speed: add `upload_speed = 115200` under `[env:esp32dev]` in `firmware/platformio.ini`.
- Check the COM port is not in use and the USB cable is data-capable.

### Missing libraries during build
- The firmware uses `Adafruit DHT sensor library`, `Adafruit Unified Sensor`, and `ArduinoJson` (declared in `platformio.ini`). Ensure the build has network access on first run so PlatformIO can fetch them.
- Do not upgrade ArduinoJson to a version older than 7.x; the firmware uses the 7.x `JsonDocument` API.

### Uploading while the app is connected
- Close the app's USB connection (Device Connectivity → Disconnect) before uploading. Close any serial monitor. Leave the pump supply disconnected during flashing and reset so an unintended boot-time output cannot run the pump.

## 5. Sensor readings and calibration

### Soil shows "Needs dry and wet calibration" / `uncalibrated`
- This is expected before calibration. Open **Calibration**, record a dry-soil reference and a wet-soil reference using fresh live telemetry, and click **Apply calibration**. Automatic irrigation stays blocked until calibration is valid.

### Calibration "Record" button is disabled
- The device must be connected (hardware or simulation), telemetry must be fresh (not stale), the soil sensor must be enabled, and the raw ADC value must be between 1 and 4094.
- Raw 0 or 4095 indicates a disconnected signal, short, or unpowered sensor; fix wiring before recording.

### "Dry and wet references must differ by at least 100 ADC counts"
- The two soil conditions were too similar. Re-record one or both points with clearly different moisture (dry soil versus thoroughly wetted soil) and make sure the probe is inserted to a consistent depth.
- The numeric conversion maps `dry_raw` to 0% and `wet_raw` to 100% with the formula `(dry_raw - raw) / (dry_raw - wet_raw) × 100`, clamped to 0–100%. It works whether raw rises or falls with moisture, as long as dry and wet are recorded correctly.

### Soil percentage jumps or behaves backwards
- Check that the dry reference has a higher raw ADC than the wet reference for typical capacitive sensors. If your sensor behaves the opposite way, the formula still works as long as you recorded the references in the correct physical state. Re-calibrate in the correct dry/wet states.
- Probe placement matters: same soil mix, same depth, no air gaps around the blade.

### DHT22 shows `dht_read_failed`
- Check 3.3 V power and GND to the DHT22, DATA on GPIO27, and the 4.7 kΩ–10 kΩ pull-up from DATA to 3.3 V.
- Long wires can cause read failures; keep the DHT22 wiring short.
- Wait at least 2 seconds after power-up; the firmware polls every 2.5 s.

### Float switch state seems inverted
- Confirmed logic is closed-to-GND = LOW = water available. Watch Live Monitoring while moving the float between full and low positions. Mount the float so it closes at the full position. If it says "Available" when the tank is low, fix the mounting/wiring.
- Disabling the float blocks all pump starts by design.

### Rain sensor always says "Rain" or never detects rain
- Confirm VCC is 3.3 V (and output is ≤ 3.3 V), GND is common, and DO is on GPIO25.
- Many modules have a sensitivity potentiometer; adjust per the module instructions and test with a dry/wet pad. LOW means rain detected.
- The rain sensor is required for automatic and scheduled modes; if it is invalid or disabled, those modes will not start.

### Flow sensor "Not installed" or invalid
- The Plan A prototype has no flow sensor installed; disabled is the expected state. If you add one later: connect to an output-capable GPIO with 3.3 V-compatible pulses and common ground, set the exact pulses-per-litre value, then enable the sensor. With pulses/L = 0 an enabled flow sensor reports invalid (`unconfigured`), and water totals remain unavailable.

## 6. Pump, relay, and safety behavior

### Pump runs when it should not / relay clicks at boot
- Verify relay input pin is GPIO33 and the relay board is active LOW (most common). The firmware drives the relay OFF at boot and after configuration changes.
- If the relay energizes during reset, its input may be floating; fit a pull-up from relay input to its logic-high supply per the module's spec. Test with the pump supply disconnected.
- Do not connect the pump until the dry test in `WIRING.md` passes.

### Pump never turns on in automatic mode
Check the **Safety interlocks** panel on Irrigation Control:
- Soil must be enabled, valid, calibrated, and at or below `threshold − hysteresis` (defaults: 35 − 5 = 30%). Example: with default settings, irrigation starts at 30% or lower and stops at 35% or higher.
- Float switch must be enabled, valid, and reporting water available.
- Rain sensor must be enabled, valid, and dry.
- Emergency stop and runtime fault must be cleared (`estop_active` / `runtime_limit_latched` reject starts).
- If automatic mode was paused by `pump.stop` in auto, click **Resume automatic irrigation**.
- The minimum off time (default 30 s) must have elapsed since the last pump stop.

### Manual pump start button is disabled or rejected
- Switch the operating mode to **Manual** first (`not_in_manual`).
- Clear an active emergency stop (`estop_active`) or runtime latch (`runtime_limit_latched`).
- Confirm the float switch is enabled, valid, and reports water available (`invalid_water_sensor`, `low_water`).
- Manual starts do not require rain or soil calibration, but low water, invalid float switch, runtime limit, emergency stop, lease expiry, watchdog, and link loss all stop the pump.

### Runtime limit reached / "Latched"
- The pump ran for the configured maximum runtime (default 600 s). The pump is off and latched. Inspect why it did not stop earlier, then click **Reset runtime fault** on Irrigation Control. Automatic mode remains held until you resume it.

### The pump stops a few seconds after starting a manual run
- The app sends a heartbeat `ping` every 2 s. If the backend stops, the link drops, or the laptop sleeps, the ESP32 stops the pump after the manual watchdog (default 5 s). Keep the app running during manual runs.

## 7. Schedules

### Schedule did not run
- The device clock must be synchronized. The ESP32 has no battery-backed RTC, so after every ESP32 reboot or power loss, connect the app once so it sends `set_time` and the schedule list. Check the schedule cards: "Synced to device" and device "Time synchronized" (Dashboard / Scheduling).
- The operating mode must be **Scheduled** for schedules to be evaluated. Automatic mode runs the soil-threshold engine, not the timed schedules.
- The schedule must be enabled and today's weekday (ISO 1=Mon..7=Sun) must be selected.
- If rain is detected, water is low, or the float/rain sensor is invalid/disabled at the due time, the schedule is skipped and a notification is recorded.
- Each schedule fires once per local day; changing schedules clears the triggered-day memory.

### "Schedule duration exceeds the maximum pump runtime"
- Schedule duration cannot exceed the current maximum runtime. Increase the maximum runtime on Irrigation Control or shorten the duration.

## 8. Analytics, notifications, and exports

- Charts can be empty when no valid samples exist for the selected source and time range. Soil charts require calibration; temperature/humidity require valid DHT22 readings. Use **Refresh data** or wait for the 20 s auto-refresh.
- Hardware and simulation data are deliberately separate. If you ran only simulation, the Hardware source shows empty charts and zero totals. Switch the source on **Analytics & Reports**.
- CSV export links download files named `irrigation-readings-<source>-...csv`, `irrigation-sessions-<source>-...csv`, `irrigation-pump-events-<source>-...csv`, `irrigation-daily-report-<source>-...csv`, and notifications. Exports contain only the selected source for readings/reports; notifications include their source tag.
- Notifications are generated on state transitions with a short duplicate cooldown; repeated fault messages are expected only after the cooldown.

## 9. Simulation mode

- Simulation is only active when started on **Device Connectivity**; a persistent amber SIMULATION banner appears and readings are stored as `source = simulation`.
- If the simulator behaves oddly, stop and restart simulation. The restart begins with pump OFF and fresh simulation state; the database keeps prior simulation history until you delete it.
- Environment sliders must be applied with **Apply environment values**; rain, water, and fault toggles apply immediately.
- Injecting the soil fault makes the soil reading out of range; injecting DHT/float/rain faults makes those readings invalid. Automatic and scheduled irrigation are blocked when required sensors are invalid.
- For a clean end-to-end API check against a temporary database:
  ```powershell
  $env:DATABASE_URL="sqlite:///C:/Temp/si_verify.db"
  .venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
  # in a second terminal, from the project root:
  .venv\Scripts\python.exe scripts\smoke_test_api.py
  ```
  Remove the temporary database file when done.

## 10. Diagnostics

- **Analytics & Reports → Error log** shows protocol rejections, heartbeat failures, sync failures, and link errors.
- **Analytics & Reports → Recent pump activity** shows pump ON/OFF transitions and stop reasons.
- **Notification Center** shows low water, rain, invalid readings, emergency stop, communication failures, schedule skips, and sync failures, each with a source tag.
- Backend log: the terminal running uvicorn. API docs: `/api/docs`.
- Automated tests: `.venv\Scripts\python.exe -m pytest -q`.
- Live simulation smoke test: `.venv\Scripts\python.exe scripts\smoke_test_api.py` (with the backend running).
