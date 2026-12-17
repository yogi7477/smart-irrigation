# ESP32 Smart Irrigation System

A hardware-integrated smart irrigation prototype for a college project: ESP32 firmware, a local Python/FastAPI backend, a React dashboard, SQLite storage, USB Serial and BLE connectivity, and a clearly separated simulation mode.

The ESP32 owns pump-critical safety. The desktop app configures, monitors, records, and reports; it does not replace the device's local interlocks.

- Hardware configuration: **Plan A** — ESP32 DevKit V1 (30-pin classic ESP32), soil on GPIO34, DHT22 on GPIO27, float switch on GPIO26, rain digital output on GPIO25, relay on GPIO33, optional flow sensor not installed.
- Wiring and electrical checks: [`docs/WIRING.md`](docs/WIRING.md)
- Confirmed hardware record and remaining checks: [`docs/HARDWARE_CHECKLIST.md`](docs/HARDWARE_CHECKLIST.md)
- System design, protocol, API, and database: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)
- Setup and fault fixes: [`docs/TROUBLESHOOTING.md`](docs/TROUBLESHOOTING.md)
- Free public website (Render + Neon): [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)

## Features

### ESP32 firmware (`firmware/`)
- Arduino framework built with PlatformIO for `esp32dev`.
- Reads capacitive soil moisture (raw ADC and calibrated %), DHT22 temperature/humidity, float switch, digital rain sensor, and optional flow sensor.
- Configurable GPIO assignments, sensor enable/disable, relay polarity, and validation identical in spirit to the backend (safe pins only, no conflicts).
- Local operating modes:
  - **Automatic:** starts at or below `soil_threshold_pct − hysteresis_pct`; stops at `soil_threshold_pct`. Requires valid calibrated soil, valid float switch with water available, and valid rain sensor reporting dry. Uses minimum off time to prevent rapid cycling.
  - **Manual:** lease-based starts with host heartbeat; stops on lease expiry, watchdog, low water, invalid float, runtime limit, emergency stop, mode/config change, or link loss.
  - **Scheduled:** up to 8 schedules with weekday selection, `HH:MM` start, and duration. Skipped on rain, low water, or unavailable sensors. Requires a time sync after every ESP32 reboot (no RTC).
- Local pump safety: pump OFF at boot, active-LOW relay default, configurable maximum continuous runtime (600 s default) with latched fault, emergency stop latched in NVS, low-water protection, rain interlock for automatic/scheduled modes, invalid-sensor blocking, command de-duplication, and watchdog.
- Newline-framed JSON protocol over USB Serial (115200 baud) and BLE GATT (Nordic UART-style UUIDs, 20-byte chunks, newline reassembly, 6 ms TX pacing, 8192-byte max line).
- Telemetry every 1 s, acknowledgements for every command, and events (`pump_started`, `pump_stopped`, `schedule_skipped`, `mode_changed`, `estop`, `estop_reset`, `faults_reset`, `config_changed`, `schedules_changed`).

