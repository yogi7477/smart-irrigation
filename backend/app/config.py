"""Application settings loaded from environment variables and an optional .env file."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_DIR = BACKEND_DIR.parent


def load_dotenv(path: Path) -> None:
    """Load simple KEY=VALUE lines without overriding real environment variables."""
    if not path.is_file():
        return
    for raw_line in path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key:
            os.environ.setdefault(key, value)


def _bool_env(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _resolve_database_url(url: str) -> str:
    """Normalize Postgres URLs and make relative SQLite paths stable."""
    value = url.strip()
    # SQLAlchemy needs an explicit driver for Postgres. psycopg 3 works on
    # Windows and Linux and accepts the connection strings Neon provides.
    if value.startswith("postgres://"):
        return "postgresql+psycopg://" + value[len("postgres://"):]
    if value.startswith("postgresql://"):
        return "postgresql+psycopg://" + value[len("postgresql://"):]
    prefix = "sqlite:///"
    if not value.startswith(prefix):
        return value
    path_part = value[len(prefix):]
    if path_part.startswith(":memory:") or Path(path_part).is_absolute() or path_part.startswith("/"):
        return value
    absolute = (BACKEND_DIR / path_part).resolve()
    absolute.parent.mkdir(parents=True, exist_ok=True)
    return prefix + absolute.as_posix()


@dataclass
class Settings:
    app_name: str = "Smart Irrigation System"
    host: str = "127.0.0.1"
    port: int = 8000
    database_url: str = "sqlite:///./data/irrigation.db"
    serial_port: str = ""
    serial_baud: int = 115200
    ble_device_name: str = "SmartIrrigation-ESP32"
    ble_scan_seconds: float = 5.0
    command_timeout_s: float = 4.0
    heartbeat_interval_s: float = 2.0
    telemetry_stale_s: float = 8.0
    cors_origins: list[str] = field(
        default_factory=lambda: ["http://127.0.0.1:5173", "http://localhost:5173"]
    )
    log_level: str = "INFO"
    frontend_dist: Path = field(default_factory=lambda: PROJECT_DIR / "frontend" / "dist")
    data_dir: Path = field(default_factory=lambda: BACKEND_DIR / "data")
    backend_dir: Path = field(default_factory=lambda: BACKEND_DIR)
    project_dir: Path = field(default_factory=lambda: PROJECT_DIR)
    strict_hardware: bool = True
    admin_username: str = "admin"
    admin_password: str = "admin12345"
    session_ttl_hours: int = 168

    @classmethod
    def from_env(cls) -> "Settings":
        load_dotenv(PROJECT_DIR / ".env")
        load_dotenv(BACKEND_DIR / ".env")
        cors = [
            item.strip()
            for item in os.getenv(
                "CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173"
            ).split(",")
            if item.strip()
        ]
        raw_url = os.getenv("DATABASE_URL", "sqlite:///./data/irrigation.db")
        return cls(
            app_name=os.getenv("APP_NAME", "Smart Irrigation System"),
            host=os.getenv("APP_HOST", "127.0.0.1"),
            port=int(os.getenv("APP_PORT", "8000")),
            database_url=_resolve_database_url(raw_url),
            serial_port=os.getenv("SERIAL_PORT", ""),
            serial_baud=int(os.getenv("SERIAL_BAUD", "115200")),
            ble_device_name=os.getenv("BLE_DEVICE_NAME", "SmartIrrigation-ESP32"),
            ble_scan_seconds=float(os.getenv("BLE_SCAN_SECONDS", "5")),
            command_timeout_s=float(os.getenv("COMMAND_TIMEOUT_S", "4")),
            heartbeat_interval_s=float(os.getenv("HEARTBEAT_INTERVAL_S", "2")),
            telemetry_stale_s=float(os.getenv("TELEMETRY_STALE_S", "8")),
            cors_origins=cors or ["http://127.0.0.1:5173"],
            log_level=os.getenv("LOG_LEVEL", "INFO").upper(),
            strict_hardware=_bool_env("STRICT_HARDWARE", True),
            admin_username=os.getenv("ADMIN_USERNAME", "admin"),
            admin_password=os.getenv("ADMIN_PASSWORD", "admin12345"),
            session_ttl_hours=int(os.getenv("SESSION_TTL_HOURS", "168")),
        )
