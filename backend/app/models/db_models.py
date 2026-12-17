"""SQLAlchemy database models for persistent storage."""

from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base
from app.time_utils import utcnow


class SensorReading(Base):
    __tablename__ = "sensor_readings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    source: Mapped[str] = mapped_column(String(16), index=True)  # hardware | simulation
    transport: Mapped[str] = mapped_column(String(16))  # serial | ble | simulation
    device_id: Mapped[str] = mapped_column(String(64), default="esp32-irrigation")

    soil_raw: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    soil_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    soil_valid: Mapped[bool] = mapped_column(Boolean, default=False)

    temperature_c: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    temperature_valid: Mapped[bool] = mapped_column(Boolean, default=False)
    humidity_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    humidity_valid: Mapped[bool] = mapped_column(Boolean, default=False)

    rain: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    rain_valid: Mapped[bool] = mapped_column(Boolean, default=False)
    water_ok: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    water_valid: Mapped[bool] = mapped_column(Boolean, default=False)

    flow_lpm: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    flow_total_l: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    flow_valid: Mapped[bool] = mapped_column(Boolean, default=False)

    mode: Mapped[str] = mapped_column(String(16), default="auto")
    pump_on: Mapped[bool] = mapped_column(Boolean, default=False)
    raw_json: Mapped[str] = mapped_column(Text, default="{}")


class IrrigationSession(Base):
    __tablename__ = "irrigation_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    started_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    duration_s: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    trigger: Mapped[str] = mapped_column(String(32), default="unknown")
    mode: Mapped[str] = mapped_column(String(16), default="auto")
    stop_reason: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    water_l: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    source: Mapped[str] = mapped_column(String(16), index=True)
    transport: Mapped[str] = mapped_column(String(16), default="serial")
    end_confirmed: Mapped[bool] = mapped_column(Boolean, default=True)
    flow_start_total_l: Mapped[Optional[float]] = mapped_column(Float, nullable=True)


class PumpEvent(Base):
    __tablename__ = "pump_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    on: Mapped[bool] = mapped_column(Boolean)
    reason: Mapped[str] = mapped_column(String(64), default="unknown")
    origin: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)  # auto | manual | schedule
    mode: Mapped[str] = mapped_column(String(16), default="auto")
    source: Mapped[str] = mapped_column(String(16), index=True)
    command_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class DeviceConfig(Base):
    __tablename__ = "device_configs"

    device_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    auto_json: Mapped[str] = mapped_column(Text, default="{}")
    relay_json: Mapped[str] = mapped_column(Text, default="{}")
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class SensorCalibration(Base):
    __tablename__ = "sensor_calibrations"

    sensor_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    label: Mapped[str] = mapped_column(String(80))
    sensor_type: Mapped[str] = mapped_column(String(64))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    gpio: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    unit: Mapped[str] = mapped_column(String(32), default="")
    dry_raw: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    wet_raw: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    calibrated_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    extra_json: Mapped[str] = mapped_column(Text, default="{}")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ScheduleRecord(Base):
    __tablename__ = "schedules"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    start_time: Mapped[str] = mapped_column(String(5))  # HH:MM local
    days_json: Mapped[str] = mapped_column(Text, default="[]")  # ISO weekdays 1..7
    duration_s: Mapped[int] = mapped_column(Integer, default=60)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    device_synced: Mapped[bool] = mapped_column(Boolean, default=False)


class NotificationRecord(Base):
    __tablename__ = "notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    level: Mapped[str] = mapped_column(String(16), default="info")  # info | warning | danger | success
    kind: Mapped[str] = mapped_column(String(48), index=True)
    title: Mapped[str] = mapped_column(String(120))
    message: Mapped[str] = mapped_column(Text, default="")
    read: Mapped[bool] = mapped_column(Boolean, default=False)
    source: Mapped[str] = mapped_column(String(16), default="system")
    dedupe_key: Mapped[Optional[str]] = mapped_column(String(120), nullable=True, index=True)
    data_json: Mapped[str] = mapped_column(Text, default="{}")


class AppSetting(Base):
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, default="null")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class ErrorLog(Base):
    __tablename__ = "error_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    component: Mapped[str] = mapped_column(String(48))
    code: Mapped[str] = mapped_column(String(64))
    message: Mapped[str] = mapped_column(Text)
    detail_json: Mapped[str] = mapped_column(Text, default="{}")


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(32))
    username_lower: Mapped[str] = mapped_column(String(32), unique=True, index=True)
    role: Mapped[str] = mapped_column(String(16), default="farmer", index=True)  # farmer | admin
    password_salt: Mapped[str] = mapped_column(String(64))
    password_hash: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class UserSession(Base):
    __tablename__ = "user_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(DateTime, index=True)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)


class FarmLand(Base):
    __tablename__ = "farm_lands"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    owner_user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    crop: Mapped[str] = mapped_column(String(60))
    area_acres: Mapped[float] = mapped_column(Float)
    location: Mapped[str] = mapped_column(String(120), default="")
    soil_type: Mapped[str] = mapped_column(String(60), default="")
    water_source: Mapped[str] = mapped_column(String(60), default="")
    planting_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
