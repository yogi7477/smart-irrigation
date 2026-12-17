"""Desired device configuration: auto rules, sensor pins/enables, calibration, relay."""

from __future__ import annotations

import copy
import json
from typing import Any, Optional

from app.database.session import Database
from app.models.db_models import DeviceConfig, ScheduleRecord, SensorCalibration
from app.models.schemas import AutoConfigUpdate, RelayConfigUpdate, SensorUpdate
from app.sensors.calibration import is_calibration_valid, validate_calibration_pair
from app.sensors.pinmap import SENSOR_IDS, validate_pin_map
from app.time_utils import to_iso, utcnow

DEVICE_ID = "esp32-irrigation"

DEFAULT_AUTO = {
    "soil_threshold_pct": 35.0,
    "hysteresis_pct": 5.0,
    "max_runtime_s": 600,
    "min_off_s": 30,
    "manual_watchdog_s": 5,
}
DEFAULT_RELAY = {"gpio": 33, "active_low": True}

# Confirmed Plan A defaults for the 30-pin ESP32 DevKit V1.
DEFAULT_SENSOR_ROWS: list[dict[str, Any]] = [
    {"sensor_id": "soil", "label": "Soil Moisture", "sensor_type": "Capacitive analog", "enabled": True, "gpio": 34, "unit": "%"},
    {"sensor_id": "dht22", "label": "DHT22 Temperature & Humidity", "sensor_type": "DHT22 digital", "enabled": True, "gpio": 27, "unit": "°C / %RH"},
    {"sensor_id": "float", "label": "Float Switch", "sensor_type": "Digital switch", "enabled": True, "gpio": 26, "unit": "water state"},
    {"sensor_id": "rain", "label": "Rain Sensor", "sensor_type": "Digital rain module", "enabled": True, "gpio": 25, "unit": "rain state"},
    {"sensor_id": "flow", "label": "Water Flow Sensor", "sensor_type": "Pulse flow sensor (optional)", "enabled": False, "gpio": None, "unit": "L/min", "pulses_per_litre": 0},
]


def _extra(row: SensorCalibration) -> dict[str, Any]:
    try:
        data = json.loads(row.extra_json or "{}")
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _sensor_public(row: SensorCalibration) -> dict[str, Any]:
    public: dict[str, Any] = {
        "id": row.sensor_id,
        "label": row.label,
        "sensor_type": row.sensor_type,
        "enabled": bool(row.enabled),
        "gpio": row.gpio,
        "unit": row.unit,
        "updated_at": to_iso(row.updated_at),
    }
    if row.sensor_id == "soil":
        public.update(
            {
                "dry_raw": row.dry_raw,
                "wet_raw": row.wet_raw,
                "calibrated": is_calibration_valid(row.dry_raw, row.wet_raw),
                "calibrated_at": to_iso(row.calibrated_at),
            }
        )
    if row.sensor_id == "flow":
        public["pulses_per_litre"] = int(_extra(row).get("pulses_per_litre") or 0)
    return public


