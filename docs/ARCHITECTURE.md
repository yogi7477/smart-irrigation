# Smart Irrigation System — Architecture

This document describes the implemented system. Hardware pins and electrical notes are in
`WIRING.md`; the confirmed hardware record is in `HARDWARE_CHECKLIST.md`.

## 1. Purpose and scope

- **ESP32 firmware** owns all pump-critical safety and runs automatic rules, schedules, and manual leases locally.
- **Local backend** (Python 3.12, FastAPI) owns the device session, storage, validation, analytics, notifications, exports, and the API/WebSocket for the UI.
- **Frontend** (React, Vite, Tailwind CSS, Chart.js, Lucide) is the operator interface served locally by the backend or by the Vite dev server.
- **USB Serial** and **Bluetooth Low Energy** are two transports for one JSON device protocol.
- **Simulation mode** is a separate, explicitly labeled transport that implements the same protocol and safety rules in Python.

Real hardware readings and simulated readings are never mixed. Every stored reading, session, pump event, and history row carries `source = hardware | simulation`; analytics and exports always filter to one source.

## 2. System context

```text
+--------------------------- ESP32 firmware ---------------------------+
| sensors -> validation -> local safety -> pump relay                 |
| AUTO / MANUAL / SCHEDULED engine, emergency stop, latches in NVS    |
| telemetry, command acks, events as newline-framed JSON              |
+-------------------------------+-------------------------------------+
                                |
              +-----------------+-----------------+
              |                                   |
        USB Serial 115200 baud              BLE GATT (NUS-style)
              |                                   |
              +-----------------+-----------------+
                                |
+----------------------- Desktop backend -----------------------------+
| DeviceConnection interface                                         |
|   SerialConnection | BleConnection | SimulatedDevice                |
| ConnectionManager: single active session, reconnect, command IDs    |
| TelemetryService, ConfigService, ScheduleService, CommandService    |
| NotificationService, AnalyticsService, ExportService                |
| FastAPI REST API + WebSocket /ws                                    |
| SQLite through SQLAlchemy (backend/data/irrigation.db by default)    |
+-------------------------------+-------------------------------------+
                                |
                    HTTP + WebSocket on 127.0.0.1
                                |
+----------------------- React frontend ------------------------------+
| Login + 12 admin pages + 5 farmer pages (plain-language views)       |
+---------------------------------------------------------------------+
```

## 3. Responsibility split

### ESP32 firmware (critical control)

Firmware owns: reading and validating sensors; relay output and polarity; pump OFF at boot; automatic decisions with hysteresis and minimum off time; low-water and rain interlocks; maximum continuous runtime with latch; emergency stop latch; schedule execution; manual pump lease plus host watchdog; command validation and de-duplication; NVS persistence of configuration, schedules, calibration, and latches.

If the desktop app disconnects:

- In **AUTO** and **SCHEDULED** modes, local control continues under local safety supervision.
- In **MANUAL** mode, the pump stops when the lease expires or the host-heartbeat watchdog expires (default 5 s). BLE disconnection also stops a BLE-controlled manual run immediately when detected.

### Desktop backend

The backend does not make real-time pump safety decisions for hardware. It opens one session at a time, sends validated commands and waits for acknowledgements, syncs desired configuration and schedules on connect, stores telemetry/sessions/events/notifications, computes reports, and broadcasts state to UI clients over `/ws`.

### Frontend

The frontend shows live state and safety, sends commands through the API, waits for device acknowledgements before reporting success, labels simulation clearly, and disables controls that are unavailable when offline or latched.

## 4. Device protocol (version 1)

All transports carry the same UTF-8 JSON messages.

### Framing and limits

- **USB Serial:** 115200 baud, 8-N-1. One JSON object per line, terminated by `\n`. The firmware also tolerates `\r\n`.
- **BLE GATT:** Nordic UART-style service. The RX characteristic is written by the desktop; the TX characteristic sends notifications. Messages are chunked to 20-byte writes in both directions and reassembled by newline framing. The firmware drains its BLE TX ring at 6 ms pacing.
- Maximum JSON line size is 8192 bytes. Oversized lines without a newline are discarded until the next newline; malformed JSON lines are ignored/logged.
- Command de-duplication cache: 32 recent command IDs on the device; a duplicate ID returns the original acknowledgement without executing again.

