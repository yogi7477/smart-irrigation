"""Persistence, command timeout/dedup, and connection-manager reconnect tests."""

from __future__ import annotations

import asyncio
import json
import queue
import time
import uuid

import pytest

from app.communication.errors import CommandFailed, CommunicationError
from app.communication.manager import ConnectionManager
from app.communication.serial_conn import SerialConnection
from app.config import Settings
from app.database.session import Database
from app.models.schemas import AckMessage, CommandRequest, ScheduleCreate, encode_message
from app.services.command_service import CommandService
from app.services.config_service import ConfigService
from app.services.hub import Hub
from app.services.notification_service import NotificationService
from app.services.schedule_service import ScheduleService
from tests.helpers import wait_for


def _settings(tmp_path, **overrides) -> Settings:
    values = dict(
        database_url=f"sqlite:///{(tmp_path / 'test.db').as_posix()}",
        command_timeout_s=0.15,
        heartbeat_interval_s=0.2,
        telemetry_stale_s=2.0,
        data_dir=tmp_path,
        serial_baud=115200,
        ble_scan_seconds=0.1,
    )
    values.update(overrides)
    return Settings(**values)


def test_database_storage_persists_across_restart(tmp_path):
    settings = _settings(tmp_path)
    db = Database(settings.database_url)
    config = ConfigService(db)
    config.ensure_seed()
    hub = Hub()
    notifications = NotificationService(db, hub)
    schedules = ScheduleService(db)

    # Change configuration, calibration, schedules, notifications, and readings.
    from app.models.schemas import AutoConfigUpdate, SensorUpdate

    config.update_auto(AutoConfigUpdate(soil_threshold_pct=42.0, hysteresis_pct=6.0, max_runtime_s=300, min_off_s=15, manual_watchdog_s=7))
    config.update_sensor("dht22", SensorUpdate(gpio=4))
    config.apply_soil_calibration(3200, 1100)
    created = schedules.create(
        ScheduleCreate(name="Evening", enabled=True, start_time="18:30", days=[1, 3, 5], duration_s=45), 300
    )

    async def notify():
        await notifications.create(kind="test_event", title="Persisted notice", message="Survives restart", level="warning", source="hardware")

    asyncio.run(notify())

    from app.models.db_models import ErrorLog, NotificationRecord, SensorCalibration

    with db.session() as session:
        session.add(ErrorLog(component="test", code="x", message="persisted error"))
        session.add(NotificationRecord(kind="x", title="y", message="z", level="info", source="system"))
    db.dispose()

    # Reopen the same SQLite file through a fresh Database instance.
    db2 = Database(settings.database_url)
    config2 = ConfigService(db2)
    config2.ensure_seed()
    schedules2 = ScheduleService(db2)
    notifications2 = NotificationService(db2, Hub())

    public = config2.get_public_config()
    assert public["auto"]["soil_threshold_pct"] == 42.0
    assert public["auto"]["max_runtime_s"] == 300
    assert public["sensors"]["dht22"]["gpio"] == 4
    assert public["sensors"]["soil"]["calibrated"] is True
    assert public["sensors"]["soil"]["dry_raw"] == 3200
    assert public["sensors"]["soil"]["wet_raw"] == 1100
    # Defaults for untouched sensors remain intact after restart.
    assert public["sensors"]["soil"]["gpio"] == 34
    assert public["sensors"]["flow"]["enabled"] is False

    items = schedules2.list()
    assert len(items) == 1
    assert items[0]["name"] == "Evening"
    assert items[0]["start_time"] == "18:30"
    assert items[0]["days"] == [1, 3, 5]
    assert items[0]["duration_s"] == 45

    stored = notifications2.list(limit=10)
    assert any(item["title"] == "Persisted notice" for item in stored["items"])
    assert stored["unread"] >= 1

    from sqlalchemy import select

    with db2.session() as session:
        assert session.query(ErrorLog).filter(ErrorLog.message == "persisted error").count() == 1
        assert session.query(SensorCalibration).filter(SensorCalibration.sensor_id == "environment").count() == 0
    db2.dispose()


