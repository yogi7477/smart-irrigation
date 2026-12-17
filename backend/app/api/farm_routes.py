"""Farm land records and simplified farmer watering actions."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from app.api.deps import get_current_user, require_farmer
from app.models.schemas import FarmLandCreate, FarmLandUpdate, FarmerWaterRequest

router = APIRouter(prefix="/api/farm-lands", tags=["farm-lands"])
farmer_router = APIRouter(prefix="/api/farmer", tags=["farmer"])


@router.get("")
async def list_lands(request: Request, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return request.app.state.ctx.farm_lands.list_for(user)


@router.post("")
async def create_land(
    request: Request,
    body: FarmLandCreate,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return request.app.state.ctx.farm_lands.create(user, body)


@router.put("/{land_id}")
async def update_land(
    land_id: int,
    request: Request,
    body: FarmLandUpdate,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return request.app.state.ctx.farm_lands.update(user, land_id, body)


@router.delete("/{land_id}")
async def delete_land(
    land_id: int,
    request: Request,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    return request.app.state.ctx.farm_lands.delete(user, land_id)


@farmer_router.post("/water")
async def farmer_water(
    request: Request,
    body: FarmerWaterRequest,
    _farmer: dict[str, Any] = Depends(require_farmer),
) -> dict[str, Any]:
    ctx = request.app.state.ctx
    result = await ctx.farmer_water(body.action, body.minutes)
    return {**result, "state": ctx.get_state()}
