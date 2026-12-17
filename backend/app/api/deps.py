"""Authentication dependencies for HTTP routes."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.communication.errors import AppError

bearer_scheme = HTTPBearer(auto_error=False)


def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict[str, Any]:
    token = credentials.credentials if credentials is not None and credentials.scheme.lower() == "bearer" else None
    if not token:
        raise AppError("Please sign in to continue.", code="not_authenticated", status_code=401)
    user = request.app.state.ctx.auth.user_for_token(token)
    if user is None:
        raise AppError("Your session has ended. Please sign in again.", code="session_expired", status_code=401)
    return user


def require_admin(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "admin":
        raise AppError("Admin access is required for this action.", code="admin_required", status_code=403)
    return user


def require_farmer(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    if user.get("role") != "farmer":
        raise AppError("Only a farmer account can use this action.", code="farmer_only", status_code=403)
    return user
