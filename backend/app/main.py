from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.chat import router as chat_router
from app.api.master_ops import router as master_ops_router
from app.api.orders import router as orders_router
from app.api.products import categories_router, config_router, master_router, products_router
from app.api.promotions import (
    admin_promotions_router,
    master_coupons_router,
    master_sales_router,
    router as promotions_router,
)
from app.api.reviews import router as reviews_router
from app.api.shops import devices_router, router as shops_router
from app.api.wishlist import analytics_router, likes_router, wishlist_router
from app.core.config import get_settings
from app.media.storage import get_storage_service

ALLOWED_ORIGINS = ["http://localhost:3000"]


class HealthResponse(BaseModel):
    status: str


app = FastAPI(title="Handmade Market API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(shops_router)
app.include_router(devices_router)
app.include_router(categories_router)
app.include_router(products_router)
app.include_router(config_router)
app.include_router(master_router)
app.include_router(likes_router)
app.include_router(wishlist_router)
app.include_router(analytics_router)
app.include_router(orders_router)
app.include_router(promotions_router)
app.include_router(master_coupons_router)
app.include_router(master_sales_router)
app.include_router(admin_promotions_router)
app.include_router(master_ops_router)
app.include_router(admin_router)
app.include_router(chat_router)
app.include_router(reviews_router)

# Media root is created eagerly so StaticFiles never fails on a fresh checkout
app.mount(
    get_settings().MEDIA_URL,
    StaticFiles(directory=get_storage_service().ensure_root()),
    name="media",
)


@app.get("/api/health", response_model=HealthResponse)
def read_health() -> HealthResponse:
    return HealthResponse(status="ok")
