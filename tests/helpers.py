"""Shared deterministic helpers for tests."""

from __future__ import annotations

import asyncio
from typing import Any, Callable


class FakeClock:
    def __init__(self, start: float = 1000.0) -> None:
        self.now = float(start)

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> float:
        self.now += float(seconds)
        return self.now


async def wait_for(predicate: Callable[[], bool], timeout: float = 2.0, message: str = "condition") -> None:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout
    while not predicate():
        if loop.time() > deadline:
            raise AssertionError(f"Timed out waiting for {message}")
        await asyncio.sleep(0.01)


def sample_telemetry(**pump_overrides: Any) -> dict[str, Any]:
    pump = {"on": False, "reason": "soil_ok", "source": None, "runtime_ms": 0, "lease_remaining_ms": None}
    pump.update(pump_overrides)
    return {
        "type": "telemetry",
        "protocol": 1,
        "device_id": "esp32-irrigation",
        "seq": 1,
        "uptime_ms": 12345,
        "mode": "auto",
        "time_synced": True,
        "pump": pump,
        "estop": False,
        "readings": {
            "soil": {"enabled": True, "ok": True, "raw": 2125, "pct": 55.0, "gpio": 34, "error": None},
            "temperature_c": {"enabled": True, "ok": True, "value": 24.6, "gpio": 27, "error": None},
            "humidity_pct": {"enabled": True, "ok": True, "value": 52.1, "gpio": 27, "error": None},
            "rain": {"enabled": True, "ok": True, "value": False, "gpio": 25, "error": None},
            "water_ok": {"enabled": True, "ok": True, "value": True, "gpio": 26, "error": None},
            "flow": {"enabled": False, "ok": False, "value_lpm": None, "total_l": None, "gpio": None, "error": "disabled"},
        },
        "safety": {
            "low_water": False,
            "rain_detected": False,
            "runtime_limit_reached": False,
            "invalid_sensor": False,
            "auto_paused": False,
            "runtime_latched": False,
            "max_runtime_s": 600,
        },
        "config_version": 1,
    }
