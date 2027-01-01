from datetime import datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.models.promotion import DiscountType
from app.schemas.order import CheckoutItemInput, PromotionCode
from app.schemas.shop import LocalizedText

PositiveMoney = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=2)]
NonNegativeMoney = Annotated[Decimal, Field(ge=0, max_digits=10, decimal_places=2)]
RecipientEmail = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=320)]
DiscountPercent = Annotated[Decimal, Field(gt=0, le=100, max_digits=5, decimal_places=2)]


class CouponCreateRequest(BaseModel):
    code: PromotionCode
    discount_type: DiscountType
    discount_value: PositiveMoney
    min_order_amount: NonNegativeMoney = Decimal("0.00")
    max_uses: int | None = Field(default=None, gt=0)
    expires_at: datetime | None = None

    @model_validator(mode="after")
    def _percent_discount_within_hundred(self) -> "CouponCreateRequest":
        if self.discount_type is DiscountType.PERCENT and self.discount_value > Decimal("100"):
            raise ValueError("percent discount_value cannot exceed 100")
        return self


class CouponResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    shop_id: int | None
    discount_type: str
    discount_value: Decimal
    min_order_amount: Decimal
    max_uses: int | None
    used_count: int
    expires_at: datetime | None
    is_active: bool
    created_at: datetime


class GiftCardCreateRequest(BaseModel):
    code: PromotionCode
    initial_balance: PositiveMoney
    recipient_email: RecipientEmail | None = None
    expires_at: datetime | None = None


class GiftCardResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    initial_balance: Decimal
    current_balance: Decimal
    currency: str
    recipient_email: str | None
    expires_at: datetime | None
    is_active: bool
    created_at: datetime


class SaleCampaignCreateRequest(BaseModel):
    name: LocalizedText = Field(default_factory=dict)
    discount_percent: DiscountPercent
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: bool = True
    category_id: int | None = Field(default=None, gt=0)
    product_id: int | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def _window_is_ordered(self) -> "SaleCampaignCreateRequest":
        if self.starts_at is not None and self.ends_at is not None and self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be later than starts_at")
        return self


class AdminSaleCampaignCreateRequest(SaleCampaignCreateRequest):
    """Superadmin payload: shop_id is optional, both scopes empty means a platform-wide sale."""

    shop_id: int | None = Field(default=None, gt=0)


class SaleCampaignUpdateRequest(BaseModel):
    """PATCH contract: omitted/null fields stay untouched, `clear_window` drops the date range."""

    name: LocalizedText | None = None
    discount_percent: DiscountPercent | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    is_active: bool | None = None
    category_id: int | None = Field(default=None, gt=0)
    clear_window: bool = False


class AdminSaleCampaignUpdateRequest(SaleCampaignUpdateRequest):
    shop_id: int | None = Field(default=None, gt=0)


class SaleCampaignResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    shop_id: int | None
    category_id: int | None
    product_id: int | None
    name: dict[str, str]
    discount_percent: Decimal
    starts_at: datetime | None
    ends_at: datetime | None
    is_active: bool
    created_at: datetime


class PromotionPreviewRequest(BaseModel):
    items: list[CheckoutItemInput] = Field(min_length=1)
    coupon_code: PromotionCode | None = None
    gift_card_code: PromotionCode | None = None


class PromotionPreviewResponse(BaseModel):
    raw_total: Decimal
    discount_amount: Decimal
    gift_card_amount: Decimal
    final_total: Decimal
    coupon_code: str | None
    gift_card_code: str | None
