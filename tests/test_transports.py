"""USB Serial and BLE transport tests using fake serial ports and BLE clients."""

from __future__ import annotations

import asyncio
import queue
import time
from types import SimpleNamespace

import pytest

from app.communication.ble_conn import RX_CHAR_UUID, TX_CHAR_UUID, BleConnection, discover_ble_devices
from app.communication.errors import CommunicationError
from app.communication.serial_conn import SerialConnection, list_serial_ports

from tests.helpers import sample_telemetry, wait_for


class FakeSerial:
    def __init__(self, *, fail_after: float | None = None, write_error: bool = False) -> None:
        self.is_open = True
        self.closed = False
        self.writes: list[bytes] = []
        self._incoming: "queue.Queue[bytes]" = queue.Queue()
        self._fail_after = fail_after
        self._write_error = write_error
        self._started = time.monotonic()

    def push_line(self, text: str) -> None:
        self._incoming.put((text + "\n").encode("utf-8"))

    def push_bytes(self, data: bytes) -> None:
        self._incoming.put(data)

    def readline(self) -> bytes:
        if self.closed:
            raise OSError("port closed")
        if self._fail_after is not None and time.monotonic() - self._started >= self._fail_after:
            raise OSError("device unplugged")
        try:
            return self._incoming.get(timeout=0.03)
        except queue.Empty:
            return b""

    def write(self, data: bytes) -> int:
        if self.closed:
            raise OSError("port closed")
        if self._write_error:
            raise OSError("write denied")
        self.writes.append(bytes(data))
        return len(data)

    def flush(self) -> None:
        pass

    def cancel_read(self) -> None:
        pass

    def close(self) -> None:
        self.closed = True
        self.is_open = False


@pytest.mark.asyncio
async def test_serial_connect_receive_send_and_disconnect():
    fake = FakeSerial()
    received: list[str] = []
    disconnected: list[str] = []
    errors: list[tuple[str, str]] = []

    async def on_message(line: str) -> None:
        received.append(line)

    async def on_disconnect(reason: str) -> None:
        disconnected.append(reason)

    async def on_error(code: str, message: str) -> None:
        errors.append((code, message))

    conn = SerialConnection(
        on_message=on_message,
        on_disconnect=on_disconnect,
        port="COM_TEST",
        on_error=on_error,
        serial_factory=lambda **kwargs: fake,
    )
    await conn.connect()
    assert conn.connected is True
    assert conn.info()["port"] == "COM_TEST"

    fake.push_bytes(b'{"type":"ack",')
    fake.push_line('"id":"1","cmd":"ping","ok":true}')
    await wait_for(lambda: len(received) == 1)
    assert received[0] == '{"type":"ack","id":"1","cmd":"ping","ok":true}'

    await conn.send_line('{"type":"command","id":"2","cmd":"ping","args":{}}')
    assert fake.writes and fake.writes[-1].endswith(b"\n")
    assert b'"cmd":"ping"' in fake.writes[-1]

    await conn.disconnect()
    assert conn.connected is False
    assert disconnected == []


@pytest.mark.asyncio
async def test_serial_unexpected_disconnect_reports_once():
    fake = FakeSerial(fail_after=0.08)
    received: list[str] = []
    disconnected: list[str] = []

    async def on_message(line: str) -> None:
        received.append(line)

    async def on_disconnect(reason: str) -> None:
        disconnected.append(reason)

    conn = SerialConnection(
        on_message=on_message, on_disconnect=on_disconnect, port="COM_TEST", serial_factory=lambda **kwargs: fake
    )
    await conn.connect()
    await wait_for(lambda: len(disconnected) == 1, timeout=2.0, message="serial disconnect")
    assert "Serial read failed" in disconnected[0]
    assert conn.connected is False
    await asyncio.sleep(0.1)
    assert len(disconnected) == 1
    await conn.disconnect()


