"""CSV export builders with spreadsheet-formula protection."""

from __future__ import annotations

import csv
import io
from typing import Any, Iterable, Optional

from app.database.session import Database
from app.models.db_models import NotificationRecord
from app.time_utils import to_iso

from .analytics_service import AnalyticsService, validate_source
from .notification_service import serialize_notification


def _safe(value: Any) -> Any:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, str):
        text = value
        if text[:1] in {"=", "+", "-", "@"}:
            text = "'" + text
        return text
    return value


def _to_csv(headers: list[str], rows: Iterable[list[Any]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(headers)
    for row in rows:
        writer.writerow([_safe(cell) for cell in row])
    return buffer.getvalue()


class ExportService:
    def __init__(self, db: Database, analytics: AnalyticsService) -> None:
        self.db = db
        self.analytics = analytics

    def readings_csv(
        self, source: str, from_iso: Optional[str] = None, to_iso_value: Optional[str] = None
    ) -> str:
        validate_source(source)
        # Page through newest-first results so large exports stay bounded in SQL.
        rows = self.analytics.list_readings(source, limit=5000, from_iso=from_iso, to_iso_value=to_iso_value)
        rows = list(reversed(rows))
        headers = [
            "recorded_at", "source", "transport", "device_id", "soil_raw", "soil_pct", "soil_valid",
            "temperature_c", "temperature_valid", "humidity_pct", "humidity_valid", "rain", "rain_valid",
            "water_ok", "water_valid", "flow_lpm", "flow_total_l", "flow_valid", "mode", "pump_on",
        ]
        data = [[row.get(h) for h in headers] for row in rows]
        return _to_csv(headers, data)

    def sessions_csv(self, source: str) -> str:
        validate_source(source)
        rows = list(reversed(self.analytics.list_sessions(source, limit=500)))
        headers = [
            "id", "started_at", "ended_at", "duration_s", "trigger", "mode", "stop_reason",
            "water_l", "source", "transport", "end_confirmed", "is_open",
        ]
        return _to_csv(headers, [[row.get(h) for h in headers] for row in rows])

    def pump_events_csv(self, source: str) -> str:
        validate_source(source)
        rows = list(reversed(self.analytics.list_pump_events(source, limit=500)))
        headers = ["id", "at", "on", "reason", "origin", "mode", "source"]
        return _to_csv(headers, [[row.get(h) for h in headers] for row in rows])

    def notifications_csv(self) -> str:
        with self.db.session() as session:
            rows = session.query(NotificationRecord).order_by(NotificationRecord.id.desc()).limit(500).all()
            items = [serialize_notification(row) for row in rows]
        headers = ["id", "created_at", "level", "kind", "title", "message", "read", "source"]
        return _to_csv(headers, [[row.get(h) for h in headers] for row in items])

    def report_csv(self, period: str, source: str) -> str:
        report = self.analytics.summary(period, source)
        totals = report["totals"]
        headers = [
            "row_type", "report_period", "source", "bucket", "start", "irrigation_count",
            "irrigation_s", "water_l", "avg_soil_pct", "avg_temperature_c", "avg_humidity_pct",
            "rain_observed", "samples", "total_irrigation_count", "total_duration_s", "total_water_l",
        ]
        rows: list[list[Any]] = [
            [
                "total", period, source, "", report["from"], "", "", "", totals["avg_soil_pct"],
                totals["avg_temperature_c"], totals["avg_humidity_pct"], totals["rain_observed"],
                totals["samples"], totals["irrigation_count"], totals["total_duration_s"], totals["total_water_l"],
            ]
        ]
        for bucket in report["buckets"]:
            rows.append(
                [
                    "bucket", period, source, bucket["label"], bucket["start"], bucket["irrigation_count"],
                    bucket["irrigation_s"], bucket["water_l"] if bucket["water_l"] is not None else "",
                    bucket["avg_soil_pct"], bucket["avg_temperature_c"], bucket["avg_humidity_pct"],
                    bucket["rain_observed"], bucket["samples"], "", "", "",
                ]
            )
        return _to_csv(headers, rows)
