"""Telemetry validation results, storage, session tracking, and condition alerts."""

from __future__ import annotations

import json
import logging
from typing import Any, Callable, Optional

from sqlalchemy import select

from app.communication.errors import AppError
from app.database.session import Database
from app.models.db_models import IrrigationSession, PumpEvent, SensorReading
from app.models.schemas import TelemetryMessage
from app.time_utils import to_iso, utcnow

from .notification_service import NotificationService
from .state import RuntimeState

logger = logging.getLogger(__name__)

STOP_LEVELS = {
    "estop": "danger",
    "runtime_limit": "danger",
    "watchdog": "danger",
    "low_water": "warning",
    "invalid_sensor": "warning",
    "safety_sensor_disabled": "warning",
    "rain_detected": "warning",
    "lease_expired": "info",
    "manual_stop": "info",
    "operator_stop": "info",
    "mode_changed": "info",
    "target_reached": "success",
    "schedule_complete": "success",
    "schedule_stopped": "info",
    "schedule_cancelled": "warning",
    "link_lost": "danger",
    "config_changed": "info",
    "unknown_after_disconnect": "warning",
    "simulation_stopped": "info",
}

STOP_TEXT = {
    "estop": "emergency stop",
    "runtime_limit": "maximum runtime reached",
    "watchdog": "communication watchdog timeout",
    "lease_expired": "manual run lease expired",
    "low_water": "water level is low",
    "invalid_sensor": "a required sensor reading is invalid",
    "safety_sensor_disabled": "a required safety sensor is disabled",
    "rain_detected": "rain detected",
    "target_reached": "soil moisture target reached",
    "soil_ok": "soil moisture is sufficient",
    "manual_stop": "stopped by the operator",
    "operator_stop": "automatic irrigation paused by the operator",
    "mode_changed": "operating mode changed",
    "schedule_complete": "schedule duration complete",
    "schedule_stopped": "schedule run stopped by the operator",
    "schedule_cancelled": "schedule was changed or disabled",
    "link_lost": "the device link was lost",
    "config_changed": "configuration changed",
    "simulation_stopped": "simulation was stopped",
    "unknown_after_disconnect": "the link was lost before the stop was reported",
    "state_resync": "state resynchronized after a stale session",
}

TRIGGER_TEXT = {
    "auto": "automatic mode",
    "manual": "manual control",
    "schedule": "schedule",
}


def label_for(source: str) -> str:
    return "Simulation" if source == "simulation" else "ESP32"


def format_duration(seconds: Optional[float]) -> str:
    if seconds is None:
        return "unknown"
    total = max(0, int(round(seconds)))
    minutes, secs = divmod(total, 60)
    hours, minutes = divmod(minutes, 60)
    if hours:
        return f"{hours}h {minutes}m {secs}s"
    if minutes:
        return f"{minutes}m {secs}s"
    return f"{secs}s"


