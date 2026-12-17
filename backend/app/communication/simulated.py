"""Clearly labeled simulated ESP32 device.

This is not hardware. It implements the same JSON protocol and pump safety rules
as the firmware so the desktop code paths can be exercised without an ESP32.
It never shares data with a real hardware session.
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
import math
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Callable, Optional

from pydantic import ValidationError

from .base import DeviceConnection, DisconnectHandler, ErrorHandler, MessageHandler
from .errors import CommunicationError
from ..models.schemas import AutoConfigUpdate, ScheduleBase, encode_message
from ..sensors.calibration import raw_is_live_value, raw_to_percent, validate_calibration_pair
from ..sensors.pinmap import SENSOR_IDS, validate_pin_map

logger = logging.getLogger(__name__)

SIM_DEVICE_ID = "esp32-irrigation-sim"
SIM_VIRTUAL_DRY_ADC = 3500  # simulation-only virtual sensor endpoints (not calibration defaults)
SIM_VIRTUAL_WET_ADC = 1000
SIM_FLOW_LPM = 2.0

DEFAULT_SENSORS: dict[str, dict[str, Any]] = {
    "soil": {"enabled": True, "gpio": 34},
    "dht22": {"enabled": True, "gpio": 27},
    "float": {"enabled": True, "gpio": 26},
    "rain": {"enabled": True, "gpio": 25},
    "flow": {"enabled": False, "gpio": None, "pulses_per_litre": 0},
}
DEFAULT_RELAY = {"gpio": 33, "active_low": True}
DEFAULT_AUTO = {
    "soil_threshold_pct": 35.0,
    "hysteresis_pct": 5.0,
    "max_runtime_s": 600,
    "min_off_s": 30,
    "manual_watchdog_s": 5,
}
DEFAULT_ENVIRONMENT = {
    "soil_pct": 55.0,
    "temperature_c": 24.5,
    "humidity_pct": 52.0,
    "rain": False,
    "water_ok": True,
    "faults": {"soil": False, "dht": False, "rain": False, "float": False, "flow": False},
}
MAX_SCHEDULES = 8
FAULT_KEYS = {"soil", "dht", "rain", "float", "flow"}


class _InvalidCommand(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class _CmdResult:
    ok: bool
    error: Optional[str] = None
    message: Optional[str] = None
    emit: bool = False


def _require_int(args: dict, key: str, minimum: Optional[int] = None, maximum: Optional[int] = None, default: Any = ...) -> int:
    if key not in args:
        if default is ...:
            raise _InvalidCommand("invalid_args", f"{key} is required")
        value = default
    else:
        value = args[key]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise _InvalidCommand("invalid_args", f"{key} must be an integer")
    if isinstance(value, float) and not value.is_integer():
        raise _InvalidCommand("invalid_args", f"{key} must be an integer")
    number = int(value)
    if minimum is not None and number < minimum:
        raise _InvalidCommand("invalid_args", f"{key} must be at least {minimum}")
    if maximum is not None and number > maximum:
        raise _InvalidCommand("invalid_args", f"{key} must be at most {maximum}")
    return number


def _require_bool(args: dict, key: str, default: Any = ...) -> bool:
    if key not in args:
        if default is ...:
            raise _InvalidCommand("invalid_args", f"{key} is required")
        return bool(default)
    value = args[key]
    if not isinstance(value, bool):
        raise _InvalidCommand("invalid_args", f"{key} must be true or false")
    return value


class SimulatedDevice(DeviceConnection):
    kind = "simulation"
    simulated = True

    def __init__(
        self,
        on_message: MessageHandler,
        on_disconnect: DisconnectHandler,
        clock: Optional[Callable[[], float]] = None,
        on_error: Optional[ErrorHandler] = None,
        tick_interval: float = 0.2,
        start_loop: bool = True,
        initial_env: Optional[dict[str, Any]] = None,
    ) -> None:
        super().__init__(on_message, on_disconnect, on_error)
        self.device_id = SIM_DEVICE_ID
        self._clock = clock or time.monotonic
        self._tick_interval = tick_interval
        self._start_loop = start_loop
        self._task: Optional[asyncio.Task] = None
        self._seq = 0

        self._mode = "auto"
        self._estop = False
        self._runtime_latch = False
        self._operator_hold = False

        self._pump_on = False
        self._pump_reason = "boot"
        self._pump_source: Optional[str] = None
        self._pump_started_mono = 0.0
        self._last_stop_mono: Optional[float] = None
        self._lease_s = 0
        self._lease_end_mono: Optional[float] = None
        self._last_host_contact_mono = self._clock()

        self._time_synced = False
        self._local_epoch_base = 0.0
        self._time_sync_mono = 0.0
        self._tz_offset_min = 0
        self._triggered: dict[str, int] = {}

        self._sensors = copy.deepcopy(DEFAULT_SENSORS)
        self._relay = copy.deepcopy(DEFAULT_RELAY)
        self._auto_cfg = copy.deepcopy(DEFAULT_AUTO)
        self._calibration: dict[str, Optional[int]] = {"dry_raw": None, "wet_raw": None}
        self._config_version = 1
        self._schedules: list[dict[str, Any]] = []
        self._active_schedule_id: Optional[str] = None
        self._active_schedule_end_mono: Optional[float] = None

        self._env = copy.deepcopy(DEFAULT_ENVIRONMENT)
        if initial_env:
            self.update_environment(initial_env)
        self._flow_total_l = 0.0
        self._readings: dict[str, dict[str, Any]] = {}

        self._dedupe: "OrderedDict[str, dict[str, Any]]" = OrderedDict()
        self._events: list[dict[str, Any]] = []

        now = self._clock()
        self._started_mono = now
        self._last_tick_mono = now
        self._last_telemetry_mono = -1e12
        self._refresh_readings(now)

    # ------------------------------------------------------------------
    # Transport methods
    # ------------------------------------------------------------------

    def info(self) -> dict:
        return {"kind": self.kind, "simulated": True, "device_name": "Simulated ESP32"}

    async def connect(self) -> None:
        if self._connected:
            return
        now = self._clock()
        self._started_mono = now
        self._last_tick_mono = now
        self._last_telemetry_mono = -1e12
        self._last_host_contact_mono = now
        self._connected = True
        if self._start_loop:
            self._task = asyncio.create_task(self._live_loop())

    async def disconnect(self) -> None:
        if not self._connected and self._task is None:
            return
        if self._pump_on:
            self._stop_pump("simulation_stopped", self._clock())
        self._connected = False
        task = self._task
        self._task = None
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass
        self._events.clear()

    async def _live_loop(self) -> None:
        while self._connected:
            await asyncio.sleep(self._tick_interval)
            if not self._connected:
                break
            try:
                await self.tick()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Simulation tick failed")

    async def send_line(self, line: str) -> None:
        """Receive one JSON command from the desktop and process it synchronously."""
        if not self._connected:
            raise CommunicationError("not_connected", "Simulation is not running", 409)
        try:
            payload = json.loads(line)
        except json.JSONDecodeError:
            return
        if not isinstance(payload, dict) or payload.get("type") != "command":
            return
        command_id = payload.get("id")
        command = payload.get("cmd")
        args = payload.get("args") or {}
        if not isinstance(command_id, str) or not command_id:
            return
        if not isinstance(command, str) or not isinstance(args, dict):
            return

        # Firmware-style de-duplication: repeat the stored acknowledgement for a known ID.
        if command_id in self._dedupe:
            await self._emit(self._dedupe[command_id])
            return

        now = self._clock()
        self._last_host_contact_mono = now
        result = self._execute(command, args, now)
        if result.ok:
            self._evaluate(now)
        elif result.error == "unknown_command":
            pass

        ack = {
            "type": "ack",
            "protocol": 1,
            "id": command_id,
            "cmd": command,
            "ok": result.ok,
            "error": result.error,
            "message": result.message,
        }
        self._dedupe[command_id] = ack
        while len(self._dedupe) > 64:
            self._dedupe.popitem(last=False)

        await self._emit(ack)
        if result.ok:
            await self._flush_events()
            if command != "ping":
                await self._emit_telemetry(now)

    async def _emit(self, payload: dict[str, Any]) -> None:
        await self._on_message(encode_message(payload))

    async def _flush_events(self) -> None:
        events = self._events
        self._events = []
        for event in events:
            if self._connected:
                await self._emit(event)

    # ------------------------------------------------------------------
    # Simulation environment (simulation only)
    # ------------------------------------------------------------------

    def get_environment(self) -> dict[str, Any]:
        return copy.deepcopy(self._env)

    def update_environment(self, updates: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(self._env.get("faults"), dict):
            self._env["faults"] = copy.deepcopy(DEFAULT_ENVIRONMENT["faults"])
        if "soil_pct" in updates and updates["soil_pct"] is not None:
            self._env["soil_pct"] = float(max(0.0, min(100.0, float(updates["soil_pct"]))))
        if "temperature_c" in updates and updates["temperature_c"] is not None:
            self._env["temperature_c"] = float(max(-10.0, min(50.0, float(updates["temperature_c"]))))
        if "humidity_pct" in updates and updates["humidity_pct"] is not None:
            self._env["humidity_pct"] = float(max(0.0, min(100.0, float(updates["humidity_pct"]))))
        if "rain" in updates and updates["rain"] is not None:
            self._env["rain"] = bool(updates["rain"])
        if "water_ok" in updates and updates["water_ok"] is not None:
            self._env["water_ok"] = bool(updates["water_ok"])
        if isinstance(updates.get("faults"), dict):
            for key, value in updates["faults"].items():
                if key in FAULT_KEYS and isinstance(value, bool):
                    self._env["faults"][key] = value
        self._refresh_readings(self._clock())
        return self.get_environment()

    # ------------------------------------------------------------------
    # Simulation physics and readings
    # ------------------------------------------------------------------

    def _advance_physics(self, dt: float) -> None:
        if dt <= 0:
            return
        dt = min(dt, 2.0)
        soil = float(self._env["soil_pct"])
        if self._pump_on:
            soil += 1.5 * dt
            self._flow_total_l += (SIM_FLOW_LPM / 60.0) * dt
        else:
            soil -= 0.2 * dt
        self._env["soil_pct"] = max(0.0, min(100.0, soil))

    def _physical_soil_raw(self) -> int:
        raw = SIM_VIRTUAL_DRY_ADC - (self._env["soil_pct"] / 100.0) * (
            SIM_VIRTUAL_DRY_ADC - SIM_VIRTUAL_WET_ADC
        )
        return max(1, min(4094, int(round(raw))))

    def _sensor_gpio(self, sensor_id: str) -> Optional[int]:
        return self._sensors[sensor_id].get("gpio")

    def _refresh_readings(self, _now: float) -> None:
        faults = self._env.get("faults", {})

        # Soil moisture
        soil_cfg = self._sensors["soil"]
        gpio = self._sensor_gpio("soil")
        if not soil_cfg.get("enabled"):
            soil = {"enabled": False, "ok": False, "raw": None, "pct": None, "gpio": gpio, "error": "disabled"}
        elif faults.get("soil"):
            soil = {"enabled": True, "ok": False, "raw": 4095, "pct": None, "gpio": gpio, "error": "out_of_range"}
        else:
            raw = self._physical_soil_raw()
            dry, wet = self._calibration.get("dry_raw"), self._calibration.get("wet_raw")
            if not raw_is_live_value(raw):
                soil = {"enabled": True, "ok": False, "raw": raw, "pct": None, "gpio": gpio, "error": "out_of_range"}
            elif dry is None or wet is None:
                soil = {"enabled": True, "ok": False, "raw": raw, "pct": None, "gpio": gpio, "error": "uncalibrated"}
            else:
                soil = {
                    "enabled": True,
                    "ok": True,
                    "raw": raw,
                    "pct": raw_to_percent(raw, dry, wet),
                    "gpio": gpio,
                    "error": None,
                }

        # DHT22 temperature and humidity
        dht_cfg = self._sensors["dht22"]
        dht_gpio = self._sensor_gpio("dht22")
        if not dht_cfg.get("enabled"):
            temperature = {"enabled": False, "ok": False, "value": None, "gpio": dht_gpio, "error": "disabled"}
            humidity = {"enabled": False, "ok": False, "value": None, "gpio": dht_gpio, "error": "disabled"}
        elif faults.get("dht"):
            temperature = {"enabled": True, "ok": False, "value": None, "gpio": dht_gpio, "error": "dht_read_failed"}
            humidity = {"enabled": True, "ok": False, "value": None, "gpio": dht_gpio, "error": "dht_read_failed"}
        else:
            temperature = {
                "enabled": True,
                "ok": True,
                "value": round(float(self._env["temperature_c"]), 1),
                "gpio": dht_gpio,
                "error": None,
            }
            humidity = {
                "enabled": True,
                "ok": True,
                "value": round(float(self._env["humidity_pct"]), 1),
                "gpio": dht_gpio,
                "error": None,
            }

        # Rain sensor
        rain_cfg = self._sensors["rain"]
        rain_gpio = self._sensor_gpio("rain")
        if not rain_cfg.get("enabled"):
            rain = {"enabled": False, "ok": False, "value": None, "gpio": rain_gpio, "error": "disabled"}
        elif faults.get("rain"):
            rain = {"enabled": True, "ok": False, "value": None, "gpio": rain_gpio, "error": "sensor_fault"}
        else:
            rain = {
                "enabled": True,
                "ok": True,
                "value": bool(self._env["rain"]),
                "gpio": rain_gpio,
                "error": None,
            }

        # Float switch
        float_cfg = self._sensors["float"]
        float_gpio = self._sensor_gpio("float")
        if not float_cfg.get("enabled"):
            water = {"enabled": False, "ok": False, "value": None, "gpio": float_gpio, "error": "disabled"}
        elif faults.get("float"):
            water = {"enabled": True, "ok": False, "value": None, "gpio": float_gpio, "error": "sensor_fault"}
        else:
            water = {
                "enabled": True,
                "ok": True,
                "value": bool(self._env["water_ok"]),
                "gpio": float_gpio,
                "error": None,
            }

        # Optional flow sensor
        flow_cfg = self._sensors["flow"]
        flow_gpio = self._sensor_gpio("flow")
        pulses = int(flow_cfg.get("pulses_per_litre") or 0)
        if not flow_cfg.get("enabled"):
            flow = {
                "enabled": False,
                "ok": False,
                "value_lpm": None,
                "total_l": None,
                "gpio": flow_gpio,
                "error": "disabled",
            }
        elif faults.get("flow") or pulses <= 0 or flow_gpio is None:
            flow = {
                "enabled": True,
                "ok": False,
                "value_lpm": None,
                "total_l": None,
                "gpio": flow_gpio,
                "error": "unconfigured" if pulses <= 0 else "sensor_fault",
            }
        else:
            flow = {
                "enabled": True,
                "ok": True,
                "value_lpm": SIM_FLOW_LPM if self._pump_on else 0.0,
                "total_l": round(self._flow_total_l, 3),
                "gpio": flow_gpio,
                "error": None,
            }

        self._readings = {
            "soil": soil,
            "temperature_c": temperature,
            "humidity_pct": humidity,
            "rain": rain,
            "water_ok": water,
            "flow": flow,
        }

    def _invalid_sensor(self) -> bool:
        for key in ("soil", "temperature_c", "humidity_pct", "rain", "water_ok", "flow"):
            reading = self._readings.get(key) or {}
            if reading.get("enabled") and not reading.get("ok"):
                return True
        return False

    def _water_available(self) -> bool:
        reading = self._readings.get("water_ok") or {}
        return bool(reading.get("enabled") and reading.get("ok") and reading.get("value") is True)

    def _float_ready(self) -> bool:
        reading = self._readings.get("water_ok") or {}
        return bool(reading.get("enabled") and reading.get("ok"))

    def _rain_clear_and_ready(self) -> bool:
        reading = self._readings.get("rain") or {}
        return bool(reading.get("enabled") and reading.get("ok") and reading.get("value") is False)

    def _uptime_ms(self, now: float) -> int:
        return max(0, int((now - self._started_mono) * 1000))

    # ------------------------------------------------------------------
    # Time and schedules
    # ------------------------------------------------------------------

    def _local_epoch(self, now: float) -> Optional[float]:
        if not self._time_synced:
            return None
        return self._local_epoch_base + (now - self._time_sync_mono)

    def _schedule_now(self, now: float) -> Optional[tuple[int, int, int, int]]:
        """Return (day_index, weekday 1..7, hour, minute) in local time."""
        local_epoch = self._local_epoch(now)
        if local_epoch is None:
            return None
        seconds = int(local_epoch)
        day_index = seconds // 86400
        secs_of_day = seconds % 86400
        weekday = ((day_index + 3) % 7) + 1  # 1970-01-01 was Thursday (ISO 4)
        return day_index, weekday, secs_of_day // 3600, (secs_of_day % 3600) // 60

    def _check_schedules(self, now: float) -> None:
        if self._mode != "scheduled" or self._estop or self._runtime_latch:
            return
        schedule_now = self._schedule_now(now)
        if schedule_now is None:
            return
        day_index, weekday, hour, minute = schedule_now
        due: list[dict[str, Any]] = []
        for schedule in self._schedules:
            if not schedule.get("enabled"):
                continue
            if weekday not in schedule["days"]:
                continue
            hh, mm = (int(part) for part in schedule["start_time"].split(":"))
            if hh != hour or mm != minute:
                continue
            key = f"{schedule['id']}:{day_index}"
            if self._triggered.get(key) == day_index:
                continue
            due.append(schedule)
        if not due:
            return
        for schedule in due:
            self._triggered[f"{schedule['id']}:{day_index}"] = day_index
        # Keep the trigger table small.
        if len(self._triggered) > 64:
            cutoff = day_index - 3
            self._triggered = {k: v for k, v in self._triggered.items() if v >= cutoff}

        if self._pump_on or self._active_schedule_id is not None:
            return
        if not self._float_ready() or not self._rain_clear_and_ready():
            reason = "sensor_unavailable" if (not self._float_ready() or not self._rain_clear_and_ready()) else "unsafe"
            if self._float_ready() and not self._water_available():
                reason = "low_water"
            elif (self._readings.get("rain") or {}).get("value") is True:
                reason = "rain_detected"
            self._queue_event("schedule_skipped", {"schedule_id": due[0]["id"], "reason": reason})
            return
        chosen = due[0]
        duration = max(5, min(int(chosen["duration_s"]), int(self._auto_cfg["max_runtime_s"])))
        self._active_schedule_id = chosen["id"]
        self._active_schedule_end_mono = now + duration
        self._start_pump("schedule", "schedule", now)

    # ------------------------------------------------------------------
    # Pump state machine
    # ------------------------------------------------------------------

    def _queue_event(self, event: str, detail: dict[str, Any]) -> None:
        now = self._clock()
        self._events.append(
            {
                "type": "event",
                "protocol": 1,
                "event": event,
                "at_ms": self._uptime_ms(now),
                "detail": detail,
            }
        )

    def _start_pump(self, source: str, reason: str, now: float, lease_s: int = 0) -> None:
        self._pump_on = True
        self._pump_source = source
        self._pump_reason = reason
        self._pump_started_mono = now
        self._lease_s = lease_s
        self._lease_end_mono = (now + lease_s) if source == "manual" else None
        self._queue_event("pump_started", {"source": source, "reason": reason, "lease_s": lease_s})

    def _stop_pump(self, reason: str, now: float) -> None:
        if not self._pump_on:
            self._pump_reason = reason
            return
        was_source = self._pump_source
        was_mode = self._mode
        self._pump_on = False
        self._pump_reason = reason
        self._pump_source = None
        self._last_stop_mono = now
        self._lease_end_mono = None
        self._lease_s = 0
        if reason == "runtime_limit":
            if was_mode == "auto" and was_source == "auto":
                self._runtime_latch = True
                self._operator_hold = True
            self._active_schedule_id = None
            self._active_schedule_end_mono = None
        if reason in {"estop", "low_water", "schedule_cancelled", "mode_changed", "invalid_sensor", "safety_sensor_disabled", "rain_detected"}:
            self._active_schedule_id = None
            self._active_schedule_end_mono = None
        self._queue_event(
            "pump_stopped",
            {"reason": reason, "source": was_source, "mode": was_mode},
        )

    def _evaluate(self, now: float) -> None:
        self._refresh_readings(now)
        if self._pump_on:
            self._evaluate_running_pump(now)
            return
        if self._estop or self._runtime_latch:
            return
        if self._mode == "auto":
            if self._operator_hold:
                return
            if not self._float_ready():
                return
            if not self._water_available():
                return
            soil = self._readings["soil"]
            if not (soil.get("enabled") and soil.get("ok") and soil.get("pct") is not None):
                return
            if not self._rain_clear_and_ready():
                return
            if self._last_stop_mono is not None and now - self._last_stop_mono < int(self._auto_cfg["min_off_s"]):
                return
            start_at = float(self._auto_cfg["soil_threshold_pct"]) - float(self._auto_cfg["hysteresis_pct"])
            if float(soil["pct"]) <= start_at:
                self._start_pump("auto", "soil_dry", now)
            return
        if self._mode == "scheduled":
            self._check_schedules(now)

    def _evaluate_running_pump(self, now: float) -> None:
        # 1. Hard safety interlocks apply in every mode.
        if self._estop:
            self._stop_pump("estop", now)
            return
        if not self._float_ready():
            self._stop_pump("safety_sensor_disabled" if not (self._sensors["float"].get("enabled")) else "invalid_sensor", now)
            return
        if not self._water_available():
            self._stop_pump("low_water", now)
            return
        runtime_s = now - self._pump_started_mono
        if runtime_s >= float(self._auto_cfg["max_runtime_s"]):
            self._stop_pump("runtime_limit", now)
            return

        if self._mode == "manual":
            if self._lease_end_mono is not None and now >= self._lease_end_mono:
                self._stop_pump("lease_expired", now)
                return
            if now - self._last_host_contact_mono >= float(self._auto_cfg["manual_watchdog_s"]):
                self._stop_pump("watchdog", now)
                return
            return

        if self._mode == "auto":
            soil = self._readings["soil"]
            if not soil.get("enabled"):
                self._stop_pump("safety_sensor_disabled", now)
                return
            if not soil.get("ok"):
                self._stop_pump("invalid_sensor", now)
                return
            rain = self._readings["rain"]
            if not rain.get("enabled"):
                self._stop_pump("safety_sensor_disabled", now)
                return
            if not rain.get("ok"):
                self._stop_pump("invalid_sensor", now)
                return
            if rain.get("value") is True:
                self._stop_pump("rain_detected", now)
                return
            if soil.get("pct") is not None and float(soil["pct"]) >= float(self._auto_cfg["soil_threshold_pct"]):
                self._stop_pump("target_reached", now)
                return
            return

        if self._mode == "scheduled":
            if self._active_schedule_id is None or self._active_schedule_end_mono is None:
                self._stop_pump("schedule_cancelled", now)
                return
            if now >= self._active_schedule_end_mono:
                self._stop_pump("schedule_complete", now)
                return
            rain = self._readings["rain"]
            if not rain.get("enabled"):
                self._stop_pump("safety_sensor_disabled", now)
                return
            if not rain.get("ok"):
                self._stop_pump("invalid_sensor", now)
                return
            if rain.get("value") is True:
                self._stop_pump("rain_detected", now)
                return

    # ------------------------------------------------------------------
    # Telemetry
    # ------------------------------------------------------------------

    def _build_telemetry(self, now: float) -> dict[str, Any]:
        water = self._readings["water_ok"]
        rain = self._readings["rain"]
        low_water = bool(water.get("enabled") and water.get("ok") and water.get("value") is False)
        rain_detected = bool(rain.get("enabled") and rain.get("ok") and rain.get("value") is True)
        runtime_ms = 0
        lease_remaining_ms: Optional[int] = None
        if self._pump_on:
            runtime_ms = max(0, int((now - self._pump_started_mono) * 1000))
            if self._mode == "manual" and self._lease_end_mono is not None:
                lease_remaining_ms = max(0, int((self._lease_end_mono - now) * 1000))
        return {
            "type": "telemetry",
            "protocol": 1,
            "device_id": self.device_id,
            "seq": self._seq,
            "uptime_ms": self._uptime_ms(now),
            "mode": self._mode,
            "time_synced": self._time_synced,
            "pump": {
                "on": self._pump_on,
                "reason": self._pump_reason,
                "source": self._pump_source,
                "runtime_ms": runtime_ms,
                "lease_remaining_ms": lease_remaining_ms,
            },
            "estop": self._estop,
            "readings": copy.deepcopy(self._readings),
            "safety": {
                "low_water": low_water,
                "rain_detected": rain_detected,
                "runtime_limit_reached": self._runtime_latch,
                "invalid_sensor": self._invalid_sensor(),
                "auto_paused": self._operator_hold,
                "runtime_latched": self._runtime_latch,
                "max_runtime_s": int(self._auto_cfg["max_runtime_s"]),
            },
            "config_version": self._config_version,
        }

    async def _emit_telemetry(self, now: float) -> None:
        if not self._connected:
            return
        self._seq += 1
        self._last_telemetry_mono = now
        await self._emit(self._build_telemetry(now))

    async def tick(self, force_telemetry: bool = False) -> None:
        """Advance simulation physics and safety logic, then optionally emit telemetry."""
        if not self._connected:
            return
        now = self._clock()
        dt = max(0.0, now - self._last_tick_mono)
        self._last_tick_mono = now
        self._advance_physics(dt)
        self._evaluate(now)
        await self._flush_events()
        if force_telemetry or now - self._last_telemetry_mono >= 1.0:
            await self._emit_telemetry(now)

    # ------------------------------------------------------------------
    # Command handling
    # ------------------------------------------------------------------

    def _execute(self, command: str, args: dict[str, Any], now: float) -> _CmdResult:
        try:
            return self._dispatch(command, args, now)
        except _InvalidCommand as exc:
            return _CmdResult(False, exc.code, exc.message)

    def _dispatch(self, command: str, args: dict[str, Any], now: float) -> _CmdResult:
        if command == "ping":
            return _CmdResult(True, message="pong", emit=False)

        if command == "get_status":
            return _CmdResult(True, emit=True)

        if command == "set_time":
            local_epoch = _require_int(args, "local_epoch_s", 1_000_000_000, 4_000_000_000)
            tz_offset = _require_int(args, "tz_offset_min", -840, 840, default=0)
            self._local_epoch_base = float(local_epoch)
            self._time_sync_mono = now
            self._tz_offset_min = tz_offset
            self._time_synced = True
            logger.info("Simulated ESP32 time set (tz offset %s min)", tz_offset)
            return _CmdResult(True, message="Time synchronized", emit=True)

        if command == "set_mode":
            mode = args.get("mode")
            if mode not in {"auto", "manual", "scheduled"}:
                raise _InvalidCommand("invalid_args", "mode must be auto, manual, or scheduled")
            if mode != self._mode:
                if self._pump_on:
                    self._stop_pump("mode_changed", now)
                self._mode = mode
                self._operator_hold = False
                self._active_schedule_id = None
                self._active_schedule_end_mono = None
                self._lease_end_mono = None
                self._queue_event("mode_changed", {"mode": mode})
            return _CmdResult(True, message=f"Mode set to {mode}", emit=True)

        if command == "pump.start":
            lease = _require_int(args, "lease_s", 1, int(self._auto_cfg["max_runtime_s"]), default=60)
            if self._mode != "manual":
                raise _InvalidCommand("not_in_manual", "Switch to manual mode before starting the pump")
            if self._estop:
                raise _InvalidCommand("estop_active", "Emergency stop is active. Reset it before starting the pump")
            if self._runtime_latch:
                raise _InvalidCommand("runtime_limit_latched", "The runtime fault is latched. Reset faults first")
            if not self._float_ready():
                raise _InvalidCommand("invalid_water_sensor", "The low-water sensor is disabled or invalid; pump start is blocked")
            if not self._water_available():
                raise _InvalidCommand("low_water", "Water level is low; pump start is blocked")
            if self._pump_on:
                self._lease_s = lease
                self._lease_end_mono = now + lease
                return _CmdResult(True, message=f"Manual pump lease extended to {lease} s", emit=True)
            self._start_pump("manual", "manual_start", now, lease_s=lease)
            return _CmdResult(True, message=f"Pump started for {lease} s", emit=True)

        if command == "pump.stop":
            if self._mode == "auto":
                self._operator_hold = True
                if self._pump_on:
                    self._stop_pump("operator_stop", now)
                return _CmdResult(True, message="Automatic irrigation paused. Use resume_auto to continue.", emit=True)
            if self._mode == "scheduled":
                self._active_schedule_id = None
                self._active_schedule_end_mono = None
                if self._pump_on:
                    self._stop_pump("schedule_stopped", now)
                    return _CmdResult(True, message="Current schedule run stopped", emit=True)
                return _CmdResult(True, message="Pump is already off", emit=True)
            if self._pump_on:
                self._stop_pump("manual_stop", now)
                return _CmdResult(True, message="Pump stopped", emit=True)
            return _CmdResult(True, message="Pump is already off", emit=True)

        if command == "resume_auto":
            if self._mode != "auto":
                raise _InvalidCommand("not_in_auto", "Automatic control can be resumed only in automatic mode")
            if self._estop:
                raise _InvalidCommand("estop_active", "Reset emergency stop before resuming automatic mode")
            if self._runtime_latch:
                raise _InvalidCommand("runtime_limit_latched", "Reset the runtime fault before resuming automatic mode")
            self._operator_hold = False
            return _CmdResult(True, message="Automatic control resumed", emit=True)

        if command == "emergency_stop":
            was_active = self._estop
            self._estop = True
            if self._mode == "auto":
                self._operator_hold = True
            self._active_schedule_id = None
            self._active_schedule_end_mono = None
            if self._pump_on:
                self._stop_pump("estop", now)
            if not was_active:
                self._queue_event("estop", {})
            return _CmdResult(True, message="Emergency stop active. The pump is OFF.", emit=True)

        if command == "reset_emergency_stop":
            if self._pump_on:
                raise _InvalidCommand("pump_running", "The pump must be OFF before emergency stop is reset")
            was_active = self._estop
            self._estop = False
            if was_active:
                self._queue_event("estop_reset", {})
                return _CmdResult(True, message="Emergency stop cleared. The pump remains OFF.", emit=True)
            return _CmdResult(True, message="Emergency stop was not active", emit=True)

        if command == "reset_faults":
            if self._pump_on:
                raise _InvalidCommand("pump_running", "Stop the pump before resetting faults")
            had_fault = self._runtime_latch
            self._runtime_latch = False
            if had_fault:
                self._queue_event("faults_reset", {})
                return _CmdResult(True, message="Runtime fault reset. Use resume_auto or start the pump explicitly.", emit=True)
            return _CmdResult(True, message="No runtime fault was latched", emit=True)

        if command == "set_auto_config":
            try:
                cfg = AutoConfigUpdate.model_validate(args)
            except ValidationError as exc:
                first = exc.errors()[0] if exc.errors() else {"msg": "invalid configuration"}
                raise _InvalidCommand("invalid_args", str(first.get("msg", "invalid configuration"))) from exc
            self._auto_cfg = {
                "soil_threshold_pct": float(cfg.soil_threshold_pct),
                "hysteresis_pct": float(cfg.hysteresis_pct),
                "max_runtime_s": int(cfg.max_runtime_s),
                "min_off_s": int(cfg.min_off_s),
                "manual_watchdog_s": int(cfg.manual_watchdog_s),
            }
            self._config_version += 1
            self._queue_event("config_changed", {"section": "auto"})
            return _CmdResult(True, message="Automatic irrigation settings applied", emit=True)

        if command == "set_sensor_config":
            return self._set_sensor_config(args)

        if command == "set_calibration":
            dry = _require_int(args, "dry_raw", 0, 4095)
            wet = _require_int(args, "wet_raw", 0, 4095)
            try:
                validate_calibration_pair(dry, wet)
            except ValueError as exc:
                raise _InvalidCommand("invalid_calibration", str(exc)) from exc
            self._calibration = {"dry_raw": dry, "wet_raw": wet}
            self._config_version += 1
            self._queue_event("config_changed", {"section": "calibration"})
            return _CmdResult(True, message="Soil calibration applied", emit=True)

        if command == "clear_calibration":
            self._calibration = {"dry_raw": None, "wet_raw": None}
            self._config_version += 1
            self._queue_event("config_changed", {"section": "calibration"})
            return _CmdResult(True, message="Soil calibration cleared. Automatic irrigation needs calibration.", emit=True)

        if command == "set_schedules":
            return self._set_schedules(args, now)

        raise _InvalidCommand("unknown_command", f"Command '{command}' is not supported")

    def _set_sensor_config(self, args: dict[str, Any]) -> _CmdResult:
        incoming_sensors = args.get("sensors")
        incoming_relay = args.get("relay")
        if not isinstance(incoming_sensors, dict) or not isinstance(incoming_relay, dict):
            raise _InvalidCommand("invalid_args", "sensors and relay objects are required")

        new_sensors = copy.deepcopy(self._sensors)
        for sensor_id in SENSOR_IDS:
            incoming = incoming_sensors.get(sensor_id)
            if not isinstance(incoming, dict):
                raise _InvalidCommand("invalid_args", f"sensors.{sensor_id} is required")
            current = new_sensors[sensor_id]
            if "enabled" in incoming:
                if not isinstance(incoming["enabled"], bool):
                    raise _InvalidCommand("invalid_args", f"sensors.{sensor_id}.enabled must be true or false")
                current["enabled"] = incoming["enabled"]
            if "gpio" in incoming:
                gpio = incoming["gpio"]
                if gpio is not None and (isinstance(gpio, bool) or not isinstance(gpio, int) or not 0 <= gpio <= 39):
                    raise _InvalidCommand("invalid_args", f"sensors.{sensor_id}.gpio must be null or 0..39")
                current["gpio"] = gpio
            if sensor_id == "flow" and "pulses_per_litre" in incoming:
                pulses = incoming["pulses_per_litre"]
                if isinstance(pulses, bool) or not isinstance(pulses, (int, float)) or not float(pulses).is_integer():
                    raise _InvalidCommand("invalid_args", "sensors.flow.pulses_per_litre must be an integer")
                pulses_int = int(pulses)
                if not 0 <= pulses_int <= 1_000_000:
                    raise _InvalidCommand("invalid_args", "sensors.flow.pulses_per_litre must be 0..1000000")
                current["pulses_per_litre"] = pulses_int

        relay_gpio = incoming_relay.get("gpio", self._relay.get("gpio"))
        if isinstance(relay_gpio, bool) or not isinstance(relay_gpio, int) or not 0 <= relay_gpio <= 39:
            raise _InvalidCommand("invalid_args", "relay.gpio must be 0..39")
        active_low = incoming_relay.get("active_low", self._relay.get("active_low"))
        if not isinstance(active_low, bool):
            raise _InvalidCommand("invalid_args", "relay.active_low must be true or false")
        new_relay = {"gpio": relay_gpio, "active_low": active_low}

        try:
            validate_pin_map(new_sensors, new_relay)
        except ValueError as exc:
            raise _InvalidCommand("invalid_config", str(exc)) from exc

        self._sensors = new_sensors
        self._relay = new_relay
        self._config_version += 1
        self._queue_event("config_changed", {"section": "sensors"})
        return _CmdResult(True, message="Sensor and relay configuration applied", emit=True)

    def _set_schedules(self, args: dict[str, Any], now: float) -> _CmdResult:
        incoming = args.get("schedules")
        if not isinstance(incoming, list):
            raise _InvalidCommand("invalid_args", "schedules must be a list")
        if len(incoming) > MAX_SCHEDULES:
            raise _InvalidCommand("invalid_args", f"At most {MAX_SCHEDULES} schedules are supported")
        normalized: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in incoming:
            if not isinstance(item, dict):
                raise _InvalidCommand("invalid_args", "Each schedule must be an object")
            schedule_id = item.get("id")
            if not isinstance(schedule_id, str) or not schedule_id or len(schedule_id) > 36:
                raise _InvalidCommand("invalid_args", "Each schedule needs an id of 1..36 characters")
            if schedule_id in seen:
                raise _InvalidCommand("duplicate_schedule_id", f"Duplicate schedule id: {schedule_id}")
            seen.add(schedule_id)
            data = {
                "name": item.get("name"),
                "enabled": item.get("enabled", True),
                "start_time": item.get("start_time"),
                "days": item.get("days"),
                "duration_s": item.get("duration_s"),
            }
            try:
                validated = ScheduleBase.model_validate(data)
            except ValidationError as exc:
                first = exc.errors()[0] if exc.errors() else {"msg": "invalid schedule"}
                location = ".".join(str(part) for part in first.get("loc", ()))
                raise _InvalidCommand(
                    "invalid_args", f"Schedule {schedule_id} ({location}): {first.get('msg', 'invalid')}"
                ) from exc
            if validated.duration_s > int(self._auto_cfg["max_runtime_s"]):
                raise _InvalidCommand(
                    "schedule_too_long",
                    f"Schedule duration {validated.duration_s}s exceeds the maximum pump runtime {int(self._auto_cfg['max_runtime_s'])}s",
                )
            normalized.append({"id": schedule_id, **validated.model_dump()})

        self._schedules = normalized
        still_active = any(
            schedule["id"] == self._active_schedule_id and schedule["enabled"] for schedule in normalized
        )
        if self._active_schedule_id is not None and not still_active:
            self._active_schedule_id = None
            self._active_schedule_end_mono = None
            if self._pump_on and self._mode == "scheduled":
                self._stop_pump("schedule_cancelled", now)
        self._queue_event("schedules_changed", {"count": len(normalized)})
        return _CmdResult(True, message=f"{len(normalized)} schedule(s) saved on device", emit=True)