### Python backend (`backend/`)
- FastAPI app serving REST, WebSocket `/ws`, CSV exports, and the built React frontend.
- One active device session at a time with a shared `DeviceConnection` interface for USB Serial (`pyserial`), BLE (`bleak`), and simulation.
- Auto-reconnect with 1, 2, 4, 8, 15 s backoff; heartbeat `ping` every 2 s; forced reconnect after three missed heartbeats.
- SQLite + SQLAlchemy persistence for readings, irrigation sessions, pump events, device configuration, sensor calibration, schedules, notifications, app settings, and error logs. Set `DATABASE_URL` to a PostgreSQL URL (for example Neon) to use Postgres instead; SQLite stays the default for local use.
- Source separation (`hardware` vs `simulation`) in storage, analytics, reports, exports, and notifications.
- Notifications for soil below threshold, irrigation start/stop, low water, rain, sensor disconnected, ESP32 disconnected, invalid reading, runtime limit, communication failure, emergency stop, schedule skipped, and config sync failed.
- All device configuration changes are validated and acknowledged by the device; if the link is offline or rejects a change, the backend saves a pending local change or restores the previous value.
- Local accounts and sessions: SQLite `users` and `user_sessions`, PBKDF2-HMAC-SHA256 password hashes, and random bearer tokens stored as SHA-256 hashes with a configurable session lifetime. The first start creates one admin account from `ADMIN_USERNAME` / `ADMIN_PASSWORD`; farmers create their own accounts from the login page.
- Role-based access: admin-only device, configuration, schedule, analytics, export, and settings routes; role-filtered farm lands; farmer-only safe hand-watering route; token-protected WebSocket.
- Farm lands records (name, crop, area, location, soil type, water source, planting date, notes, owner and derived days since planting). Farmers see only their own lands; admins see all lands and can add or edit lands for a farmer.
- Safe farmer hand-watering: uses the normal manual pump lease with a short cap (1–10 minutes), friendly errors, stop restores the previous automatic/scheduled mode, and link loss resets the farmer manual flag.

### React frontend (`frontend/`)
- React 18, Vite, Tailwind CSS, Chart.js, Lucide icons, React Router.
- Login page: a farmer card on top with Sign in and Create account tabs, and a separate restricted admin access card underneath. Admin accounts cannot self-register.
- Admin pages (12): all 11 original pages (Dashboard, Live Monitoring, Irrigation Control, Sensor Configuration, Device Connectivity, Irrigation Scheduling, Analytics & Reports, Notification Center, Calibration Settings, General Settings, About Project) plus Farm Lands.
- Farmer pages (5, plain wording): My Farm, My Lands, Watering, Alerts, and Help.
- Light and dark themes, responsive sidebar layout, interactive live and historical charts, status badges, simulation banner, and toast notifications.
- Subtle ambient background: three low-opacity slow-drifting color orbs behind the app, disabled under `prefers-reduced-motion`.
- Plain motion: cards lift and grow slightly on hover (pointer devices only). The admin Dashboard and farmer My Farm pages show a simple CSS 3D field view with a sprinkler that spins and sprays while the pump is on. All motion stops under `prefers-reduced-motion`.
- Soil calibration wizard: record dry-soil and wet-soil raw ADC references, preview the conversion, apply or clear. No universal calibration values are hardcoded.

## Project structure

```text
smart-irrigation/
  README.md
  .env.example
  Dockerfile, .dockerignore, render.yaml   free Render + Neon deployment
  .devcontainer/         GitHub Codespaces setup (cloud runner inside GitHub)
  .github/workflows/     GitHub Actions CI (tests and build on GitHub runners)
  firmware/
    platformio.ini
    include/       config.h, types.h, protocol.h, safety.h, sensors.h, store.h, ble_comms.h, config_validate.h
    src/           main.cpp, protocol.cpp, safety.cpp, sensors.cpp, store.cpp, ble_comms.cpp, config_validate.cpp
  backend/
    requirements.txt
    requirements-dev.txt
    app/
      main.py, config.py, time_utils.py
      api/           routes.py, ws.py, deps.py, auth_routes.py, farm_routes.py
      communication/ base.py, serial_conn.py, ble_conn.py, simulated.py, manager.py, framer.py, errors.py
      sensors/       pinmap.py, calibration.py
      irrigation/    (rules are implemented in the simulation and firmware engines)
      services/      context.py, telemetry_service.py, command_service.py, config_service.py,
                     schedule_service.py, notification_service.py, analytics_service.py,
                     export_service.py, auth_service.py, farm_land_service.py, hub.py, state.py
      models/        db_models.py, schemas.py
      database/      base.py, session.py
  frontend/
    index.html, vite.config.js, tailwind.config.js, postcss.config.js
    src/
      main.jsx, App.jsx
      components/    AppShell, Sidebar, Topbar, ConnectionPill, SimulationBanner, ToastHost, Ui, ToneIcon,
                     navigation, AmbientBackground, LandFormModal, FarmLandCard
      pages/         Login, FarmLands, FarmerHome, FarmerWatering, FarmerAlerts, FarmerHelp,
                     and the 11 original pages (Dashboard.jsx … About.jsx)
      dashboard/     StatCard, SoilGauge, SafetyPanel
      charts/        ChartSetup, LineChart, BarChart
      hooks/         useApp.jsx, useLiveHistory.js
      services/      api.js, format.js
      styles/        index.css
  scripts/
    setup_windows.ps1       install dependencies and build frontend
    run_app.ps1             start backend + serve built app on 127.0.0.1:8000
    run_cloud.sh            start backend for a cloud container or Codespace
    flash_firmware.ps1      build firmware, optionally upload (-Port COM5)
    smoke_test_api.py       live simulation smoke check against a running backend
  tests/                   pytest suites (protocol, services, transports, simulation engine, REST API)
  apps-script/             Google Drive uploader web app and upload ZIP builder
  backups/                 backups made before larger changes (not part of the app)
  docs/
    ARCHITECTURE.md, WIRING.md, HARDWARE_CHECKLIST.md, TROUBLESHOOTING.md, DEPLOYMENT.md
  wokwi/                   3D wiring diagram for the Wokwi web simulator (diagram.json, sketch.ino, libraries.txt, README.md)
```

