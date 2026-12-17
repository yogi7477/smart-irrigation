"""Shared transport interface so services do not depend on USB, BLE, or simulation."""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Awaitable, Callable, Optional

MessageHandler = Callable[[str], Awaitable[None]]
DisconnectHandler = Callable[[str], Awaitable[None]]
ErrorHandler = Callable[[str, str], Awaitable[None]]


class DeviceConnection(ABC):
    kind: str = "unknown"
    simulated: bool = False

    def __init__(
        self,
        on_message: MessageHandler,
        on_disconnect: DisconnectHandler,
        on_error: Optional[ErrorHandler] = None,
    ) -> None:
        self._on_message = on_message
        self._on_disconnect = on_disconnect
        self._on_error = on_error
        self._connected = False

    @property
    def connected(self) -> bool:
        return self._connected

    @abstractmethod
    async def connect(self) -> None:
        raise NotImplementedError

    @abstractmethod
    async def disconnect(self) -> None:
        raise NotImplementedError

    @abstractmethod
    async def send_line(self, line: str) -> None:
        raise NotImplementedError

    def info(self) -> dict:
        return {"kind": self.kind, "simulated": self.simulated}
