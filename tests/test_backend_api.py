"""End-to-end API and WebSocket tests using simulation mode and a temporary SQLite database."""

from __future__ import annotations

import time
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.config import Settings
from app.main import create_app


def _make_app(tmp_path):
    settings = Settings(
        database_url=f"sqlite:///{(tmp_path / 'api.db').as_posix()}",
        command_timeout_s=2.0,
        heartbeat_interval_s=0.4,
        telemetry_stale_s=2.0,
        data_dir=tmp_path,
    )
    return create_app(settings)


def _admin_headers(client: TestClient, username: str = "admin", password: str = "admin12345", portal: str = "admin") -> dict[str, str]:
    response = client.post("/api/auth/login", json={"username": username, "password": password, "portal": portal})
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def _wait_state(client: TestClient, predicate, timeout: float = 5.0, headers: dict[str, str] | None = None) -> dict[str, Any]:
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        response = client.get("/api/state", headers=headers or {})
        assert response.status_code == 200
        last = response.json()
        if predicate(last):
            return last
        time.sleep(0.05)
    raise AssertionError(f"Timed out waiting for state. Last state: {last}")


def _connected_and_synced(state: dict[str, Any]) -> bool:
    return (
        state["connection"]["connected"] is True
        and state["live_source"] == "simulation"
        and state["sync"]["in_progress"] is False
        and state["device"] is not None
    )


def test_health_and_default_config_use_confirmed_plan_a(tmp_path):
    app = _make_app(tmp_path)
    with TestClient(app) as client:
        headers = _admin_headers(client)
        client.headers.update(headers)
        health = client.get("/api/health")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"

        config = client.get("/api/config").json()
        assert config["sensors"]["soil"]["gpio"] == 34
        assert config["sensors"]["dht22"]["gpio"] == 27
        assert config["sensors"]["float"]["gpio"] == 26
        assert config["sensors"]["rain"]["gpio"] == 25
        assert config["relay"] == {"gpio": 33, "active_low": True}
        assert config["sensors"]["flow"]["enabled"] is False
        assert config["calibration"]["soil"]["calibrated"] is False
        assert config["auto"]["max_runtime_s"] == 600

        state = client.get("/api/state").json()
        assert state["connection"]["connected"] is False
        assert state["device"] is None

        # Commands without a session are refused clearly.
        response = client.post("/api/commands", json={"cmd": "pump.start", "args": {"lease_s": 10}})
        assert response.status_code == 409
        assert response.json()["code"] == "not_connected"

        # Unknown commands are rejected before they reach a device.
        response = client.post("/api/commands", json={"cmd": "set_auto_config", "args": {}})
        assert response.status_code == 400
        assert response.json()["code"] == "unsupported_command"


