from decimal import Decimal
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEFAULT_DATABASE_URL = "postgresql+psycopg://app:app@localhost:5432/handmade_market"
# Development fallback only: real deployments must set JWT_SECRET_KEY in the environment
DEFAULT_JWT_SECRET_KEY = "dev-insecure-jwt-secret-change-me-in-production"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    DATABASE_URL: str = DEFAULT_DATABASE_URL
    JWT_SECRET_KEY: str = DEFAULT_JWT_SECRET_KEY
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    GOOGLE_CLIENT_ID: str = ""
    GOOGLE_CLIENT_SECRET: str = ""
    META_CLIENT_ID: str = ""
    META_CLIENT_SECRET: str = ""
    MEDIA_ROOT: str = "uploads"
    MEDIA_URL: str = "/uploads"
    USD_PER_EUR: Decimal = Decimal("1.08")
    DEFAULT_COMMISSION_RATE: Decimal = Decimal("10.00")
    RESERVATION_TTL_MINUTES: int = 15
    STRIPE_SECRET_KEY: str = ""
    STRIPE_WEBHOOK_SECRET: str = ""
    PAYPAL_CLIENT_ID: str = ""
    PAYPAL_CLIENT_SECRET: str = ""
    PAYPAL_WEBHOOK_ID: str = ""
    PAYPAL_API_BASE: str = "https://api-m.sandbox.paypal.com"
    FRONTEND_BASE_URL: str = "http://localhost:3000"


@lru_cache
def get_settings() -> Settings:
    return Settings()
