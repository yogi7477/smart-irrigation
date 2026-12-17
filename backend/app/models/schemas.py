"""Pydantic schemas for the device protocol and the HTTP API."""

from __future__ import annotations

import json
import re
from datetime import date
from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator, model_validator

from app.communication.errors import ProtocolError


class Model(BaseModel):
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)


# ---------------------------------------------------------------------------
# Device protocol: device -> desktop
# ---------------------------------------------------------------------------


class SoilReading(Model):
    enabled: bool
    ok: bool
    raw: Optional[int] = Field(default=None, ge=0, le=4095)
    pct: Optional[float] = Field(default=None, ge=0, le=100)
    gpio: Optional[int] = Field(default=None, ge=0, le=39)
    error: Optional[str] = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_values_when_ok(self) -> "SoilReading":
        if self.enabled and self.ok and (self.raw is None or self.pct is None):
            raise ValueError("A valid soil reading must include raw and pct values")
        return self


class TemperatureReading(Model):
    enabled: bool
    ok: bool
    value: Optional[float] = Field(default=None, ge=-40, le=80)
    gpio: Optional[int] = Field(default=None, ge=0, le=39)
    error: Optional[str] = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_values_when_ok(self) -> "TemperatureReading":
        if self.enabled and self.ok and self.value is None:
            raise ValueError("A valid temperature reading must include a value")
        return self


class HumidityReading(Model):
    enabled: bool
    ok: bool
    value: Optional[float] = Field(default=None, ge=0, le=100)
    gpio: Optional[int] = Field(default=None, ge=0, le=39)
    error: Optional[str] = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_values_when_ok(self) -> "HumidityReading":
        if self.enabled and self.ok and self.value is None:
            raise ValueError("A valid humidity reading must include a value")
        return self


class BoolReading(Model):
    enabled: bool
    ok: bool
    value: Optional[bool] = None
    gpio: Optional[int] = Field(default=None, ge=0, le=39)
    error: Optional[str] = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_values_when_ok(self) -> "BoolReading":
        if self.enabled and self.ok and self.value is None:
            raise ValueError("A valid boolean reading must include a value")
        return self


class FlowReading(Model):
    enabled: bool
    ok: bool
    value_lpm: Optional[float] = Field(default=None, ge=0, le=1000)
    total_l: Optional[float] = Field(default=None, ge=0)
    gpio: Optional[int] = Field(default=None, ge=0, le=39)
    error: Optional[str] = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def check_values_when_ok(self) -> "FlowReading":
        if self.enabled and self.ok and (self.value_lpm is None or self.total_l is None):
            raise ValueError("A valid flow reading must include value_lpm and total_l")
        return self


class Readings(Model):
    soil: SoilReading
    temperature_c: TemperatureReading
    humidity_pct: HumidityReading
    rain: BoolReading
    water_ok: BoolReading
    flow: FlowReading


class PumpState(Model):
    on: bool
    reason: str = Field(min_length=1, max_length=64)
    source: Optional[str] = Field(default=None, max_length=32)
    runtime_ms: int = Field(default=0, ge=0)
    lease_remaining_ms: Optional[int] = Field(default=None, ge=0)


class SafetyState(Model):
    low_water: bool = False
    rain_detected: bool = False
    runtime_limit_reached: bool = False
    invalid_sensor: bool = False
    auto_paused: bool = False
    runtime_latched: bool = False
    max_runtime_s: int = Field(default=600, ge=5, le=3600)


class TelemetryMessage(Model):
    type: Literal["telemetry"]
    protocol: Literal[1] = 1
    device_id: str = Field(min_length=1, max_length=64)
    seq: int = Field(ge=0)
    uptime_ms: int = Field(ge=0)
    mode: Literal["auto", "manual", "scheduled"]
    time_synced: bool = False
    pump: PumpState
    estop: bool
    readings: Readings
    safety: SafetyState
    config_version: int = Field(default=0, ge=0)


class AckMessage(Model):
    type: Literal["ack"]
    protocol: Literal[1] = 1
    id: str = Field(min_length=1, max_length=64)
    cmd: str = Field(min_length=1, max_length=48)
    ok: bool
    error: Optional[str] = Field(default=None, max_length=64)
    message: Optional[str] = Field(default=None, max_length=300)


