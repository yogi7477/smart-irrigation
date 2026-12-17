"""Local username/password accounts, roles, and bearer sessions.

Passwords are stored as PBKDF2-HMAC-SHA256 hashes with a random salt. Session
tokens are random and only their SHA-256 hash is stored in SQLite, so the raw
token is never written to the database.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import re
import secrets
from datetime import timedelta
from typing import Any, Optional

from app.communication.errors import AppError
from app.config import Settings
from app.database.session import Database
from app.models.db_models import User, UserSession
from app.time_utils import to_iso, utcnow

logger = logging.getLogger(__name__)

PBKDF2_ITERATIONS = 240_000
USERNAME_RE = re.compile(r"^[a-z0-9_.-]{3,24}$")


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS).hex()


def _public_user(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "username": user.username,
        "role": user.role,
        "created_at": to_iso(user.created_at),
    }


class AuthService:
    def __init__(self, db: Database, settings: Settings) -> None:
        self.db = db
        self.settings = settings

    # ------------------------------------------------------------------
    # Seeding
    # ------------------------------------------------------------------

    def ensure_admin(self, username: str, password: str) -> None:
        """Create the admin account on first start. Existing admins are kept."""
        with self.db.session() as session:
            existing_admin = session.query(User).filter(User.role == "admin").first()
            if existing_admin is not None:
                return
            uname = str(username or "admin").strip().lower()
            if not USERNAME_RE.fullmatch(uname):
                raise RuntimeError("ADMIN_USERNAME must be 3-24 characters: letters, numbers, dots, dashes, or underscores")
            if len(str(password or "")) < 8:
                raise RuntimeError("ADMIN_PASSWORD must be at least 8 characters")
            salt = secrets.token_bytes(16)
            user = User(
                username=uname,
                username_lower=uname,
                role="admin",
                password_salt=salt.hex(),
                password_hash=_hash_password(str(password), salt),
                created_at=utcnow(),
            )
            session.add(user)
            logger.info("Seeded admin account '%s'", uname)

    # ------------------------------------------------------------------
    # Registration and login
    # ------------------------------------------------------------------

    def register_farmer(self, username: str, password: str) -> dict[str, Any]:
        uname = str(username or "").strip().lower()
        if not USERNAME_RE.fullmatch(uname):
            raise AppError(
                "Username must be 3 to 24 characters: letters, numbers, dots, dashes, or underscores.",
                code="invalid_username",
                status_code=400,
            )
        if len(str(password or "")) < 8:
            raise AppError("Password must be at least 8 characters.", code="invalid_password", status_code=400)
        with self.db.session() as session:
            if session.query(User).filter(User.username_lower == uname).first() is not None:
                raise AppError("That username is already taken. Choose another one.", code="username_taken", status_code=409)
            salt = secrets.token_bytes(16)
            user = User(
                username=uname,
                username_lower=uname,
                role="farmer",
                password_salt=salt.hex(),
                password_hash=_hash_password(str(password), salt),
                created_at=utcnow(),
            )
            session.add(user)
            session.flush()
            token = self._create_session(session, user)
            return {"token": token, "user": _public_user(user)}

    def login(self, username: str, password: str, portal: str = "farmer") -> dict[str, Any]:
        uname = str(username or "").strip().lower()
        with self.db.session() as session:
            user = session.query(User).filter(User.username_lower == uname).first()
            if user is None or not self._verify_password(user, password):
                raise AppError(
                    "Username or password is not correct.",
                    code="invalid_credentials",
                    status_code=401,
                )
            if portal == "admin" and user.role != "admin":
                raise AppError(
                    "This account does not have admin access. Sign in as a farmer above.",
                    code="admin_required",
                    status_code=403,
                )
            if portal == "farmer" and user.role != "farmer":
                raise AppError(
                    "This is an admin account. Use the Admin access panel below.",
                    code="farmer_required",
                    status_code=403,
                )
            user.last_login_at = utcnow()
            token = self._create_session(session, user)
            return {"token": token, "user": _public_user(user)}

    def logout(self, token: Optional[str]) -> bool:
        if not token:
            return False
        with self.db.session() as session:
            row = session.query(UserSession).filter(UserSession.token_hash == _hash_token(token)).first()
            if row is None or row.revoked_at is not None:
                return False
            row.revoked_at = utcnow()
            return True

    def user_for_token(self, token: Optional[str]) -> Optional[dict[str, Any]]:
        if not token:
            return None
        token_hash = _hash_token(token)
        with self.db.session() as session:
            row = (
                session.query(UserSession)
                .filter(UserSession.token_hash == token_hash, UserSession.revoked_at.is_(None))
                .first()
            )
            if row is None or row.expires_at <= utcnow():
                return None
            user = session.get(User, row.user_id)
            if user is None:
                return None
            return _public_user(user)

    def list_farmers(self) -> list[dict[str, Any]]:
        with self.db.session() as session:
            users = (
                session.query(User)
                .filter(User.role == "farmer")
                .order_by(User.username.asc())
                .all()
            )
            return [{"username": user.username, "created_at": to_iso(user.created_at)} for user in users]

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _create_session(self, session, user: User) -> str:
        now = utcnow()
        session.query(UserSession).filter(
            UserSession.user_id == user.id, UserSession.expires_at <= now
        ).delete(synchronize_session=False)
        token = secrets.token_urlsafe(32)
        session.add(
            UserSession(
                user_id=user.id,
                token_hash=_hash_token(token),
                created_at=now,
                expires_at=now + timedelta(hours=float(self.settings.session_ttl_hours)),
            )
        )
        return token

    @staticmethod
    def _verify_password(user: User, password: str) -> bool:
        try:
            salt = bytes.fromhex(user.password_salt)
        except (TypeError, ValueError):
            return False
        candidate = _hash_password(str(password or ""), salt)
        return hmac.compare_digest(candidate, user.password_hash)
