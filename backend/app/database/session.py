"""SQLite engine and session management."""

from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from .base import Base


class Database:
    def __init__(self, url: str) -> None:
        self.url = url
        self._is_sqlite = url.startswith("sqlite")
        connect_args: dict = {}
        engine_kwargs: dict = {"future": True, "connect_args": connect_args}
        if self._is_sqlite:
            connect_args["check_same_thread"] = False
        elif url.startswith("postgresql+psycopg"):
            # Neon scales to zero and may use a connection pooler. Disable
            # server-side prepared statements and recover stale pooled links.
            connect_args["prepare_threshold"] = None
            connect_args["connect_timeout"] = 10
            engine_kwargs["pool_pre_ping"] = True
            engine_kwargs["pool_recycle"] = 300
        if url in {"sqlite://", "sqlite:///:memory:"}:
            engine_kwargs["poolclass"] = StaticPool
        self.engine = create_engine(url, **engine_kwargs)
        self.SessionLocal = sessionmaker(
            bind=self.engine, expire_on_commit=False, autoflush=False, future=True
        )
        # Import models here so every table is registered before create_all.
        from app.models import db_models  # noqa: F401

        Base.metadata.create_all(self.engine)

    @contextmanager
    def session(self) -> Iterator[Session]:
        session = self.SessionLocal()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

    def dispose(self) -> None:
        self.engine.dispose()