class EventMessage(Model):
    type: Literal["event"]
    protocol: Literal[1] = 1
    event: str = Field(min_length=1, max_length=64)
    at_ms: int = Field(ge=0)
    detail: dict[str, Any] = Field(default_factory=dict)


DeviceMessage = Annotated[
    Union[TelemetryMessage, AckMessage, EventMessage], Field(discriminator="type")
]
_device_adapter: TypeAdapter[DeviceMessage] = TypeAdapter(DeviceMessage)

MAX_MESSAGE_BYTES = 8192


def parse_device_message(raw: str) -> tuple[str, Union[TelemetryMessage, AckMessage, EventMessage]]:
    """Parse and validate one JSON device message. Raises ProtocolError on bad input."""
    if not isinstance(raw, str):
        raise ProtocolError("invalid_message", "Message must be text")
    if len(raw.encode("utf-8", errors="replace")) > MAX_MESSAGE_BYTES:
        raise ProtocolError("message_too_large", "Device message exceeded the size limit")
    text = raw.strip()
    if not text:
        raise ProtocolError("empty_message", "Device message is empty")
    try:
        payload = json.loads(text)
    except json.JSONDecodeError as exc:
        raise ProtocolError("invalid_json", f"Device message is not valid JSON: {exc.msg}") from exc
    if not isinstance(payload, dict):
        raise ProtocolError("invalid_envelope", "Device message must be a JSON object")
    if payload.get("type") not in {"telemetry", "ack", "event"}:
        raise ProtocolError("unknown_message_type", "Device message type is not supported")
    if payload.get("protocol") not in {None, 1}:
        raise ProtocolError("unsupported_protocol", "Device protocol version is not supported")
    try:
        message = _device_adapter.validate_python(payload)
    except ValidationError as exc:
        first = exc.errors()[0] if exc.errors() else {"loc": (), "msg": "validation failed"}
        location = ".".join(str(part) for part in first.get("loc", ())) or "message"
        raise ProtocolError(
            "invalid_payload", f"Invalid {payload.get('type')} payload at {location}: {first.get('msg')}"
        ) from exc
    return message.type, message


def encode_message(payload: dict[str, Any]) -> str:
    return json.dumps(payload, separators=(",", ":"), ensure_ascii=False)


# ---------------------------------------------------------------------------
# HTTP API schemas
# ---------------------------------------------------------------------------


class ConnectRequest(Model):
    transport: Literal["serial", "ble"]
    port: Optional[str] = Field(default=None, max_length=64)
    address: Optional[str] = Field(default=None, max_length=128)


class CommandRequest(Model):
    cmd: str = Field(min_length=1, max_length=48)
    args: dict[str, Any] = Field(default_factory=dict)


class SensorUpdate(Model):
    enabled: Optional[bool] = None
    gpio: Optional[int] = Field(default=None, ge=0, le=39)
    pulses_per_litre: Optional[int] = Field(default=None, ge=0, le=1_000_000)


class AutoConfigUpdate(Model):
    soil_threshold_pct: float = Field(ge=5, le=95)
    hysteresis_pct: float = Field(ge=1, le=30)
    max_runtime_s: int = Field(ge=5, le=3600)
    min_off_s: int = Field(ge=0, le=3600)
    manual_watchdog_s: int = Field(ge=3, le=60)

    @model_validator(mode="after")
    def check_thresholds(self) -> "AutoConfigUpdate":
        if self.soil_threshold_pct - self.hysteresis_pct < 5:
            raise ValueError("threshold minus hysteresis must be at least 5%")
        return self


class RelayConfigUpdate(Model):
    gpio: int = Field(ge=0, le=39)
    active_low: bool


class CalibrationRecordRequest(Model):
    sample: Literal["dry", "wet"]


def _validate_days(value: Any) -> list[int]:
    if not isinstance(value, list) or not value:
        raise ValueError("Select at least one day")
    days: list[int] = []
    for item in value:
        if isinstance(item, bool) or not isinstance(item, int) or not 1 <= item <= 7:
            raise ValueError("Days must be ISO weekdays: 1=Mon ... 7=Sun")
        if item not in days:
            days.append(item)
    return sorted(days)


