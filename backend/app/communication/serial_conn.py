"""USB Serial transport for the ESP32 (PySerial)."""

from __future__ import annotations

import asyncio
import logging
import threading
from typing import Any, Callable, Optional

from .base import DeviceConnection, DisconnectHandler, ErrorHandler, MessageHandler
from .errors import CommunicationError, FrameError
from .framer import LineFramer

logger = logging.getLogger(__name__)

# USB bridge chips commonly used on ESP32 development boards.
ESPRESSIF_VIDS = {"10C4", "1A86", "303A", "0403", "067B", "1A86"}


def list_serial_ports() -> list[dict[str, Any]]:
    """Return detected serial ports with a hint for common ESP32 USB bridge chips."""
    try:
        from serial.tools import list_ports
    except Exception as exc:  # pragma: no cover - pyserial is a required dependency
        raise CommunicationError("serial_unavailable", f"PySerial is not available: {exc}", 500)

    ports: list[dict[str, Any]] = []
    for item in list_ports.comports():
        vid = f"{item.vid:04X}" if getattr(item, "vid", None) is not None else None
        pid = f"{item.pid:04X}" if getattr(item, "pid", None) is not None else None
        text = f"{item.description or ''} {item.manufacturer or ''} {item.hwid or ''}".upper()
        likely = bool(
            (vid in ESPRESSIF_VIDS)
            or any(token in text for token in ("CP210", "CH340", "CH910", "ESP32", "USB SERIAL"))
        )
        ports.append(
            {
                "port": item.device,
                "description": item.description or "Serial port",
                "manufacturer": item.manufacturer or "",
                "hwid": item.hwid or "",
                "vid": vid,
                "pid": pid,
                "likely_esp32": likely,
            }
        )
    ports.sort(key=lambda entry: (not entry["likely_esp32"], entry["port"]))
    return ports


class SerialConnection(DeviceConnection):
    kind = "serial"
    simulated = False

    def __init__(
        self,
        on_message: MessageHandler,
        on_disconnect: DisconnectHandler,
        port: str,
        baudrate: int = 115200,
        on_error: Optional[ErrorHandler] = None,
        serial_factory: Optional[Callable[..., Any]] = None,
        read_timeout: float = 0.2,
    ) -> None:
        super().__init__(on_message, on_disconnect, on_error)
        self.port = port
        self.baudrate = baudrate
        self._serial_factory = serial_factory
        self._read_timeout = read_timeout
        self._serial: Any = None
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._closing = threading.Event()
        self._loss_reported = threading.Event()
        self._framer = LineFramer()
        self._framer_lock = threading.Lock()
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._write_lock: Optional[asyncio.Lock] = None

    def info(self) -> dict:
        return {
            "kind": self.kind,
            "simulated": False,
            "port": self.port,
            "baudrate": self.baudrate,
        }

    async def connect(self) -> None:
        if self._connected:
            return
        self._loop = asyncio.get_running_loop()
        self._write_lock = asyncio.Lock()
        self._closing.clear()
        self._loss_reported.clear()
        self._stop_event.clear()
        self._framer.reset()
        try:
            if self._serial_factory is not None:
                serial_obj = self._serial_factory(
                    port=self.port,
                    baudrate=self.baudrate,
                    timeout=self._read_timeout,
                    write_timeout=1.0,
                )
            else:
                import serial

                serial_obj = serial.Serial(
                    port=self.port,
                    baudrate=self.baudrate,
                    timeout=self._read_timeout,
                    write_timeout=1.0,
                )
            if hasattr(serial_obj, "is_open") and not serial_obj.is_open:
                serial_obj.open()
            self._serial = serial_obj
            self._connected = True
        except Exception as exc:
            self._serial = None
            self._connected = False
            raise CommunicationError(
                "serial_open_failed",
                f"Could not open {self.port}. Check the cable, port, and driver. ({exc})",
                502,
            ) from exc

        self._thread = threading.Thread(
            target=self._read_loop, name=f"serial-reader-{self.port}", daemon=True
        )
        self._thread.start()
        logger.info("Serial connected on %s at %s baud", self.port, self.baudrate)

    def _read_loop(self) -> None:
        try:
            while not self._stop_event.is_set():
                data = self._serial.readline()
                if not data:
                    continue
                if isinstance(data, str):
                    data = data.encode("utf-8")
                try:
                    with self._framer_lock:
                        lines = self._framer.feed(data)
                except FrameError as exc:
                    self._post_error(exc.code, exc.message)
                    continue
                for line in lines:
                    self._post_message(line)
        except Exception as exc:  # device unplugged or port closed unexpectedly
            if not self._stop_event.is_set() and not self._closing.is_set():
                self._report_unexpected_loss(f"Serial read failed on {self.port}: {exc}")
            return
        self._connected = False

    def _post_message(self, line: str) -> None:
        if self._loop is None or self._loop.is_closed():
            return

        def dispatch() -> None:
            asyncio.create_task(self._on_message(line))

        self._loop.call_soon_threadsafe(dispatch)

    def _post_error(self, code: str, message: str) -> None:
        if self._on_error is None or self._loop is None or self._loop.is_closed():
            return
        self._loop.call_soon_threadsafe(lambda: asyncio.create_task(self._on_error(code, message)))

    def _report_unexpected_loss(self, reason: str) -> None:
        if self._loss_reported.is_set() or self._closing.is_set():
            return
        self._loss_reported.set()
        self._connected = False
        logger.warning(reason)
        if self._loop is not None and not self._loop.is_closed():
            self._loop.call_soon_threadsafe(lambda: asyncio.create_task(self._on_disconnect(reason)))

    def _write_bytes(self, payload: bytes) -> None:
        if self._serial is None:
            raise OSError("Serial port is not open")
        self._serial.write(payload)
        if hasattr(self._serial, "flush"):
            self._serial.flush()

    async def send_line(self, line: str) -> None:
        if not self._connected or self._serial is None:
            raise CommunicationError("not_connected", "No USB serial device is connected", 409)
        payload = (line.rstrip("\r\n") + "\n").encode("utf-8")
        if self._write_lock is None:
            raise CommunicationError("not_connected", "Serial connection is not ready", 409)
        try:
            async with self._write_lock:
                await asyncio.to_thread(self._write_bytes, payload)
        except Exception as exc:
            self._report_unexpected_loss(f"Serial write failed on {self.port}: {exc}")
            raise CommunicationError(
                "serial_write_failed", f"Could not write to {self.port}: {exc}", 502
            ) from exc

    async def disconnect(self) -> None:
        self._closing.set()
        self._stop_event.set()
        self._connected = False
        serial_obj = self._serial
        self._serial = None
        if serial_obj is not None:
            try:
                if hasattr(serial_obj, "cancel_read"):
                    serial_obj.cancel_read()
            except Exception:
                pass
            try:
                serial_obj.close()
            except Exception:
                pass
        thread = self._thread
        self._thread = None
        if thread is not None and thread.is_alive():
            await asyncio.to_thread(thread.join, 0.8)
        logger.info("Serial disconnected from %s", self.port)