### BLE identifiers

| Item | Value |
| --- | --- |
| Device name | `SmartIrrigation-ESP32` |
| Service UUID | `6e400001-b5a3-f393-e0a9-e50e24dcca9e` |
| RX (write) UUID | `6e400002-b5a3-f393-e0a9-e50e24dcca9e` |
| TX (notify) UUID | `6e400003-b5a3-f393-e0a9-e50e24dcca9e` |

### Telemetry (device → desktop)

Sent every 1000 ms and immediately after a successful non-ping command.

```json
{
  "type": "telemetry",
  "protocol": 1,
  "device_id": "esp32-irrigation",
  "seq": 42,
  "uptime_ms": 123456,
  "mode": "auto",
  "time_synced": true,
  "pump": {
    "on": false,
    "reason": "soil_ok",
    "source": null,
    "runtime_ms": 0,
    "lease_remaining_ms": null
  },
  "estop": false,
  "readings": {
    "soil": { "enabled": true, "ok": true, "raw": 1870, "pct": 54.2, "gpio": 34, "error": null },
    "temperature_c": { "enabled": true, "ok": true, "value": 24.6, "gpio": 27, "error": null },
    "humidity_pct": { "enabled": true, "ok": true, "value": 52.1, "gpio": 27, "error": null },
    "rain": { "enabled": true, "ok": true, "value": false, "gpio": 25, "error": null },
    "water_ok": { "enabled": true, "ok": true, "value": true, "gpio": 26, "error": null },
    "flow": { "enabled": false, "ok": false, "value_lpm": null, "total_l": null, "gpio": null, "error": "disabled" }
  },
  "safety": {
    "low_water": false,
    "rain_detected": false,
    "runtime_limit_reached": false,
    "invalid_sensor": false,
    "auto_paused": false,
    "runtime_latched": false,
    "max_runtime_s": 600
  },
  "config_version": 4
}
```

Invalid readings keep `ok: false` with null values and an `error` code such as `disabled`, `uncalibrated`, `out_of_range`, `dht_read_failed`, `sensor_fault`, `unconfigured`. Soil percentage is present only when the sensor is enabled, raw is not at the ADC rails (1–4094), and calibration is valid.

### Commands (desktop → device)

```json
{ "type": "command", "protocol": 1, "id": "c6e5f0d4-2d0a-4f6e-9a3e-6d0f2b7f1a11", "cmd": "pump.start", "args": { "lease_s": 60 } }
```

| Command | Arguments | Notes |
| --- | --- | --- |
| `ping` | none | Link heartbeat. Updates host-contact time; does not trigger telemetry. |
| `get_status` | none | Acknowledged, then the next scheduled telemetry carries the state. |
| `set_time` | `local_epoch_s`, optional `tz_offset_min` | Local epoch = UTC epoch + local offset, plus offset in minutes (−840..840). Required after every ESP32 reboot for schedules. |
| `set_mode` | `mode`: `auto`, `manual`, `scheduled` | Switching modes stops a running pump (`mode_changed`). |
| `pump.start` | `lease_s` (default 60, 1..max_runtime_s) | Manual mode only. Rejected when unsafe. If already pumping in manual mode, the lease is extended. |
| `pump.stop` | none | Always allowed. In auto mode it stops the pump and sets the operator hold (`operator_stop`). |
| `resume_auto` | none | Clears the automatic operator hold; auto mode only. |
| `emergency_stop` | none | Forces pump OFF and latches emergency stop in NVS. |
| `reset_emergency_stop` | none | Clears the emergency-stop latch. |
| `reset_faults` | none | Clears the latched runtime fault. |
| `set_auto_config` | `soil_threshold_pct`, `hysteresis_pct`, `max_runtime_s`, `min_off_s`, `manual_watchdog_s` | Validated on device before applying. |
| `set_sensor_config` | `sensors` object (`soil`, `dht22`, `float`, `rain`, `flow`) and `relay` object | Full sensor/relay configuration. Stops the pump safely (`config_changed`) and re-applies output pins OFF before applying. |
| `set_calibration` | `dry_raw`, `wet_raw` | Values 0–4095 and at least 100 counts apart. Rejected if invalid. |
| `clear_calibration` | none | Clears calibration; automatic irrigation becomes blocked until recalibrated. |
| `set_schedules` | `schedules` list (max 8) | Full schedule list. Each item needs `id`, `name`, `enabled`, `start_time` (`HH:MM`), `days` (ISO weekdays 1=Mon..7=Sun), `duration_s` (5..3600 and ≤ max runtime). |