class ScheduleBase(Model):
    name: str = Field(min_length=1, max_length=80)
    enabled: bool = True
    start_time: str
    days: list[int]
    duration_s: int = Field(ge=5, le=3600)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Schedule name is required")
        return cleaned

    @field_validator("start_time")
    @classmethod
    def check_time(cls, value: str) -> str:
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", value):
            raise ValueError("start_time must be HH:MM in 24-hour time")
        return value

    @field_validator("days", mode="before")
    @classmethod
    def check_days(cls, value: Any) -> list[int]:
        return _validate_days(value)


class ScheduleCreate(ScheduleBase):
    pass


class ScheduleUpdate(ScheduleBase):
    pass


class SimulationEnvironmentUpdate(Model):
    soil_pct: Optional[float] = Field(default=None, ge=0, le=100)
    temperature_c: Optional[float] = Field(default=None, ge=-10, le=50)
    humidity_pct: Optional[float] = Field(default=None, ge=0, le=100)
    rain: Optional[bool] = None
    water_ok: Optional[bool] = None
    faults: Optional[dict[str, bool]] = None


class AppSettingsUpdate(Model):
    theme: Literal["light", "dark"]


class PreferencesUpdate(Model):
    theme: Optional[Literal["light", "dark"]] = None


# ---------------------------------------------------------------------------
# Accounts, roles, and farm lands
# ---------------------------------------------------------------------------

USERNAME_PATTERN = re.compile(r"^[A-Za-z0-9_.-]{3,24}$")


def _clean_username(value: str) -> str:
    cleaned = str(value or "").strip().lower()
    if not USERNAME_PATTERN.fullmatch(cleaned):
        raise ValueError("Username must be 3 to 24 characters: letters, numbers, dots, dashes, or underscores")
    return cleaned


def _check_password(value: str) -> str:
    password = str(value or "")
    if len(password) < 8:
        raise ValueError("Password must be at least 8 characters")
    if len(password) > 128:
        raise ValueError("Password must be 128 characters or fewer")
    return password


class RegisterRequest(Model):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)

    @field_validator("username")
    @classmethod
    def valid_username(cls, value: str) -> str:
        return _clean_username(value)

    @field_validator("password")
    @classmethod
    def valid_password(cls, value: str) -> str:
        return _check_password(value)


class LoginRequest(Model):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)
    portal: Literal["farmer", "admin"] = "farmer"

    @field_validator("username")
    @classmethod
    def clean_login_username(cls, value: str) -> str:
        cleaned = str(value or "").strip().lower()
        if not cleaned:
            raise ValueError("Enter your username")
        return cleaned

    @field_validator("password")
    @classmethod
    def nonempty_password(cls, value: str) -> str:
        if not str(value or ""):
            raise ValueError("Enter your password")
        return value


class FarmerWaterRequest(Model):
    action: Literal["start", "stop", "auto"]
    minutes: int = Field(default=5, ge=1, le=10)


class FarmLandBase(Model):
    name: str = Field(min_length=1, max_length=80)
    crop: str = Field(min_length=1, max_length=60)
    area_acres: float = Field(gt=0, le=100000)
    location: str = Field(default="", max_length=120)
    soil_type: str = Field(default="", max_length=60)
    water_source: str = Field(default="", max_length=60)
    planting_date: Optional[date] = None
    notes: str = Field(default="", max_length=500)

    @field_validator("name", "crop", mode="before")
    @classmethod
    def clean_required_text(cls, value: Any) -> str:
        cleaned = str(value or "").strip()
        if not cleaned:
            raise ValueError("This field is required")
        return cleaned

    @field_validator("location", "soil_type", "water_source", "notes", mode="before")
    @classmethod
    def clean_optional_text(cls, value: Any) -> str:
        return str(value or "").strip()

    @field_validator("planting_date")
    @classmethod
    def planted_not_in_future(cls, value: Optional[date]) -> Optional[date]:
        if value is not None and value > date.today():
            raise ValueError("Planting date cannot be in the future")
        return value


class FarmLandCreate(FarmLandBase):
    owner_username: Optional[str] = Field(default=None, max_length=64)

    @field_validator("owner_username")
    @classmethod
    def clean_owner(cls, value: Optional[str]) -> Optional[str]:
        cleaned = str(value or "").strip().lower()
        return cleaned or None


class FarmLandUpdate(FarmLandBase):
    pass
