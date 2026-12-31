from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, Numeric, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

# Localized texts are stored as {"en": "...", "de": "..."} in JSONB columns
LocalizedText = dict[str, str]


class Shop(Base):
    __tablename__ = "shops"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    slug: Mapped[str] = mapped_column(String(100), nullable=False, unique=True, index=True)
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    bio: Mapped[LocalizedText] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    legal_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    legal_address: Mapped[str | None] = mapped_column(String(400), nullable=True)
    # Optional for German Kleinunternehmer and other small sellers
    vat_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    return_policy: Mapped[LocalizedText] = mapped_column(
        JSONB, nullable=False, default=dict, server_default=text("'{}'::jsonb")
    )
    # Per-shop override; None means the global PlatformSettings rate applies
    custom_commission_rate: Mapped[Decimal | None] = mapped_column(Numeric(5, 2), nullable=True)
    is_verified: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
