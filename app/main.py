from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy import text

from app.ar_showroom import api as ar_showroom\nfrom app.api.v1 import (
    administration,
    ai,
    auth,
    branches,
    clinical,
    dashboard,
    patients,
    radar,
    radar_connections,
    users,
    xrays,
)
from app.care import api as care
from app.care import booking_api as care_booking
from app.care import booking_bootstrap as _care_booking_bootstrap  # noqa: F401
from app.care import generation_api as care_generation
from app.care import lifecycle_guard_api as care_lifecycle_guard
from app.care import outreach_guard_api as care_outreach_guard
from app.care import sequential_api as care_sequential
from app.care import sequential_manage_api as care_sequential_manage
from app.care import staged_api as care_staged
from app.clinic_resolution.service import resolver
from app.core.config import get_settings
from app.core.errors import AppError, app_error_handler, unexpected_error_handler
from app.core.logging import configure_logging, request_logging, security_headers
from app.database.sessions import ControlSession, dispose_control_engine
from app.outreach import api as outreach
from app.platform import admin_control_api as platform_admin_control
from app.platform import admin_payment_api as platform_admin_payment
from app.platform import api as platform
from app.platform import freemium_api as platform_freemium
from app.platform import market_api as platform_market
from app.platform import sales_manager_admin_api as platform_sales_admin
from app.platform import sales_manager_api as platform_sales
from app.platform.api import record_platform_visit

settings = get_settings()
configure_logging(settings.log_level)


@asynccontextmanager
async def lifespan(_: FastAPI):
    try:
        yield
    finally:
        await resolver.dispose_all()
        await dispose_control_engine()


app = FastAPI(title="DENTAI Backend", version="0.1.0", lifespan=lifespan)
app.add_exception_handler(AppError, app_error_handler)
app.add_exception_handler(Exception, unexpected_error_handler)
app.middleware("http")(request_logging)
app.middleware("http")(security_headers)


@app.middleware("http")
async def platform_visit_telemetry(request: Request, call_next):
    response = await call_next(request)
    await record_platform_visit(request, response.status_code)
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
)
for router in (
    platform_freemium.router,
    platform.router,
    platform_market.router,
    platform_admin_control.router,
    platform_admin_payment.router,
    platform_sales_admin.router,
    platform_sales.router,
    ar_showroom.router,
    auth.router,
    branches.router,
    patients.router,
    xrays.router,
    ai.router,
    dashboard.router,
    users.router,
    clinical.router,
    administration.router,
    care_lifecycle_guard.router,
    care_outreach_guard.router,
    care_staged.router,
    care_sequential_manage.router,
    care_sequential.router,
    care.router,
    care_booking.router,
    care_generation.router,
    radar.router,
    radar_connections.router,
    outreach.router,
):
    app.include_router(router, prefix="/api/v1")


@app.get("/health", tags=["health"])
async def health():
    return {"status": "ok"}


@app.get("/ready", tags=["health"])
async def ready():
    async with ControlSession() as db:
        await db.execute(text("SELECT 1"))
    return {"status": "ready"}


frontend_dist = Path("/app/frontend-dist")
if frontend_dist.is_dir():
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
