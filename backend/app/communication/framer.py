"""Newline framing shared by USB Serial and BLE byte streams."""

from __future__ import annotations

from typing import Union

from .errors import FrameError
from ..models.schemas import MAX_MESSAGE_BYTES


class LineFramer:
    def __init__(self, max_bytes: int = MAX_MESSAGE_BYTES) -> None:
        self.max_bytes = max_bytes
        self._buffer = bytearray()

    def reset(self) -> None:
        self._buffer.clear()

    @property
    def pending_bytes(self) -> int:
        return len(self._buffer)

    def feed(self, chunk: Union[bytes, bytearray, str]) -> list[str]:
        """Add bytes and return complete newline-delimited UTF-8 lines.

        Raises FrameError if a single line grows past max_bytes. The partial line
        is discarded when that happens, and the next call starts from a clean buffer.
        """
        data = chunk.encode("utf-8") if isinstance(chunk, str) else bytes(chunk)
        lines: list[str] = []
        for byte in data:
            if byte == 0x0A:  # '\n'
                raw = bytes(self._buffer).rstrip(b"\r")
                self._buffer.clear()
                if raw:
                    lines.append(raw.decode("utf-8", errors="replace"))
                continue
            self._buffer.append(byte)
            if len(self._buffer) > self.max_bytes:
                self._buffer.clear()
                raise FrameError(
                    f"Device message exceeded {self.max_bytes} bytes without a newline"
                )
        return lines


def chunk_for_ble(line: str, chunk_size: int = 20) -> list[bytes]:
    """Split one newline-terminated JSON message into safe BLE payload chunks.

    A 20-byte chunk fits the default ATT payload (MTU 23 minus 3 header bytes), so
    framing works even before a larger MTU is negotiated. The receiver reassembles
    chunks until it sees the newline byte.
    """
    if chunk_size < 1:
        raise ValueError("chunk_size must be positive")
    data = (line.rstrip("\r\n") + "\n").encode("utf-8")
    return [data[index:index + chunk_size] for index in range(0, len(data), chunk_size)]