`backend/data/irrigation.db` is created on first backend start; the database folder is ignored for version control.

## Requirements

- Windows 10/11 (the included PowerShell scripts target Windows; Python, Node, and PlatformIO commands also work on Linux/macOS).
- Python 3.11 or 3.12.
- Node.js 20 LTS or newer (npm). This workspace already has a portable Node in `.tools/node`.
- PlatformIO Core (installed by the setup script into `.pio-venv`).
- Internet access for the first dependency install and the first PlatformIO ESP32 toolchain download.
- Optional: `uv` package installer (the setup script uses it when available and falls back to `python -m venv` + `pip`).
- For hardware use: ESP32 DevKit V1, data-capable USB cable, CP210x or CH340 driver, and for BLE a working Bluetooth adapter.

## Setup

Open the project folder in VS Code and use a terminal in the project root
(`D:\DTI\smart-irrigation` in this workspace).

### Option A — one setup script

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\setup_windows.ps1
```

What the command does:
- `powershell -NoProfile -ExecutionPolicy Bypass -File ...` runs the script without user profile loading or changing machine-wide execution policy.
- The script creates `.venv` if needed and installs `backend/requirements-dev.txt` into it (FastAPI, Uvicorn, WebSockets, PySerial, Bleak, SQLAlchemy, Pydantic, python-dotenv, pytest, pytest-asyncio, httpx).
- It creates `.pio-venv` if needed and installs PlatformIO 6.2.0 (skip with `-SkipFirmwareTool`).
- It runs `npm install --no-audit --no-fund` and `npm run build` in `frontend/`, producing `frontend/dist`.
- It copies `.env.example` to `.env` if `.env` does not exist.

The script is safe to run again; it reuses existing environments.

### Option B — manual commands

Run these from the project root, in order. Each command is explained below it.

```powershell
uv venv .venv
uv pip install --python .venv\Scripts\python.exe -r backend\requirements-dev.txt
```
- `uv venv .venv` creates the project-local Python virtual environment in `.venv`.
- `uv pip install ... -r backend\requirements-dev.txt` installs the backend runtime and test packages into that environment.

Without `uv`:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r backend\requirements-dev.txt
```
- `python -m venv .venv` creates the isolated Python environment.
- `pip install --upgrade pip` updates the installer, then `pip install -r backend\requirements-dev.txt` installs the project packages.

Frontend:

```powershell
cd frontend
npm install --no-audit --no-fund
npm run build
cd ..
```
- `npm install --no-audit --no-fund` installs React, Vite, Tailwind, Chart.js, Lucide, and build plugins from `package.json`.
- `npm run build` bundles the production UI into `frontend/dist`, which the backend serves.
- If Node is not on PATH, use the portable Node in this workspace: `..\.tools\node\npm.cmd install --no-audit --no-fund` and `..\.tools\node\npm.cmd run build`.

