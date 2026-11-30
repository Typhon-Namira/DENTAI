import hmac
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated
from urllib.parse import urlparse

import jwt
from fastapi import APIRouter, Depends, Header
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.rate_limit import sensitive_limit
from app.database.sessions import control_session
from app.ar_showroom.models import ARShowcaseStore

router = APIRouter(prefix="/ar-showroom", tags=["ar-showroom"])
SESSION_HOURS = 8
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


class AdminLogin(BaseModel):
    username: str = Field(min_length=1, max_length=80)
    password: str = Field(min_length=1, max_length=512)


class StoreCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    slug: str = Field(min_length=2, max_length=80)
    android_glb_url: str = Field(min_length=8, max_length=2048)
    android_audio_url: str | None = Field(default=None, max_length=2048)
    iphone_usdz_url: str = Field(min_length=8, max_length=2048)
    is_active: bool = True

    @field_validator("slug")
    @classmethod
    def valid_slug(cls, value: str) -> str:
        normalized = value.strip().lower()
        if not SLUG_RE.fullmatch(normalized):
            raise ValueError("Slug must contain lowercase letters, numbers and hyphens only.")
        return normalized

    @field_validator("android_glb_url", "android_audio_url", "iphone_usdz_url")
    @classmethod
    def https_asset_url(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        parsed = urlparse(value.strip())
        if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password:
            raise ValueError("Asset URLs must be public HTTPS URLs.")
        return value.strip()


class StoreUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    android_glb_url: str | None = Field(default=None, min_length=8, max_length=2048)
    android_audio_url: str | None = Field(default=None, max_length=2048)
    iphone_usdz_url: str | None = Field(default=None, min_length=8, max_length=2048)
    is_active: bool | None = None

    @field_validator("android_glb_url", "android_audio_url", "iphone_usdz_url")
    @classmethod
    def https_asset_url(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        parsed = urlparse(value.strip())
        if parsed.scheme != "https" or not parsed.netloc or parsed.username or parsed.password:
            raise ValueError("Asset URLs must be public HTTPS URLs.")
        return value.strip()


def issue_token(username: str) -> str:
    settings = get_settings()
    now = datetime.now(UTC)
    return jwt.encode(
        {"sub": username, "kind": "ar_showroom_admin", "iat": now,
         "exp": now + timedelta(hours=SESSION_HOURS)},
        settings.app_secret,
        algorithm="HS256",
    )


async def require_ar_admin(authorization: Annotated[str | None, Header()] = None) -> str:
    settings = get_settings()
    expected_username = (settings.ar_admin_username or "").strip()
    expected_password = settings.ar_admin_password or ""
    if not expected_username or not expected_password:
        raise AppError("AR_ADMIN_NOT_CONFIGURED", "AR administration is not configured.", 503)
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise AppError("AR_ADMIN_AUTH_REQUIRED", "Administrator login is required.", 401)
    try:
        payload = jwt.decode(token, settings.app_secret, algorithms=["HS256"])
    except jwt.PyJWTError as exc:
        raise AppError("AR_ADMIN_AUTH_REQUIRED", "Session is invalid or expired.", 401) from exc
    username = str(payload.get("sub") or "")
    if payload.get("kind") != "ar_showroom_admin" or not hmac.compare_digest(
        username, expected_username
    ):
        raise AppError("AR_ADMIN_AUTH_REQUIRED", "Session is invalid or expired.", 401)
    return username


def serialize_store(row: ARShowcaseStore) -> dict:
    return {
        "id": str(row.id),
        "name": row.name,
        "slug": row.slug,
        "android_glb_url": row.android_glb_url,
        "android_audio_url": row.android_audio_url,
        "iphone_usdz_url": row.iphone_usdz_url,
        "is_active": row.is_active,
        "created_at": row.created_at,
        "updated_at": row.updated_at,
    }


@router.post("/admin/login", dependencies=[Depends(sensitive_limit("ar-admin-login", 5, 60))])
async def admin_login(payload: AdminLogin):
    settings = get_settings()
    expected_username = (settings.ar_admin_username or "").strip()
    expected_password = settings.ar_admin_password or ""
    if not expected_username or not expected_password:
        raise AppError("AR_ADMIN_NOT_CONFIGURED", "AR administration is not configured.", 503)
    valid = hmac.compare_digest(payload.username.strip(), expected_username) and hmac.compare_digest(
        payload.password, expected_password
    )
    if not valid:
        raise AppError("AR_ADMIN_AUTH_REQUIRED", "Username or password is incorrect.", 401)
    return {"access_token": issue_token(expected_username), "token_type": "bearer",
            "expires_in": SESSION_HOURS * 3600}


@router.get("/admin/stores", dependencies=[Depends(require_ar_admin)])
async def list_stores(db: Annotated[AsyncSession, Depends(control_session)]):
    rows = list((await db.scalars(
        select(ARShowcaseStore).order_by(ARShowcaseStore.created_at.asc())
    )).all())
    return {"items": [serialize_store(row) for row in rows], "limit": 50, "total": len(rows)}


@router.post("/admin/stores", dependencies=[Depends(require_ar_admin)])
async def create_store(payload: StoreCreate, db: Annotated[AsyncSession, Depends(control_session)]):
    count = int(await db.scalar(select(func.count()).select_from(ARShowcaseStore)) or 0)
    if count >= 50:
        raise AppError("AR_STORE_LIMIT_REACHED", "The AR showroom supports up to 50 stores.", 409)
    if await db.scalar(select(ARShowcaseStore.id).where(ARShowcaseStore.slug == payload.slug)):
        raise AppError("AR_STORE_SLUG_EXISTS", "This public slug is already in use.", 409)
    row = ARShowcaseStore(**payload.model_dump())
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return serialize_store(row)


@router.patch("/admin/stores/{store_id}", dependencies=[Depends(require_ar_admin)])
async def update_store(store_id: uuid.UUID, payload: StoreUpdate,
                       db: Annotated[AsyncSession, Depends(control_session)]):
    row = await db.get(ARShowcaseStore, store_id)
    if row is None:
        raise AppError("AR_STORE_NOT_FOUND", "Store was not found.", 404)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(row, key, value.strip() if isinstance(value, str) else value)
    row.updated_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(row)
    return serialize_store(row)


@router.delete("/admin/stores/{store_id}", dependencies=[Depends(require_ar_admin)])
async def delete_store(store_id: uuid.UUID, db: Annotated[AsyncSession, Depends(control_session)]):
    row = await db.get(ARShowcaseStore, store_id)
    if row is None:
        raise AppError("AR_STORE_NOT_FOUND", "Store was not found.", 404)
    await db.delete(row)
    await db.commit()
    return {"deleted": True}


@router.get("/public/{slug}")
async def resolve_public_store(slug: str, db: Annotated[AsyncSession, Depends(control_session)]):
    row = await db.scalar(
        select(ARShowcaseStore).where(
            ARShowcaseStore.slug == slug,
            ARShowcaseStore.is_active.is_(True),
        )
    )
    if row is None:
        raise AppError("AR_STORE_NOT_FOUND", "This AR showroom link is unavailable.", 404)
    return {
        "name": row.name,
        "slug": row.slug,
        "android_glb_url": row.android_glb_url,
        "android_audio_url": row.android_audio_url,
        "iphone_usdz_url": row.iphone_usdz_url,
    }
