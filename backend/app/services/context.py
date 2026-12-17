"""Application orchestrator used by the API and WebSocket layers."""

from __future__ import annotations

import asyncio
import logging
import math
import time
from typing import Any, Optional

from app.communication.errors import AppError, CommandFailed, CommunicationError, ProtocolError
from app.communication.manager import ConnectionManager
from app.config import Settings
from app.database.session import Database
from app.models.schemas import (
    AckMessage,
    AppSettingsUpdate,
    AutoConfigUpdate,
    CommandRequest,
    ConnectRequest,
    RelayConfigUpdate,
    ScheduleCreate,
    ScheduleUpdate,
    SensorUpdate,
    SimulationEnvironmentUpdate,
    TelemetryMessage,
    parse_device_message,
)
from app.sensors.calibration import raw_is_live_value
from app.time_utils import local_epoch_seconds, local_tz_offset_minutes, to_iso, utcnow

from .analytics_service import AnalyticsService
from .auth_service import AuthService
from .command_service import CommandService
from .config_service import ConfigService
from .export_service import ExportService
from .farm_land_service import FarmLandService
from .hub import Hub
from .notification_service import NotificationService
from .schedule_service import ScheduleService
from .state import RuntimeState
from .telemetry_service import TelemetryService, format_duration, label_for

logger = logging.getLogger(__name__)

USER_COMMANDS = {
    "ping",
    "get_status",
    "set_mode",
    "pump.start",
    "pump.stop",
    "resume_auto",
    "emergency_stop",
    "reset_emergency_stop",
    "reset_faults",
}

# The simple farmer watering page shows these messages instead of device codes.
FRIENDLY_FARMER_ERRORS = {
    "low_water": "The water level is low. Fill the tank before starting the pump.",
    "invalid_water_sensor": "The water level sensor is not working, so the pump cannot start. Ask the farm admin to check it.",
    "estop_active": "Emergency stop is on. Ask the farm admin to reset it before watering.",
    "runtime_limit_latched": "The pump reached its run-time limit. Ask the farm admin to reset the fault.",
    "not_connected": "The farm device is not connected. Ask the farm admin to connect it.",
    "command_timeout": "The device did not answer. Wait a moment and try again.",
    "duplicate_command": "The last request is still running. Wait a moment and try again.",
    "link_lost": "The connection to the device was lost. Ask the farm admin to check it.",
    "not_in_manual": "The pump could not switch to hand watering. Try again.",
    "invalid_args": "Choose a watering time between 1 and 10 minutes.",
    "not_in_auto": "The pump could not return to automatic watering. Ask the farm admin to check it.",
}