Firmware tool (optional until you build firmware):

```powershell
uv venv .pio-venv
uv pip install --python .pio-venv\Scripts\python.exe platformio==6.2.0
```
- Creates a separate environment for PlatformIO so firmware tooling does not change the backend environment.
- PlatformIO fetches the ESP32 Arduino framework and compiler on the first build.

Environment file:

```powershell
Copy-Item .env.example .env
```
- Creates your local `.env` from the template. Defaults bind the server to `127.0.0.1:8000` and use SQLite at `backend/data/irrigation.db`. No third-party API keys are needed.
- Set `ADMIN_USERNAME` and `ADMIN_PASSWORD` in `.env` before the first start to choose the admin account. If left unchanged, the default is `admin` / `admin12345`; change it before any real use. `SESSION_TTL_HOURS` controls how long a sign-in lasts (default 168 hours).

## Run the application

### Desktop-style mode (one local server)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\run_app.ps1
```

- Starts Uvicorn bound to `127.0.0.1:8000`, serving the built React app at `http://127.0.0.1:8000/` and the API under `/api`.
- Opens the browser after two seconds unless you pass `-NoBrowser`.
- Use `-Port 8001` if port 8000 is busy.
- Press `Ctrl+C` in the terminal to stop. The database and saved data persist in `backend/data/irrigation.db`.

Equivalent direct command:

```powershell
.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```
- `.venv\Scripts\python.exe` runs the project's Python environment.
- `-m uvicorn app.main:app` launches ASGI server Uvicorn with the FastAPI `app` object from `backend/app/main.py`.
- `--app-dir backend` puts `backend` on the import path.
- `--host 127.0.0.1 --port 8000` binds only to this computer.

API documentation is at `http://127.0.0.1:8000/api/docs`. Health check: `http://127.0.0.1:8000/api/health`.

### Frontend development mode (hot reload)

Start the backend with the direct command above, then in a second terminal:

```powershell
cd frontend
npm run dev
```
- Starts Vite on `http://127.0.0.1:5173`; `/api` and `/ws` are proxied to the backend on port 8000 (see `vite.config.js`). Open the Vite URL for live UI edits. Rebuild (`npm run build`) before using the single-server mode again.
- In this workspace, use `..\.tools\node\npm.cmd run dev` if `npm` is not on PATH.

## Using the application

### 1. Sign in, farmer accounts, and admin access

1. Open `http://127.0.0.1:8000/`; signed-out users go to the login page.
2. **Farmer access** card (top): choose **Create account** to make a username and password, or **Sign in**. New accounts always have the farmer role.
3. Farmers land on **My Farm** and use the plain-language menu: **My Farm**, **My Lands**, **Watering**, **Alerts**, **Help**.
4. **Admin access** card (underneath, marked Restricted): sign in with the admin account created on first backend start (`admin` / `admin12345` by default, or your `.env` values). Admin accounts cannot be created from the login page.
5. Admins get all original control pages plus **Farm Lands**. On **Farm Lands**, an admin sees every farmer's land, the owner name, and can add a land for a chosen farmer.
6. **My Lands / Farm Lands** stores land name, crop, area in acres, optional planting date, village or location, soil type, water source, and notes. Days since planting is calculated from the planting date.
7. **Watering** lets a farmer run the pump by hand for 1–10 minutes. It uses the same manual lease and safety rules as the admin manual control, and stopping returns the pump to its previous automatic or scheduled mode. It needs a connected device (or simulation).

### 2. Simulation mode (no hardware needed)

Simulation lets you exercise every screen and safety rule without an ESP32. Simulated data is clearly labeled with an amber **SIMULATION** banner (shown as **Practice mode** for farmers), stored with `source = simulation`, and never appears in hardware analytics or exports.