def test_simulation_calibration_manual_control_sessions_analytics_notifications_and_csv(tmp_path):
    app = _make_app(tmp_path)
    with TestClient(app) as client:
        client.headers.update(_admin_headers(client))
        started = client.post("/api/simulation/start")
        assert started.status_code == 200
        assert started.json()["connection"]["simulated"] is True

        state = _wait_state(client, _connected_and_synced, timeout=8.0)
        assert state["connection"]["simulated"] is True
        assert state["sync"]["last_ok"] is True
        assert state["sim_environment"]["soil_pct"] == pytest.approx(55.0, abs=1.0)  # sim soil dries slowly
        assert state["device"]["pump"]["on"] is False
        assert state["device"]["readings"]["soil"]["error"] == "uncalibrated"

        # Simulation is clearly marked in the state and readings.
        assert state["live_source"] == "simulation"

        # Move the simulated environment to dry and wet conditions and record live sample values.
        # The simulated soil dries slowly, so read the actual raw value at the moment of recording.
        response = client.put("/api/simulation/environment", json={"soil_pct": 5.0, "temperature_c": 23.5, "humidity_pct": 48.0})
        assert response.status_code == 200
        dry_snapshot = client.get("/api/state").json()
        dry_raw = dry_snapshot["device"]["readings"]["soil"]["raw"]
        assert 3300 <= dry_raw <= 3400  # virtual dry endpoint is about 3375

        dry_record = client.post("/api/calibration/soil/record", json={"sample": "dry"})
        assert dry_record.status_code == 200
        assert dry_record.json()["raw"] == dry_raw
        # Applying before both samples exist must fail clearly.
        incomplete = client.post("/api/calibration/soil/apply")
        assert incomplete.status_code == 400
        assert incomplete.json()["code"] == "calibration_incomplete"

        response = client.put("/api/simulation/environment", json={"soil_pct": 95.0})
        assert response.status_code == 200
        wet_snapshot = client.get("/api/state").json()
        wet_raw = wet_snapshot["device"]["readings"]["soil"]["raw"]
        assert 1050 <= wet_raw <= 1200  # virtual wet endpoint is about 1125
        assert dry_raw - wet_raw >= 100

        response = client.post("/api/calibration/soil/record", json={"sample": "wet"})
        assert response.status_code == 200
        assert response.json()["raw"] == wet_raw

        applied = client.post("/api/calibration/soil/apply")
        assert applied.status_code == 200, applied.text
        assert applied.json()["synced"] is True
        assert applied.json()["config"]["calibration"]["soil"]["calibrated"] is True
        assert applied.json()["config"]["calibration"]["soil"]["dry_raw"] == dry_raw
        assert applied.json()["config"]["calibration"]["soil"]["wet_raw"] == wet_raw

        state = _wait_state(
            client,
            lambda s: s["device"] is not None and s["device"]["readings"]["soil"]["ok"] is True and (s["device"]["readings"]["soil"]["pct"] or 0) >= 80,
        )
        assert state["device"]["safety"]["invalid_sensor"] is False

        # Enable manual mode and start the pump.
        response = client.post("/api/commands", json={"cmd": "set_mode", "args": {"mode": "manual"}})
        assert response.status_code == 200
        command_result = response.json()
        assert command_result["ack"]["id"]
        assert command_result["ack"]["ok"] is True
        assert command_result["state"]["device"]["mode"] == "manual"

        response = client.post("/api/commands", json={"cmd": "pump.start", "args": {"lease_s": 30}})
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["ack"]["ok"] is True
        assert result["message"] == "Pump started for 30 s"
        assert result["state"]["device"]["pump"]["on"] is True
        assert result["state"]["device"]["pump"]["source"] == "manual"

        state = _wait_state(client, lambda s: s["device"] is not None and s["device"]["pump"]["on"] is True)
        assert state["device"]["pump"]["on"] is True

        # Pump activation history and an open irrigation session should now exist.
        events = client.get("/api/pump/events?source=simulation").json()["items"]
        assert any(event["on"] is True and event["origin"] == "manual" for event in events)
        sessions = client.get("/api/irrigation/sessions?source=simulation").json()["items"]
        assert sessions and sessions[0]["is_open"] is True
        assert sessions[0]["trigger"] == "manual"

        # Notifications were created for calibration, pump start, etc.
        notifications = client.get("/api/notifications").json()
        assert notifications["unread"] >= 1
        kinds = {item["kind"] for item in notifications["items"]}
        assert "irrigation_started" in kinds
        assert "invalid_reading" in kinds  # uncalibrated soil notice / rejected message history is not required

        # Stop the pump and verify session closure, notification, and CSV exports.
        response = client.post("/api/commands", json={"cmd": "pump.stop"})
        assert response.status_code == 200
        assert response.json()["state"]["device"]["pump"]["on"] is False
        state = _wait_state(client, lambda s: s["device"] is not None and s["device"]["pump"]["on"] is False)
        assert state["device"]["pump"]["reason"] == "manual_stop"
        time.sleep(0.2)
        sessions = client.get("/api/irrigation/sessions?source=simulation").json()["items"]
        closed = next(s for s in sessions if s["trigger"] == "manual")
        assert closed["is_open"] is False
        assert closed["end_confirmed"] is True
        assert closed["stop_reason"] == "manual_stop"
        assert closed["duration_s"] is not None
        assert closed["water_l"] is None  # no flow sensor installed in the confirmed hardware

        # Data source isolation: hardware analytics must not include simulation rows.
        assert client.get("/api/irrigation/sessions?source=hardware").json()["items"] == []
        assert client.get("/api/readings?source=hardware&limit=10").json()["items"] == []
        assert client.get("/api/readings?source=invalid").status_code == 400

        overview = client.get("/api/analytics/overview?source=simulation").json()
        assert overview["session_count"] >= 1
        assert overview["last_session"] is not None
        assert overview["total_water_l"] is None
        assert overview["total_irrigation_s"] >= 0

        summary = client.get("/api/analytics/summary?period=daily&source=simulation").json()
        assert summary["period"] == "daily"
        assert len(summary["buckets"]) == 24
        assert summary["totals"]["samples"] >= 1
        assert summary["totals"]["total_water_l"] is None
        weekly = client.get("/api/analytics/summary?period=weekly&source=simulation").json()
        assert len(weekly["buckets"]) == 7

        series = client.get("/api/analytics/series?sensor=soil&source=simulation&max_points=100").json()
        assert series["points"], "soil series should contain calibrated readings"
        assert all(0 <= point["v"] <= 100 for point in series["points"])
        pump_series = client.get("/api/analytics/series?sensor=pump&source=simulation").json()
        assert any(point["v"] == 1.0 for point in pump_series["points"])
        rain_series = client.get("/api/analytics/series?sensor=rain&source=simulation").json()
        assert rain_series["points"]  # valid rain state history (0 = dry)

        for path in (
            "/api/export/readings.csv?source=simulation",
            "/api/export/sessions.csv?source=simulation",
            "/api/export/pump-events.csv?source=simulation",
            "/api/export/report.csv?period=daily&source=simulation",
            "/api/export/notifications.csv",
        ):
            export = client.get(path)
            assert export.status_code == 200, path
            assert export.headers["content-type"].startswith("text/csv")
            text = export.text
            assert "\n" in text and "," in text
            if "readings.csv" in path:
                assert "soil_pct" in text and "simulation" in text
            if "sessions.csv" in path:
                assert "manual_stop" in text
            if "report.csv" in path:
                assert "bucket" in text and "total" in text

        # Notifications can be marked read and cleared.
        first_id = notifications["items"][0]["id"]
        read = client.post(f"/api/notifications/{first_id}/read")
        assert read.status_code == 200 and read.json()["item"]["read"] is True
        mark_all = client.post("/api/notifications/read-all")
        assert mark_all.status_code == 200
        assert client.get("/api/notifications").json()["unread"] == 0

        # Theme setting persists in SQLite.
        saved = client.put("/api/settings/app", json={"theme": "light"})
        assert saved.status_code == 200
        assert saved.json()["app"]["theme"] == "light"
        assert client.get("/api/settings").json()["app"]["theme"] == "light"

        # Disconnect simulation cleanly.
        stopped = client.post("/api/simulation/stop")
        assert stopped.status_code == 200
        assert stopped.json()["connection"]["connected"] is False
        state = client.get("/api/state").json()
        assert state["sim_environment"] is None
        assert state["device"] is None

        # Reopening with the same SQLite file keeps calibration, notifications, and theme.
    app2 = _make_app(tmp_path)
    with TestClient(app2) as client:
        client.headers.update(_admin_headers(client))
        config = client.get("/api/config").json()
        assert config["calibration"]["soil"]["calibrated"] is True
        assert config["calibration"]["soil"]["dry_raw"] == dry_raw
        assert client.get("/api/settings").json()["app"]["theme"] == "light"
        assert client.get("/api/notifications").json()["unread"] == 0


