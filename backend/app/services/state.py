"""In-memory runtime state shared by services and the WebSocket state snapshot."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Optional


@dataclass
class RuntimeState:
    telemetry: Optional[dict[str, Any]] = None
    telemetry_at: Optional[datetime] = None
    telemetry_source: Optional[str] = None
    telemetry_transport: Optional[str] = None
    telemetry_seq: Optional[int] = None
    link_lost: bool = False
    calibration_draft: dict[str, Any] = field(default_factory=lambda: {"dry": None, "wet": None})
    syncing: bool = False
    sync_pending: list[str] = field(default_factory=list)
    sync_message: Optional[str] = None
    last_sync_ok: Optional[bool] = None
    last_device_event: Optional[dict[str, Any]] = None
    # Set while a farmer uses the simple hand-watering button, so the mode can
    # return to the previous automatic/scheduled mode after hand watering.
    farmer_manual: bool = False
    farmer_previous_mode: Optional[str] = None