@pytest.mark.asyncio
async def test_serial_write_failure_raises_and_reports_disconnect():
    fake = FakeSerial(write_error=True)
    disconnected: list[str] = []

    async def on_message(line: str) -> None:
        pass

    async def on_disconnect(reason: str) -> None:
        disconnected.append(reason)

    conn = SerialConnection(
        on_message=on_message, on_disconnect=on_disconnect, port="COM_TEST", serial_factory=lambda **kwargs: fake
    )
    await conn.connect()
    with pytest.raises(CommunicationError) as exc:
        await conn.send_line('{"type":"command"}')
    assert exc.value.code == "serial_write_failed"
    await wait_for(lambda: len(disconnected) == 1)
    await conn.disconnect()


@pytest.mark.asyncio
async def test_serial_connect_failure_has_clear_error():
    def factory(**kwargs):
        raise OSError("port in use")

    async def on_message(line: str) -> None:
        pass

    async def on_disconnect(reason: str) -> None:
        pass

    conn = SerialConnection(
        on_message=on_message, on_disconnect=on_disconnect, port="COM9", serial_factory=factory
    )
    with pytest.raises(CommunicationError) as exc:
        await conn.connect()
    assert exc.value.code == "serial_open_failed"
    assert "COM9" in exc.value.message
    assert conn.connected is False


def test_list_serial_ports_marks_common_esp32_bridges(monkeypatch):
    from serial.tools import list_ports

    def fake_comports():
        return [
            SimpleNamespace(device="COM7", description="Bluetooth Standard Serial", manufacturer="Microsoft", hwid="BTHENUM", vid=None, pid=None),
            SimpleNamespace(device="COM3", description="Silicon Labs CP210x USB to UART Bridge", manufacturer="Silicon Labs", hwid="USB VID:PID=10C4:EA60", vid=0x10C4, pid=0xEA60),
        ]

    monkeypatch.setattr(list_ports, "comports", fake_comports)
    ports = list_serial_ports()
    assert ports[0]["port"] == "COM3"
    assert ports[0]["likely_esp32"] is True
    assert ports[1]["port"] == "COM7"
    assert ports[1]["likely_esp32"] is False
    assert ports[0]["vid"] == "10C4"


class FakeBleakClient:
    def __init__(self, address: str, disconnected_callback) -> None:
        self.address = address
        self._disconnected_callback = disconnected_callback
        self.is_connected = False
        self.notify_callback = None
        self.notify_uuid = None
        self.writes: list[tuple[str, bytes, bool]] = []
        self.disconnect_calls = 0

    async def connect(self) -> None:
        self.is_connected = True

    async def start_notify(self, uuid: str, callback) -> None:
        self.notify_uuid = uuid
        self.notify_callback = callback

    async def stop_notify(self, uuid: str) -> None:
        self.notify_uuid = None

    async def write_gatt_char(self, uuid: str, data: bytes, response: bool = False) -> None:
        if not self.is_connected:
            raise OSError("not connected")
        self.writes.append((uuid, bytes(data), response))

    async def disconnect(self) -> None:
        self.is_connected = False
        self.disconnect_calls += 1

    def emit(self, data: bytes) -> None:
        assert self.notify_callback is not None
        self.notify_callback(None, bytearray(data))

    def drop(self) -> None:
        self.is_connected = False
        self._disconnected_callback(self)