1. Open **Device Connectivity** and click **Start simulated ESP32**.
2. The app connects, sends time, sensor configuration, calibration, automatic rules, and schedules. Pump starts OFF.
3. Open **Calibration**:
   - Set simulated soil moisture around 50% in the simulator environment panel, wait for telemetry, and record the **dry** reference.
   - Set simulated soil moisture around 96%, wait for telemetry, and record the **wet** reference.
   - Check the preview and click **Apply calibration**. Soil % becomes valid.
4. Open **Irrigation Control**:
   - Try **Automatic** mode with soil below the start point (default stop threshold 35% − hysteresis 5% = starts at ≤30%).
   - Set rain or water low to see automatic starts blocked, and automatic runs stopped.
   - Switch to **Manual**, start a short lease, stop it, or extend it. Try **Emergency stop** and **Reset emergency stop**.
   - Try the **runtime fault** latch by setting a short max runtime, letting the pump run to the limit, then resetting faults.
5. On **Device Connectivity**, inject sensor faults or toggle rain/water to see notifications and safety responses.
6. Open **Scheduling**, create a schedule, and see it marked synced.
7. Open **Analytics & Reports** and choose **Simulation** as the source for charts, sessions, pump events, daily/weekly reports, and CSV export. **Hardware** stays empty until real hardware data exists.

### 3. Connect the real ESP32 over USB Serial

1. Complete the wiring checks in [`docs/WIRING.md`](docs/WIRING.md) and keep the pump supply disconnected for the first boot.
2. Build and upload firmware (see the next section). Close any serial monitor before connecting the app.
3. Plug the ESP32 in with a data-capable USB cable. Confirm a COM port appears in Windows Device Manager; install the CP210x or CH340 driver if needed.
4. In the app open **Device Connectivity** → Serial → **Scan ports**, pick the port (ESP32-likely ports are highlighted), and click **Connect**.
5. The backend reads telemetry, sends `set_time`, syncs configuration/calibration/schedules, and shows "Connected". Live values update about once per second on **Dashboard** and **Live Monitoring**.
6. Open **Calibration** and record dry and wet references from your real soil and probe, then apply.
7. Test a short manual run with the relay only (pump still disconnected) and confirm the relay clicks ON and OFF. Then connect the pump supply per `WIRING.md` and test in a safe water setup.
8. If the USB link is lost during a manual run, the ESP32 watchdog stops the pump. Automatic and scheduled runs continue locally under ESP32 safety; the backend logs the link loss and shows the last snapshot as disconnected, not live.

### 4. Connect over Bluetooth Low Energy

1. Disconnect the USB session in the app. Only one session can be active.
2. Keep the ESP32 powered and within range.
3. On **Device Connectivity** → Bluetooth, click **Scan**. Devices advertising `SmartIrrigation-ESP32` or the service UUID are listed.
4. Click **Connect**. Notifications and 20-byte chunked commands are handled by the backend.
5. To switch back to USB, connect the serial port and confirm closing the BLE session. Unexpected disconnects trigger automatic reconnects with backoff; explicit Disconnect stops reconnecting.
6. Keep the pump supply disconnected during initial BLE bring-up.

## Run in GitHub (Codespaces and Actions)

GitHub can store the project and run it on GitHub's own machines. You do not need to install Python or Node on your PC for this.

- **GitHub Actions** (`.github/workflows/ci.yml`): on every push, GitHub runners install the backend and frontend, run the backend tests, build the frontend, and check `wokwi/diagram.json`. Open the **Actions** tab of the repository to see the results.
- **GitHub Codespaces** (`.devcontainer/`): a cloud computer in your browser. It sets up the project, builds the frontend, starts the app on port 8000, and forwards the app link.

Steps:

1. Create an empty repository named `smart-irrigation` at <https://github.com/new>. Private is fine. Do not add a README or `.gitignore`.
2. Push this project from the project folder. Replace `YOUR_USERNAME` with your GitHub user name:

```bash
cd /d/DTI/smart-irrigation
git remote add origin https://github.com/YOUR_USERNAME/smart-irrigation.git
git push -u origin main
```