### Acknowledgements (device → desktop)

```json
{ "type": "ack", "protocol": 1, "id": "c6e5f0d4-...", "cmd": "pump.start", "ok": true, "error": null, "message": "Pump started for 60 s" }
```

On rejection, `ok` is `false`, `error` is a stable code, and `message` is a short explanation. Error codes used by the firmware/simulator include: `invalid_args`, `invalid_config`, `invalid_calibration`, `duplicate_schedule_id`, `schedule_too_long`, `unknown_command`, `unsupported_protocol`, `not_in_manual`, `not_in_auto`, `estop_active`, `runtime_limit_latched`, `invalid_water_sensor`, `low_water`, `rain_detected`, and `invalid_sensor`.

### Events (device → desktop)

```json
{ "type": "event", "protocol": 1, "event": "pump_started", "at_ms": 123456, "detail": { "reason": "manual_start" } }
```

| Event | Detail | Meaning |
| --- | --- | --- |
| `pump_started` | `reason` = `manual_start`, `soil_dry`, or `schedule` | Pump output turned on. |
| `pump_stopped` | `reason` = stop reason | Pump output turned off. |
| `schedule_skipped` | `schedule_id`, `reason` = `rain_detected`, `low_water`, `sensor_unavailable` | A due schedule did not run. The backend creates a notification. |
| `mode_changed` | `reason` = new mode | Operating mode changed. |
| `estop`, `estop_reset` | none | Emergency stop latch set or cleared. |
| `faults_reset` | none | Runtime fault latch cleared. |
| `config_changed` | `reason` = `sensors`, `auto`, or `calibration` | Configuration applied. |
| `schedules_changed` | none | Schedule list applied. |

### Command rules

- The firmware caches acknowledgements by command ID; duplicates return the cached ack.
- The backend assigns UUID command IDs and serializes state-changing commands per session with a 4 s default acknowledgement timeout. It does not silently resend a command with a new ID after an unknown outcome.
- `pump.stop` and `emergency_stop` are always accepted by the safety layer.
- Every valid command refreshes host-contact time; the app sends `ping` every 2 s by default.

## 5. Firmware safety rules

1. At boot, the default relay pin (GPIO33, active LOW) is driven OFF before any other initialization; configured relay settings are then loaded from NVS and the configured relay pin is driven OFF before enabling the output.
2. Relay polarity is configurable and stored in NVS. Active LOW is the confirmed Plan A default.
3. Maximum continuous pump runtime is 600 s by default. Reaching it stops the pump with reason `runtime_limit` and latches the runtime fault; the pump stays off until `reset_faults`.
4. Emergency stop is always accepted, forces the pump OFF, and latches in NVS across reconnects and resets. It is cleared only by `reset_emergency_stop`.
5. **Automatic mode**
   - Starts when mode is AUTO, no latch/hold is set, the pump is off, soil is enabled/valid/calibrated, soil percentage is `<= threshold - hysteresis`, rain sensor is enabled/valid and dry, float switch is enabled/valid and reports water available, and the minimum off time has elapsed since the last pump stop.
   - Stops when soil percentage is `>= threshold` (`target_reached`), rain is detected or the rain sensor becomes invalid/disabled, float reports low water or becomes invalid/disabled, soil becomes invalid/disabled, emergency stop is set, runtime limit is reached, or the mode/configuration changes.
   - Failed, disabled, or uncalibrated readings never trigger irrigation.
