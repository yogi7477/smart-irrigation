"""End-to-end API smoke test against a running backend using simulation mode.

Usage (backend must already be running on http://127.0.0.1:8000):
    .venv/Scripts/python.exe scripts/smoke_test_api.py

The test uses only the public HTTP API. It resets the active connection, runs the
simulated ESP32 through calibration, manual pump control, interlocks, automatic
irrigation, schedules, analytics, and CSV export. It writes simulation rows to
whatever database the running backend uses; run the backend with a temporary
DATABASE_URL for a clean check.
"""

from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request
from typing import Any

BASE = "http://127.0.0.1:8000"
AUTH_TOKEN: str | None = None


def header(headers: dict[str, str], name: str) -> str:
    lowered = name.lower()
    for key, value in headers.items():
        if key.lower() == lowered:
            return value
    return ""


def request(method: str, path: str, body: Any = None, expect: int | None = 200, auth: bool = True) -> tuple[int, Any, dict[str, str]]:
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    if auth and AUTH_TOKEN:
        req.add_header("Authorization", f"Bearer {AUTH_TOKEN}")
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            status = response.status
            headers = dict(response.headers.items())
            raw = response.read()
    except urllib.error.HTTPError as exc:
        status = exc.code
        headers = dict(exc.headers.items())
        raw = exc.read()
    content_type = header(headers, "Content-Type")
    if "application/json" in content_type:
        parsed = json.loads(raw.decode("utf-8"))
    else:
        parsed = raw.decode("utf-8")
    if expect is not None and status != expect:
        raise AssertionError(f"{method} {path} returned {status}, expected {expect}: {parsed}")
    return status, parsed, headers


def state() -> dict[str, Any]:
    return request("GET", "/api/state")[1]


def command(cmd: str, args: dict[str, Any] | None = None) -> tuple[bool, dict[str, Any]]:
    _, payload, _ = request("POST", "/api/commands", {"cmd": cmd, "args": args or {}})
    ack = payload.get("ack", {})
    return bool(ack.get("ok")), payload


def wait_until(predicate, timeout: float = 8.0, interval: float = 0.2, label: str = "condition"):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        last = predicate()
        if last:
            return last
        time.sleep(interval)
    raise AssertionError(f"Timed out waiting for {label}; last value={last!r}")


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)
    print(f"PASS  {message}")


