"""Single-session connection manager: owns one active transport and reconnect logic."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Awaitable, Callable, Optional

from app.config import Settings
from app.time_utils import to_iso, utcnow

from .base import DeviceConnection, ErrorHandler, MessageHandler
from .ble_conn import BleConnection, discover_ble_devices
from .errors import CommunicationError
from .serial_conn import SerialConnection, list_serial_ports
from .simulated import SimulatedDevice

logger = logging.getLogger(__name__)

StateChangeHandler = Callable[[], Awaitable[None]]
LinkDownHandler = Callable[[dict[str, Any], str, bool], Awaitable[None]]
SessionReadyHandler = Callable[[], Awaitable[None]]


class ConnectionManager:
    def __init__(
        self,
        settings: Settings,
        on_message: MessageHandler,
        on_state_change: StateChangeHandler,
        on_link_down: LinkDownHandler,
        on_session_ready: SessionReadyHandler,
        on_transport_error: ErrorHandler,
        serial_lister: Optional[Callable[[], list[dict[str, Any]]]] = None,
        serial_factory: Optional[Callable[..., Any]] = None,
        ble_client_factory: Optional[Callable[..., Any]] = None,
        ble_scanner: Optional[Any] = None,
        sim_clock: Optional[Callable[[], float]] = None,
        sim_start_loop: bool = True,
        sim_tick_interval: float = 0.2,
        reconnect_delays: Optional[list[float]] = None,
    ) -> None:
        self.settings = settings
        self._on_message = on_message
        self._on_state_change = on_state_change
        self._on_link_down = on_link_down
        self._on_session_ready = on_session_ready
        self._on_transport_error = on_transport_error
        self._serial_lister = serial_lister or list_serial_ports
        self._serial_factory = serial_factory
        self._ble_client_factory = ble_client_factory
        self._ble_scanner = ble_scanner
        self._sim_clock = sim_clock
        self._sim_start_loop = sim_start_loop
        self._sim_tick_interval = sim_tick_interval
        self._reconnect_delays = reconnect_delays or [1.0, 2.0, 4.0, 8.0, 15.0]

        self._active: Optional[DeviceConnection] = None
        self._generation = 0
        self._session_id = 0
        self._lock = asyncio.Lock()
        self._reconnect_task: Optional[asyncio.Task] = None
        self._session_task: Optional[asyncio.Task] = None
        self._auto_reconnect = False
        self._last_endpoint: Optional[dict[str, Any]] = None

        self._state: dict[str, Any] = {
            "connected": False,
            "connecting": False,
            "transport": None,
            "simulated": False,
            "port": None,
            "address": None,
            "device_name": None,
            "baudrate": None,
            "last_error": None,
            "reconnecting": False,
            "reconnect_attempt": 0,
            "reconnect_in_s": None,
            "connected_at": None,
            "disconnected_at": None,
            "session_id": 0,
        }

    # ------------------------------------------------------------------
    # Read-only state
    # ------------------------------------------------------------------

    @property
    def connected(self) -> bool:
        return bool(self._active is not None and self._active.connected and self._state["connected"])

    @property
    def session_id(self) -> int:
        return self._session_id

    @property
    def active(self) -> Optional[DeviceConnection]:
        return self._active

    @property
    def simulated_device(self) -> Optional[SimulatedDevice]:
        if isinstance(self._active, SimulatedDevice):
            return self._active
        return None

    def connection_info(self) -> dict[str, Any]:
        return dict(self._state)

    # ------------------------------------------------------------------
    # Scanning and connecting
    # ------------------------------------------------------------------

    async def scan_serial(self) -> list[dict[str, Any]]:
        return await asyncio.to_thread(self._serial_lister)

    async def scan_ble(self) -> list[dict[str, Any]]:
        return await discover_ble_devices(
            self.settings.ble_device_name,
            timeout=self.settings.ble_scan_seconds,
            scanner=self._ble_scanner,
        )

    async def connect_serial(self, port: Optional[str] = None) -> dict[str, Any]:
        selected = (port or self.settings.serial_port or "").strip()
        if not selected:
            ports = await self.scan_serial()
            if not ports:
                raise CommunicationError(
                    "no_serial_ports",
                    "No serial port was detected. Connect the ESP32 by USB and check the cable and driver.",
                    404,
                )
            preferred = next((p for p in ports if p.get("likely_esp32")), ports[0])
            selected = preferred["port"]
        endpoint = {"kind": "serial", "port": selected, "baudrate": self.settings.serial_baud}
        await self._connect_new(endpoint)
        return self.connection_info()

    async def connect_ble(self, address: str, device_name: str = "") -> dict[str, Any]:
        if not address or not address.strip():
            raise CommunicationError("ble_address_required", "A BLE device address is required", 400)
        endpoint = {"kind": "ble", "address": address.strip(), "device_name": device_name.strip()}
        await self._connect_new(endpoint)
        return self.connection_info()

    async def start_simulation(self) -> dict[str, Any]:
        await self._connect_new({"kind": "simulation"})
        return self.connection_info()

    async def _connect_new(self, endpoint: dict[str, Any]) -> None:
        async with self._lock:
            self._generation += 1
            gen = self._generation
            await self._cancel_reconnect()
            await self._close_active("switching_connection", unexpected=False)
            self._auto_reconnect = endpoint["kind"] in {"serial", "ble"}
            self._last_endpoint = dict(endpoint)

            self._state.update(
                {
                    "connected": False,
                    "connecting": True,
                    "transport": endpoint["kind"],
                    "simulated": endpoint["kind"] == "simulation",
                    "port": endpoint.get("port"),
                    "address": endpoint.get("address"),
                    "device_name": endpoint.get("device_name") or ("Simulated ESP32" if endpoint["kind"] == "simulation" else None),
                    "baudrate": endpoint.get("baudrate"),
                    "last_error": None,
                    "reconnecting": False,
                    "reconnect_attempt": 0,
                    "reconnect_in_s": None,
                    "session_id": 0,
                }
            )
            await self._safe_state_change()

            conn = self._make_connection(endpoint, gen)
            try:
                await conn.connect()
            except Exception as exc:
                try:
                    await conn.disconnect()
                except Exception:
                    pass
                message = getattr(exc, "message", str(exc))
                code = getattr(exc, "code", "connect_failed")
                self._state.update(
                    {
                        "connected": False,
                        "connecting": False,
                        "last_error": message,
                        "disconnected_at": to_iso(utcnow()),
                    }
                )
                await self._safe_state_change()
                if isinstance(exc, CommunicationError):
                    raise
                raise CommunicationError(code, message, 502) from exc

            # A newer user action may have replaced this attempt while connecting.
            if gen != self._generation:
                await conn.disconnect()
                return

            self._session_id += 1
            self._active = conn
            self._state.update(
                {
                    "connected": True,
                    "connecting": False,
                    "simulated": endpoint["kind"] == "simulation",
                    "connected_at": to_iso(utcnow()),
                    "disconnected_at": None,
                    "last_error": None,
                    "session_id": self._session_id,
                }
            )
            await self._safe_state_change()
            self._start_session_ready(gen)

    def _start_session_ready(self, gen: int) -> None:
        if self._session_task is not None and not self._session_task.done():
            self._session_task.cancel()

        async def runner() -> None:
            try:
                await self._on_session_ready()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Session-ready handler failed")

        self._session_task = asyncio.create_task(runner())

    def _make_connection(self, endpoint: dict[str, Any], gen: int) -> DeviceConnection:
        async def raw_handler(line: str) -> None:
            if gen != self._generation or self._active is None:
                return
            await self._on_message(line)

        async def lost_handler(reason: str) -> None:
            await self._handle_connection_lost(gen, reason)

        async def error_handler(code: str, message: str) -> None:
            if gen != self._generation or self._active is None:
                return
            await self._on_transport_error(code, message)

        kind = endpoint["kind"]
        if kind == "serial":
            return SerialConnection(
                on_message=raw_handler,
                on_disconnect=lost_handler,
                port=endpoint["port"],
                baudrate=int(endpoint.get("baudrate") or 115200),
                on_error=error_handler,
                serial_factory=self._serial_factory,
            )
        if kind == "ble":
            return BleConnection(
                on_message=raw_handler,
                on_disconnect=lost_handler,
                address=endpoint["address"],
                device_name=endpoint.get("device_name") or "",
                on_error=error_handler,
                client_factory=self._ble_client_factory,
            )
        if kind == "simulation":
            return SimulatedDevice(
                on_message=raw_handler,
                on_disconnect=lost_handler,
                clock=self._sim_clock,
                on_error=error_handler,
                tick_interval=self._sim_tick_interval,
                start_loop=self._sim_start_loop,
            )
        raise CommunicationError("unsupported_transport", f"Unsupported transport: {kind}", 400)

    # ------------------------------------------------------------------
    # Disconnect and reconnect
    # ------------------------------------------------------------------

    async def _close_active(self, reason: str, unexpected: bool) -> bool:
        conn = self._active
        if conn is None:
            return False
        info = conn.info()
        self._active = None
        self._state.update({"connected": False, "connecting": False})
        try:
            await conn.disconnect()
        except Exception as exc:
            logger.debug("Connection close warning: %s", exc)
        try:
            await self._on_link_down(info, reason, unexpected)
        except Exception:
            logger.exception("Link-down handler failed")
        return True

    async def disconnect(self) -> dict[str, Any]:
        async with self._lock:
            self._generation += 1
            self._auto_reconnect = False
            await self._cancel_reconnect()
            self._state.update(
                {
                    "reconnecting": False,
                    "reconnect_attempt": 0,
                    "reconnect_in_s": None,
                }
            )
            closed = await self._close_active("user_disconnect", unexpected=False)
            if not closed:
                self._state.update({"connected": False, "connecting": False})
            self._session_id = 0
            self._state.update({"disconnected_at": to_iso(utcnow()), "session_id": 0})
            await self._safe_state_change()
            return self.connection_info()

    async def report_link_failure(self, reason: str) -> None:
        """Force the active link down (for example after heartbeat timeouts)."""
        await self._handle_connection_lost(self._generation, reason)

    async def _handle_connection_lost(self, gen: int, reason: str) -> None:
        if gen != self._generation:
            return
        conn = self._active
        if conn is None:
            return
        async with self._lock:
            if gen != self._generation or self._active is not conn:
                return
            logger.warning("Device link lost: %s", reason)
            self._auto_reconnect = conn.kind in {"serial", "ble"}
            info = conn.info()
            self._active = None
            self._state.update(
                {
                    "connected": False,
                    "connecting": False,
                    "last_error": reason,
                    "disconnected_at": to_iso(utcnow()),
                    "reconnecting": False,
                    "reconnect_attempt": 0,
                    "reconnect_in_s": None,
                }
            )
            try:
                await conn.disconnect()
            except Exception:
                pass
            try:
                await self._on_link_down(info, reason, True)
            except Exception:
                logger.exception("Unexpected link-down handler failed")
            await self._safe_state_change()
            if self._auto_reconnect and self._last_endpoint:
                self._reconnect_task = asyncio.create_task(self._reconnect_loop(gen, info, reason))

    async def _cancel_reconnect(self) -> None:
        task = self._reconnect_task
        self._reconnect_task = None
        if task is not None and not task.done():
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

    async def _reconnect_loop(self, gen: int, previous_info: dict[str, Any], initial_reason: str) -> None:
        endpoint = dict(self._last_endpoint or {})
        if not endpoint:
            return
        attempt = 0
        last_reason = initial_reason
        try:
            while self._auto_reconnect and gen == self._generation and endpoint["kind"] in {"serial", "ble"}:
                attempt += 1
                delay = self._reconnect_delays[min(attempt - 1, len(self._reconnect_delays) - 1)]
                self._state.update(
                    {
                        "reconnecting": True,
                        "reconnect_attempt": attempt,
                        "reconnect_in_s": delay,
                        "last_error": last_reason,
                    }
                )
                await self._safe_state_change()
                await asyncio.sleep(delay)
                if not self._auto_reconnect or gen != self._generation:
                    return

                conn = self._make_connection(endpoint, gen)
                try:
                    await conn.connect()
                except Exception as exc:
                    last_reason = f"Reconnect attempt {attempt} failed: {getattr(exc, 'message', str(exc))}"
                    logger.info(last_reason)
                    try:
                        await conn.disconnect()
                    except Exception:
                        pass
                    continue

                if gen != self._generation or not self._auto_reconnect:
                    await conn.disconnect()
                    return

                self._session_id += 1
                self._active = conn
                self._state.update(
                    {
                        "connected": True,
                        "connecting": False,
                        "reconnecting": False,
                        "reconnect_attempt": 0,
                        "reconnect_in_s": None,
                        "last_error": None,
                        "connected_at": to_iso(utcnow()),
                        "disconnected_at": None,
                        "session_id": self._session_id,
                    }
                )
                logger.info("Reconnected to %s (%s)", endpoint["kind"], endpoint.get("port") or endpoint.get("address"))
                await self._safe_state_change()
                self._start_session_ready(gen)
                return
        except asyncio.CancelledError:
            raise
        finally:
            if self._state.get("reconnecting") and not self.connected:
                self._state.update({"reconnecting": False, "reconnect_in_s": None})

    # ------------------------------------------------------------------
    # Sending
    # ------------------------------------------------------------------

    async def send_line(self, line: str) -> None:
        conn = self._active
        if conn is None or not conn.connected or not self._state["connected"]:
            raise CommunicationError("not_connected", "No device is connected", 409)
        try:
            await conn.send_line(line)
        except CommunicationError:
            raise
        except Exception as exc:
            raise CommunicationError("send_failed", f"Could not send to the device: {exc}", 502) from exc

    async def update_simulated_environment(self, updates: dict[str, Any]) -> dict[str, Any]:
        sim = self.simulated_device
        if sim is None:
            raise CommunicationError("simulation_not_active", "Simulation is not running", 409)
        env = sim.update_environment(updates)
        await sim.tick(force_telemetry=True)
        return env

    async def _safe_state_change(self) -> None:
        try:
            await self._on_state_change()
        except Exception:
            logger.exception("State change handler failed")

    async def shutdown(self) -> None:
        self._generation += 1
        self._auto_reconnect = False
        await self._cancel_reconnect()
        if self._session_task is not None and not self._session_task.done():
            self._session_task.cancel()
            try:
                await self._session_task
            except Exception:
                pass
        async with self._lock:
            await self._close_active("application_shutdown", unexpected=False)
