"""Simulated ESP32 safety-engine tests.

These tests exercise the same JSON protocol and pump safety rules as the firmware,
using a deterministic clock and no background loop.
"""

from __future__ import annotations

import json
import uuid

import pytest

from app.communication.simulated import SimulatedDevice
from tests.helpers import FakeClock

AUTO_CONFIG = {
    "soil_threshold_pct": 40.0,
    "hysteresis_pct": 5.0,
    "max_runtime_s": 60,
    "min_off_s": 0,
    "manual_watchdog_s": 5,
}
MONDAY_1200 = 1736164800  # 2025-01-06 12:00:00 UTC, Monday (ISO weekday 1)


class Harness:
    def __init__(self) -> None:
        self.clock = FakeClock(1000.0)
        self.messages: list[dict] = []
        self.raw_messages: list[str] = []
        self.disconnects: list[str] = []
        self.device = SimulatedDevice(
            on_message=self._on_message,
            on_disconnect=self._on_disconnect,
            clock=self.clock,
            start_loop=False,
        )

    async def _on_message(self, line: str) -> None:
        self.raw_messages.append(line)
        self.messages.append(json.loads(line))

    async def _on_disconnect(self, reason: str) -> None:
        self.disconnects.append(reason)

    async def connect(self) -> None:
        await self.device.connect()

    async def close(self) -> None:
        await self.device.disconnect()

    def last_telemetry(self) -> dict:
        for message in reversed(self.messages):
            if message.get("type") == "telemetry":
                return message
        raise AssertionError("No telemetry has been emitted")

    def events(self, name: str | None = None) -> list[dict]:
        return [
            m for m in self.messages
            if m.get("type") == "event" and (name is None or m.get("event") == name)
        ]

    async def command(self, cmd: str, args: dict | None = None, command_id: str | None = None):
        cid = command_id or str(uuid.uuid4())
        before = len(self.messages)
        await self.device.send_line(
            json.dumps({"type": "command", "protocol": 1, "id": cid, "cmd": cmd, "args": args or {}})
        )
        new = self.messages[before:]
        ack = next(m for m in new if m.get("type") == "ack" and m["id"] == cid)
        telemetry = next((m for m in reversed(new) if m.get("type") == "telemetry"), None)
        return ack, telemetry, new

    async def configure_auto(self, **overrides) -> None:
        cfg = dict(AUTO_CONFIG)
        cfg.update(overrides)
        ack, _telemetry, _new = await self.command("set_auto_config", cfg)
        assert ack["ok"], ack

    async def calibrate(self, dry: int = 3500, wet: int = 1000) -> None:
        ack, telemetry, _new = await self.command("set_calibration", {"dry_raw": dry, "wet_raw": wet})
        assert ack["ok"], ack

    async def set_env(self, **changes) -> dict:
        self.device.update_environment(changes)
        await self.device.tick(force_telemetry=True)
        return self.last_telemetry()


@pytest.mark.asyncio
async def test_uncalibrated_soil_blocks_automatic_irrigation():
    h = Harness()
    await h.connect()
    await h.configure_auto()
    telemetry = await h.set_env(soil_pct=10.0)
    assert telemetry["pump"]["on"] is False
    assert telemetry["readings"]["soil"]["ok"] is False
    assert telemetry["readings"]["soil"]["error"] == "uncalibrated"
    assert telemetry["readings"]["soil"]["pct"] is None
    assert telemetry["safety"]["invalid_sensor"] is True
    assert h.events("pump_started") == []
    await h.close()


@pytest.mark.asyncio
async def test_automatic_mode_hysteresis_and_target_stop():
    h = Harness()
    await h.connect()
    await h.calibrate()
    await h.configure_auto()

    # 37% is below the 40% threshold but above the 35% start point (40 - 5).
    telemetry = await h.set_env(soil_pct=37.0)
    assert telemetry["readings"]["soil"]["pct"] == pytest.approx(37.0, abs=0.05)
    assert telemetry["pump"]["on"] is False

    telemetry = await h.set_env(soil_pct=34.0)
    assert telemetry["pump"]["on"] is True
    assert telemetry["pump"]["source"] == "auto"
    assert telemetry["pump"]["reason"] == "soil_dry"
    assert len(h.events("pump_started")) == 1

    telemetry = await h.set_env(soil_pct=41.0)
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "target_reached"

    # Hysteresis: after stopping at 41%, a reading of 37% must not restart the pump.
    telemetry = await h.set_env(soil_pct=37.0)
    assert telemetry["pump"]["on"] is False

    telemetry = await h.set_env(soil_pct=34.0)
    assert telemetry["pump"]["on"] is True
    await h.close()


