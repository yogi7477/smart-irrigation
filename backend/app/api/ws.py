"""WebSocket endpoint for live state, telemetry, and notification pushes."""

from __future__ import annotations

import logging

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

logger = logging.getLogger(__name__)

ws_router = APIRouter()


@ws_router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    hub = websocket.app.state.hub
    ctx = websocket.app.state.ctx
    token = websocket.query_params.get("token")
    user = ctx.auth.user_for_token(token) if token else None
    if user is None:
        await websocket.accept()
        await websocket.close(code=4401, reason="Not authenticated")
        return
    await hub.connect(websocket)
    try:
        await websocket.send_json({"type": "state", "data": ctx.get_state()})
        while True:
            # The client does not need to send data; receiving keeps the connection healthy
            # and lets us notice disconnects promptly.
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.debug("WebSocket closed with error: %s", exc)
    finally:
        hub.disconnect(websocket)
