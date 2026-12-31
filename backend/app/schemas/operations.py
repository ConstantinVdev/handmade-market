from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.order import SubOrderStatus
from app.schemas.order import OrderItemResponse

PayoutMethod = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=32)
]
PayoutNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
PayoutReference = Annotated[str, StringConstraints(strip_whitespace=True, max_length=128)]
TrackingText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=128)]
ReturnReason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=64)]
ReturnComment = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
CommissionRate = Annotated[Decimal, Field(ge=0, le=100, max_digits=5, decimal_places=2)]


class SubOrderStatusUpdateRequest(BaseModel):
    status: SubOrderStatus
    tracking_carrier: TrackingText | None = None
    tracking_number: TrackingText | None = None


class MasterSubOrderResponse(BaseModel):
    id: int
    order_id: int
    order_number: str
    status: str
    subtotal_amount: Decimal
    commission_rate: Decimal
    commission_amount: Decimal
    master_payout_amount: Decimal
    tracking_carrier: str | None
    tracking_number: str | None
    shipped_at: datetime | None
    delivered_at: datetime | None
    shipping_address: dict[str, str]
    items: list[OrderItemResponse]
    created_at: datetime


class PayoutCreateRequest(BaseModel):
    amount: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    payout_method: PayoutMethod = "paypal"
    note: PayoutNote | None = None


class PayoutResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    shop_id: int
    amount: Decimal
    currency: str
    status: str
    payout_method: str
    reference: str | None
    note: str | None
    created_at: datetime
    paid_at: datetime | None


class MasterFinanceSummaryResponse(BaseModel):
    total_earned: Decimal
    total_paid_out: Decimal
    pending_payouts: Decimal
    available_balance: Decimal
    payouts: list[PayoutResponse]


class ProductAnalyticsRow(BaseModel):
    product_id: int
    slug: str
    title: dict[str, str]
    views_count: int
    likes_count: int
    cart_adds_count: int
    units_sold: int
    revenue: Decimal


class MasterAnalyticsResponse(BaseModel):
    total_views: int
    total_likes: int
    total_cart_adds: int
    total_orders: int
    total_revenue: Decimal
    conversion_rate: Decimal
    products: list[ProductAnalyticsRow]


class ReturnCreateRequest(BaseModel):
    reason: ReturnReason
    comment: ReturnComment = ""


class ReturnRequestResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sub_order_id: int
    buyer_id: int
    reason: str
    comment: str
    status: str
    refund_amount: Decimal
    restock_items: bool
    created_at: datetime
    resolved_at: datetime | None


class ReturnResolveRequest(BaseModel):
    action: Literal["refund", "reject"]
    restock_items: bool = False


class PlatformSettingsResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    default_commission_rate: Decimal
    updated_at: datetime


class PlatformSettingsUpdateRequest(BaseModel):
    default_commission_rate: CommissionRate


class AdminShopResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    slug: str
    name: str
    legal_name: str | None
    vat_id: str | None
    is_verified: bool
    custom_commission_rate: Decimal | None
    created_at: datetime


class AdminShopUpdateRequest(BaseModel):
    is_verified: bool | None = None
    custom_commission_rate: CommissionRate | None = None
    clear_custom_commission: bool = False


class PayoutResolveRequest(BaseModel):
    action: Literal["pay", "reject"]
    reference: PayoutReference | None = None
    note: PayoutNote | None = None


class AuditLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    actor_id: int | None
    action: str
    target_type: str
    target_id: str
    details: dict[str, object]
    created_at: datetime