@pytest.mark.asyncio
async def test_invalid_sensor_while_running_stops_pump():
    h = Harness()
    await h.connect()
    await h.calibrate()
    await h.configure_auto()
    telemetry = await h.set_env(soil_pct=20.0)
    assert telemetry["pump"]["on"] is True
    telemetry = await h.set_env(faults={"soil": True})
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "invalid_sensor"
    assert telemetry["readings"]["soil"]["error"] == "out_of_range"
    await h.close()


@pytest.mark.asyncio
async def test_manual_start_ack_lease_expiry_and_duplicate_command_id():
    h = Harness()
    await h.connect()
    ack, telemetry, _new = await h.command("set_mode", {"mode": "manual"})
    assert ack["ok"] and telemetry["mode"] == "manual"
    assert telemetry["pump"]["on"] is False

    command_id = "manual-start-1"
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 10}, command_id=command_id)
    assert ack["ok"] is True
    assert telemetry["pump"]["on"] is True
    assert telemetry["pump"]["source"] == "manual"
    assert telemetry["pump"]["lease_remaining_ms"] == 10000

    # Repeating the same command ID must return the cached ack and not execute again.
    h.clock.advance(11)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False
    assert h.last_telemetry()["pump"]["reason"] == "lease_expired"
    count_before = len(h.messages)
    ack, telemetry, new = await h.command("pump.start", {"lease_s": 10}, command_id=command_id)
    assert ack["ok"] is True
    assert telemetry is None
    assert len(new) == 1  # only the cached acknowledgement
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False
    assert len(h.messages) == count_before + 2
    await h.close()


@pytest.mark.asyncio
async def test_manual_start_rejected_outside_manual_mode():
    h = Harness()
    await h.connect()
    await h.calibrate()
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 10})
    assert ack["ok"] is False
    assert ack["error"] == "not_in_manual"
    assert telemetry is None
    await h.close()


@pytest.mark.asyncio
async def test_manual_stop_and_lease_extension():
    h = Harness()
    await h.connect()
    await h.configure_auto(manual_watchdog_s=60)
    await h.command("set_mode", {"mode": "manual"})
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 10})
    assert ack["ok"] and telemetry["pump"]["on"] is True
    h.clock.advance(5)
    await h.device.tick()
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 10})
    assert ack["ok"] and "extended" in ack["message"].lower()
    assert telemetry["pump"]["lease_remaining_ms"] == 10000
    h.clock.advance(6)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is True
    ack, telemetry, _new = await h.command("pump.stop")
    assert ack["ok"] and telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "manual_stop"
    # Stopping again is safe and idempotent.
    ack, telemetry, _new = await h.command("pump.stop")
    assert ack["ok"] and telemetry["pump"]["on"] is False
    await h.close()


@pytest.mark.asyncio
async def test_low_water_protection_blocks_start_and_stops_running_pump():
    h = Harness()
    await h.connect()
    await h.configure_auto()
    await h.calibrate()
    await h.command("set_mode", {"mode": "manual"})
    telemetry = await h.set_env(water_ok=False)
    assert telemetry["safety"]["low_water"] is True
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] is False
    assert ack["error"] == "low_water"
    assert telemetry is None

    await h.set_env(water_ok=True)
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] and telemetry["pump"]["on"] is True
    telemetry = await h.set_env(water_ok=False)
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "low_water"
    assert telemetry["safety"]["low_water"] is True
    ack, _telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] is False and ack["error"] == "low_water"
    await h.close()


@pytest.mark.asyncio
async def test_rain_blocks_automatic_start_and_stops_running_pump():
    h = Harness()
    await h.connect()
    await h.calibrate()
    await h.configure_auto()
    telemetry = await h.set_env(soil_pct=20.0, rain=True)
    assert telemetry["pump"]["on"] is False
    assert telemetry["safety"]["rain_detected"] is True

    telemetry = await h.set_env(rain=False)
    assert telemetry["pump"]["on"] is True

    telemetry = await h.set_env(rain=True)
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "rain_detected"
    telemetry = await h.set_env(rain=False)
    # Soil is now wetter from the short run, but the auto rule can restart when dry again.
    assert telemetry["pump"]["reason"] in {"target_reached", "rain_detected", "soil_dry"}
    await h.close()


