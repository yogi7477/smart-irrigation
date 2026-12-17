"""Account creation, login, session lookup, and logout."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, Request
from fastapi.security import HTTPAuthorizationCredentials

from app.api.deps import bearer_scheme, get_current_user
from app.models.schemas import LoginRequest, RegisterRequest

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/register")
async def register(request: Request, body: RegisterRequest) -> dict[str, Any]:
    """Self-service farmer account creation. Admin accounts cannot be created here."""
    return request.app.state.ctx.auth.register_farmer(body.username, body.password)


@router.post("/login")
async def login(request: Request, body: LoginRequest) -> dict[str, Any]:
    """Sign in as a farmer or as the admin, depending on the selected portal."""
    return request.app.state.ctx.auth.login(body.username, body.password, body.portal)


@router.get("/me")
async def me(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"user": user}


@router.post("/logout")
async def logout(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict[str, Any]:
    token = credentials.credentials if credentials is not None and credentials.scheme.lower() == "bearer" else None
    revoked = request.app.state.ctx.auth.logout(token)
    return {"ok": True, "revoked": revoked}
