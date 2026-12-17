"""Historical analytics: time series, daily/weekly reports, sessions, and pump events."""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from sqlalchemy import func, select

from app.communication.errors import AppError
from app.database.session import Database
from app.models.db_models import ErrorLog, IrrigationSession, PumpEvent, SensorReading
from app.time_utils import local_now, parse_iso, to_iso, utcnow

SOURCES = {"hardware", "simulation"}


def validate_source(source: str) -> str:
    if source not in SOURCES:
        raise AppError("source must be 'hardware' or 'simulation'", code="invalid_source", status_code=400)
    return source


def _iso_utc_from_aware(value: datetime) -> datetime:
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def session_to_dict(row: IrrigationSession) -> dict[str, Any]:
    return {
        "id": row.id,
        "started_at": to_iso(row.started_at),
        "ended_at": to_iso(row.ended_at),
        "duration_s": row.duration_s,
        "trigger": row.trigger,
        "mode": row.mode,
        "stop_reason": row.stop_reason,
        "water_l": row.water_l,
        "source": row.source,
        "transport": row.transport,
        "end_confirmed": bool(row.end_confirmed),
        "is_open": row.ended_at is None,
    }


def event_to_dict(row: PumpEvent) -> dict[str, Any]:
    return {
        "id": row.id,
        "at": to_iso(row.at),
        "on": bool(row.on),
        "reason": row.reason,
        "origin": row.origin,
        "mode": row.mode,
        "source": row.source,
    }


def reading_to_dict(row: SensorReading) -> dict[str, Any]:
    return {
        "id": row.id,
        "recorded_at": to_iso(row.recorded_at),
        "source": row.source,
        "transport": row.transport,
        "device_id": row.device_id,
        "soil_raw": row.soil_raw,
        "soil_pct": row.soil_pct,
        "soil_valid": bool(row.soil_valid),
        "temperature_c": row.temperature_c,
        "temperature_valid": bool(row.temperature_valid),
        "humidity_pct": row.humidity_pct,
        "humidity_valid": bool(row.humidity_valid),
        "rain": row.rain,
        "rain_valid": bool(row.rain_valid),
        "water_ok": row.water_ok,
        "water_valid": bool(row.water_valid),
        "flow_lpm": row.flow_lpm,
        "flow_total_l": row.flow_total_l,
        "flow_valid": bool(row.flow_valid),
        "mode": row.mode,
        "pump_on": bool(row.pump_on),
    }


