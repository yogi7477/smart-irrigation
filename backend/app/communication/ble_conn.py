"""Bluetooth Low Energy transport for the ESP32 (Bleak)."""

from __future__ import annotations

import asyncio
import logging
from typing import Any, Awaitable, Callable, Optional

from .base import DeviceConnection, DisconnectHandler, ErrorHandler, MessageHandler
from .errors import CommunicationError, FrameError
from .framer import LineFramer, chunk_for_ble

logger = logging.getLogger(__name__)

SERVICE_UUID = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
RX_CHAR_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"  # desktop writes commands here
TX_CHAR_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"  # ESP32 notifies telemetry here
BLE_CHUNK_SIZE = 20


async def discover_ble_devices(
    name_prefix: str,
    timeout: float = 5.0,
    scanner: Any = None,
) -> list[dict[str, Any]]:
    """Scan for BLE devices that match the project's name or service UUID."""
    try:
        if scanner is None:
            from bleak import BleakScanner

            scanner = BleakScanner
        result = await scanner.discover(timeout=timeout, return_adv=True)
    except Exception as exc:
        raise CommunicationError(
            "ble_scan_failed",
            f"Bluetooth scan failed. Check that Bluetooth is on and permitted for this app. ({exc})",
            502,
        ) from exc

    devices: list[dict[str, Any]] = []
    prefix = name_prefix.lower()
    service = SERVICE_UUID.lower()

    # Bleak returns {address: (BLEDevice, AdvertisementData)} when return_adv=True.
    # Accept a plain list as well so mocked scanners and older Bleak versions work.
    if isinstance(result, dict):
        entries = list(result.values())
    else:
        entries = [(device, None) for device in result]

    for device, adv in entries:
        if adv is None:
            name = getattr(device, "name", None) or ""
            service_uuids: list[str] = []
            rssi = getattr(device, "rssi", None)
        else:
            name = getattr(device, "name", None) or getattr(adv, "local_name", None) or ""
            service_uuids = [str(u).lower() for u in (getattr(adv, "service_uuids", None) or [])]
            rssi = getattr(adv, "rssi", getattr(device, "rssi", None))
        name_match = bool(name) and name.lower().startswith(prefix)
        service_match = service in service_uuids
        if not (name_match or service_match):
            continue
        devices.append(
            {
                "name": name or "Unnamed BLE device",
                "address": getattr(device, "address", ""),
                "rssi": rssi,
                "service_uuids": service_uuids,
                "compatible": name_match or service_match,
            }
        )
    devices.sort(key=lambda entry: (entry["rssi"] is None, -(entry["rssi"] or -999), entry["name"]))
    return devices


class BleConnection(DeviceConnection):
    kind = "ble"
    simulated = False

    def __init__(
        self,
        on_message: MessageHandler,
        on_disconnect: DisconnectHandler,
        address: str,
        device_name: str = "",
        on_error: Optional[ErrorHandler] = None,
        client_factory: Optional[Callable[[str, Callable[[Any], None]], Any]] = None,
        chunk_size: int = BLE_CHUNK_SIZE,
    ) -> None:
        super().__init__(on_message, on_disconnect, on_error)
        self.address = address
        self.device_name = device_name
        self._client_factory = client_factory
        self._chunk_size = chunk_size
        self._client: Any = None
        self._framer = LineFramer()
        self._closing = False
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def info(self) -> dict:
        return {
            "kind": self.kind,
            "simulated": False,
            "address": self.address,
            "device_name": self.device_name,
        }

    async def connect(self) -> None:
        if self._connected:
            return
        self._loop = asyncio.get_running_loop()
        self._closing = False
        self._framer.reset()
        client: Any = None
        try:
            if self._client_factory is not None:
                client = self._client_factory(self.address, self._handle_disconnect)
            else:
                from bleak import BleakClient

                client = BleakClient(self.address, disconnected_callback=self._handle_disconnect)
            await client.connect()
            if not getattr(client, "is_connected", True):
                raise RuntimeError("BLE client did not report a connected state")
            self._client = client
            await client.start_notify(TX_CHAR_UUID, self._handle_notification)
            self._connected = True
        except Exception as exc:
            self._connected = False
            self._client = None
            if client is not None:
                try:
                    await client.disconnect()
                except Exception:
                    pass
            raise CommunicationError(
                "ble_connect_failed",
                f"Could not connect to BLE device {self.address}. ({exc})",
                502,
            ) from exc
        logger.info("BLE connected to %s (%s)", self.device_name or "ESP32", self.address)

    def _handle_notification(self, _sender: Any, data: bytearray) -> None:
        if not self._connected:
            return
        try:
            lines = self._framer.feed(bytes(data))
        except FrameError as exc:
            self._schedule_error(exc.code, exc.message)
            return
        for line in lines:
            self._schedule_message(line)

    def _schedule_message(self, line: str) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        loop.call_soon_threadsafe(lambda: asyncio.create_task(self._on_message(line)))

    def _schedule_error(self, code: str, message: str) -> None:
        loop = self._loop
        if self._on_error is None or loop is None or loop.is_closed():
            return
        loop.call_soon_threadsafe(lambda: asyncio.create_task(self._on_error(code, message)))

    def _handle_disconnect(self, _client: Any) -> None:
        if self._closing or not self._connected:
            return
        self._connected = False
        logger.warning("BLE device %s disconnected unexpectedly", self.address)
        loop = self._loop
        if loop is not None and not loop.is_closed():
            loop.call_soon_threadsafe(
                lambda: asyncio.create_task(self._on_disconnect(f"BLE device {self.address} disconnected"))
            )

    async def send_line(self, line: str) -> None:
        if not self._connected or self._client is None:
            raise CommunicationError("not_connected", "No BLE device is connected", 409)
        try:
            for chunk in chunk_for_ble(line, self._chunk_size):
                await self._client.write_gatt_char(RX_CHAR_UUID, chunk, response=True)
        except Exception as exc:
            raise CommunicationError(
                "ble_write_failed", f"BLE write failed: {exc}", 502
            ) from exc

    async def disconnect(self) -> None:
        self._closing = True
        self._connected = False
        client = self._client
        self._client = None
        if client is None:
            return
        try:
            if getattr(client, "is_connected", False):
                try:
                    await client.stop_notify(TX_CHAR_UUID)
                except Exception:
                    pass
                await client.disconnect()
        except Exception as exc:
            logger.debug("BLE disconnect cleanup warning: %s", exc)
        logger.info("BLE disconnected from %s", self.address)
