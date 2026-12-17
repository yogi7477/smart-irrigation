"""Farm land records owned by farmer accounts and visible to the admin."""

from __future__ import annotations

from typing import Any

from app.communication.errors import AppError
from app.database.session import Database
from app.models.db_models import FarmLand, User
from app.models.schemas import FarmLandCreate, FarmLandUpdate
from app.time_utils import to_iso, utcnow


class FarmLandService:
    def __init__(self, db: Database) -> None:
        self.db = db

    # ------------------------------------------------------------------
    # Serialization
    # ------------------------------------------------------------------

    @staticmethod
    def _public(land: FarmLand, owner_username: str) -> dict[str, Any]:
        days_since_planting = None
        if land.planting_date is not None:
            days_since_planting = (utcnow().date() - land.planting_date).days
        return {
            "id": land.id,
            "name": land.name,
            "crop": land.crop,
            "area_acres": round(float(land.area_acres), 2),
            "location": land.location or "",
            "soil_type": land.soil_type or "",
            "water_source": land.water_source or "",
            "planting_date": land.planting_date.isoformat() if land.planting_date else None,
            "days_since_planting": days_since_planting,
            "notes": land.notes or "",
            "owner_username": owner_username,
            "created_at": to_iso(land.created_at),
            "updated_at": to_iso(land.updated_at),
        }

    def _owner_map(self, session) -> dict[int, str]:
        return {user.id: user.username for user in session.query(User).all()}

    def _find_visible(self, session, user: dict[str, Any], land_id: int) -> FarmLand:
        land = session.get(FarmLand, land_id)
        if land is None:
            raise AppError("Land not found.", code="land_not_found", status_code=404)
        if user.get("role") != "admin" and land.owner_user_id != user.get("id"):
            raise AppError("Land not found.", code="land_not_found", status_code=404)
        return land

    # ------------------------------------------------------------------
    # Queries
    # ------------------------------------------------------------------

    def list_for(self, user: dict[str, Any]) -> dict[str, Any]:
        with self.db.session() as session:
            owners = self._owner_map(session)
            query = session.query(FarmLand).order_by(FarmLand.updated_at.desc(), FarmLand.id.desc())
            if user.get("role") != "admin":
                query = query.filter(FarmLand.owner_user_id == user.get("id"))
            items = [self._public(land, owners.get(land.owner_user_id, "")) for land in query.all()]
            result: dict[str, Any] = {"items": items}
            if user.get("role") == "admin":
                farmers = (
                    session.query(User)
                    .filter(User.role == "farmer")
                    .order_by(User.username.asc())
                    .all()
                )
                result["farmers"] = [{"username": farmer.username} for farmer in farmers]
            return result

    # ------------------------------------------------------------------
    # Mutations
    # ------------------------------------------------------------------

    def create(self, user: dict[str, Any], data: FarmLandCreate) -> dict[str, Any]:
        payload = data.model_dump()
        owner_username = payload.pop("owner_username", None)
        with self.db.session() as session:
            owners = self._owner_map(session)
            if user.get("role") == "admin":
                if not owner_username:
                    raise AppError("Choose the farmer who owns this land.", code="farmer_required", status_code=400)
                owner = (
                    session.query(User)
                    .filter(User.username_lower == str(owner_username).lower(), User.role == "farmer")
                    .first()
                )
                if owner is None:
                    raise AppError("That farmer account was not found.", code="farmer_not_found", status_code=400)
                owner_user_id = owner.id
            else:
                owner_user_id = int(user["id"])
                owner_username = user.get("username", owners.get(owner_user_id, ""))
            land = FarmLand(
                owner_user_id=owner_user_id,
                name=payload["name"],
                crop=payload["crop"],
                area_acres=float(payload["area_acres"]),
                location=payload.get("location") or "",
                soil_type=payload.get("soil_type") or "",
                water_source=payload.get("water_source") or "",
                planting_date=payload.get("planting_date"),
                notes=payload.get("notes") or "",
                created_at=utcnow(),
                updated_at=utcnow(),
            )
            session.add(land)
            session.flush()
            return {"land": self._public(land, owners.get(owner_user_id, owner_username or ""))}

    def update(self, user: dict[str, Any], land_id: int, data: FarmLandUpdate) -> dict[str, Any]:
        payload = data.model_dump()
        with self.db.session() as session:
            land = self._find_visible(session, user, land_id)
            owners = self._owner_map(session)
            land.name = payload["name"]
            land.crop = payload["crop"]
            land.area_acres = float(payload["area_acres"])
            land.location = payload.get("location") or ""
            land.soil_type = payload.get("soil_type") or ""
            land.water_source = payload.get("water_source") or ""
            land.planting_date = payload.get("planting_date")
            land.notes = payload.get("notes") or ""
            land.updated_at = utcnow()
            session.flush()
            return {"land": self._public(land, owners.get(land.owner_user_id, ""))}

    def delete(self, user: dict[str, Any], land_id: int) -> dict[str, Any]:
        with self.db.session() as session:
            land = self._find_visible(session, user, land_id)
            session.delete(land)
            return {"deleted": land_id}
