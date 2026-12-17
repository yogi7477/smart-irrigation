"""FastAPI application entry point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.api.auth_routes import router as auth_router
from app.api.farm_routes import farmer_router, router as farm_router
from app.api.routes import admin_router, public_router, router as api_router
from app.api.ws import ws_router
from app.communication.errors import AppError
from app.config import Settings
from app.database.session import Database
from app.services.context import ApplicationContext
from app.services.hub import Hub


def create_app(settings: Optional[Settings] = None) -> FastAPI:
    app_settings = settings or Settings.from_env()
    logging.basicConfig(
        level=getattr(logging, app_settings.log_level, logging.INFO),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    try:
        app_settings.data_dir.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        db = Database(app_settings.database_url)
        hub = Hub()
        ctx = ApplicationContext(app_settings, db, hub)
        app.state.settings = app_settings
        app.state.db = db
        app.state.hub = hub
        app.state.ctx = ctx
        await ctx.startup()
        try:
            yield
        finally:
            await ctx.shutdown()
            db.dispose()

    app = FastAPI(
        title=app_settings.app_name,
        version="1.0.0",
        description=(
            "Local backend for the ESP32 Smart Irrigation System. "
            "Hardware sessions (USB Serial or BLE) are separate from the clearly labeled simulation mode."
        ),
        lifespan=lifespan,
        docs_url="/api/docs",
        redoc_url=None,
        openapi_url="/api/openapi.json",
    )
    app.state.settings = app_settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=app_settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(AppError)
    async def app_error_handler(_request: Request, exc: AppError):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message, "code": exc.code})

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError):
        errors = exc.errors()
        first = errors[0] if errors else {"loc": (), "msg": "Invalid request"}
        location = ".".join(str(part) for part in first.get("loc", ()) if part not in {"body", "query", "path"})
        message = f"{location}: {first.get('msg', 'Invalid request')}" if location else str(first.get("msg", "Invalid request"))
        # Pydantic v2 prefixes messages with "Value error, " for custom validators.
        message = message.replace("Value error, ", "")
        return JSONResponse(status_code=422, content={"detail": message, "code": "validation_error"})

    @app.exception_handler(HTTPException)
    async def http_error_handler(_request: Request, exc: HTTPException):
        detail = exc.detail if isinstance(exc.detail, str) else "Request failed"
        return JSONResponse(status_code=exc.status_code, content={"detail": detail, "code": "http_error"})

    app.include_router(public_router)
    app.include_router(auth_router)
    app.include_router(api_router)
    app.include_router(admin_router)
    app.include_router(farm_router)
    app.include_router(farmer_router)
    app.include_router(ws_router)

    dist = Path(app_settings.frontend_dist)
    assets = dist / "assets"
    if assets.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="frontend-assets")

    @app.get("/favicon.svg", include_in_schema=False)
    async def favicon():
        icon = dist / "favicon.svg"
        if icon.is_file():
            return FileResponse(icon)
        raise HTTPException(status_code=404, detail="Not found")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(status_code=404, detail="Not found")
        if dist.is_dir():
            if full_path:
                candidate = (dist / full_path).resolve()
                try:
                    candidate.relative_to(dist.resolve())
                    if candidate.is_file():
                        return FileResponse(candidate)
                except ValueError:
                    pass
            index = dist / "index.html"
            if index.is_file():
                return FileResponse(index)
        return JSONResponse(
            status_code=200 if full_path == "" else 404,
            content={
                "message": "Smart Irrigation backend is running.",
                "hint": "Build the frontend (npm run build) or run the Vite dev server on http://127.0.0.1:5173.",
                "api_docs": "/api/docs",
            },
        )

    return app


app = create_app()
