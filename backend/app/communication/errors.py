"""Shared error types with stable codes for the API and logs."""

from __future__ import annotations


class AppError(Exception):
    def __init__(self, message: str, code: str = "app_error", status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


class ProtocolError(AppError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message, code=code, status_code=400)


class FrameError(ProtocolError):
    def __init__(self, message: str = "Message exceeded the maximum frame size") -> None:
        super().__init__("frame_too_large", message)


class CommunicationError(AppError):
    def __init__(self, code: str, message: str, status_code: int = 503) -> None:
        super().__init__(message, code=code, status_code=status_code)


class CommandFailed(AppError):
    def __init__(self, code: str, message: str, status_code: int = 400) -> None:
        super().__init__(message, code=code, status_code=status_code)