@pytest.mark.asyncio
async def test_command_acknowledgement_success_and_device_rejection():
    class FakeManager:
        def __init__(self):
            self.connected = True
            self.sent = []

        async def send_line(self, line: str):
            self.sent.append(json.loads(line))

    settings = _settings_for_timeout(0.3)
    manager = FakeManager()
    service = CommandService(manager, settings)  # type: ignore[arg-type]

    async def ack_soon(message_id: str, ok: bool, error: str | None = None):
        await asyncio.sleep(0.01)
        service.handle_ack(
            AckMessage(type="ack", id=message_id, cmd="pump.start", ok=ok, error=error, message="test ack")
        )

    task = asyncio.create_task(service.send_command("pump.start", {"lease_s": 10}))
    await wait_for(lambda: len(manager.sent) == 1)
    # A duplicate identical command while the first is in flight is rejected.
    with pytest.raises(CommandFailed) as dup:
        await service.send_command("pump.start", {"lease_s": 10})
    assert dup.value.code == "duplicate_command"
    cid = manager.sent[0]["id"]
    await ack_soon(cid, True)
    ack = await task
    assert ack["ok"] is True
    assert manager.sent[0]["type"] == "command" and manager.sent[0]["protocol"] == 1
    assert manager.sent[0]["cmd"] == "pump.start"

    task = asyncio.create_task(service.send_command("pump.start", {"lease_s": 20}))
    await wait_for(lambda: len(manager.sent) == 2)
    await ack_soon(manager.sent[1]["id"], False, "low_water")
    with pytest.raises(CommandFailed) as rejected:
        await task
    assert rejected.value.code == "low_water"


def _settings_for_timeout(timeout: float) -> Settings:
    return Settings(command_timeout_s=timeout)


@pytest.mark.asyncio
async def test_command_timeout_and_link_failure_fail_pending_commands():
    class SilentManager:
        connected = True

        def __init__(self):
            self.sent = []

        async def send_line(self, line: str):
            self.sent.append(line)

    settings = _settings_for_timeout(0.05)
    manager = SilentManager()
    service = CommandService(manager, settings)  # type: ignore[arg-type]
    with pytest.raises(CommunicationError) as exc:
        await service.send_command("get_status")
    assert exc.value.code == "command_timeout"

    task = asyncio.create_task(service.send_command("get_status"))
    await wait_for(lambda: len(manager.sent) == 2)
    service.fail_all("link_lost", "The device link closed")
    with pytest.raises(CommunicationError) as exc2:
        await task
    assert exc2.value.code == "link_lost"


@pytest.mark.asyncio
async def test_command_requires_connection_and_bypasses_lock_for_emergency_stop():
    class SlowManager:
        connected = True

        def __init__(self):
            self.sent = []
            self.service = None

        async def send_line(self, line: str):
            payload = json.loads(line)
            self.sent.append(payload)
            if payload["cmd"] == "get_status":
                # Never acknowledge: get_status holds the normal command lock.
                return
            async def ack():
                await asyncio.sleep(0.02)
                self.service.handle_ack(
                    AckMessage(type="ack", id=payload["id"], cmd=payload["cmd"], ok=True, message="stopped")
                )
            asyncio.create_task(ack())

    settings = _settings_for_timeout(0.5)
    manager = SlowManager()
    service = CommandService(manager, settings)  # type: ignore[arg-type]
    manager.service = service

    slow_task = asyncio.create_task(service.send_command("get_status"))
    await wait_for(lambda: len(manager.sent) == 1)
    # emergency_stop must bypass the held lock and complete quickly.
    ack = await asyncio.wait_for(service.send_command("emergency_stop"), timeout=0.3)
    assert ack["ok"] is True
    service.fail_all("done", "test cleanup")
    with pytest.raises(CommunicationError):
        await slow_task

    manager.connected = False
    with pytest.raises(CommunicationError) as exc:
        await service.send_command("ping")
    assert exc.value.code == "not_connected"


