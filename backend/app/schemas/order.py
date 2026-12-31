from datetime import datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.order import PaymentProvider
from app.schemas.shop import LanguageCode

RecipientName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Street = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
City = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
PostalCode = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=40)]
CountryCode = Annotated[
    str, StringConstraints(strip_whitespace=True, to_upper=True, pattern=r"^[A-Za-z]{2}$")
]
IdempotencyKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=128)]
PromotionCode = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=32)]


class CheckoutItemInput(BaseModel):
    variant_id: int = Field(gt=0)
    quantity: int = Field(ge=1)


class ShippingAddressInput(BaseModel):
    full_name: RecipientName
    street: Street
    city: City
    postal_code: PostalCode
    country_code: CountryCode
    phone: Phone | None = None


class CheckoutCreateRequest(BaseModel):
    items: list[CheckoutItemInput] = Field(min_length=1)
    shipping_address: ShippingAddressInput
    payment_provider: PaymentProvider
    idempotency_key: IdempotencyKey
    locale: LanguageCode = "en"
    coupon_code: PromotionCode | None = None
    gift_card_code: PromotionCode | None = None


class OrderItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    product_id: int | None
    variant_id: int | None
    title_snapshot: dict[str, str]
    variant_snapshot: dict[str, object]
    sku_snapshot: str | None
    unit_price: Decimal
    vat_rate: Decimal
    quantity: int
    line_total: Decimal


class SubOrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    shop_id: int
    shop_name: str
    shop_slug: str
    status: str
    subtotal_amount: Decimal
    commission_rate: Decimal
    commission_amount: Decimal
    master_payout_amount: Decimal
    tracking_carrier: str | None
    tracking_number: str | None
    shipped_at: datetime | None
    delivered_at: datetime | None
    items: list[OrderItemResponse]


class OrderResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    order_number: str
    status: str
    currency: str
    total_amount: Decimal
    coupon_code: str | None
    discount_amount: Decimal
    gift_card_code: str | None
    gift_card_amount: Decimal
    payment_provider: str
    locale: str
    reserved_until: datetime | None
    paid_at: datetime | None
    shipping_address: dict[str, str]
    sub_orders: list[SubOrderResponse]
    created_at: datetime


class CheckoutResponse(BaseModel):
    order: OrderResponse
    checkout_url: str