Git opens a sign-in window the first time. After the push, GitHub runs the checks in the **Actions** tab.

3. On the repository page, click **Code** → **Codespaces** → **Create codespace on main**. The first setup takes a few minutes. When the Codespace opens, the app starts by itself. Open the **Ports** tab and click the link for port 8000.
4. To let other people open the link without a GitHub sign-in, right-click port 8000 in **Ports** → **Port Visibility** → **Public**, then copy the forwarded address. Show that address or a screenshot in your report.

Notes:

- Codespaces uses the free monthly quota of your GitHub account. A Codespace stops after 30 minutes without use; open it again to restart the app.
- Data is stored in a SQLite file inside the Codespace. It stays while the Codespace exists and is lost when the Codespace is deleted.
- GitHub Pages cannot run the Python backend. Use Codespaces, or Render + Neon below for a free link that stays online.
- USB Serial and Bluetooth still need the local app.

## Free public website (Render + Neon)

The app can run as a free public HTTPS website on Render with a free Neon PostgreSQL database. This keeps all pages, accounts, farm lands, alerts, reports, CSV exports, and the simulation. Accounts and farm lands are stored in Neon, so they stay when the free Render service sleeps.

The local app does not change. Without `DATABASE_URL`, it still uses `backend/data/irrigation.db`. Local progress and data are not deleted.

The cloud service cannot use USB Serial or Bluetooth to a real ESP32. Use the local app for hardware.

Full signup and deploy steps are in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md). Short version:

1. Push the project to a new GitHub repository.
2. Create a free Neon project and copy the pooled connection string.
3. On Render, choose **New +** → **Blueprint**, select the repository, paste the Neon string as `DATABASE_URL`, and set a strong `ADMIN_PASSWORD`.
4. Wait for **Live**, then open the Render URL and check signup, farm lands, and the simulation.

## Firmware build and upload

Build only:

```powershell
.\.pio-venv\Scripts\platformio.exe run -d firmware
```
- Runs PlatformIO in the `firmware` folder. The build uses `env:esp32dev`, Arduino framework, and `espressif32@6.10.0`.
- `platformio.ini` pins `espressif32@6.10.0` because the newer 9.x platform downloads multi-gigabyte RISC-V toolchains unrelated to the classic ESP32.
- First run downloads the Xtensa toolchain, Arduino framework, DHT sensor library, Adafruit Unified Sensor, and ArduinoJson; later builds use the cache.

Build and upload to a specific COM port:

```powershell
.\.pio-venv\Scripts\platformio.exe run -d firmware -t upload --upload-port COM5
```
- `-t upload` builds and writes the firmware over the given serial port. Replace `COM5` with your ESP32 port. Close the app's USB session and other serial monitors before uploading.
- Or use the helper script, which also supports opening a serial monitor:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\flash_firmware.ps1 -Port COM5 -Monitor
```
- `-Port` triggers upload to that port; `-Monitor` opens a 115200 baud serial monitor after upload (press Ctrl+C to exit). Without `-Port`, the script only builds. If upload times out, hold BOOT while upload starts, then press EN/RST afterward; see `TROUBLESHOOTING.md`.

Firmware source files:
- `firmware/include/config.h`, `types.h`, `protocol.h`, `safety.h`, `sensors.h`, `store.h`, `ble_comms.h`, `config_validate.h`
- `firmware/src/main.cpp`, `protocol.cpp`, `safety.cpp`, `sensors.cpp`, `store.cpp`, `ble_comms.cpp`, `config_validate.cpp`

## Wokwi 3D diagram

The `wokwi/` folder has a Wokwi diagram with the ESP32 and the Plan A parts: soil potentiometer on GPIO34, DHT22 on GPIO27, float switch on GPIO26, rain switch on GPIO25, and a pump LED on GPIO33. See [`wokwi/README.md`](wokwi/README.md) to paste the files into the Wokwi web page and run the model. The rain switch starts on the left (no rain); slide it to the right for rain. Hold the float button, or hold the **F** key, to show that water is available.

## Tests

Automated backend tests (50 tests):

```powershell
.venv\Scripts\python.exe -m pytest -q
```
- Runs the pytest suite in `tests/` against temporary SQLite databases: protocol parsing and validation, calibration, pin/config validation, fake USB Serial transport, fake BLE client/discovery, simulator automatic hysteresis, manual lease/ack/deduplication, low water, rain, watchdog, emergency stop, auto hold, runtime latch, schedules and rain skip, database persistence, command timeout and duplicate handling, manager reconnect, single active connection, REST/WebSocket, analytics, notifications, and CSV.

Frontend type-free production check (build):

```powershell
cd frontend
npm run build
cd ..
```
- Vite compiles all modules and writes `frontend/dist`. A chunk-size warning may appear because Chart.js and the app bundle are in one file; it is a warning, not a failure.

Live API simulation smoke test (44 checks):

```powershell
# Terminal 1 — start the backend with a temporary database so project data is untouched:
$env:DATABASE_URL="sqlite:///C:/Temp/si_verify.db"
.venv\Scripts\python.exe -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000