class FakeSerialForReconnect:
    instances: list["FakeSerialForReconnect"] = []
    fail_first_after: float = 0.08

    def __init__(self, port: str, baudrate: int, timeout: float, write_timeout: float) -> None:
        self.port = port
        self.baudrate = baudrate
        self.is_open = True
        self.closed = False
        self._incoming: "queue.Queue[bytes]" = queue.Queue()
        self._started = time.monotonic()
        self._fail = len(FakeSerialForReconnect.instances) == 0
        self.writes: list[bytes] = []
        FakeSerialForReconnect.instances.append(self)

    def readline(self) -> bytes:
        if self.closed:
            raise OSError("closed")
        if self._fail and time.monotonic() - self._started >= FakeSerialForReconnect.fail_first_after:
            raise OSError("cable removed")
        try:
            return self._incoming.get(timeout=0.02)
        except queue.Empty:
            return b""

    def write(self, data: bytes) -> int:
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
async def test_manager_reconnects_after_unexpected_serial_disconnect(tmp_path):
    FakeSerialForReconnect.instances = []
    settings = _settings(tmp_path)
    hub = Hub()
    link_events: list[tuple[dict, str, bool]] = []
    ready_count = 0
    states: list[bool] = []

    async def on_message(line: str) -> None:
        pass

    async def on_state_change() -> None:
        states.append(manager.connected)

    async def on_link_down(info, reason, unexpected):
        link_events.append((info, reason, unexpected))

    async def on_session_ready() -> None:
        nonlocal ready_count
        ready_count += 1

    async def on_error(code: str, message: str) -> None:
        pass

    manager = ConnectionManager(
        settings=settings,
        on_message=on_message,
        on_state_change=on_state_change,
        on_link_down=on_link_down,
        on_session_ready=on_session_ready,
        on_transport_error=on_error,
        serial_lister=lambda: [{"port": "COM_TEST", "likely_esp32": True}],
        serial_factory=lambda **kwargs: FakeSerialForReconnect(**kwargs),
        reconnect_delays=[0.05, 0.05],
    )
    try:
        await manager.connect_serial()
        await wait_for(lambda: ready_count == 1, message="initial session ready")
        assert manager.connected is True
        assert len(FakeSerialForReconnect.instances) == 1
        first_session = manager.session_id

        await wait_for(
            lambda: any(event[2] for event in link_events) and ready_count >= 2 and manager.connected,
            timeout=3.0,
            message="automatic reconnect",
        )
        assert len(FakeSerialForReconnect.instances) >= 2
        assert manager.session_id > first_session
        assert any(event[2] for event in link_events)
        assert any("cable removed" in event[1] for event in link_events if event[2])

        # A user disconnect must not trigger a reconnect attempt.
        sessions_before = manager.session_id
        await manager.disconnect()
        await asyncio.sleep(0.2)
        assert manager.connected is False
        assert manager.session_id == 0
        assert ready_count == 2
        assert sessions_before > first_session
    finally:
        await manager.shutdown()


@pytest.mark.asyncio
async def test_manager_enforces_single_active_connection(tmp_path):
    """Starting another transport closes the current one and invalidates old callbacks."""
    settings = _settings(tmp_path)
    events: list[str] = []

    async def on_message(line: str) -> None:
        pass

    async def on_state_change() -> None:
        pass

    async def on_link_down(info, reason, unexpected):
        events.append(f"down:{info.get('kind')}:{unexpected}")

    async def on_session_ready() -> None:
        events.append("ready")

    async def on_error(code: str, message: str) -> None:
        pass

    manager = ConnectionManager(
        settings=settings,
        on_message=on_message,
        on_state_change=on_state_change,
        on_link_down=on_link_down,
        on_session_ready=on_session_ready,
        on_transport_error=on_error,
        serial_lister=lambda: [{"port": "COM_TEST", "likely_esp32": True}],
        serial_factory=lambda **kwargs: FakeSerialForReconnect(**kwargs),
        reconnect_delays=[0.05],
        sim_start_loop=False,
    )
    FakeSerialForReconnect.instances = []
    FakeSerialForReconnect.fail_first_after = 5.0
    try:
        await manager.connect_serial()
        await wait_for(lambda: "ready" in events)
        first = manager.active
        assert first is not None and first.kind == "serial"
        await manager.start_simulation()
        await wait_for(lambda: sum(1 for e in events if e == "ready") == 2)
        assert manager.active is not None and manager.active.kind == "simulation"
        assert manager.connected is True
        assert manager.simulated_device is not None
        # Switching closed the serial connection.
        assert any(e == "down:serial:False" for e in events)
        assert first.connected is False
        await manager.disconnect()
        assert manager.connected is False
        assert manager.active is None
    finally:
        await manager.shutdown()