def test_emergency_stop_and_command_errors_in_simulation(tmp_path):
    app = _make_app(tmp_path)
    with TestClient(app) as client:
        client.headers.update(_admin_headers(client))
        assert client.post("/api/simulation/start").status_code == 200
        _wait_state(client, _connected_and_synced, timeout=8.0)

        # Manual start works; emergency stop turns the pump off and latches.
        client.post("/api/commands", json={"cmd": "set_mode", "args": {"mode": "manual"}})
        start = client.post("/api/commands", json={"cmd": "pump.start", "args": {"lease_s": 20}})
        assert start.status_code == 200, start.text
        estop = client.post("/api/commands", json={"cmd": "emergency_stop"})
        assert estop.status_code == 200
        state = estop.json()["state"]
        assert state["device"]["pump"]["on"] is False
        assert state["device"]["estop"] is True

        blocked = client.post("/api/commands", json={"cmd": "pump.start", "args": {"lease_s": 20}})
        assert blocked.status_code == 400
        assert blocked.json()["code"] == "estop_active"
        assert "Emergency stop" in blocked.json()["detail"]

        # Low water blocks manual start with a clear device error.
        client.post("/api/commands", json={"cmd": "reset_emergency_stop"})
        client.put("/api/simulation/environment", json={"water_ok": False})
        _wait_state(client, lambda s: s["device"] is not None and s["device"]["safety"]["low_water"] is True)
        low = client.post("/api/commands", json={"cmd": "pump.start", "args": {"lease_s": 20}})
        assert low.status_code == 400
        assert low.json()["code"] == "low_water"

        # An invalid lease is rejected by request validation.
        bad = client.post("/api/commands", json={"cmd": "pump.start", "args": {"lease_s": "ten"}})
        assert bad.status_code == 400
        assert bad.json()["code"] == "invalid_args"