@pytest.mark.asyncio
async def test_watchdog_stops_manual_pump_and_ping_keeps_it_alive():
    h = Harness()
    await h.connect()
    await h.configure_auto(manual_watchdog_s=5, max_runtime_s=60)
    await h.command("set_mode", {"mode": "manual"})
    ack, _telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"]
    h.clock.advance(6)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False
    assert h.last_telemetry()["pump"]["reason"] == "watchdog"

    # Fresh start, then heartbeats keep the watchdog alive.
    ack, _telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"]
    h.clock.advance(3)
    ack, _telemetry, _new = await h.command("ping")
    assert ack["ok"]
    h.clock.advance(3)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is True
    h.clock.advance(3)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False
    assert h.last_telemetry()["pump"]["reason"] == "watchdog"
    await h.close()


@pytest.mark.asyncio
async def test_emergency_stop_latches_and_blocks_manual_restart_until_reset():
    h = Harness()
    await h.connect()
    await h.command("set_mode", {"mode": "manual"})
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] and telemetry["pump"]["on"] is True

    ack, telemetry, _new = await h.command("emergency_stop")
    assert ack["ok"]
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "estop"
    assert telemetry["estop"] is True
    assert telemetry["safety"]["low_water"] is False

    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] is False and ack["error"] == "estop_active"
    assert telemetry is None

    ack, telemetry, _new = await h.command("reset_emergency_stop")
    assert ack["ok"] and telemetry["estop"] is False and telemetry["pump"]["on"] is False
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] and telemetry["pump"]["on"] is True
    await h.close()


@pytest.mark.asyncio
async def test_emergency_stop_requires_explicit_auto_resume():
    h = Harness()
    await h.connect()
    await h.calibrate()
    await h.configure_auto()
    telemetry = await h.set_env(soil_pct=20.0)
    assert telemetry["pump"]["on"] is True

    ack, telemetry, _new = await h.command("emergency_stop")
    assert ack["ok"] and telemetry["pump"]["on"] is False and telemetry["estop"] is True
    assert telemetry["safety"]["auto_paused"] is True

    ack, telemetry, _new = await h.command("reset_emergency_stop")
    assert ack["ok"] and telemetry["estop"] is False
    assert telemetry["pump"]["on"] is False
    assert telemetry["safety"]["auto_paused"] is True

    telemetry = await h.set_env(soil_pct=15.0)
    assert telemetry["pump"]["on"] is False  # still held after e-stop reset
    ack, telemetry, _new = await h.command("resume_auto")
    assert ack["ok"] and telemetry["pump"]["on"] is True
    await h.close()


@pytest.mark.asyncio
async def test_runtime_limit_latches_automatic_mode_until_fault_reset_and_resume():
    h = Harness()
    await h.connect()
    await h.calibrate()
    await h.configure_auto(max_runtime_s=5)
    telemetry = await h.set_env(soil_pct=20.0)
    assert telemetry["pump"]["on"] is True
    h.clock.advance(6)
    await h.device.tick(force_telemetry=True)
    telemetry = h.last_telemetry()
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "runtime_limit"
    assert telemetry["safety"]["runtime_latched"] is True
    assert telemetry["safety"]["auto_paused"] is True

    h.clock.advance(1)
    telemetry = await h.set_env(soil_pct=10.0)
    assert telemetry["pump"]["on"] is False

    ack, telemetry, _new = await h.command("reset_faults")
    assert ack["ok"]
    assert telemetry["safety"]["runtime_latched"] is False
    assert telemetry["safety"]["auto_paused"] is True
    telemetry = await h.set_env(soil_pct=10.0)
    assert telemetry["pump"]["on"] is False

    ack, telemetry, _new = await h.command("resume_auto")
    assert ack["ok"] and telemetry["pump"]["on"] is True
    assert telemetry["pump"]["source"] == "auto"
    await h.close()


