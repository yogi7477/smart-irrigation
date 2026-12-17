"""Command dispatch with acknowledgements, timeouts, serialization, and duplicate protection."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any, Optional

from app.communication.errors import CommandFailed, CommunicationError
from app.communication.manager import ConnectionManager
from app.config import Settings
from app.models.schemas import AckMessage, encode_message

logger = logging.getLogger(__name__)

# Stop commands must not queue behind slower configuration commands.
BYPASS_COMMANDS = {"ping", "pump.stop", "emergency_stop"}


class CommandService:
    def __init__(self, manager: ConnectionManager, settings: Settings) -> None:
        self.manager = manager
        self.settings = settings
        self._pending: dict[str, tuple[asyncio.Future[dict[str, Any]], str]] = {}
        self._lock = asyncio.Lock()
        self._inflight: dict[str, str] = {}

    def handle_ack(self, message: AckMessage) -> None:
        entry = self._pending.get(message.id)
        if entry is None:
            logger.debug("Ignoring unmatched or late acknowledgement %s", message.id)
            return
        future, _cmd = entry
        if not future.done():
            future.set_result(message.model_dump())

    def fail_all(self, code: str, message: str) -> None:
        for future, _cmd in list(self._pending.values()):
            if not future.done():
                future.set_exception(CommunicationError(code, message, 502))

    async def send_command(
        self,
        cmd: str,
        args: Optional[dict[str, Any]] = None,
        timeout: Optional[float] = None,
        source: str = "api",
    ) -> dict[str, Any]:
        if not self.manager.connected:
            raise CommunicationError(
                "not_connected",
                "No device is connected. Connect the ESP32 or start simulation mode first.",
                409,
            )
        args = args or {}
        fingerprint = cmd + ":" + json.dumps(args, sort_keys=True, separators=(",", ":"), default=str)
        bypass = cmd in BYPASS_COMMANDS
        use_fingerprint = cmd not in {"ping", "pump.stop", "emergency_stop", "reset_emergency_stop", "get_status"}

        if not bypass:
            if use_fingerprint and fingerprint in self._inflight:
                raise CommandFailed(
                    "duplicate_command",
                    "An identical command is already waiting for the device. Wait for its result.",
                    409,
                )
            async with self._lock:
                return await self._send_locked(cmd, args, timeout, source, fingerprint if use_fingerprint else None)
        return await self._send_locked(cmd, args, timeout, source, fingerprint if use_fingerprint else None)

    async def _send_locked(
        self,
        cmd: str,
        args: dict[str, Any],
        timeout: Optional[float],
        source: str,
        fingerprint: Optional[str],
    ) -> dict[str, Any]:
        if fingerprint is not None:
            if fingerprint in self._inflight:
                raise CommandFailed(
                    "duplicate_command",
                    "An identical command is already waiting for the device. Wait for its result.",
                    409,
                )
            self._inflight[fingerprint] = cmd

        command_id = str(uuid.uuid4())
        payload = {"type": "command", "protocol": 1, "id": command_id, "cmd": cmd, "args": args}
        loop = asyncio.get_running_loop()
        future: asyncio.Future[dict[str, Any]] = loop.create_future()
        self._pending[command_id] = (future, cmd)
        wait_s = float(timeout if timeout is not None else self.settings.command_timeout_s)
        try:
            try:
                await self.manager.send_line(encode_message(payload))
            except CommunicationError:
                raise
            except Exception as exc:
                raise CommunicationError("send_failed", f"Could not send '{cmd}' to the device: {exc}", 502) from exc
            try:
                ack = await asyncio.wait_for(future, timeout=wait_s)
            except asyncio.TimeoutError as exc:
                raise CommunicationError(
                    "command_timeout",
                    f"The device did not acknowledge '{cmd}' within {wait_s:.1f} s. Check the connection. The command outcome is unknown; check the device state before retrying.",
                    504,
                ) from exc
            except CommunicationError:
                raise
        finally:
            self._pending.pop(command_id, None)
            if fingerprint is not None:
                self._inflight.pop(fingerprint, None)

        if not ack.get("ok"):
            raise CommandFailed(
                ack.get("error") or "command_rejected",
                ack.get("message") or f"The device rejected '{cmd}'",
                400,
            )
        logger.debug("Command %s (%s) acknowledged from %s", cmd, command_id, source)
        return ack
