"""Notification creation, de-duplication, persistence, and WebSocket delivery."""

from __future__ import annotations

import json
import time
from typing import Any, Optional

from app.database.session import Database
from app.models.db_models import NotificationRecord
from app.time_utils import to_iso, utcnow

from .hub import Hub


def serialize_notification(row: NotificationRecord) -> dict[str, Any]:
    try:
        data = json.loads(row.data_json or "{}")
    except Exception:
        data = {}
    return {
        "id": row.id,
        "created_at": to_iso(row.created_at),
        "level": row.level,
        "kind": row.kind,
        "title": row.title,
        "message": row.message,
        "read": row.read,
        "source": row.source,
        "data": data,
    }


class NotificationService:
    def __init__(self, db: Database, hub: Hub) -> None:
        self.db = db
        self.hub = hub
        self._last_emitted: dict[str, float] = {}

    async def create(
        self,
        kind: str,
        title: str,
        message: str = "",
        level: str = "info",
        source: str = "system",
        dedupe_key: Optional[str] = None,
        data: Optional[dict[str, Any]] = None,
        cooldown_s: float = 15.0,
    ) -> Optional[dict[str, Any]]:
        now_mono = time.monotonic()
        key = None
        if dedupe_key:
            key = f"{source}:{dedupe_key}"
            last = self._last_emitted.get(key)
            if last is not None and now_mono - last < cooldown_s:
                return None

        with self.db.session() as session:
            row = NotificationRecord(
                created_at=utcnow(),
                level=level,
                kind=kind,
                title=title[:120],
                message=message,
                read=False,
                source=source,
                dedupe_key=key,
                data_json=json.dumps(data or {}, default=str),
            )
            session.add(row)
            session.flush()
            payload = serialize_notification(row)

        if key:
            self._last_emitted[key] = now_mono
            if len(self._last_emitted) > 500:
                cutoff = now_mono - 300
                self._last_emitted = {k: v for k, v in self._last_emitted.items() if v >= cutoff}
        await self.hub.broadcast({"type": "notification", "data": payload})
        return payload

    def list(self, limit: int = 200, unread_only: bool = False) -> dict[str, Any]:
        from sqlalchemy import func, select

        limit = max(1, min(int(limit), 500))
        with self.db.session() as session:
            query = select(NotificationRecord).order_by(NotificationRecord.id.desc()).limit(limit)
            if unread_only:
                query = query.where(NotificationRecord.read.is_(False))
            rows = list(session.scalars(query).all())
            unread = session.scalar(
                select(func.count()).select_from(NotificationRecord).where(NotificationRecord.read.is_(False))
            ) or 0
        return {"items": [serialize_notification(row) for row in rows], "unread": int(unread)}

    def mark_read(self, notification_id: int) -> Optional[dict[str, Any]]:
        with self.db.session() as session:
            row = session.get(NotificationRecord, notification_id)
            if row is None:
                return None
            row.read = True
            session.flush()
            return serialize_notification(row)

    def mark_all_read(self) -> int:
        with self.db.session() as session:
            rows = list(session.scalars(select_unread()).all())
            for row in rows:
                row.read = True
            return len(rows)

    def clear_all(self) -> int:
        from sqlalchemy import delete, func, select

        with self.db.session() as session:
            count = session.scalar(select(func.count()).select_from(NotificationRecord)) or 0
            session.execute(delete(NotificationRecord))
        return int(count)


def select_unread():
    from sqlalchemy import select

    return select(NotificationRecord).where(NotificationRecord.read.is_(False))