def run() -> None:
    global AUTH_TOKEN
    AUTH_TOKEN = None
    health = request("GET", "/api/health")[1]
    check(health.get("status") == "ok", "Backend health endpoint is ok")

    # All device state and control endpoints need a signed-in account.
    denied_status, _, _ = request("GET", "/api/state", expect=None, auth=False)
    check(denied_status == 401, "State endpoint refuses signed-out requests")
    admin_user = os.getenv("ADMIN_USERNAME", "admin")
    admin_password = os.getenv("ADMIN_PASSWORD", "admin12345")
    auth_payload = request("POST", "/api/auth/login", {
        "username": admin_user,
        "password": admin_password,
        "portal": "admin",
    }, auth=False)[1]
    check(auth_payload.get("user", {}).get("role") == "admin" and bool(auth_payload.get("token")), "Admin sign-in succeeds")
    AUTH_TOKEN = auth_payload["token"]

    # Start from a clean simulation session.
    request("POST", "/api/connections/disconnect", {})
    request("POST", "/api/simulation/start", {})
    wait_until(lambda: (s := state()).get("device") and s.get("sync", {}).get("in_progress") is False, label="simulation telemetry and initial sync")
    s = state()
    check(s["connection"]["connected"] and s["connection"]["simulated"], "Simulation connects as the active simulated source")
    check(s["live_source"] == "simulation", "Live source is reported as simulation")
    check(s["sync"]["last_ok"] is True and not s["sync"]["pending"], "Initial settings sync completes with no pending items")
    check(s["device"]["pump"]["on"] is False, "Pump is OFF after startup")

    # Automatic mode cannot run before calibration.
    _, payload, _ = request("PUT", "/api/config/auto", {
        "soil_threshold_pct": 35.0,
        "hysteresis_pct": 6.0,
        "max_runtime_s": 600,
        "min_off_s": 0,
        "manual_watchdog_s": 5,
    })
    check(payload.get("synced") is True, "Automatic rules save and sync to the simulated device")

    # Calibration flow using real simulator readings.
    request("PUT", "/api/simulation/environment", {"soil_pct": 50.0})
    wait_until(lambda: state()["device"]["readings"]["soil"].get("raw") is not None, label="soil raw value")
    dry = request("POST", "/api/calibration/soil/record", {"sample": "dry"})[1]
    check(isinstance(dry.get("raw"), int) and 0 < dry["raw"] < 4095, "Dry-soil reference records a live raw ADC value")
    request("PUT", "/api/simulation/environment", {"soil_pct": 96.0})
    wait_until(lambda: abs((state()["device"]["readings"]["soil"].get("raw") or 0) - dry["raw"]) > 100, label="wet raw value far from dry")
    wet = request("POST", "/api/calibration/soil/record", {"sample": "wet"})[1]
    check(abs(wet["raw"] - dry["raw"]) >= 100 and wet["raw"] != dry["raw"], "Wet-soil reference differs from dry by the required span")
    applied = request("POST", "/api/calibration/soil/apply", {})[1]
    check(applied.get("synced") is True, "Soil calibration applies and syncs to the simulated device")
    wait_until(lambda: state()["device"]["readings"]["soil"].get("ok") is True, label="valid calibrated soil reading")
    check(state()["config"]["calibration"]["soil"]["calibrated"] is True, "Calibration is persisted in the configuration")

    # Manual pump control with acknowledgement and timed stop.
    ok, _ = command("set_mode", {"mode": "manual"})
    check(ok, "Device acknowledges switching to Manual mode")
    ok, payload = command("pump.start", {"lease_s": 6})
    check(ok and payload["state"]["device"]["pump"]["on"] is True, "Manual pump start is acknowledged and pump is ON")
    check(payload["state"]["device"]["pump"]["lease_remaining_ms"] is not None, "Manual run reports remaining lease time")
    time.sleep(1.2)
    ok, payload = command("pump.stop")
    check(ok and payload["state"]["device"]["pump"]["on"] is False, "Manual pump stop is acknowledged and pump is OFF")
    check(payload["state"]["device"]["pump"]["reason"] == "manual_stop", "Pump stop reason is manual_stop")

    # Low-water interlock blocks starts and stops automatic irrigation.
    request("PUT", "/api/simulation/environment", {"water_ok": False, "soil_pct": 8.0})
    status, error_payload, _ = request("POST", "/api/commands", {"cmd": "pump.start", "args": {"lease_s": 5}}, expect=400)
    check(status == 400 and "water" in str(error_payload).lower(), "Low water rejects pump.start with a clear error")
    ok, _ = command("set_mode", {"mode": "auto"})
    check(ok, "Device acknowledges switching to Automatic mode")
    request("PUT", "/api/simulation/environment", {"rain": True})
    time.sleep(1.5)
    s = state()
    check(s["device"]["pump"]["on"] is False and s["device"]["safety"]["low_water"] is True, "Low water keeps automatic pump OFF")
    request("PUT", "/api/simulation/environment", {"water_ok": True, "rain": True})
    time.sleep(1.5)
    s = state()
    check(s["device"]["pump"]["on"] is False and s["device"]["safety"]["rain_detected"] is True, "Rain detection keeps automatic pump OFF")
    request("PUT", "/api/simulation/environment", {"rain": False})
    s = wait_until(lambda: (st := state())["device"]["pump"]["on"] is True and st, timeout=6.0, label="automatic irrigation to start")
    check(s["device"]["pump"]["reason"] == "soil_dry", "Automatic irrigation starts with reason soil_dry")
    request("PUT", "/api/simulation/environment", {"water_ok": False})
    s = wait_until(lambda: (st := state())["device"]["pump"]["on"] is False and st, timeout=4.0, label="automatic pump to stop on low water")
    check(s["device"]["pump"]["reason"] == "low_water", "Low water stops a running automatic irrigation")
    request("PUT", "/api/simulation/environment", {"water_ok": True})

    # Pumping up to target with hysteresis stops automatically.
    request("PUT", "/api/simulation/environment", {"soil_pct": 72.0})
    request("PUT", "/api/config/auto", {
        "soil_threshold_pct": 35.0,
        "hysteresis_pct": 6.0,
        "max_runtime_s": 600,
        "min_off_s": 0,
        "manual_watchdog_s": 5,
    })
    s = wait_until(lambda: (st := state())["device"]["pump"]["on"] is False and st["device"]["pump"]["reason"] == "target_reached" and st, timeout=8.0, label="automatic stop at target")
    check(s["device"]["pump"]["on"] is False, "Automatic irrigation stops when the target is reached")

    # Emergency stop + reset.
    ok, payload = command("emergency_stop")
    check(ok and payload["state"]["device"]["estop"] is True, "Emergency stop is acknowledged and latched")
    status, _, _ = request("POST", "/api/commands", {"cmd": "pump.start", "args": {"lease_s": 5}}, expect=400)
    check(status == 400, "Emergency stop blocks manual pump start")
    ok, payload = command("reset_emergency_stop")
    check(ok and payload["state"]["device"]["estop"] is False, "Emergency stop reset is acknowledged")

    # Schedules: validation, create/sync, edit toggle, delete.
    bad_status, bad_payload, _ = request("POST", "/api/schedules", {
        "name": "Too long",
        "enabled": True,
        "start_time": "06:00",
        "days": [1, 3, 5],
        "duration_s": 999,
    }, expect=None)
    check(bad_status == 422 or bad_status == 400, "Schedule longer than max runtime is rejected")
    created = request("POST", "/api/schedules", {
        "name": "Smoke test morning",
        "enabled": True,
        "start_time": "06:30",
        "days": [1, 3, 5],
        "duration_s": 120,
    })[1]
    check(created.get("synced") is True and created["schedule"]["device_synced"] is True, "Schedule is created, synced to the simulated device, and marked synced")
    schedule_id = created["schedule"]["id"]
    updated = request("PUT", f"/api/schedules/{schedule_id}", {
        "name": "Smoke test morning",
        "enabled": False,
        "start_time": "06:45",
        "days": [2, 4],
        "duration_s": 180,
    })[1]
    check(updated.get("synced") is True and updated["schedule"]["enabled"] is False, "Schedule update (disabled) syncs to the device")
    deleted = request("DELETE", f"/api/schedules/{schedule_id}")[1]
    check(deleted.get("synced") is True, "Schedule delete syncs to the device")

    # Analytics, sessions, notifications, and CSV export for simulation source only.
    service = request("GET", "/api/analytics/series?source=simulation&sensor=soil&max_points=100")[1]
    check(service["source"] == "simulation" and len(service["points"]) > 0, "Simulation soil series contains recorded points")
    hardware_series = request("GET", "/api/analytics/series?source=hardware&sensor=soil&max_points=100")[1]
    check(hardware_series["source"] == "hardware" and len(hardware_series["points"]) == 0, "Hardware series remains separate and empty during simulation")
    sessions = request("GET", "/api/irrigation/sessions?source=simulation")[1]
    check(len(sessions["items"]) >= 2, "Irrigation sessions are stored for the simulation source")
    check(all(item["source"] == "simulation" for item in sessions["items"]), "Every returned session is tagged as simulation")
    manual = next((item for item in sessions["items"] if item["trigger"] == "manual"), None)
    check(manual is not None and manual["stop_reason"] == "manual_stop", "Manual session log records trigger and stop reason")
    check(all(item["source"] == "hardware" for item in request("GET", "/api/irrigation/sessions?source=hardware")[1]["items"]), "Hardware session list stays separate from simulation runs")
    notifications = request("GET", "/api/notifications?limit=200")[1]
    kinds = {item["kind"] for item in notifications["items"]}
    check("low_water" in kinds and "rain_detected" in kinds and "emergency_stop" in kinds, "Notifications are generated for low water, rain, and emergency stop")
    check("irrigation_started" in kinds and "irrigation_stopped" in kinds, "Notifications are generated for irrigation start and stop")
    _, csv_text, csv_headers = request("GET", "/api/export/sessions.csv?source=simulation")
    check("text/csv" in header(csv_headers, "Content-Type") and "simulation" in csv_text and "hardware" not in csv_text.lower(), "Sessions CSV export contains only simulation rows")
    summary = request("GET", "/api/analytics/summary?period=daily&source=simulation")[1]
    check(summary["totals"]["samples"] > 0 and summary["totals"]["irrigation_count"] >= 2, "Daily report summarises stored simulation data")
    overview = request("GET", "/api/analytics/overview?source=simulation")[1]
    check(overview["session_count"] >= 2 and overview["total_irrigation_s"] > 0, "Overview reports simulation session count and duration")
    check(overview["total_water_l"] is None, "Water totals stay unavailable without an enabled flow sensor")
    errors = request("GET", "/api/errors?limit=20")[1]["items"]
    check(all("hardware" not in json.dumps(item).lower() for item in errors), "No hardware link errors are generated by the simulation run")

    print("\nAll live simulation smoke checks passed.")


if __name__ == "__main__":
    try:
        run()
    except Exception as exc:  # noqa: BLE001 - CLI wrapper prints the failing check
        print(f"FAIL  {exc}", file=sys.stderr)
        sys.exit(1)