class ConfigService:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Seed and read
    # ------------------------------------------------------------------

    def ensure_seed(self) -> None:
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            if device is None:
                device = DeviceConfig(
                    device_id=DEVICE_ID,
                    auto_json=json.dumps(DEFAULT_AUTO),
                    relay_json=json.dumps(DEFAULT_RELAY),
                    version=1,
                    updated_at=utcnow(),
                    confirmed_at=None,
                )
                session.add(device)
            existing = {row.sensor_id for row in session.query(SensorCalibration).all()}
            for item in DEFAULT_SENSOR_ROWS:
                if item["sensor_id"] in existing:
                    continue
                extra: dict[str, Any] = {}
                if "pulses_per_litre" in item:
                    extra["pulses_per_litre"] = item["pulses_per_litre"]
                session.add(
                    SensorCalibration(
                        sensor_id=item["sensor_id"],
                        label=item["label"],
                        sensor_type=item["sensor_type"],
                        enabled=bool(item["enabled"]),
                        gpio=item.get("gpio"),
                        unit=item["unit"],
                        dry_raw=None,
                        wet_raw=None,
                        calibrated_at=None,
                        extra_json=json.dumps(extra),
                        updated_at=utcnow(),
                    )
                )

    def get_public_config(self) -> dict[str, Any]:
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            rows = {row.sensor_id: row for row in session.query(SensorCalibration).all()}
            if device is None:
                raise RuntimeError("Device configuration is not initialized")
            sensors = {sid: _sensor_public(rows[sid]) for sid in SENSOR_IDS if sid in rows}
            soil = sensors.get("soil", {})
            return {
                "device_id": DEVICE_ID,
                "version": int(device.version),
                "updated_at": to_iso(device.updated_at),
                "confirmed_at": to_iso(device.confirmed_at),
                "auto": json.loads(device.auto_json or "{}"),
                "relay": json.loads(device.relay_json or "{}"),
                "sensors": sensors,
                "calibration": {
                    "soil": {
                        "dry_raw": soil.get("dry_raw"),
                        "wet_raw": soil.get("wet_raw"),
                        "calibrated": bool(soil.get("calibrated")),
                        "calibrated_at": soil.get("calibrated_at"),
                    }
                },
            }

    def get_auto_config(self) -> dict[str, Any]:
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            return json.loads(device.auto_json) if device is not None else copy.deepcopy(DEFAULT_AUTO)

    def get_device_sensor_config(self) -> dict[str, Any]:
        payload = self.get_sensor_config_from_public(self.get_public_config())
        return payload

    @staticmethod
    def get_sensor_config_from_public(config: dict[str, Any]) -> dict[str, Any]:
        sensors: dict[str, Any] = {}
        for sid in SENSOR_IDS:
            item = config["sensors"][sid]
            entry: dict[str, Any] = {"enabled": bool(item["enabled"]), "gpio": item.get("gpio")}
            if sid == "flow":
                entry["pulses_per_litre"] = int(item.get("pulses_per_litre") or 0)
            sensors[sid] = entry
        return {
            "sensors": sensors,
            "relay": {
                "gpio": int(config["relay"]["gpio"]),
                "active_low": bool(config["relay"]["active_low"]),
            },
        }

    def get_calibration(self) -> dict[str, Any]:
        public = self.get_public_config()["calibration"]["soil"]
        return dict(public)

    def snapshot(self) -> dict[str, Any]:
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            sensors = session.query(SensorCalibration).all()
            return {
                "device": {
                    "auto_json": device.auto_json,
                    "relay_json": device.relay_json,
                    "version": device.version,
                    "updated_at": device.updated_at,
                    "confirmed_at": device.confirmed_at,
                },
                "sensors": [
                    {
                        "sensor_id": row.sensor_id,
                        "enabled": row.enabled,
                        "gpio": row.gpio,
                        "dry_raw": row.dry_raw,
                        "wet_raw": row.wet_raw,
                        "calibrated_at": row.calibrated_at,
                        "extra_json": row.extra_json,
                        "updated_at": row.updated_at,
                    }
                    for row in sensors
                ],
            }

    def restore(self, snapshot: dict[str, Any]) -> None:
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            if device is None:
                device = DeviceConfig(device_id=DEVICE_ID)
                session.add(device)
            device.auto_json = snapshot["device"]["auto_json"]
            device.relay_json = snapshot["device"]["relay_json"]
            device.version = snapshot["device"]["version"]
            device.updated_at = snapshot["device"]["updated_at"]
            device.confirmed_at = snapshot["device"]["confirmed_at"]
            for item in snapshot["sensors"]:
                row = session.get(SensorCalibration, item["sensor_id"])
                if row is None:
                    continue
                row.enabled = item["enabled"]
                row.gpio = item["gpio"]
                row.dry_raw = item["dry_raw"]
                row.wet_raw = item["wet_raw"]
                row.calibrated_at = item["calibrated_at"]
                row.extra_json = item["extra_json"]
                row.updated_at = item["updated_at"]

    def mark_confirmed(self) -> None:
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            if device is not None:
                device.confirmed_at = utcnow()
                device.updated_at = utcnow()

    def _bump_version(self, session) -> None:
        device = session.get(DeviceConfig, DEVICE_ID)
        device.version = int(device.version) + 1
        device.updated_at = utcnow()

    # ------------------------------------------------------------------
    # Updates (called before device sync; context rolls back on device rejection)
    # ------------------------------------------------------------------

    def update_sensor(self, sensor_id: str, update: SensorUpdate) -> dict[str, Any]:
        if sensor_id not in SENSOR_IDS:
            raise ValueError(f"Unknown sensor: {sensor_id}")
        public = self.get_public_config()
        candidate = self.get_sensor_config_from_public(public)
        sensor = candidate["sensors"][sensor_id]

        fields_set = update.model_fields_set
        if "enabled" in fields_set and update.enabled is not None:
            sensor["enabled"] = bool(update.enabled)
        if "gpio" in fields_set:
            sensor["gpio"] = update.gpio
        if sensor_id == "flow" and "pulses_per_litre" in fields_set and update.pulses_per_litre is not None:
            sensor["pulses_per_litre"] = int(update.pulses_per_litre)
        if sensor_id != "flow" and sensor.get("gpio") is None:
            raise ValueError(f"GPIO is required for {public['sensors'][sensor_id]['label']}")

        validate_pin_map(candidate["sensors"], candidate["relay"])

        with self.db.session() as session:
            row = session.get(SensorCalibration, sensor_id)
            row.enabled = bool(sensor["enabled"])
            row.gpio = sensor.get("gpio")
            if sensor_id == "flow":
                extra = _extra(row)
                extra["pulses_per_litre"] = int(sensor.get("pulses_per_litre") or 0)
                row.extra_json = json.dumps(extra)
            row.updated_at = utcnow()
            self._bump_version(session)
        return self.get_public_config()

    def update_auto(self, update: AutoConfigUpdate) -> dict[str, Any]:
        new_auto = update.model_dump()
        with self.db.session() as session:
            too_long = (
                session.query(ScheduleRecord)
                .filter(ScheduleRecord.enabled.is_(True), ScheduleRecord.duration_s > new_auto["max_runtime_s"])
                .order_by(ScheduleRecord.duration_s.desc())
                .first()
            )
            if too_long is not None:
                raise ValueError(
                    f"Maximum runtime cannot be lower than enabled schedule '{too_long.name}' ({too_long.duration_s}s). Edit that schedule first."
                )
            device = session.get(DeviceConfig, DEVICE_ID)
            device.auto_json = json.dumps(new_auto)
            self._bump_version(session)
        return self.get_public_config()

    def update_relay(self, update: RelayConfigUpdate) -> dict[str, Any]:
        public = self.get_public_config()
        candidate = self.get_sensor_config_from_public(public)
        candidate["relay"] = {"gpio": int(update.gpio), "active_low": bool(update.active_low)}
        validate_pin_map(candidate["sensors"], candidate["relay"])
        with self.db.session() as session:
            device = session.get(DeviceConfig, DEVICE_ID)
            device.relay_json = json.dumps(candidate["relay"])
            self._bump_version(session)
        return self.get_public_config()

    def apply_soil_calibration(self, dry_raw: int, wet_raw: int) -> dict[str, Any]:
        validate_calibration_pair(dry_raw, wet_raw)
        with self.db.session() as session:
            row = session.get(SensorCalibration, "soil")
            row.dry_raw = int(dry_raw)
            row.wet_raw = int(wet_raw)
            row.calibrated_at = utcnow()
            row.updated_at = utcnow()
            self._bump_version(session)
        return self.get_public_config()

    def clear_soil_calibration(self) -> dict[str, Any]:
        with self.db.session() as session:
            row = session.get(SensorCalibration, "soil")
            row.dry_raw = None
            row.wet_raw = None
            row.calibrated_at = None
            row.updated_at = utcnow()
            self._bump_version(session)
        return self.get_public_config()

    # ------------------------------------------------------------------
    # App settings
    # ------------------------------------------------------------------

    def get_app_settings(self) -> dict[str, Any]:
        from app.models.db_models import AppSetting

        defaults = {"theme": "dark"}
        with self.db.session() as session:
            rows = {row.key: row for row in session.query(AppSetting).all()}
            for key, value in defaults.items():
                if key not in rows:
                    session.add(AppSetting(key=key, value_json=json.dumps(value), updated_at=utcnow()))
                else:
                    try:
                        defaults[key] = json.loads(rows[key].value_json)
                    except Exception:
                        pass
        return defaults

    def set_app_setting(self, key: str, value: Any) -> dict[str, Any]:
        from app.models.db_models import AppSetting

        with self.db.session() as session:
            row = session.get(AppSetting, key)
            if row is None:
                row = AppSetting(key=key, value_json=json.dumps(value), updated_at=utcnow())
                session.add(row)
            else:
                row.value_json = json.dumps(value)
                row.updated_at = utcnow()
        return self.get_app_settings()