# Terminal 2 — run the public-API smoke check:
.venv\Scripts\python.exe scripts\smoke_test_api.py
```
- The script checks health, rejects signed-out state access, signs in as admin (env `ADMIN_USERNAME` / `ADMIN_PASSWORD` or the defaults), then connects simulation, records calibration, sends manual start/stop, verifies low-water and rain blocking, automatic start/stop, emergency-stop latch/reset, schedule reject/create/update/delete sync, analytics/session/event separation, notifications, reports, and CSV exports. Remove `C:\Temp\si_verify.db` when finished and restart the backend without the temporary `DATABASE_URL` for normal use.

## Verification status in this workspace

Observed during development on this Windows machine:
- Backend pytest: **50 passed, 1 warning** (a Starlette/httpx deprecation warning). Includes accounts, role checks, farm land ownership/isolation, admin land management, farmer watering flow, and existing device/API tests.
- Frontend production build: **passed** (`npm run build`, 1624 modules transformed; latest output `dist/assets/index-Di1gCYSB.js` ~730.6 kB, CSS ~57.2 kB, chunk-size warning only).
- Live simulation smoke test against a running backend with a temporary database: **all 44 checks passed**.
- PostgreSQL path check against a temporary local PostgreSQL server: **passed**. The app normalized the URL to `postgresql+psycopg://`, created tables, seeded the admin, registered a farmer, added a farm land, ran the simulation, used analytics/notifications/CSV, and kept the farmer account and land after an app restart. A live Render + Neon deploy was **not** run here because it needs your own accounts.
- Browser preview after the changes (production build served by the backend with a temporary database): login page rendered; farmer account creation/sign-in worked; farmer home, My Lands (added and displayed a land with crop, area, location, soil, water source, planting date, and notes), and Watering (manual start and stop with simulation active, automatic mode restored) were checked; admin sign-in worked; admin Farm Lands showed the farmer owner; Settings and Analytics loaded while signed in; no new console errors were seen after the successful sign-ins (two earlier 401s were from a failed sign-in before the account existed). The ambient layer and slow drift animation were not judged from still screenshots.
- Backup taken before these changes: `backups/pre-farmer-admin-backup-20261217-115601.zip` (previous source files, without local secrets or build output).
- Animation backup: `backups/pre-animation-backup-20261217-174705.zip` keeps the source before the card hover and 3D field view changes.
- After the animation change: backend pytest **50 passed, 1 warning**; frontend build **passed**; Apps Script ZIP rebuilt with 145 files and includes `FarmScene.jsx`, the `wokwi/` files, `.devcontainer/`, and `.github/workflows/ci.yml`. The hover and field animations were **not** viewed in a browser during this check.
- Wokwi diagram: `wokwi-cli` 0.29.1 `lint` reported **0 errors, 0 warnings, 1 info** (the info only says `wokwi-esp32-devkit-v1` is an undocumented part type). The Wokwi demo sketch compiled with PlatformIO for `esp32dev`: **SUCCESS**, RAM 6.6%, Flash 21.1%. The live Wokwi web simulation was **not** run here because it needs a Wokwi sign-in.
- Cloud start script: `scripts/run_cloud.sh` started the backend on `0.0.0.0:8011` with a temporary SQLite database and `/api/health` returned `{"status":"ok"}`. The temporary server was stopped and the temporary database was removed.
- GitHub runner setup: `.devcontainer/` (Codespaces) and `.github/workflows/ci.yml` (Actions) were checked locally as valid JSON/YAML. A live Codespace and a live GitHub Actions run were **not** run here because they need the project pushed to the user's GitHub account.
- Google Apps Script upload: the upload ZIP in `apps-script/` was rebuilt with the new files and validated locally. A live upload/deploy to Google was not run because it needs the user's Google account login.
- Firmware build: **passed** with `.pio-venv\Scripts\platformio.exe run -d firmware` using `espressif32@6.10.0` (PlatformIO 6.2.0). Output: `SUCCESS`, RAM 26.6% (87,108 / 327,680 bytes), Flash 37.8% (1,189,777 / 3,145,728 bytes). The image is at `firmware/.pio/build/esp32dev/firmware.bin`. PlatformIO resolved `DHT sensor library@1.4.7`, `Adafruit Unified Sensor@1.2.0`, `ArduinoJson@7.4.3`, and `ESP32 BLE Arduino@2.0.0`. The first build took 980.8 s because it downloaded the toolchain and framework.
- Real hardware: **not tested.** No COM port was visible to Windows during this work, so firmware upload, USB Serial communication, BLE communication, sensor readings, calibration on real soil, relay switching, and pump operation with a physical ESP32 were not performed.