def test_websocket_sends_initial_state(tmp_path):
    app = _make_app(tmp_path)
    with TestClient(app) as client:
        assert client.get("/api/state").status_code == 401
        token = _admin_headers(client)["Authorization"].split(" ", 1)[1]
        with client.websocket_connect("/ws") as websocket:
            with pytest.raises(WebSocketDisconnect):
                websocket.receive_json()
        with client.websocket_connect(f"/ws?token={token}") as websocket:
            message = websocket.receive_json()
            assert message["type"] == "state"
            assert message["data"]["connection"]["connected"] is False
            assert "config" in message["data"]


def test_farmer_admin_roles_farm_lands_and_simple_watering(tmp_path):
    app = _make_app(tmp_path)
    with TestClient(app) as client:
        # Signed-out callers cannot read state or change device settings.
        assert client.get("/api/state").status_code == 401
        assert client.get("/api/config").status_code == 401
        assert client.post("/api/commands", json={"cmd": "get_status", "args": {}}).status_code == 401

        # Admin credentials work only in the admin portal; admin cannot self-register.
        refused = client.post("/api/auth/login", json={"username": "admin", "password": "admin12345", "portal": "farmer"})
        assert refused.status_code == 403 and refused.json()["code"] == "farmer_required"
        admin_headers = _admin_headers(client)

        # Farmer creates an account, gets a session, and is always role farmer.
        registered = client.post("/api/auth/register", json={"username": "Asha", "password": "farmpass1"})
        assert registered.status_code == 200, registered.text
        farmer = registered.json()
        assert farmer["user"]["role"] == "farmer" and farmer["user"]["username"] == "asha"
        farmer_headers = {"Authorization": f"Bearer {farmer['token']}"}
        duplicate = client.post("/api/auth/register", json={"username": "asha", "password": "farmpass1"})
        assert duplicate.status_code == 409 and duplicate.json()["code"] == "username_taken"
        assert client.post("/api/auth/register", json={"username": "x", "password": "short"}).status_code == 422

        # Farmer login, me, wrong password, and admin-portal refusal.
        login = client.post("/api/auth/login", json={"username": "asha", "password": "farmpass1", "portal": "farmer"})
        assert login.status_code == 200 and login.json()["user"]["role"] == "farmer"
        assert client.post("/api/auth/login", json={"username": "asha", "password": "wrongpass", "portal": "farmer"}).status_code == 401
        denied = client.post("/api/auth/login", json={"username": "asha", "password": "farmpass1", "portal": "admin"})
        assert denied.status_code == 403 and denied.json()["code"] == "admin_required"
        me = client.get("/api/auth/me", headers=farmer_headers)
        assert me.status_code == 200 and me.json()["user"]["username"] == "asha"

        # Farmers can read live state and alerts, but cannot use admin controls, exports, or device settings.
        assert client.get("/api/state", headers=farmer_headers).status_code == 200
        assert client.get("/api/notifications", headers=farmer_headers).status_code == 200
        for method, path, kwargs in (
            ("get", "/api/config", {}),
            ("get", "/api/schedules", {}),
            ("post", "/api/commands", {"json": {"cmd": "get_status", "args": {}}}),
            ("post", "/api/simulation/start", {}),
            ("get", "/api/export/notifications.csv", {}),
            ("delete", "/api/notifications", {}),
        ):
            response = client.request(method, path, headers=farmer_headers, **kwargs)
            assert response.status_code == 403, (method, path, response.text)
            assert response.json()["code"] == "admin_required"

        # Farm land CRUD is limited to the farmer's own records.
        assert client.get("/api/farm-lands", headers=farmer_headers).json()["items"] == []
        planted = (date.today() - timedelta(days=12)).isoformat()
        land_payload = {
            "name": "North field",
            "crop": "Tomato",
            "area_acres": 2.5,
            "location": "Ward 4",
            "soil_type": "Loamy",
            "water_source": "Borewell",
            "planting_date": planted,
            "notes": "Drip lines on the east side",
        }
        created = client.post("/api/farm-lands", headers=farmer_headers, json=land_payload)
        assert created.status_code == 200, created.text
        land = created.json()["land"]
        assert land["owner_username"] == "asha"
        assert land["days_since_planting"] == 12
        assert land["crop"] == "Tomato" and land["area_acres"] == 2.5
        future = dict(land_payload, planting_date=(date.today() + timedelta(days=1)).isoformat())
        assert client.put(f"/api/farm-lands/{land['id']}", headers=farmer_headers, json=future).status_code == 422

        second = client.post("/api/auth/register", json={"username": "ravi", "password": "farmpass2"})
        assert second.status_code == 200
        second_headers = {"Authorization": f"Bearer {second.json()['token']}"}
        assert client.get("/api/farm-lands", headers=second_headers).json()["items"] == []
        assert client.put(f"/api/farm-lands/{land['id']}", headers=second_headers, json=land_payload).status_code == 404
        assert client.delete(f"/api/farm-lands/{land['id']}", headers=second_headers).status_code == 404
        second_land = dict(land_payload, name="River plot", crop="Rice")
        assert client.post("/api/farm-lands", headers=second_headers, json=second_land).status_code == 200

        # Admin sees every land and the farmer list, and can add or edit records for a farmer.
        listed = client.get("/api/farm-lands", headers=admin_headers)
        assert listed.status_code == 200
        assert len(listed.json()["items"]) == 2
        assert [farmer_item["username"] for farmer_item in listed.json()["farmers"]] == ["asha", "ravi"]
        admin_land = dict(land_payload, name="South field", crop="Onion", owner_username="asha")
        admin_created = client.post("/api/farm-lands", headers=admin_headers, json=admin_land)
        assert admin_created.status_code == 200, admin_created.text
        assert admin_created.json()["land"]["owner_username"] == "asha"
        missing_owner = client.post("/api/farm-lands", headers=admin_headers, json=land_payload)
        assert missing_owner.status_code == 400 and missing_owner.json()["code"] == "farmer_required"
        updated = client.put(
            f"/api/farm-lands/{land['id']}",
            headers=admin_headers,
            json=dict(land_payload, notes="Admin updated the notes"),
        )
        assert updated.status_code == 200 and updated.json()["land"]["notes"] == "Admin updated the notes"
        deleted = client.delete(f"/api/farm-lands/{admin_created.json()['land']['id']}", headers=admin_headers)
        assert deleted.status_code == 200 and deleted.json()["deleted"] == admin_created.json()["land"]["id"]

        # Admin cannot use the farmer watering action.
        admin_water = client.post("/api/farmer/water", headers=admin_headers, json={"action": "start", "minutes": 1})
        assert admin_water.status_code == 403 and admin_water.json()["code"] == "farmer_only"

        # Without a device, farmer watering returns a plain-language error.
        offline = client.post("/api/farmer/water", headers=farmer_headers, json={"action": "start", "minutes": 1})
        assert offline.status_code == 409 and "farm device is not connected" in offline.json()["detail"].lower()

        # With the simulated device, hand watering starts, stops, and returns to automatic mode.
        assert client.post("/api/simulation/start", headers=admin_headers).status_code == 200
        _wait_state(
            client,
            lambda s: s["connection"]["connected"] and s["device"] is not None and s["sync"]["in_progress"] is False,
            timeout=8.0,
            headers=admin_headers,
        )
        started = client.post("/api/farmer/water", headers=farmer_headers, json={"action": "start", "minutes": 1})
        assert started.status_code == 200, started.text
        assert started.json()["ack"]["ok"] is True and "Watering started" in started.json()["message"]
        state = _wait_state(
            client,
            lambda s: s["device"] is not None and s["device"]["pump"]["on"] is True and s["device"]["mode"] == "manual",
            timeout=6.0,
            headers=admin_headers,
        )
        assert state["device"]["pump"]["on"] is True
        stopped = client.post("/api/farmer/water", headers=farmer_headers, json={"action": "stop", "minutes": 1})
        assert stopped.status_code == 200, stopped.text
        assert "Automatic watering is back on" in stopped.json()["message"]
        state = _wait_state(
            client,
            lambda s: s["device"] is not None and s["device"]["pump"]["on"] is False and s["device"]["mode"] == "auto",
            timeout=6.0,
            headers=admin_headers,
        )
        assert state["device"]["mode"] == "auto"
        already_auto = client.post("/api/farmer/water", headers=farmer_headers, json={"action": "auto"})
        assert already_auto.status_code == 409

        # Logout revokes the token immediately.
        assert client.post("/api/auth/logout", headers=farmer_headers).status_code == 200
        assert client.get("/api/auth/me", headers=farmer_headers).status_code == 401
