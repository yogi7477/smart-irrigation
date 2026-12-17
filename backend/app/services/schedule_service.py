"""Irrigation schedule storage and device-sync helpers."""

from __future__ import annotations

import json
import uuid
from typing import Any, Optional

from app.communication.errors import AppError
from app.database.session import Database
from app.models.db_models import ScheduleRecord
from app.models.schemas import ScheduleCreate, ScheduleUpdate
from app.time_utils import to_iso, utcnow

MAX_SCHEDULES = 8


def _serialize(row: ScheduleRecord) -> dict[str, Any]:
    try:
        days = json.loads(row.days_json or "[]")
    except Exception:
        days = []
    return {
        "id": row.id,
        "name": row.name,
        "enabled": bool(row.enabled),
        "start_time": row.start_time,
        "days": days,
        "duration_s": int(row.duration_s),
        "created_at": to_iso(row.created_at),
        "updated_at": to_iso(row.updated_at),
        "device_synced": bool(row.device_synced),
    }


class ScheduleService:
    def __init__(self, db: Database) -> None:
        self.db = db

    def list(self) -> list[dict[str, Any]]:
        with self.db.session() as session:
            rows = (
                session.query(ScheduleRecord)
                .order_by(ScheduleRecord.start_time.asc(), ScheduleRecord.name.asc())
                .all()
            )
            return [_serialize(row) for row in rows]

    def device_payload(self) -> list[dict[str, Any]]:
        return [
            {
                "id": item["id"],
                "name": item["name"],
                "enabled": item["enabled"],
                "start_time": item["start_time"],
                "days": item["days"],
                "duration_s": item["duration_s"],
            }
            for item in self.list()
        ]

    def _validate_runtime(self, duration_s: int, max_runtime_s: int) -> None:
        if duration_s > max_runtime_s:
            raise AppError(
                f"Schedule duration {duration_s}s exceeds the current maximum pump runtime {max_runtime_s}s. Increase the maximum runtime in Settings or shorten the schedule.",
                code="schedule_too_long",
                status_code=400,
            )

    def create(self, data: ScheduleCreate, max_runtime_s: int) -> dict[str, Any]:
        self._validate_runtime(data.duration_s, max_runtime_s)
        with self.db.session() as session:
            count = session.query(ScheduleRecord).count()
            if count >= MAX_SCHEDULES:
                raise AppError(
                    f"At most {MAX_SCHEDULES} schedules are supported by the ESP32 firmware.",
                    code="too_many_schedules",
                    status_code=400,
                )
            now = utcnow()
            row = ScheduleRecord(
                id=str(uuid.uuid4()),
                name=data.name,
                enabled=bool(data.enabled),
                start_time=data.start_time,
                days_json=json.dumps(sorted(data.days)),
                duration_s=int(data.duration_s),
                created_at=now,
                updated_at=now,
                device_synced=False,
            )
            session.add(row)
            session.flush()
            return _serialize(row)

    def update(self, schedule_id: str, data: ScheduleUpdate, max_runtime_s: int) -> dict[str, Any]:
        self._validate_runtime(data.duration_s, max_runtime_s)
        with self.db.session() as session:
            row = session.get(ScheduleRecord, schedule_id)
            if row is None:
                raise AppError("Schedule not found", code="schedule_not_found", status_code=404)
            row.name = data.name
            row.enabled = bool(data.enabled)
            row.start_time = data.start_time
            row.days_json = json.dumps(sorted(data.days))
            row.duration_s = int(data.duration_s)
            row.updated_at = utcnow()
            row.device_synced = False
            session.flush()
            return _serialize(row)

    def delete(self, schedule_id: str) -> None:
        with self.db.session() as session:
            row = session.get(ScheduleRecord, schedule_id)
            if row is None:
                raise AppError("Schedule not found", code="schedule_not_found", status_code=404)
            session.delete(row)

    def mark_synced(self, synced: bool) -> None:
        with self.db.session() as session:
            session.query(ScheduleRecord).update({ScheduleRecord.device_synced: bool(synced)})

    def snapshot(self) -> list[dict[str, Any]]:
        with self.db.session() as session:
            return [
                {
                    "id": row.id,
                    "name": row.name,
                    "enabled": row.enabled,
                    "start_time": row.start_time,
                    "days_json": row.days_json,
                    "duration_s": row.duration_s,
                    "created_at": row.created_at,
                    "updated_at": row.updated_at,
                    "device_synced": row.device_synced,
                }
                for row in session.query(ScheduleRecord).all()
            ]

    def restore(self, snapshot: list[dict[str, Any]]) -> None:
        with self.db.session() as session:
            session.query(ScheduleRecord).delete()
            for item in snapshot:
                session.add(ScheduleRecord(**item))

    def get_by_id(self, schedule_id: str) -> Optional[dict[str, Any]]:
        with self.db.session() as session:
            row = session.get(ScheduleRecord, schedule_id)
            return _serialize(row) if row is not None else None