6. **Manual mode**
   - `pump.start` requires MANUAL mode, no emergency stop/runtime latch, and a valid float switch reporting water available. Rain, soil, and calibration do not block manual starts, but all running safety checks still apply.
   - The pump stops on lease expiry (`lease_expired`), host watchdog expiry (`watchdog`), low water, float sensor invalid/disabled, runtime limit, emergency stop, mode change, configuration change, or BLE link loss (`link_lost`). With USB Serial, losing the link stops heartbeats and the watchdog stops the pump.
   - `pump.stop` stops the pump (`manual_stop`).
7. **Scheduled mode**
   - Schedules are evaluated only while mode is SCHEDULED and `time_synced` is true. Each enabled schedule triggers once per local day at its matching weekday (`1=Mon..7=Sun`) and `HH:MM`.
   - A due schedule is skipped (event `schedule_skipped`, no pump start) when the rain sensor is not valid/dry or the float switch is not valid/water available, or when the pump is already active.
   - A scheduled run stops after its duration (`schedule_complete`) or immediately on rain, low water, invalid/disabled float or rain sensor, emergency stop, runtime limit, mode change, or if the active schedule is removed/disabled (`schedule_cancelled`).
   - The duration is clamped to the device maximum runtime.
8. Low water immediately stops the pump. The pump cannot restart until the float switch reports water available again; automatic restart then follows the normal rules and minimum off time.
9. With the float switch disabled, all pump starts are rejected (`invalid_water_sensor` in manual mode; automatic starts are blocked).
10. Rain detection blocks automatic and scheduled starts and stops those runs; manual runs are not rain-blocked.

## 6. Backend design

### Transport abstraction

`backend/app/communication/base.py` defines `DeviceConnection` with `connect`, `disconnect`, `connected`, `send_line`, and transport metadata. Implementations:

- `SerialConnection` — PySerial, background reader thread, newline framing, error callback, unexpected-disconnect callback.
- `BleConnection` — Bleak client, scan/discovery helpers, notification handler, 20-byte chunked writes, newline reassembly, disconnect callback.
- `SimulatedDevice` — in-process virtual ESP32 implementing the same protocol and safety rules, including automatic hysteresis, schedules, manual lease/watchdog, latches, low water, rain, and sensor faults. It exists only when the user explicitly starts simulation.

`ConnectionManager` keeps one active transport, closes the previous session before switching, auto-reconnects Serial/BLE sessions with delays 1, 2, 4, 8, 15 s, and stops reconnecting on explicit disconnect. The simulated device runs a periodic tick loop.

### Services

- `TelemetryService` — validates telemetry (envelope, types, ranges), persists readings and sessions/pump events, generates transition notifications, maps stop reasons to labels, and handles ended sessions after link loss.
- `ConfigService` — automatic rules, relay, sensor configuration, calibration, app theme, version/confirmation timestamps.
- `ScheduleService` — schedule CRUD/validation, device payload, sync flag.
- `CommandService` — pending command IDs, acknowledgement matching, timeout, dedupe protection.
- `NotificationService` — persistence, dedupe cooldown, WebSocket broadcast, read state.
- `AnalyticsService` — readings, time series filtered by source and validity, sessions, pump events, daily/weekly summaries, source overview, error log.
- `ExportService` — source-filtered CSV exports.
- `ApplicationContext` — orchestrates connect/session-ready sync (time, sensor config, calibration, auto config, schedules), heartbeat (ping every 2 s; three consecutive failures force reconnect), commands, calibration draft, schedules, and state snapshots broadcast on `/ws`.

### REST API (prefix `/api`)

