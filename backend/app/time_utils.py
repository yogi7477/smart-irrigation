"""UTC storage helpers and local-time helpers for schedules."""

from __future__ import annotations

import time
from datetime import datetime, timedelta, timezone
from typing import Optional


def utcnow() -> datetime:
    """Naive UTC datetime, used consistently for SQLite storage."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def to_iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_iso(value: str) -> datetime:
    """Parse an ISO-8601 value into a naive UTC datetime."""
    text = value.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).replace(tzinfo=None)


def local_now() -> datetime:
    return datetime.now().astimezone()


def local_tz_offset_minutes() -> int:
    offset = datetime.now().astimezone().utcoffset() or timedelta(0)
    return int(offset.total_seconds() // 60)


def local_epoch_seconds() -> int:
    """Epoch seconds shifted to local wall-clock time for the ESP32 clock."""
    return int(time.time()) + local_tz_offset_minutes() * 60


def local_day_bounds_utc(days_back: int = 0) -> tuple[datetime, datetime]:
    """Return [start, end) UTC-naive bounds for a local calendar day."""
    now_local = local_now()
    start_local = now_local.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=days_back)
    end_local = start_local + timedelta(days=1)
    return (
        start_local.astimezone(timezone.utc).replace(tzinfo=None),
        end_local.astimezone(timezone.utc).replace(tzinfo=None),
    )
