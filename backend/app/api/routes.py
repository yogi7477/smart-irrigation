"""REST API routes."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from app.api.deps import get_current_user, require_admin
from app.communication.errors import AppError
from app.models.schemas import (
    AppSettingsUpdate,
    AutoConfigUpdate,
    CalibrationRecordRequest,
    CommandRequest,
    ConnectRequest,
    RelayConfigUpdate,
    ScheduleCreate,
    ScheduleUpdate,
    SensorUpdate,
    SimulationEnvironmentUpdate,
)
from app.services.context import ApplicationContext
from app.time_utils import to_iso, utcnow

public_router = APIRouter(prefix="/api")
# Any signed-in account can read live state and manage its own notification read flags.
router = APIRouter(prefix="/api", dependencies=[Depends(get_current_user)])
# Every device, configuration, analytics, export, and settings route is admin-only.
admin_router = APIRouter(prefix="/api", dependencies=[Depends(require_admin)])


def get_ctx(request: Request) -> ApplicationContext:
    return request.app.state.ctx


# ---------------------------------------------------------------------------
# Health and state
# ---------------------------------------------------------------------------


@public_router.get("/health")
async def health(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    return {
        "status": "ok",
        "app": ctx.settings.app_name,
        "version": "1.0.0",
        "time": to_iso(utcnow()),
    }


@router.get("/state")
async def state(request: Request) -> dict[str, Any]:
    return get_ctx(request).get_state()


# ---------------------------------------------------------------------------
# Connections and simulation
# ---------------------------------------------------------------------------


@admin_router.get("/connections/ports")
async def serial_ports(request: Request) -> dict[str, Any]:
    return {"ports": await get_ctx(request).scan_serial()}


@admin_router.post("/connections/scan/serial")
async def scan_serial(request: Request) -> dict[str, Any]:
    return {"ports": await get_ctx(request).scan_serial()}


@admin_router.post("/connections/scan/ble")
async def scan_ble(request: Request) -> dict[str, Any]:
    return {"devices": await get_ctx(request).scan_ble()}


@admin_router.post("/connections/connect")
async def connect(request: Request, body: ConnectRequest) -> dict[str, Any]:
    ctx = get_ctx(request)
    info = await ctx.connect(body)
    return {"connection": info, "message": "Connection established. Settings sync has started."}


@admin_router.post("/connections/disconnect")
async def disconnect(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    info = await ctx.disconnect()
    return {"connection": info, "message": "Disconnected."}


@admin_router.post("/simulation/start")
async def start_simulation(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    info = await ctx.start_simulation()
    return {
        "connection": info,
        "message": "Simulation started. This is a simulated ESP32, not real hardware.",
    }


@admin_router.post("/simulation/stop")
async def stop_simulation(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    info = await ctx.stop_simulation()
    return {"connection": info, "message": "Simulation stopped."}


@admin_router.get("/simulation/environment")
async def get_simulation_environment(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    sim = ctx.manager.simulated_device
    if sim is None:
        raise AppError("Simulation is not running.", code="simulation_not_active", status_code=409)
    return {"environment": sim.get_environment()}


@admin_router.put("/simulation/environment")
async def update_simulation_environment(request: Request, body: SimulationEnvironmentUpdate) -> dict[str, Any]:
    ctx = get_ctx(request)
    env = await ctx.update_simulation_environment(body)
    return {"environment": env, "message": "Simulation environment updated (simulation only)."}


# ---------------------------------------------------------------------------
# Commands
# ---------------------------------------------------------------------------


@admin_router.post("/commands")
async def command(request: Request, body: CommandRequest) -> dict[str, Any]:
    result = await get_ctx(request).execute_command(body)
    return {**result, "state": get_ctx(request).get_state()}


# ---------------------------------------------------------------------------
# Configuration and sensors
# ---------------------------------------------------------------------------


@admin_router.get("/config")
async def get_config(request: Request) -> dict[str, Any]:
    return get_ctx(request).config.get_public_config()


@admin_router.put("/sensors/{sensor_id}")
async def update_sensor(sensor_id: str, request: Request, body: SensorUpdate) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.update_sensor(sensor_id, body)
    return {**result, "state": ctx.get_state()}


@admin_router.put("/config/auto")
async def update_auto_config(request: Request, body: AutoConfigUpdate) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.update_auto_config(body)
    return {**result, "state": ctx.get_state()}


@admin_router.put("/config/relay")
async def update_relay_config(request: Request, body: RelayConfigUpdate) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.update_relay(body)
    return {**result, "state": ctx.get_state()}


# ---------------------------------------------------------------------------
# Soil calibration
# ---------------------------------------------------------------------------


@admin_router.post("/calibration/soil/record")
async def record_calibration(request: Request, body: CalibrationRecordRequest) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.record_calibration_sample(body.sample)
    return {**result, "state": ctx.get_state()}


@admin_router.post("/calibration/soil/apply")
async def apply_calibration(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.apply_calibration()
    return {**result, "calibration_draft": ctx.runtime.calibration_draft, "state": ctx.get_state()}


@admin_router.delete("/calibration/soil")
async def clear_calibration(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.clear_calibration()
    return {**result, "state": ctx.get_state()}


# ---------------------------------------------------------------------------
# Schedules
# ---------------------------------------------------------------------------


@admin_router.get("/schedules")
async def list_schedules(request: Request) -> dict[str, Any]:
    return {"items": get_ctx(request).schedules.list()}


@admin_router.post("/schedules")
async def create_schedule(request: Request, body: ScheduleCreate) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.create_schedule(body)
    return {**result, "state": ctx.get_state()}


@admin_router.put("/schedules/{schedule_id}")
async def update_schedule(schedule_id: str, request: Request, body: ScheduleUpdate) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.update_schedule(schedule_id, body)
    return {**result, "state": ctx.get_state()}


@admin_router.delete("/schedules/{schedule_id}")
async def delete_schedule(schedule_id: str, request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    result = await ctx.delete_schedule(schedule_id)
    return {**result, "state": ctx.get_state()}


# ---------------------------------------------------------------------------
# History, analytics, and reports
# ---------------------------------------------------------------------------


@admin_router.get("/readings/latest")
async def latest_reading(request: Request, source: str = "hardware") -> dict[str, Any]:
    ctx = get_ctx(request)
    rows = ctx.analytics.list_readings(source, limit=1)
    return {"reading": rows[0] if rows else None, "source": source}


@admin_router.get("/readings")
async def list_readings(
    request: Request,
    source: str = "hardware",
    limit: int = Query(default=100, ge=1, le=5000),
    from_: Optional[str] = Query(default=None, alias="from"),
    to: Optional[str] = Query(default=None),
) -> dict[str, Any]:
    return {"items": get_ctx(request).analytics.list_readings(source, limit=limit, from_iso=from_, to_iso_value=to), "source": source}


@admin_router.get("/analytics/series")
async def analytics_series(
    request: Request,
    sensor: str = "soil",
    source: str = "hardware",
    from_: Optional[str] = Query(default=None, alias="from"),
    to: Optional[str] = Query(default=None),
    max_points: int = Query(default=500, ge=10, le=1500),
) -> dict[str, Any]:
    return get_ctx(request).analytics.series(sensor, source, from_iso=from_, to_iso_value=to, max_points=max_points)


@admin_router.get("/analytics/summary")
async def analytics_summary(request: Request, period: str = "daily", source: str = "hardware") -> dict[str, Any]:
    return get_ctx(request).analytics.summary(period, source)


@admin_router.get("/analytics/overview")
async def analytics_overview(request: Request, source: str = "hardware") -> dict[str, Any]:
    return get_ctx(request).analytics.overview(source)


@admin_router.get("/irrigation/sessions")
async def irrigation_sessions(
    request: Request, source: str = "hardware", limit: int = Query(default=100, ge=1, le=500)
) -> dict[str, Any]:
    return {"items": get_ctx(request).analytics.list_sessions(source, limit=limit), "source": source}


@admin_router.get("/pump/events")
async def pump_events(
    request: Request, source: str = "hardware", limit: int = Query(default=100, ge=1, le=500)
) -> dict[str, Any]:
    return {"items": get_ctx(request).analytics.list_pump_events(source, limit=limit), "source": source}


# ---------------------------------------------------------------------------
# Notifications
# ---------------------------------------------------------------------------


@router.get("/notifications")
async def notifications(
    request: Request,
    limit: int = Query(default=200, ge=1, le=500),
    unread_only: bool = False,
) -> dict[str, Any]:
    return get_ctx(request).notifications.list(limit=limit, unread_only=unread_only)


@router.post("/notifications/read-all")
async def notifications_read_all(request: Request) -> dict[str, Any]:
    count = get_ctx(request).notifications.mark_all_read()
    return {"updated": count}


@router.post("/notifications/{notification_id}/read")
async def notification_read(notification_id: int, request: Request) -> dict[str, Any]:
    item = get_ctx(request).notifications.mark_read(notification_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"item": item}


@admin_router.delete("/notifications")
async def notifications_clear(request: Request) -> dict[str, Any]:
    count = get_ctx(request).notifications.clear_all()
    return {"deleted": count}


# ---------------------------------------------------------------------------
# Settings and error logs
# ---------------------------------------------------------------------------


@admin_router.get("/settings")
async def get_settings(request: Request) -> dict[str, Any]:
    ctx = get_ctx(request)
    return {"app": ctx.config.get_app_settings(), "config": ctx.config.get_public_config()}


@admin_router.put("/settings/app")
async def update_settings(request: Request, body: AppSettingsUpdate) -> dict[str, Any]:
    ctx = get_ctx(request)
    settings = await ctx.update_app_settings(body)
    return {"app": settings, "message": "Settings saved.", "state": ctx.get_state()}


@admin_router.get("/errors")
async def recent_errors(request: Request, limit: int = Query(default=20, ge=1, le=200)) -> dict[str, Any]:
    return {"items": get_ctx(request).analytics.recent_errors(limit)}


# ---------------------------------------------------------------------------
# CSV exports
# ---------------------------------------------------------------------------


def _csv_response(content: str, filename: str) -> Response:
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _stamp() -> str:
    return datetime.utcnow().strftime("%Y%m%d-%H%M%S")


@admin_router.get("/export/readings.csv")
async def export_readings(
    request: Request,
    source: str = "hardware",
    from_: Optional[str] = Query(default=None, alias="from"),
    to: Optional[str] = Query(default=None),
) -> Response:
    content = get_ctx(request).exports.readings_csv(source, from_iso=from_, to_iso_value=to)
    return _csv_response(content, f"irrigation-readings-{source}-{_stamp()}.csv")


@admin_router.get("/export/sessions.csv")
async def export_sessions(request: Request, source: str = "hardware") -> Response:
    content = get_ctx(request).exports.sessions_csv(source)
    return _csv_response(content, f"irrigation-sessions-{source}-{_stamp()}.csv")


@admin_router.get("/export/pump-events.csv")
async def export_pump_events(request: Request, source: str = "hardware") -> Response:
    content = get_ctx(request).exports.pump_events_csv(source)
    return _csv_response(content, f"pump-events-{source}-{_stamp()}.csv")


@admin_router.get("/export/notifications.csv")
async def export_notifications(request: Request) -> Response:
    content = get_ctx(request).exports.notifications_csv()
    return _csv_response(content, f"notifications-{_stamp()}.csv")


@admin_router.get("/export/report.csv")
async def export_report(request: Request, period: str = "daily", source: str = "hardware") -> Response:
    content = get_ctx(request).exports.report_csv(period, source)
    return _csv_response(content, f"irrigation-{period}-report-{source}-{_stamp()}.csv")