| Method and path | Purpose |
| --- | --- |
| `GET /health`, `GET /state` | Service health and full UI state snapshot |
| `GET /connections/ports`, `POST /connections/scan/serial` | List serial ports with ESP32-likelihood hints |
| `POST /connections/scan/ble` | Scan BLE advertisers (filters by device name prefix or service UUID) |
| `POST /connections/connect` | `{transport: "serial"|"ble", port?, address?}`; simulation has separate endpoints |
| `POST /connections/disconnect` | Close the active session and stop reconnecting |
| `POST /simulation/start`, `POST /simulation/stop` | Start/stop the explicitly labeled simulated ESP32 |
| `GET /simulation/environment`, `PUT /simulation/environment` | Read/update simulated soil, temperature, humidity, rain, water, fault injection |
| `POST /commands` | Send user command (`ping`, `get_status`, `set_mode`, `pump.start`, `pump.stop`, `resume_auto`, `emergency_stop`, `reset_emergency_stop`, `reset_faults`) and wait for ack |
| `GET /config`, `PUT /config/auto`, `PUT /config/relay`, `PUT /sensors/{id}` | Configuration read/update with device sync and rollback on rejection |
| `POST /calibration/soil/record`, `POST /calibration/soil/apply`, `DELETE /calibration/soil` | Soil calibration wizard endpoints |
| `GET/POST /schedules`, `PUT/DELETE /schedules/{id}` | Schedule CRUD, synced to device immediately |
| `GET /readings/latest`, `GET /readings` | Stored readings with `source`, `limit`, `from`, `to` |
| `GET /analytics/series?sensor=soil|temperature|humidity|rain|pump&source=...` | Down-sampled time series for one source |
| `GET /analytics/summary?period=daily|weekly&source=...` | Hourly (daily) or daily (weekly) local-time buckets |
| `GET /analytics/overview?source=...` | All-time session count, total pump seconds, water total, last session |
| `GET /irrigation/sessions`, `GET /pump/events` | Session logs and pump ON/OFF transitions for one source |
| `GET /notifications`, `POST /notifications/{id}/read`, `POST /notifications/read-all`, `DELETE /notifications` | Notification history |
| `GET /settings`, `PUT /settings/app` | App settings (theme) |
| `GET /errors` | Recent error log entries |
| `GET /export/readings.csv`, `/sessions.csv`, `/pump-events.csv`, `/report.csv`, `/notifications.csv` | CSV downloads |
| `WS /ws` | Broadcasts `{type: "state"}`, `{type: "notification"}`, `{type: "device_event"}` |

Interactive API documentation is served at `/api/docs` while the backend runs.

### WebSocket state

The state snapshot includes: `server_time`, `connection` (connected, connecting, transport, simulated, port, address, device_name, baudrate, last_error, reconnecting, reconnect_attempt, reconnect_in_s, connected_at, disconnected_at, session_id), `live_source` (`hardware`, `simulation`, or null), `device` (last telemetry), `telemetry_at`, `telemetry_source`, `telemetry_stale`, `link_lost`, `config`, `schedules`, `settings`, `sim_environment`, `calibration_draft`, `sync` (in_progress, pending, message, last_ok), `last_device_event`.

The UI never treats last telemetry as live unless connected and not stale.

## 7. Database schema (SQLite + SQLAlchemy)

Default file: `backend/data/irrigation.db`; override with `DATABASE_URL`.

| Table | Purpose |
| --- | --- |
| `sensor_readings` | Timestamped raw/validated sensor values, mode, pump state, `source`, transport |
| `irrigation_sessions` | Start/end, duration, trigger, mode, stop reason, water used, source, end confirmation |
| `pump_events` | Pump ON/OFF transitions with reason, origin, mode, source |
| `device_configs` | Automatic rules, relay config, version, confirmed timestamp |
| `sensor_calibrations` | Sensor label/type/enabled/GPIO/unit, soil dry/wet references, extra flow pulses/L |
| `schedules` | Name, enabled, start time, ISO weekdays, duration, device-synced flag |
| `notifications` | Severity, kind, title, message, read flag, source, dedupe key, data |
| `app_settings` | Key/value settings (theme) |
| `error_logs` | Component, code, message, timestamp |

Times are stored in UTC; reports bucket in the computer's local time zone. Configuration and schedule changes made while offline are saved locally and marked pending sync; on connect the whole desired state is sent again.

## 8. Frontend design

Routes: `/login` (farmer sign-in/create account card plus restricted admin card). Admin: `/` Dashboard, `/monitor` Live Monitoring, `/control` Irrigation Control, `/lands` Farm Lands, `/sensors` Sensor Configuration, `/connectivity` Device Connectivity, `/schedule` Scheduling, `/analytics` Analytics & Reports, `/notifications` Notification Center, `/calibration` Calibration, `/settings` General Settings, `/about` About Project. Farmer: `/farmer` My Farm, `/farmer/lands` My Lands, `/farmer/watering` Watering, `/farmer/alerts` Alerts, `/farmer/help` Help. Route guards redirect signed-out users to `/login` and block roles from each other's pages.