class TelemetryService:
    def __init__(
        self,
        db: Database,
        notifications: NotificationService,
        runtime: RuntimeState,
        get_auto_config: Callable[[], dict[str, Any]],
    ) -> None:
        self.db = db
        self.notifications = notifications
        self.runtime = runtime
        self.get_auto_config = get_auto_config

    def _open_session(self, session, source: str) -> Optional[IrrigationSession]:
        return session.scalars(
            select(IrrigationSession)
            .where(IrrigationSession.source == source, IrrigationSession.ended_at.is_(None))
            .order_by(IrrigationSession.id.desc())
        ).first()

    def _close_session(
        self,
        row: IrrigationSession,
        now,
        stop_reason: str,
        end_confirmed: bool,
        flow_valid: bool,
        flow_total: Optional[float],
    ) -> tuple[float, Optional[float]]:
        duration = max(0.0, (now - row.started_at).total_seconds())
        water_l = row.water_l
        if flow_valid and flow_total is not None and row.flow_start_total_l is not None:
            water_l = round(max(0.0, float(flow_total) - float(row.flow_start_total_l)), 3)
        row.ended_at = now
        row.duration_s = round(duration, 2)
        row.stop_reason = stop_reason
        row.end_confirmed = bool(end_confirmed)
        row.water_l = water_l
        return duration, water_l

    def _stop_notification(
        self,
        source: str,
        mode: str,
        trigger: Optional[str],
        stop_reason: str,
        duration_s: Optional[float],
        water_l: Optional[float],
        confirmed: bool,
    ) -> dict[str, Any]:
        label = label_for(source)
        human = STOP_TEXT.get(stop_reason, stop_reason.replace("_", " "))
        message = f"{label} pump stopped: {human}. Run time: {format_duration(duration_s)}."
        if not confirmed:
            message += " End time was not confirmed because the link was lost."
        if water_l is not None:
            message += f" Water used: {water_l:.2f} L."
        title = "Irrigation stopped" if confirmed else "Irrigation stopped (end not confirmed)"
        return {
            "kind": "irrigation_stopped",
            "title": title,
            "message": message,
            "level": "warning" if not confirmed else STOP_LEVELS.get(stop_reason, "info"),
            "source": source,
            "data": {
                "mode": mode,
                "trigger": trigger,
                "reason": stop_reason,
                "duration_s": duration_s,
                "water_l": water_l,
                "end_confirmed": confirmed,
            },
        }

    async def ingest(self, message: TelemetryMessage, source: str, transport: str) -> None:
        data = message.model_dump()
        now = utcnow()
        prev = self.runtime.telemetry if (self.runtime.telemetry is not None and self.runtime.telemetry_source == source) else None
        prev_readings: dict[str, Any] = prev.get("readings", {}) if prev else {}
        was_link_lost = bool(self.runtime.link_lost) if prev is not None else False
        prev_on: Optional[bool] = bool(prev["pump"]["on"]) if prev is not None else None
        cur_on = bool(data["pump"]["on"])
        readings = data["readings"]
        flow = readings["flow"]
        flow_valid = bool(flow.get("enabled") and flow.get("ok") and flow.get("total_l") is not None)
        flow_total = flow.get("total_l") if flow_valid else None
        label = label_for(source)
        pending_notifications: list[dict[str, Any]] = []
        trigger = data["pump"].get("source") or data["mode"]

        with self.db.session() as session:
            open_row = self._open_session(session, source)

            # ---------------- Pump and irrigation session state ----------------
            if cur_on:
                if open_row is not None and prev_on is False:
                    # A stale open session exists even though telemetry says the pump was off.
                    duration, water_l = self._close_session(
                        open_row, now, "state_resync", False, flow_valid, flow_total
                    )
                    pending_notifications.append(
                        self._stop_notification(source, open_row.mode, open_row.trigger, "state_resync", duration, water_l, False)
                    )
                    open_row = None
                if open_row is None:
                    row = IrrigationSession(
                        started_at=now,
                        trigger=trigger if trigger in TRIGGER_TEXT else data["mode"],
                        mode=data["mode"],
                        source=source,
                        transport=transport,
                        end_confirmed=True,
                        flow_start_total_l=flow_total,
                    )
                    session.add(row)
                    session.add(
                        PumpEvent(
                            at=now,
                            on=True,
                            reason=data["pump"].get("reason") or "started",
                            origin=data["pump"].get("source") or data["mode"],
                            mode=data["mode"],
                            source=source,
                        )
                    )
                    pending_notifications.append(
                        {
                            "kind": "irrigation_started",
                            "title": "Irrigation started",
                            "message": f"{label} pump started. Trigger: {TRIGGER_TEXT.get(trigger, trigger)}. Mode: {data['mode']}.",
                            "level": "info",
                            "source": source,
                            "data": {
                                "mode": data["mode"],
                                "trigger": trigger,
                                "reason": data["pump"].get("reason"),
                            },
                        }
                    )
            else:
                if open_row is not None:
                    if prev_on is False:
                        # Stale session from an older connection: close it without claiming a confirmed stop.
                        self._close_session(open_row, now, "state_resync", False, flow_valid, flow_total)
                    else:
                        stop_reason = data["pump"].get("reason") or "unknown"
                        confirmed = (prev_on is True) and not was_link_lost
                        origin = (prev.get("pump", {}).get("source") if prev else None) or open_row.trigger
                        duration, water_l = self._close_session(
                            open_row, now, stop_reason, confirmed, flow_valid, flow_total
                        )
                        session.add(
                            PumpEvent(
                                at=now,
                                on=False,
                                reason=stop_reason,
                                origin=origin,
                                mode=data["mode"],
                                source=source,
                            )
                        )
                        pending_notifications.append(
                            self._stop_notification(source, open_row.mode, open_row.trigger, stop_reason, duration, water_l, confirmed)
                        )
                        if stop_reason == "runtime_limit":
                            pending_notifications.append(
                                {
                                    "kind": "runtime_limit",
                                    "title": "Pump runtime limit reached",
                                    "message": f"{label} pump stopped after reaching the maximum runtime of {data['safety']['max_runtime_s']} s.",
                                    "level": "danger",
                                    "source": source,
                                    "dedupe_key": "runtime_limit",
                                    "cooldown_s": 5,
                                    "data": {"max_runtime_s": data["safety"]["max_runtime_s"]},
                                }
                            )
                elif prev_on is True:
                    # Session row was missing (for example after a manual database change).
                    stop_reason = data["pump"].get("reason") or "unknown"
                    confirmed = not was_link_lost
                    origin = (prev.get("pump", {}).get("source") if prev else None) or data["mode"]
                    session.add(
                        PumpEvent(at=now, on=False, reason=stop_reason, origin=origin, mode=data["mode"], source=source)
                    )
                    pending_notifications.append(
                        self._stop_notification(source, data["mode"], origin, stop_reason, None, None, confirmed)
                    )

            # ---------------- Historical reading row ----------------
            session.add(
                SensorReading(
                    recorded_at=now,
                    source=source,
                    transport=transport,
                    device_id=data["device_id"],
                    soil_raw=readings["soil"].get("raw"),
                    soil_pct=readings["soil"].get("pct"),
                    soil_valid=bool(readings["soil"].get("enabled") and readings["soil"].get("ok")),
                    temperature_c=readings["temperature_c"].get("value"),
                    temperature_valid=bool(readings["temperature_c"].get("enabled") and readings["temperature_c"].get("ok")),
                    humidity_pct=readings["humidity_pct"].get("value"),
                    humidity_valid=bool(readings["humidity_pct"].get("enabled") and readings["humidity_pct"].get("ok")),
                    rain=readings["rain"].get("value"),
                    rain_valid=bool(readings["rain"].get("enabled") and readings["rain"].get("ok")),
                    water_ok=readings["water_ok"].get("value"),
                    water_valid=bool(readings["water_ok"].get("enabled") and readings["water_ok"].get("ok")),
                    flow_lpm=flow.get("value_lpm"),
                    flow_total_l=flow.get("total_l"),
                    flow_valid=flow_valid,
                    mode=data["mode"],
                    pump_on=cur_on,
                    raw_json=json.dumps(data, separators=(",", ":")),
                )
            )

        # ---------------- Condition and sensor alerts (outside the DB transaction) ----------------
        auto_cfg = self.get_auto_config()
        threshold = float(auto_cfg.get("soil_threshold_pct", 35.0))

        soil = readings["soil"]
        soil_valid = bool(soil.get("enabled") and soil.get("ok") and soil.get("pct") is not None)
        if soil_valid and float(soil["pct"]) < threshold:
            prev_soil = prev_readings.get("soil") or {}
            prev_valid = bool(prev_soil.get("enabled") and prev_soil.get("ok") and prev_soil.get("pct") is not None)
            prev_pct = float(prev_soil["pct"]) if prev_valid else None
            if prev_pct is None or prev_pct >= threshold:
                pending_notifications.append(
                    {
                        "kind": "soil_below_threshold",
                        "title": "Soil moisture below threshold",
                        "message": f"{label} soil moisture is {float(soil['pct']):.1f}%, below the configured {threshold:.1f}% threshold.",
                        "level": "warning",
                        "source": source,
                        "dedupe_key": "soil_below_threshold",
                        "cooldown_s": 60,
                        "data": {"soil_pct": soil["pct"], "threshold": threshold},
                    }
                )

        water = readings["water_ok"]
        cur_low = bool(water.get("enabled") and water.get("ok") and water.get("value") is False)
        prev_water = prev_readings.get("water_ok")
        prev_low = bool(prev_water and prev_water.get("enabled") and prev_water.get("ok") and prev_water.get("value") is False)
        if cur_low and not prev_low:
            pending_notifications.append(
                {
                    "kind": "low_water",
                    "title": "Low water level",
                    "message": f"{label} float switch reports low water. The pump is blocked until water is available.",
                    "level": "warning",
                    "source": source,
                    "dedupe_key": "low_water",
                    "cooldown_s": 30,
                }
            )

        rain = readings["rain"]
        cur_rain = bool(rain.get("enabled") and rain.get("ok") and rain.get("value") is True)
        prev_rain = prev_readings.get("rain")
        prev_raining = bool(prev_rain and prev_rain.get("enabled") and prev_rain.get("ok") and prev_rain.get("value") is True)
        if cur_rain and not prev_raining:
            pending_notifications.append(
                {
                    "kind": "rain_detected",
                    "title": "Rain detected",
                    "message": f"{label} rain sensor reports rain. Automatic and scheduled irrigation are blocked while rain is detected.",
                    "level": "warning",
                    "source": source,
                    "dedupe_key": "rain_detected",
                    "cooldown_s": 30,
                }
            )

        cur_estop = bool(data.get("estop"))
        prev_estop = bool(prev.get("estop")) if prev else False
        if cur_estop and not prev_estop:
            pending_notifications.append(
                {
                    "kind": "emergency_stop",
                    "title": "Emergency stop active",
                    "message": f"{label} emergency stop is active. The pump is OFF until the stop is reset.",
                    "level": "danger",
                    "source": source,
                    "dedupe_key": "emergency_stop",
                    "cooldown_s": 5,
                }
            )

        sensor_groups = [
            ("soil", "Soil Moisture", ["soil"]),
            ("dht22", "DHT22 Temperature & Humidity", ["temperature_c", "humidity_pct"]),
            ("float", "Float Switch", ["water_ok"]),
            ("rain", "Rain Sensor", ["rain"]),
            ("flow", "Water Flow Sensor", ["flow"]),
        ]
        for group, title, keys in sensor_groups:
            current_bad = any(readings[k].get("enabled") and not readings[k].get("ok") for k in keys)
            previous_bad = any(
                (prev_readings.get(k) or {}).get("enabled") and not (prev_readings.get(k) or {}).get("ok")
                for k in keys
            )
            if not current_bad or previous_bad:
                continue
            errors = [readings[k].get("error") for k in keys if readings[k].get("enabled") and not readings[k].get("ok")]
            error = next((item for item in errors if item), "unavailable")
            if group == "soil" and error == "uncalibrated":
                kind = "invalid_reading"
                title_text = "Soil moisture is not calibrated"
                message_text = f"{label} soil moisture has no valid calibration. Record dry and wet references in Calibration; automatic irrigation is blocked until then."
            else:
                kind = "sensor_disconnected" if error in {"dht_read_failed", "sensor_fault", "out_of_range"} else "invalid_reading"
                title_text = f"{title} reading unavailable"
                message_text = f"{label} {title} is enabled but not reporting a valid reading ({error.replace('_', ' ')})."
            pending_notifications.append(
                {
                    "kind": kind,
                    "title": title_text,
                    "message": message_text,
                    "level": "warning",
                    "source": source,
                    "dedupe_key": f"sensor:{group}:{error}",
                    "cooldown_s": 60,
                    "data": {"sensor": group, "error": error},
                }
            )

        # Update the live snapshot only after the message is fully validated and stored.
        self.runtime.telemetry = data
        self.runtime.telemetry_at = now
        self.runtime.telemetry_source = source
        self.runtime.telemetry_transport = transport
        self.runtime.telemetry_seq = message.seq
        self.runtime.link_lost = False

        for item in pending_notifications:
            await self.notifications.create(**item)

    async def handle_link_down(self, info: dict[str, Any], reason: str, unexpected: bool) -> None:
        """Close sessions only when the simulated device stops; hardware sessions await reconnect."""
        if not info.get("simulated"):
            if self.runtime.telemetry is not None and self.runtime.telemetry_source == "hardware":
                self.runtime.link_lost = True
            return

        now = utcnow()
        pending: list[dict[str, Any]] = []
        with self.db.session() as session:
            open_row = self._open_session(session, "simulation")
            if open_row is not None:
                stop_reason = "simulation_stopped" if not unexpected else "unknown_after_disconnect"
                duration, water_l = self._close_session(open_row, now, stop_reason, False, False, None)
                session.add(
                    PumpEvent(
                        at=now,
                        on=False,
                        reason=stop_reason,
                        origin=open_row.trigger,
                        mode=open_row.mode,
                        source="simulation",
                    )
                )
                pending.append(
                    self._stop_notification(
                        "simulation", open_row.mode, open_row.trigger, stop_reason, duration, water_l, False
                    )
                )
        self.runtime.telemetry = None
        self.runtime.telemetry_at = None
        self.runtime.telemetry_source = None
        self.runtime.telemetry_transport = None
        self.runtime.telemetry_seq = None
        self.runtime.link_lost = False
        for item in pending:
            await self.notifications.create(**item)

    def latest_summary(self) -> Optional[dict[str, Any]]:
        if self.runtime.telemetry is None:
            return None
        return {
            "telemetry": self.runtime.telemetry,
            "at": to_iso(self.runtime.telemetry_at),
            "source": self.runtime.telemetry_source,
            "transport": self.runtime.telemetry_transport,
            "link_lost": self.runtime.link_lost,
        }