@pytest.mark.asyncio
async def test_ble_connect_subscribe_notify_and_chunked_write():
    clients: list[FakeBleakClient] = []

    def factory(address: str, callback):
        client = FakeBleakClient(address, callback)
        clients.append(client)
        return client

    received: list[str] = []
    disconnected: list[str] = []

    async def on_message(line: str) -> None:
        received.append(line)

    async def on_disconnect(reason: str) -> None:
        disconnected.append(reason)

    conn = BleConnection(
        on_message=on_message,
        on_disconnect=on_disconnect,
        address="AA:BB:CC:DD:EE:FF",
        device_name="SmartIrrigation-ESP32",
        client_factory=factory,
    )
    await conn.connect()
    client = clients[0]
    assert conn.connected is True
    assert client.notify_uuid == TX_CHAR_UUID

    # Receive telemetry split into 7-byte BLE notification chunks.
    message = '{"type":"ack","protocol":1,"id":"1","cmd":"ping","ok":true,"message":"ok"}'
    payload = (message + "\n").encode()
    for index in range(0, len(payload), 7):
        client.emit(payload[index:index + 7])
    await wait_for(lambda: received == [message], message="BLE reassembled message")

    # A second message can arrive in the same chunk stream.
    payload2 = b'{"type":"event","event":"boot","at_ms":1}\n'
    for byte in payload2:
        client.emit(bytes([byte]))
    await wait_for(lambda: len(received) == 2, message="second BLE message")
    assert received[1].startswith('{"type":"event"')

    # Send a command longer than one default ATT payload and check reassembly.
    command = '{"type":"command","protocol":1,"id":"abc","cmd":"pump.start","args":{"lease_s":60}}'
    await conn.send_line(command)
    assert all(len(data) <= 20 for _, data, _ in client.writes)
    assert all(uuid == RX_CHAR_UUID and response is True for uuid, _, response in client.writes)
    assert b"".join(data for _, data, _ in client.writes) == (command + "\n").encode()

    # Unexpected disconnect is reported once.
    client.drop()
    await wait_for(lambda: len(disconnected) == 1, message="BLE disconnect")
    assert conn.connected is False
    await asyncio.sleep(0.05)
    assert len(disconnected) == 1
    await conn.disconnect()


@pytest.mark.asyncio
async def test_ble_connect_failure_and_disconnect_cleanup():
    class FailingClient(FakeBleakClient):
        async def connect(self) -> None:
            raise OSError("adapter is off")

    async def on_message(line: str) -> None:
        pass

    async def on_disconnect(reason: str) -> None:
        pass

    conn = BleConnection(
        on_message=on_message,
        on_disconnect=on_disconnect,
        address="11:22:33:44:55:66",
        client_factory=lambda address, callback: FailingClient(address, callback),
    )
    with pytest.raises(CommunicationError) as exc:
        await conn.connect()
    assert exc.value.code == "ble_connect_failed"
    assert conn.connected is False

    good = FakeBleakClient("11:22:33:44:55:66", lambda _c: None)
    conn = BleConnection(
        on_message=on_message,
        on_disconnect=on_disconnect,
        address="11:22:33:44:55:66",
        client_factory=lambda address, callback: good,
    )
    await conn.connect()
    await conn.disconnect()
    assert good.disconnect_calls == 1
    assert conn.connected is False
    with pytest.raises(CommunicationError) as exc:
        await conn.send_line('{"type":"command"}')
    assert exc.value.code == "not_connected"


@pytest.mark.asyncio
async def test_ble_discovery_filters_matching_name_or_service():
    class FakeScanner:
        @staticmethod
        async def discover(timeout: float = 5.0, return_adv: bool = True):
            return {
                "1": (
                    SimpleNamespace(address="AA:1", name="SmartIrrigation-ESP32"),
                    SimpleNamespace(local_name="SmartIrrigation-ESP32", service_uuids=[], rssi=-48),
                ),
                "2": (
                    SimpleNamespace(address="AA:2", name="Other radio"),
                    SimpleNamespace(local_name="Other radio", service_uuids=["6e400001-b5a3-f393-e0a9-e50e24dcca9e"], rssi=-70),
                ),
                "3": (
                    SimpleNamespace(address="AA:3", name="Headphones"),
                    SimpleNamespace(local_name="Headphones", service_uuids=["0000110b-0000-1000-8000-00805f9b34fb"], rssi=-30),
                ),
            }

    devices = await discover_ble_devices("SmartIrrigation-ESP32", timeout=0.1, scanner=FakeScanner)
    assert [item["address"] for item in devices] == ["AA:1", "AA:2"]
    assert all(item["compatible"] for item in devices)
    assert devices[0]["rssi"] == -48


@pytest.mark.asyncio
async def test_ble_discovery_wraps_scanner_errors():
    class BrokenScanner:
        @staticmethod
        async def discover(timeout: float = 5.0, return_adv: bool = True):
            raise OSError("Bluetooth is turned off")

    with pytest.raises(CommunicationError) as exc:
        await discover_ble_devices("SmartIrrigation-ESP32", scanner=BrokenScanner)
    assert exc.value.code == "ble_scan_failed"
    assert "Bluetooth" in exc.value.message