Authentication: local accounts in SQLite (`users`, `user_sessions`) with PBKDF2-HMAC-SHA256 password hashes and hashed bearer tokens. The backend creates one admin account on first start from `ADMIN_USERNAME` / `ADMIN_PASSWORD`; the public register route always creates farmers. REST requests use `Authorization: Bearer <token>` and the WebSocket uses `/ws?token=<token>`. Device, configuration, schedule, analytics, export, and settings routes are admin-only; `/api/farm-lands` is role-filtered by owner; `/api/farmer/water` is farmer-only.

Key source folders: `src/components` (shell, sidebar, topbar, connection pill, simulation banner, ambient background, farm land modal/card, UI primitives, toasts, role-aware navigation), `src/pages` (Login, shared Farm Lands, 4 farmer pages, and the 11 original admin pages), `src/dashboard` (stat cards, soil gauge, safety panel checklist), `src/charts` (Chart.js registration and line/bar wrappers), `src/hooks` (`useApp` provider for auth/session restore, state/WebSocket/API actions/toasts/theme; `useLiveHistory` for in-session samples), `src/services` (authenticated fetch wrapper with token storage, formatters/constants), `src/styles/index.css` (Tailwind layers, theme CSS variables, ambient background and reduced-motion rules).

Theme: light/dark via `dark` class on `<html>`; preference persisted in backend `app_settings` and browser local storage. Charts re-theme automatically. The simulation banner stays visible whenever the active connection is simulated (labeled "Practice mode" for farmers). A fixed, low-opacity ambient background layer with three slow-drifting color orbs sits behind the app and turns off under `prefers-reduced-motion`.

## 9. Simulation mode

- Started only through explicit simulation controls.
- Persistent amber "SIMULATION" banner and simulation badges throughout the UI.
- Rows stored with `source = simulation`.
- Starting hardware stops simulation, and starting simulation closes the hardware session.
- Soil physics: dries about 0.2%/s idle, wets about 1.5%/s while pumped. Virtual raw ADC endpoints are 3500 (dry) and 1000 (wet); these are simulation-only values and are never written as hardware calibration defaults.
- Environment controls can change soil, temperature, humidity, rain, water availability, and inject sensor faults. Flow is simulated at 2.0 L/min while pumping when enabled.
- Controls can be edited while the simulation is active; edited configuration is saved in the shared config and synced to the simulated device.

## 10. Tests and verification

- `tests/` (pytest): protocol parsing/validation, calibration, pin/config validation, USB Serial fake transport, BLE fake client and discovery, simulator automatic hysteresis, manual lease/ack/dedupe, low water, rain, watchdog, emergency stop, auto hold, runtime latch, schedules + rain skip, DB persistence, command timeout/duplicate/bypass, manager reconnect, single active connection, REST/WebSocket/calibration/analytics/notifications/CSV.
- `scripts/smoke_test_api.py`: live end-to-end API check against a running backend in simulation mode (calibration, manual pump, interlocks, auto hysteresis, estop, schedules, analytics, CSV, separation).
- Frontend: `npm run build`.
- Firmware: `platformio run` with `esp32dev` and `espressif32@6.10.0`.
- Hardware-in-the-loop: requires the physical ESP32 on a COM port or BLE adapter; results are only reported when actually observed.

## 11. Known constraints

- The ESP32 has no battery-backed RTC. Schedules run locally but require a time sync after every ESP32 reboot; the backend sends `set_time` on each connect.
- The optional flow sensor is not installed in the confirmed prototype. Without it, flow readings are invalid/disabled and water totals are unavailable.
- Soil calibration must be recorded from the real probe in real soil. The simulator's virtual ADC endpoints are not hardware defaults.
- Hardware tests, firmware flashing, and real-device verification cannot be claimed until performed with the board connected.
- No third-party API keys (including the Google API key mentioned in the original request) are used by the project.