@pytest.mark.asyncio
async def test_scheduled_mode_runs_locally_and_skips_in_rain():
    h = Harness()
    await h.connect()
    ack, telemetry, _new = await h.command("set_time", {"local_epoch_s": MONDAY_1200, "tz_offset_min": 0})
    assert ack["ok"] and telemetry["time_synced"] is True
    ack, telemetry, _new = await h.command("set_mode", {"mode": "scheduled"})
    assert ack["ok"] and telemetry["mode"] == "scheduled"

    ack, _telemetry, _new = await h.command(
        "set_schedules",
        {"schedules": [{"id": "sched-1", "name": "Morning", "enabled": True, "start_time": "12:01", "days": [1], "duration_s": 10}]},
    )
    assert ack["ok"], ack

    h.clock.advance(59)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False
    h.clock.advance(2)  # 12:01:01
    await h.device.tick(force_telemetry=True)
    telemetry = h.last_telemetry()
    assert telemetry["pump"]["on"] is True
    assert telemetry["pump"]["source"] == "schedule"
    assert telemetry["pump"]["reason"] == "schedule"

    h.clock.advance(11)
    await h.device.tick(force_telemetry=True)
    telemetry = h.last_telemetry()
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "schedule_complete"

    # Next schedule at 12:02 must be skipped when rain is present.
    ack, _telemetry, _new = await h.command(
        "set_schedules",
        {"schedules": [{"id": "sched-2", "name": "Rain test", "enabled": True, "start_time": "12:02", "days": [1], "duration_s": 10}]},
    )
    assert ack["ok"], ack
    h.device.update_environment({"rain": True})
    h.clock.advance(48)  # 12:02:00
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False
    skipped = [e for e in h.events("schedule_skipped") if e["detail"].get("schedule_id") == "sched-2"]
    assert len(skipped) == 1
    assert skipped[0]["detail"]["reason"] == "rain_detected"

    h.device.update_environment({"rain": False})
    h.clock.advance(2)
    await h.device.tick(force_telemetry=True)
    assert h.last_telemetry()["pump"]["on"] is False  # trigger for this day was already consumed
    await h.close()


@pytest.mark.asyncio
async def test_schedule_too_long_and_pin_validation_are_rejected():
    h = Harness()
    await h.connect()
    await h.configure_auto(max_runtime_s=30)
    ack, _telemetry, _new = await h.command(
        "set_schedules",
        {"schedules": [{"id": "sched-1", "name": "Too long", "enabled": True, "start_time": "12:01", "days": [1], "duration_s": 60}]},
    )
    assert ack["ok"] is False and ack["error"] == "schedule_too_long"
    assert h.device._schedules == []

    ack, _telemetry, _new = await h.command(
        "set_sensor_config",
        {
            "sensors": {
                "soil": {"enabled": True, "gpio": 27},
                "dht22": {"enabled": True, "gpio": 27},
                "float": {"enabled": True, "gpio": 26},
                "rain": {"enabled": True, "gpio": 25},
                "flow": {"enabled": False, "gpio": None, "pulses_per_litre": 0},
            },
            "relay": {"gpio": 33, "active_low": True},
        },
    )
    assert ack["ok"] is False and ack["error"] == "invalid_config"
    await h.close()


@pytest.mark.asyncio
async def test_disabling_float_while_pumping_stops_pump_safely():
    h = Harness()
    await h.connect()
    await h.configure_auto()
    await h.calibrate()
    await h.command("set_mode", {"mode": "manual"})
    ack, telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] and telemetry["pump"]["on"] is True

    payload = {
        "sensors": {
            "soil": {"enabled": True, "gpio": 34},
            "dht22": {"enabled": True, "gpio": 27},
            "float": {"enabled": False, "gpio": 26},
            "rain": {"enabled": True, "gpio": 25},
            "flow": {"enabled": False, "gpio": None, "pulses_per_litre": 0},
        },
        "relay": {"gpio": 33, "active_low": True},
    }
    ack, telemetry, _new = await h.command("set_sensor_config", payload)
    assert ack["ok"], ack
    assert telemetry["pump"]["on"] is False
    assert telemetry["pump"]["reason"] == "safety_sensor_disabled"
    ack, _telemetry, _new = await h.command("pump.start", {"lease_s": 60})
    assert ack["ok"] is False and ack["error"] == "invalid_water_sensor"
    await h.close()