class AnalyticsService:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Lists
    # ------------------------------------------------------------------

    def list_readings(
        self,
        source: str,
        limit: int = 100,
        from_iso: Optional[str] = None,
        to_iso_value: Optional[str] = None,
    ) -> list[dict[str, Any]]:
        validate_source(source)
        limit = max(1, min(int(limit), 5000))
        with self.db.session() as session:
            query = select(SensorReading).where(SensorReading.source == source)
            if from_iso:
                query = query.where(SensorReading.recorded_at >= parse_iso(from_iso))
            if to_iso_value:
                query = query.where(SensorReading.recorded_at <= parse_iso(to_iso_value))
            rows = session.scalars(query.order_by(SensorReading.id.desc()).limit(limit)).all()
            return [reading_to_dict(row) for row in rows]

    def list_sessions(self, source: str, limit: int = 100) -> list[dict[str, Any]]:
        validate_source(source)
        limit = max(1, min(int(limit), 500))
        with self.db.session() as session:
            rows = session.scalars(
                select(IrrigationSession)
                .where(IrrigationSession.source == source)
                .order_by(IrrigationSession.started_at.desc(), IrrigationSession.id.desc())
                .limit(limit)
            ).all()
            return [session_to_dict(row) for row in rows]

    def list_pump_events(self, source: str, limit: int = 100) -> list[dict[str, Any]]:
        validate_source(source)
        limit = max(1, min(int(limit), 500))
        with self.db.session() as session:
            rows = session.scalars(
                select(PumpEvent)
                .where(PumpEvent.source == source)
                .order_by(PumpEvent.at.desc(), PumpEvent.id.desc())
                .limit(limit)
            ).all()
            return [event_to_dict(row) for row in rows]

    def recent_errors(self, limit: int = 20) -> list[dict[str, Any]]:
        limit = max(1, min(int(limit), 200))
        with self.db.session() as session:
            rows = session.scalars(select(ErrorLog).order_by(ErrorLog.id.desc()).limit(limit)).all()
            return [
                {
                    "id": row.id,
                    "created_at": to_iso(row.created_at),
                    "component": row.component,
                    "code": row.code,
                    "message": row.message,
                }
                for row in rows
            ]

    def record_error(self, component: str, code: str, message: str) -> None:
        with self.db.session() as session:
            session.add(ErrorLog(created_at=utcnow(), component=component, code=code, message=message[:2000]))

    # ------------------------------------------------------------------
    # Time series
    # ------------------------------------------------------------------

    def series(
        self,
        sensor: str,
        source: str,
        from_iso: Optional[str] = None,
        to_iso_value: Optional[str] = None,
        max_points: int = 500,
    ) -> dict[str, Any]:
        validate_source(source)
        if sensor not in {"soil", "temperature", "humidity", "rain", "pump"}:
            raise AppError("sensor must be soil, temperature, humidity, rain, or pump", code="invalid_sensor", status_code=400)
        end = parse_iso(to_iso_value) if to_iso_value else utcnow()
        start = parse_iso(from_iso) if from_iso else end - timedelta(hours=24)
        if start >= end:
            raise AppError("'from' must be earlier than 'to'", code="invalid_time_range", status_code=400)
        max_points = max(10, min(int(max_points), 1500))

        with self.db.session() as session:
            if sensor == "soil":
                query = select(SensorReading.recorded_at, SensorReading.soil_pct).where(
                    SensorReading.source == source,
                    SensorReading.recorded_at >= start,
                    SensorReading.recorded_at <= end,
                    SensorReading.soil_valid.is_(True),
                    SensorReading.soil_pct.is_not(None),
                )
                unit = "%"
            elif sensor == "temperature":
                query = select(SensorReading.recorded_at, SensorReading.temperature_c).where(
                    SensorReading.source == source,
                    SensorReading.recorded_at >= start,
                    SensorReading.recorded_at <= end,
                    SensorReading.temperature_valid.is_(True),
                    SensorReading.temperature_c.is_not(None),
                )
                unit = "°C"
            elif sensor == "humidity":
                query = select(SensorReading.recorded_at, SensorReading.humidity_pct).where(
                    SensorReading.source == source,
                    SensorReading.recorded_at >= start,
                    SensorReading.recorded_at <= end,
                    SensorReading.humidity_valid.is_(True),
                    SensorReading.humidity_pct.is_not(None),
                )
                unit = "%RH"
            elif sensor == "rain":
                query = select(SensorReading.recorded_at, SensorReading.rain).where(
                    SensorReading.source == source,
                    SensorReading.recorded_at >= start,
                    SensorReading.recorded_at <= end,
                    SensorReading.rain_valid.is_(True),
                    SensorReading.rain.is_not(None),
                )
                unit = "detected"
            else:
                query = select(SensorReading.recorded_at, SensorReading.pump_on).where(
                    SensorReading.source == source,
                    SensorReading.recorded_at >= start,
                    SensorReading.recorded_at <= end,
                )
                unit = "on"
            rows = session.execute(query.order_by(SensorReading.recorded_at.asc())).all()

        points = [{"t": to_iso(row[0]), "v": float(row[1]) if row[1] is not None else None} for row in rows]
        points = [p for p in points if p["v"] is not None]
        if len(points) > max_points:
            step = math.ceil(len(points) / max_points)
            reduced: list[dict[str, Any]] = []
            for index in range(0, len(points), step):
                group = points[index:index + step]
                if sensor in {"rain", "pump"}:
                    value = 1.0 if any((p["v"] or 0) > 0 for p in group) else 0.0
                else:
                    value = sum(float(p["v"]) for p in group) / len(group)
                reduced.append({"t": group[len(group) // 2]["t"], "v": round(value, 2)})
            points = reduced
        return {
            "sensor": sensor,
            "source": source,
            "unit": unit,
            "from": to_iso(start),
            "to": to_iso(end),
            "points": points,
        }

    # ------------------------------------------------------------------
    # Reports and overview
    # ------------------------------------------------------------------

    def overview(self, source: str) -> dict[str, Any]:
        validate_source(source)
        with self.db.session() as session:
            count = session.scalar(select(func.count()).select_from(IrrigationSession).where(IrrigationSession.source == source)) or 0
            total_s = session.scalar(
                select(func.coalesce(func.sum(IrrigationSession.duration_s), 0.0)).where(IrrigationSession.source == source)
            ) or 0.0
            water_count = session.scalar(
                select(func.count()).select_from(IrrigationSession).where(
                    IrrigationSession.source == source, IrrigationSession.water_l.is_not(None)
                )
            ) or 0
            total_water = session.scalar(
                select(func.coalesce(func.sum(IrrigationSession.water_l), 0.0)).where(IrrigationSession.source == source)
            ) or 0.0
            last = session.scalars(
                select(IrrigationSession)
                .where(IrrigationSession.source == source)
                .order_by(IrrigationSession.started_at.desc(), IrrigationSession.id.desc())
                .limit(1)
            ).first()
            flow_rows = session.scalar(
                select(func.count()).select_from(SensorReading).where(
                    SensorReading.source == source, SensorReading.flow_valid.is_(True)
                )
            ) or 0
        return {
            "source": source,
            "session_count": int(count),
            "total_irrigation_s": round(float(total_s), 2),
            "total_water_l": round(float(total_water), 3) if water_count > 0 else None,
            "flow_data_available": flow_rows > 0,
            "last_session": session_to_dict(last) if last is not None else None,
        }

    def summary(self, period: str, source: str) -> dict[str, Any]:
        validate_source(source)
        if period not in {"daily", "weekly"}:
            raise AppError("period must be 'daily' or 'weekly'", code="invalid_period", status_code=400)
        now_local = local_now()
        tzinfo = now_local.tzinfo
        today_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
        if period == "daily":
            first_local = today_local
            bucket_seconds = 3600
            bucket_count = 24
            labels = [(first_local + timedelta(hours=i)).strftime("%H:00") for i in range(bucket_count)]
            start_locals = [first_local + timedelta(hours=i) for i in range(bucket_count + 1)]
            label = "Daily report (hourly)"
        else:
            first_local = today_local - timedelta(days=6)
            bucket_seconds = 86400
            bucket_count = 7
            start_locals = [first_local + timedelta(days=i) for i in range(bucket_count + 1)]
            labels = [dt.strftime("%a %d") for dt in start_locals[:-1]]
            label = "Weekly report (daily)"

        window_start_local = start_locals[0]
        window_end_local = start_locals[-1]
        window_start_utc = _iso_utc_from_aware(window_start_local)
        window_end_utc = _iso_utc_from_aware(window_end_local)
        now_utc = utcnow()

        buckets: list[dict[str, Any]] = []
        for index in range(bucket_count):
            buckets.append(
                {
                    "start": to_iso(_iso_utc_from_aware(start_locals[index])),
                    "label": labels[index],
                    "irrigation_s": 0.0,
                    "irrigation_count": 0,
                    "water_l": 0.0,
                    "water_observed": False,
                    "avg_soil_pct": None,
                    "avg_temperature_c": None,
                    "avg_humidity_pct": None,
                    "rain_observed": False,
                    "samples": 0,
                    "_soil": [],
                    "_temp": [],
                    "_hum": [],
                }
            )

        def bucket_index(value_utc_naive: datetime) -> int:
            local_value = value_utc_naive.replace(tzinfo=timezone.utc).astimezone(tzinfo)
            index = int((local_value - window_start_local).total_seconds() // bucket_seconds)
            return max(0, min(bucket_count - 1, index))

        totals = {
            "irrigation_count": 0,
            "total_duration_s": 0.0,
            "total_water_l": None,
            "avg_soil_pct": None,
            "avg_temperature_c": None,
            "avg_humidity_pct": None,
            "rain_observed": False,
            "samples": 0,
        }
        all_soil: list[float] = []
        all_temp: list[float] = []
        all_hum: list[float] = []
        water_values: list[float] = []

        with self.db.session() as session:
            readings = session.execute(
                select(
                    SensorReading.recorded_at,
                    SensorReading.soil_pct,
                    SensorReading.soil_valid,
                    SensorReading.temperature_c,
                    SensorReading.temperature_valid,
                    SensorReading.humidity_pct,
                    SensorReading.humidity_valid,
                    SensorReading.rain,
                    SensorReading.rain_valid,
                ).where(
                    SensorReading.source == source,
                    SensorReading.recorded_at >= window_start_utc,
                    SensorReading.recorded_at <= now_utc,
                )
            ).all()
            sessions = session.scalars(
                select(IrrigationSession).where(
                    IrrigationSession.source == source,
                    IrrigationSession.started_at >= window_start_utc,
                    IrrigationSession.started_at <= now_utc,
                )
            ).all()

        for row in readings:
            index = bucket_index(row.recorded_at)
            bucket = buckets[index]
            bucket["samples"] += 1
            totals["samples"] += 1
            if row.soil_valid and row.soil_pct is not None:
                bucket["_soil"].append(float(row.soil_pct))
                all_soil.append(float(row.soil_pct))
            if row.temperature_valid and row.temperature_c is not None:
                bucket["_temp"].append(float(row.temperature_c))
                all_temp.append(float(row.temperature_c))
            if row.humidity_valid and row.humidity_pct is not None:
                bucket["_hum"].append(float(row.humidity_pct))
                all_hum.append(float(row.humidity_pct))
            if row.rain_valid and row.rain is True:
                bucket["rain_observed"] = True
                totals["rain_observed"] = True

        for row in sessions:
            index = bucket_index(row.started_at)
            bucket = buckets[index]
            bucket["irrigation_count"] += 1
            totals["irrigation_count"] += 1
            duration = float(row.duration_s or 0.0)
            bucket["irrigation_s"] += duration
            totals["total_duration_s"] += duration
            if row.water_l is not None:
                bucket["water_l"] += float(row.water_l)
                bucket["water_observed"] = True
                water_values.append(float(row.water_l))

        for bucket in buckets:
            if bucket["_soil"]:
                bucket["avg_soil_pct"] = round(sum(bucket["_soil"]) / len(bucket["_soil"]), 2)
            if bucket["_temp"]:
                bucket["avg_temperature_c"] = round(sum(bucket["_temp"]) / len(bucket["_temp"]), 2)
            if bucket["_hum"]:
                bucket["avg_humidity_pct"] = round(sum(bucket["_hum"]) / len(bucket["_hum"]), 2)
            bucket["irrigation_s"] = round(bucket["irrigation_s"], 2)
            bucket["water_l"] = round(bucket["water_l"], 3) if bucket["water_observed"] else None
            if not bucket["water_observed"]:
                bucket["water_observed"] = None  # type: ignore[assignment]
            bucket.pop("_soil", None)
            bucket.pop("_temp", None)
            bucket.pop("_hum", None)

        if all_soil:
            totals["avg_soil_pct"] = round(sum(all_soil) / len(all_soil), 2)
        if all_temp:
            totals["avg_temperature_c"] = round(sum(all_temp) / len(all_temp), 2)
        if all_hum:
            totals["avg_humidity_pct"] = round(sum(all_hum) / len(all_hum), 2)
        totals["total_duration_s"] = round(totals["total_duration_s"], 2)
        if water_values:
            totals["total_water_l"] = round(sum(water_values), 3)

        # Fix the water marker for buckets with no observed flow data.
        for bucket in buckets:
            if bucket["water_observed"] is None:
                bucket["water_observed"] = False

        return {
            "period": period,
            "source": source,
            "label": label,
            "from": to_iso(window_start_utc),
            "to": to_iso(now_utc),
            "totals": totals,
            "buckets": buckets,
        }