## Safety summary

- Default relay polarity is active LOW; pump OFF is forced at boot and on configuration changes.
- Maximum continuous pump runtime default 600 s with a latched fault; emergency stop latches in NVS; both must be cleared explicitly.
- Automatic irrigation requires a valid, calibrated soil reading, a valid float switch reporting water, and a valid rain sensor reporting dry. Failed or invalid readings never trigger irrigation.
- With the float switch disabled or invalid, all pump starts are blocked. A low-water reading stops the pump immediately.
- Disabling the rain sensor blocks automatic and scheduled starts; manual starts are still possible with a valid float switch.
- Manual runs use a lease plus a 2 s host heartbeat; the ESP32 stops a manual run after the watchdog (default 5 s) without contact or on BLE link loss.
- Schedules run only in Scheduled mode within `time_synced` time, once per local day per schedule, and skip when rain, low water, or unavailable sensors block them. The ESP32 has no RTC, so reconnect after each ESP32 reboot to resync time and schedules.
- The backend never substitutes simulated readings in a hardware session. Simulation is explicit, labeled, and stored separately.

## Known limitations

- The optional flow sensor is not installed. Flow values stay disabled/invalid and water totals are unavailable until a sensor model and pulses-per-litre value are confirmed.
- The DHT22 pull-up resistor (4.7 kΩ–10 kΩ from DATA to 3.3 V) and the relay board's reset-state pull-up must be verified on the physical prototype.
- Schedules depend on time synchronization after each ESP32 reboot because there is no battery-backed RTC.
- During the first firmware build, PlatformIO resolved `ArduinoJson@7.4.3` (satisfying `^7.2.0`) and `DHT sensor library@1.4.7`.
- The local server binds to `127.0.0.1` only. The optional Render + Neon deployment gives a public HTTPS link; real USB/BLE hardware still needs the local app. Local data in `backend/data/irrigation.db` is not copied to Neon automatically.
- The default admin password `admin12345` is only a first-run convenience. Set your own `ADMIN_PASSWORD` in `.env` before first start, or change it before any real use.
- No third-party API keys are used by the project.