class ApplicationContext:
    def __init__(self, settings: Settings, db: Database, hub: Hub) -> None:
        self.settings = settings
        self.db = db
        self.hub = hub
        self.runtime = RuntimeState()

        self.auth = AuthService(db, settings)
        self.farm_lands = FarmLandService(db)
        self.notifications = NotificationService(db, hub)
        self.config = ConfigService(db)
        self.schedules = ScheduleService(db)
        self.analytics = AnalyticsService(db)
        self.exports = ExportService(db, self.analytics)
        self.telemetry = TelemetryService(
            db, self.notifications, self.runtime, self.config.get_auto_config
        )
        self.manager = ConnectionManager(
            settings=settings,
            on_message=self._handle_raw_line,
            on_state_change=self._broadcast_state,
            on_link_down=self._handle_link_down,
            on_session_ready=self._handle_session_ready,
            on_transport_error=self._handle_transport_error,
        )
        self.commands = CommandService(self.manager, settings)
        self._heartbeat_task: Optional[asyncio.Task] = None
        self._heartbeat_failures = 0
        self._closing = False

    # ------------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------------

    async def startup(self) -> None:
        self.config.ensure_seed()
        self.auth.ensure_admin(self.settings.admin_username, self.settings.admin_password)
        self.config.get_app_settings()
        self.runtime.calibration_draft = {"dry": None, "wet": None}
        logger.info("Smart Irrigation backend ready (database: %s)", self.settings.database_url)

    async def shutdown(self) -> None:
        self._closing = True
        await self._cancel_heartbeat()
        self.commands.fail_all("shutdown", "The application is shutting down")
        await self.manager.shutdown()

    # ------------------------------------------------------------------
    # State snapshot
    # ------------------------------------------------------------------

    def live_source(self) -> Optional[str]:
        if not self.manager.connected:
            return None
        info = self.manager.connection_info()
        if info.get("simulated"):
            return "simulation"
        if info.get("transport") in {"serial", "ble"}:
            return "hardware"
        return None

    def _connected_source_label(self) -> str:
        return self.live_source() or "hardware"

    async def _broadcast_state(self) -> None:
        if self._closing:
            return
        try:
            await self.hub.broadcast({"type": "state", "data": self.get_state()})
        except Exception:
            logger.exception("Failed to broadcast state")

    def get_state(self) -> dict[str, Any]:
        info = self.manager.connection_info()
        live_source = self.live_source()
        summary = self.telemetry.latest_summary()
        device = None
        telemetry_at = None
        telemetry_source = None
        stale = False
        if summary is not None:
            same_source = live_source is None or summary["source"] == live_source
            if same_source:
                device = summary["telemetry"]
                telemetry_at = summary["at"]
                telemetry_source = summary["source"]
                if self.runtime.telemetry_at is not None:
                    age = (utcnow() - self.runtime.telemetry_at).total_seconds()
                    stale = (age > self.settings.telemetry_stale_s) or (not info.get("connected"))
                else:
                    stale = True
        sim = self.manager.simulated_device
        return {
            "server_time": to_iso(utcnow()),
            "connection": info,
            "live_source": live_source,
            "device": device,
            "telemetry_at": telemetry_at,
            "telemetry_source": telemetry_source,
            "telemetry_stale": stale,
            "link_lost": self.runtime.link_lost,
            "config": self.config.get_public_config(),
            "schedules": self.schedules.list(),
            "settings": self.config.get_app_settings(),
            "sim_environment": sim.get_environment() if sim is not None else None,
            "calibration_draft": self.runtime.calibration_draft,
            "sync": {
                "in_progress": self.runtime.syncing,
                "pending": list(self.runtime.sync_pending),
                "message": self.runtime.sync_message,
                "last_ok": self.runtime.last_sync_ok,
            },
            "last_device_event": self.runtime.last_device_event,
        }

    # ------------------------------------------------------------------
    # Incoming device messages
    # ------------------------------------------------------------------

    def _source_from_manager(self) -> tuple[str, str]:
        info = self.manager.connection_info()
        transport = info.get("transport") or "unknown"
        source = "simulation" if info.get("simulated") else "hardware"
        return source, transport

    def _record_error(self, component: str, code: str, message: str) -> None:
        try:
            self.analytics.record_error(component, code, message)
        except Exception:
            logger.exception("Could not store error log")
        logger.warning("[%s] %s: %s", component, code, message)

    async def _handle_raw_line(self, raw: str) -> None:
        source, transport = self._source_from_manager()
        try:
            kind, message = parse_device_message(raw)
        except ProtocolError as exc:
            self._record_error("protocol", exc.code, exc.message)
            await self.notifications.create(
                kind="invalid_reading",
                title="Invalid device message",
                message=f"A message from the {label_for(source)} was rejected and not used: {exc.message}",
                level="danger",
                source=source,
                dedupe_key=f"protocol:{exc.code}",
                cooldown_s=10,
                data={"code": exc.code, "transport": transport},
            )
            return

        if kind == "telemetry":
            assert isinstance(message, TelemetryMessage)
            await self.telemetry.ingest(message, source, transport)
            await self._broadcast_state()
        elif kind == "ack":
            assert isinstance(message, AckMessage)
            self.commands.handle_ack(message)
        elif kind == "event":
            await self._handle_device_event(message, source, transport)

    async def _handle_device_event(self, message, source: str, transport: str) -> None:
        info = {
            "event": message.event,
            "at_ms": message.at_ms,
            "detail": message.detail,
            "source": source,
            "transport": transport,
            "received_at": to_iso(utcnow()),
        }
        self.runtime.last_device_event = info
        if message.event == "schedule_skipped":
            detail = message.detail or {}
            reason = str(detail.get("reason", "unsafe_conditions")).replace("_", " ")
            await self.notifications.create(
                kind="schedule_skipped",
                title="Scheduled irrigation skipped",
                message=f"{label_for(source)} skipped schedule {detail.get('schedule_id', '')}: {reason}.",
                level="warning",
                source=source,
                dedupe_key=f"schedule_skipped:{detail.get('schedule_id')}:{message.at_ms // 60000}",
                cooldown_s=5,
                data=detail,
            )
        await self.hub.broadcast({"type": "device_event", "data": info})
        await self._broadcast_state()

    async def _handle_transport_error(self, code: str, message: str) -> None:
        source, _transport = self._source_from_manager()
        self._record_error("transport", code, message)
        await self.notifications.create(
            kind="communication_failure",
            title="Communication error",
            message=f"Transport error from the {label_for(source)}: {message}",
            level="warning",
            source=source,
            dedupe_key=f"transport:{code}",
            cooldown_s=15,
        )

    async def _handle_link_down(self, info: dict[str, Any], reason: str, unexpected: bool) -> None:
        self.runtime.calibration_draft = {"dry": None, "wet": None}
        self.runtime.farmer_manual = False
        self.runtime.farmer_previous_mode = None
        self.commands.fail_all("link_lost", "The device link closed before the command was acknowledged")
        await self._cancel_heartbeat()
        await self.telemetry.handle_link_down(info, reason, unexpected)
        if unexpected and not info.get("simulated"):
            self._record_error("connection", "link_lost", reason)
            await self.notifications.create(
                kind="esp32_disconnected",
                title="ESP32 disconnected",
                message=(
                    f"Connection lost: {reason}. The ESP32 keeps local pump safety, and manual runs stop "
                    "through the watchdog. The app will try to reconnect."
                ),
                level="danger",
                source="hardware",
                dedupe_key="esp32_disconnected",
                cooldown_s=5,
            )

    # ------------------------------------------------------------------
    # Session startup: heartbeat and configuration sync
    # ------------------------------------------------------------------

    async def _handle_session_ready(self) -> None:
        if not self.manager.connected:
            return
        session_id = self.manager.session_id
        self._start_heartbeat(session_id)
        await self._sync_after_connect(session_id)

    async def _cancel_heartbeat(self) -> None:
        task = self._heartbeat_task
        self._heartbeat_task = None
        if task is None or task.done():
            return
        if task is asyncio.current_task():
            # The heartbeat itself detected a dead link; let it finish returning.
            return
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
        except Exception:
            pass

    def _start_heartbeat(self, session_id: int) -> None:
        if self._heartbeat_task is not None and not self._heartbeat_task.done():
            self._heartbeat_task.cancel()
        self._heartbeat_failures = 0
        self._heartbeat_task = asyncio.create_task(self._heartbeat_loop(session_id))

    async def _heartbeat_loop(self, session_id: int) -> None:
        interval = max(0.5, float(self.settings.heartbeat_interval_s))
        await asyncio.sleep(min(1.0, interval))
        self._heartbeat_failures = 0
        try:
            while (
                not self._closing
                and self.manager.connected
                and self.manager.session_id == session_id
            ):
                try:
                    await self.commands.send_command(
                        "ping", {}, timeout=min(2.0, self.settings.command_timeout_s), source="heartbeat"
                    )
                    self._heartbeat_failures = 0
                except CommandFailed as exc:
                    self._record_error("heartbeat", "ping_rejected", exc.message)
                except CommunicationError as exc:
                    if not self.manager.connected or self.manager.session_id != session_id:
                        return
                    self._heartbeat_failures += 1
                    if self._heartbeat_failures == 1:
                        self._record_error("heartbeat", "heartbeat_timeout", exc.message)
                        await self.notifications.create(
                            kind="communication_failure",
                            title="Device is not responding",
                            message="A heartbeat command timed out. If it keeps failing, the app will close the link and try to reconnect.",
                            level="warning",
                            source=self._connected_source_label(),
                            dedupe_key="heartbeat_timeout",
                            cooldown_s=15,
                        )
                    if self._heartbeat_failures >= 3:
                        self._record_error(
                            "heartbeat", "device_unresponsive", "Heartbeat failed three times; forcing a reconnect"
                        )
                        try:
                            await self.manager.report_link_failure(
                                "Heartbeat timeout: the device did not respond"
                            )
                        except Exception:
                            logger.exception("Could not report unresponsive link")
                        return
                await asyncio.sleep(interval)
        except asyncio.CancelledError:
            raise

    async def _sync_after_connect(self, session_id: int) -> None:
        self.runtime.syncing = True
        self.runtime.sync_pending = []
        self.runtime.sync_message = "Syncing settings to device..."
        self.runtime.last_sync_ok = None
        await self._broadcast_state()

        pending: list[str] = []
        errors: list[str] = []

        async def attempt(step: str, cmd: str, args: dict[str, Any]) -> bool:
            if not self.manager.connected or self.manager.session_id != session_id:
                pending.append(step)
                return False
            try:
                await self.commands.send_command(cmd, args, source="sync")
                return True
            except (CommandFailed, CommunicationError) as exc:
                pending.append(step)
                errors.append(f"{step}: {exc.message}")
                return False

        await attempt(
            "time",
            "set_time",
            {"local_epoch_s": local_epoch_seconds(), "tz_offset_min": local_tz_offset_minutes()},
        )

        config_payload = self.config.get_public_config()
        try:
            sensor_payload = self.config.get_sensor_config_from_public(config_payload)
            ok_sensor = await attempt("sensor_config", "set_sensor_config", sensor_payload)
            calibration = config_payload["calibration"]["soil"]
            if calibration.get("calibrated"):
                ok_calibration = await attempt(
                    "calibration",
                    "set_calibration",
                    {"dry_raw": calibration["dry_raw"], "wet_raw": calibration["wet_raw"]},
                )
            else:
                ok_calibration = await attempt("calibration", "clear_calibration", {})
            ok_auto = await attempt("auto_config", "set_auto_config", config_payload["auto"])
            ok_schedules = await attempt(
                "schedules", "set_schedules", {"schedules": self.schedules.device_payload()}
            )
        except Exception as exc:
            logger.exception("Configuration sync failed")
            errors.append(str(exc))
            ok_sensor = ok_calibration = ok_auto = ok_schedules = False
            for step in ("sensor_config", "calibration", "auto_config", "schedules"):
                if step not in pending:
                    pending.append(step)

        disconnected = not self.manager.connected or self.manager.session_id != session_id
        self.runtime.sync_pending = pending
        self.runtime.last_sync_ok = len(pending) == 0
        self.runtime.syncing = False
        self.runtime.sync_message = (
            "Device settings synchronized" if not pending else "Sync incomplete: " + ", ".join(pending)
        )
        if ok_sensor and ok_calibration and ok_auto and not disconnected:
            self.config.mark_confirmed()
        self.schedules.mark_synced(bool(ok_schedules))

        if pending and not disconnected:
            self._record_error("sync", "config_sync_failed", "; ".join(errors))
            await self.notifications.create(
                kind="config_sync_failed",
                title="Device settings sync incomplete",
                message="Some settings were not applied: " + "; ".join(errors),
                level="warning",
                source=self._connected_source_label(),
                dedupe_key="config_sync_failed:" + ",".join(pending),
                cooldown_s=5,
            )
        if not self._closing:
            await self._broadcast_state()

    # ------------------------------------------------------------------
    # User commands
    # ------------------------------------------------------------------

    async def execute_command(self, request: CommandRequest) -> dict[str, Any]:
        cmd = request.cmd
        args = request.args or {}
        if cmd not in USER_COMMANDS:
            raise AppError(
                f"Command '{cmd}' is not allowed on this endpoint. Use the settings, sensor, calibration, or schedule pages for configuration changes.",
                code="unsupported_command",
                status_code=400,
            )
        if cmd == "set_mode":
            if args.get("mode") not in {"auto", "manual", "scheduled"}:
                raise AppError("mode must be auto, manual, or scheduled", code="invalid_args", status_code=400)
        if cmd == "pump.start":
            lease = args.get("lease_s", 60)
            if isinstance(lease, bool) or not isinstance(lease, (int, float)) or not float(lease).is_integer():
                raise AppError("lease_s must be a whole number of seconds", code="invalid_args", status_code=400)
            args = {"lease_s": int(lease)}
        elif not args:
            args = {}
        try:
            ack = await self.commands.send_command(cmd, args, source="api")
        except CommunicationError as exc:
            self._record_error("command", exc.code, exc.message)
            await self.notifications.create(
                kind="communication_failure",
                title="Command not confirmed",
                message=f"'{cmd}' failed: {exc.message}",
                level="warning",
                source=self._connected_source_label(),
                dedupe_key=f"cmd:{cmd}:{exc.code}",
                cooldown_s=5,
            )
            raise
        return {"ack": ack, "message": ack.get("message") or "Command confirmed", "cmd": cmd, "args": args}

    # ------------------------------------------------------------------
    # Simple farmer hand-watering
    # ------------------------------------------------------------------

    @staticmethod
    def _farmer_error(exc: AppError) -> AppError:
        message = FRIENDLY_FARMER_ERRORS.get(exc.code)
        if message:
            return AppError(message, code=exc.code, status_code=exc.status_code)
        return AppError(
            "The watering action did not complete. Wait a moment and try again, or ask the farm admin for help.",
            code=exc.code,
            status_code=exc.status_code,
        )

    def _live_device_for_farmer(self) -> dict[str, Any]:
        if not self.manager.connected:
            raise AppError(
                "The farm device is not connected. Ask the farm admin to connect it.",
                code="not_connected",
                status_code=409,
            )
        device = self.get_state().get("device")
        if not device:
            raise AppError(
                "Wait a moment for the device to report its status, then try again.",
                code="no_live_reading",
                status_code=409,
            )
        return device

    async def farmer_water(self, action: str, minutes: int = 5) -> dict[str, Any]:
        """Handle the simple hand-watering buttons with the device's safety rules."""
        device = self._live_device_for_farmer()
        mode = str(device.get("mode") or "auto")
        pump_on = bool((device.get("pump") or {}).get("on"))

        if action == "start":
            if pump_on:
                raise AppError(
                    "The pump is already running. Stop the current watering first if you want to set a new time.",
                    code="pump_already_running",
                    status_code=409,
                )
            max_runtime = int(self.config.get_auto_config().get("max_runtime_s") or 600)
            lease_s = max(5, min(int(minutes) * 60, max_runtime))
            previous_mode = mode if mode in {"auto", "scheduled"} else "auto"
            try:
                await self.commands.send_command("set_mode", {"mode": "manual"}, source="farmer")
            except AppError as exc:
                raise self._farmer_error(exc) from exc
            try:
                ack = await self.commands.send_command("pump.start", {"lease_s": lease_s}, source="farmer")
            except AppError as exc:
                # Do not leave the farm stuck in manual mode if the pump could not start.
                if mode in {"auto", "scheduled"}:
                    try:
                        await self.commands.send_command("set_mode", {"mode": mode}, source="farmer")
                    except Exception:
                        logger.warning("Could not restore mode after a failed farmer pump start", exc_info=True)
                raise self._farmer_error(exc) from exc
            self.runtime.farmer_manual = True
            self.runtime.farmer_previous_mode = previous_mode
            whole_minutes = max(1, math.ceil(lease_s / 60))
            unit = "minute" if whole_minutes == 1 else "minutes"
            return {
                "ack": ack,
                "message": f"Watering started. The pump will stop by itself after about {whole_minutes} {unit}.",
                "lease_s": lease_s,
            }

        if action == "stop":
            if mode != "manual":
                raise AppError(
                    "Automatic watering is running. Ask the farm admin to stop it if needed.",
                    code="not_in_manual",
                    status_code=409,
                )
            try:
                ack = await self.commands.send_command("pump.stop", {}, source="farmer")
            except AppError as exc:
                raise self._farmer_error(exc) from exc
            restored = None
            if self.runtime.farmer_manual:
                previous = self.runtime.farmer_previous_mode or "auto"
                self.runtime.farmer_manual = False
                self.runtime.farmer_previous_mode = None
                if previous in {"auto", "scheduled"}:
                    try:
                        await self.commands.send_command("set_mode", {"mode": previous}, source="farmer")
                        restored = previous
                    except AppError:
                        restored = None
            if restored == "auto":
                message = "Watering stopped. Automatic watering is back on."
            elif restored == "scheduled":
                message = "Watering stopped. Scheduled watering is back on."
            else:
                message = "Watering stopped."
            return {"ack": ack, "message": message, "restored_mode": restored}

        if action == "auto":
            if mode != "manual":
                raise AppError("Automatic watering is already on.", code="mode_unchanged", status_code=409)
            try:
                ack = await self.commands.send_command("set_mode", {"mode": "auto"}, source="farmer")
            except AppError as exc:
                raise self._farmer_error(exc) from exc
            self.runtime.farmer_manual = False
            self.runtime.farmer_previous_mode = None
            return {
                "ack": ack,
                "message": "Automatic watering is back on. The soil will be watched again.",
            }

        raise AppError("Unsupported watering action.", code="invalid_action", status_code=400)

    # ------------------------------------------------------------------
    # Connection controls
    # ------------------------------------------------------------------

    async def scan_serial(self) -> list[dict[str, Any]]:
        return await self.manager.scan_serial()

    async def scan_ble(self) -> list[dict[str, Any]]:
        return await self.manager.scan_ble()

    async def connect(self, request: ConnectRequest) -> dict[str, Any]:
        if request.transport == "serial":
            return await self.manager.connect_serial(request.port)
        if request.transport == "ble":
            if not request.address:
                raise AppError("A BLE device address is required", code="ble_address_required", status_code=400)
            return await self.manager.connect_ble(request.address, request.device_name or "")
        raise AppError("Unsupported transport", code="unsupported_transport", status_code=400)

    async def disconnect(self) -> dict[str, Any]:
        return await self.manager.disconnect()

    async def start_simulation(self) -> dict[str, Any]:
        return await self.manager.start_simulation()

    async def stop_simulation(self) -> dict[str, Any]:
        return await self.manager.disconnect()

    async def update_simulation_environment(self, update: SimulationEnvironmentUpdate) -> dict[str, Any]:
        payload = update.model_dump(exclude_unset=True, exclude_none=True)
        env = await self.manager.update_simulated_environment(payload)
        await self._broadcast_state()
        return env

    # ------------------------------------------------------------------
    # Pending sync helpers
    # ------------------------------------------------------------------

    def _add_pending(self, step: str) -> None:
        if step not in self.runtime.sync_pending:
            self.runtime.sync_pending.append(step)

    def _clear_pending(self, step: str) -> None:
        self.runtime.sync_pending = [item for item in self.runtime.sync_pending if item != step]
        self.runtime.last_sync_ok = len(self.runtime.sync_pending) == 0

    async def _apply_config_change(
        self,
        step: str,
        snapshot: dict[str, Any],
        cmd: str,
        args: dict[str, Any],
        success_message: str,
    ) -> dict[str, Any]:
        if not self.manager.connected:
            self._add_pending(step)
            self.runtime.sync_message = "Saved locally. Waiting for a device connection to sync."
            await self._broadcast_state()
            return {
                "config": self.config.get_public_config(),
                "synced": False,
                "message": "Saved locally. It will be sent when the device connects.",
            }
        try:
            await self.commands.send_command(cmd, args, source="config")
        except CommandFailed as exc:
            self.config.restore(snapshot)
            await self._broadcast_state()
            raise AppError(exc.message, code=exc.code, status_code=400) from exc
        except CommunicationError as exc:
            self._add_pending(step)
            self._record_error("config", exc.code, exc.message)
            self.runtime.sync_message = f"Saved locally; device sync pending ({exc.code})"
            await self.notifications.create(
                kind="communication_failure",
                title="Setting saved locally, not synced",
                message=f"The setting could not be confirmed on the device: {exc.message}",
                level="warning",
                source=self._connected_source_label(),
                dedupe_key=f"config_comm:{exc.code}:{step}",
                cooldown_s=5,
            )
            await self._broadcast_state()
            return {
                "config": self.config.get_public_config(),
                "synced": False,
                "message": "Saved locally, but the device did not confirm it. It will sync on the next connection.",
            }
        self.config.mark_confirmed()
        self._clear_pending(step)
        self.runtime.sync_message = (
            "Device settings synchronized" if not self.runtime.sync_pending else "Some settings are pending sync"
        )
        await self._broadcast_state()
        return {"config": self.config.get_public_config(), "synced": True, "message": success_message}

    # ------------------------------------------------------------------
    # Configuration updates
    # ------------------------------------------------------------------

    async def update_sensor(self, sensor_id: str, update: SensorUpdate) -> dict[str, Any]:
        snapshot = self.config.snapshot()
        try:
            new_config = self.config.update_sensor(sensor_id, update)
        except ValueError as exc:
            raise AppError(str(exc), code="invalid_config", status_code=400) from exc
        args = self.config.get_sensor_config_from_public(new_config)
        return await self._apply_config_change(
            "sensor_config", snapshot, "set_sensor_config", args, "Sensor settings applied on the device."
        )

    async def update_auto_config(self, update: AutoConfigUpdate) -> dict[str, Any]:
        snapshot = self.config.snapshot()
        try:
            new_config = self.config.update_auto(update)
        except ValueError as exc:
            raise AppError(str(exc), code="invalid_config", status_code=400) from exc
        return await self._apply_config_change(
            "auto_config", snapshot, "set_auto_config", new_config["auto"], "Automatic irrigation settings applied on the device."
        )

    async def update_relay(self, update: RelayConfigUpdate) -> dict[str, Any]:
        snapshot = self.config.snapshot()
        try:
            new_config = self.config.update_relay(update)
        except ValueError as exc:
            raise AppError(str(exc), code="invalid_config", status_code=400) from exc
        args = self.config.get_sensor_config_from_public(new_config)
        return await self._apply_config_change(
            "sensor_config", snapshot, "set_sensor_config", args, "Relay settings applied on the device."
        )

    async def update_app_settings(self, update: AppSettingsUpdate) -> dict[str, Any]:
        settings = self.config.set_app_setting("theme", update.theme)
        await self._broadcast_state()
        return settings

    # ------------------------------------------------------------------
    # Calibration
    # ------------------------------------------------------------------

    def _live_soil_raw(self) -> int:
        if not self.manager.connected:
            raise AppError(
                "Connect the ESP32 (or start simulation mode) before recording a calibration sample.",
                code="not_connected",
                status_code=409,
            )
        source = self.live_source()
        if (
            self.runtime.telemetry is None
            or self.runtime.telemetry_source != source
            or self.runtime.telemetry_at is None
        ):
            raise AppError(
                "No live reading is available from the connected device yet. Wait for telemetry and try again.",
                code="no_live_reading",
                status_code=409,
            )
        age = (utcnow() - self.runtime.telemetry_at).total_seconds()
        if age > self.settings.telemetry_stale_s:
            raise AppError(
                "The latest reading is stale. Wait for fresh telemetry before recording a sample.",
                code="stale_reading",
                status_code=409,
            )
        soil = self.runtime.telemetry["readings"]["soil"]
        if not soil.get("enabled"):
            raise AppError(
                "The soil moisture sensor is disabled. Enable it on the Sensors page first.",
                code="sensor_disabled",
                status_code=400,
            )
        raw = soil.get("raw")
        if not raw_is_live_value(raw):
            raise AppError(
                "The soil sensor raw value is missing or stuck at the ADC rail (0 or 4095). Check the sensor wiring before recording.",
                code="soil_raw_invalid",
                status_code=400,
            )
        return int(raw)

    async def record_calibration_sample(self, sample: str) -> dict[str, Any]:
        if sample not in {"dry", "wet"}:
            raise AppError("sample must be 'dry' or 'wet'", code="invalid_args", status_code=400)
        raw = self._live_soil_raw()
        self.runtime.calibration_draft[sample] = {
            "raw": raw,
            "at": to_iso(utcnow()),
            "source": self.live_source(),
        }
        await self._broadcast_state()
        return {"calibration_draft": self.runtime.calibration_draft, "raw": raw, "sample": sample}

    async def apply_calibration(self) -> dict[str, Any]:
        draft = self.runtime.calibration_draft
        if not draft.get("dry") or not draft.get("wet"):
            raise AppError(
                "Record both the dry-soil and wet-soil reference readings before applying calibration.",
                code="calibration_incomplete",
                status_code=400,
            )
        dry_raw = int(draft["dry"]["raw"])
        wet_raw = int(draft["wet"]["raw"])
        snapshot = self.config.snapshot()
        try:
            self.config.apply_soil_calibration(dry_raw, wet_raw)
        except ValueError as exc:
            raise AppError(str(exc), code="invalid_calibration", status_code=400) from exc
        result = await self._apply_config_change(
            "calibration",
            snapshot,
            "set_calibration",
            {"dry_raw": dry_raw, "wet_raw": wet_raw},
            "Soil calibration applied on the device.",
        )
        self.runtime.calibration_draft = {"dry": None, "wet": None}
        await self._broadcast_state()
        return result

    async def clear_calibration(self) -> dict[str, Any]:
        snapshot = self.config.snapshot()
        self.config.clear_soil_calibration()
        result = await self._apply_config_change(
            "calibration", snapshot, "clear_calibration", {}, "Soil calibration cleared on the device."
        )
        self.runtime.calibration_draft = {"dry": None, "wet": None}
        await self._broadcast_state()
        return result

    # ------------------------------------------------------------------
    # Schedules
    # ------------------------------------------------------------------

    async def _sync_schedules_after_change(self, snapshot: list[dict[str, Any]]) -> tuple[bool, str]:
        if not self.manager.connected:
            self.schedules.mark_synced(False)
            self._add_pending("schedules")
            self.runtime.sync_message = "Schedule saved locally. Waiting for a device connection to sync."
            await self._broadcast_state()
            return False, "Saved locally. It will be sent when the device connects."
        try:
            await self.commands.send_command(
                "set_schedules", {"schedules": self.schedules.device_payload()}, source="config"
            )
        except CommandFailed as exc:
            self.schedules.restore(snapshot)
            await self._broadcast_state()
            raise AppError(exc.message, code=exc.code, status_code=400) from exc
        except CommunicationError as exc:
            self.schedules.mark_synced(False)
            self._add_pending("schedules")
            self._record_error("schedules", exc.code, exc.message)
            await self.notifications.create(
                kind="communication_failure",
                title="Schedule saved locally, not synced",
                message=f"The schedule could not be confirmed on the device: {exc.message}",
                level="warning",
                source=self._connected_source_label(),
                dedupe_key=f"schedule_comm:{exc.code}",
                cooldown_s=5,
            )
            await self._broadcast_state()
            return False, "Saved locally, but the device did not confirm it. It will sync on the next connection."
        self.schedules.mark_synced(True)
        self._clear_pending("schedules")
        self.runtime.sync_message = (
            "Device settings synchronized" if not self.runtime.sync_pending else "Some settings are pending sync"
        )
        await self._broadcast_state()
        return True, "Schedule synced to the device."

    async def create_schedule(self, data: ScheduleCreate) -> dict[str, Any]:
        snapshot = self.schedules.snapshot()
        created = self.schedules.create(data, int(self.config.get_auto_config()["max_runtime_s"]))
        synced, message = await self._sync_schedules_after_change(snapshot)
        return {
            "schedule": self.schedules.get_by_id(created["id"]),
            "schedules": self.schedules.list(),
            "synced": synced,
            "message": message,
        }

    async def update_schedule(self, schedule_id: str, data: ScheduleUpdate) -> dict[str, Any]:
        snapshot = self.schedules.snapshot()
        self.schedules.update(schedule_id, data, int(self.config.get_auto_config()["max_runtime_s"]))
        synced, message = await self._sync_schedules_after_change(snapshot)
        return {
            "schedule": self.schedules.get_by_id(schedule_id),
            "schedules": self.schedules.list(),
            "synced": synced,
            "message": message,
        }

    async def delete_schedule(self, schedule_id: str) -> dict[str, Any]:
        snapshot = self.schedules.snapshot()
        self.schedules.delete(schedule_id)
        synced, message = await self._sync_schedules_after_change(snapshot)
        return {"deleted": schedule_id, "schedules": self.schedules.list(), "synced": synced, "message": message}
