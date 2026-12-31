from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.api.promotions import PROMOTION_ERROR_RESPONSES
from app.core.config import get_settings
from app.core.db import get_db
from app.models.order import Order, OrderItem, SubOrder
from app.models.shop import Shop
from app.models.user import User
from app.schemas.order import (
    CheckoutCreateRequest,
    CheckoutResponse,
    OrderItemResponse,
    OrderResponse,
    SubOrderResponse,
)
from app.schemas.operations import ReturnCreateRequest, ReturnRequestResponse
from app.services import admin_service, order_service, payment_service, promotion_service
from app.services.payment_service import PaymentGateway

router = APIRouter(prefix="/api", tags=["orders"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
GatewayFactory = Callable[[str], PaymentGateway]

ORDER_ERROR_RESPONSES: tuple[tuple[type[order_service.OrderError], int, str], ...] = (
    (order_service.EmptyCartError, status.HTTP_400_BAD_REQUEST, "Cart is empty"),
    (order_service.VariantUnavailableError, status.HTTP_409_CONFLICT, "Product variant is unavailable"),
    (order_service.InsufficientStockError, status.HTTP_409_CONFLICT, "Not enough stock left"),
    (
        order_service.SelfPurchaseForbiddenError,
        status.HTTP_403_FORBIDDEN,
        "Masters cannot buy their own products",
    ),
    (
        order_service.IdempotencyConflictError,
        status.HTTP_409_CONFLICT,
        "Idempotency key belongs to another order",
    ),
    (order_service.OrderNotFoundError, status.HTTP_404_NOT_FOUND, "Order not found"),
    (
        order_service.InvalidOrderTransitionError,
        status.HTTP_409_CONFLICT,
        "Order cannot be paid in its current state",
    ),
)

RETURN_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (
        admin_service.ReturnNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Sub order not found",
    ),
    (
        admin_service.ReturnNotAllowedError,
        status.HTTP_409_CONFLICT,
        "Sub order cannot be returned in its current state",
    ),
    (
        admin_service.ReturnWindowExpiredError,
        status.HTTP_409_CONFLICT,
        "Return window of 14 days has expired",
    ),
    (
        admin_service.ReturnAlreadyExistsError,
        status.HTTP_409_CONFLICT,
        "Return request already exists",
    ),
)

PAYMENT_ERROR_RESPONSES: tuple[tuple[type[payment_service.PaymentError], int, str], ...] = (
    (
        payment_service.PaymentProviderNotConfiguredError,
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "Payment provider is not configured",
    ),
    (
        payment_service.PaymentGatewayRequestError,
        status.HTTP_502_BAD_GATEWAY,
        "Payment gateway request failed",
    ),
    (payment_service.WebhookSignatureError, status.HTTP_400_BAD_REQUEST, "Invalid webhook signature"),
    (payment_service.PaymentError, status.HTTP_400_BAD_REQUEST, "Invalid webhook payload"),
)


def get_payment_gateway_factory() -> GatewayFactory:
    return payment_service.build_payment_gateway


GatewayFactoryDep = Annotated[GatewayFactory, Depends(get_payment_gateway_factory)]


@dataclass(frozen=True)
class WebhookRequest:
    body: bytes
    headers: Mapping[str, str]


async def read_webhook_request(request: Request) -> WebhookRequest:
    # Signature checks must run on the exact raw bytes the provider signed
    return WebhookRequest(body=await request.body(), headers=dict(request.headers))


WebhookRequestDep = Annotated[WebhookRequest, Depends(read_webhook_request)]


def _raise_http_error(
    exc: Exception,
    mapping: tuple[tuple[type[Exception], int, str], ...],
) -> NoReturn:
    for error_type, status_code, detail in mapping:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


def order_responses(session: Session, orders: Sequence[Order]) -> list[OrderResponse]:
    """Serialize orders with shop names resolved in two extra queries, not per SubOrder."""
    if not orders:
        return []
    sub_orders = list(
        session.scalars(
            select(SubOrder)
            .where(SubOrder.order_id.in_([order.id for order in orders]))
            .order_by(SubOrder.id)
        )
    )
    sub_orders_by_order: dict[int, list[SubOrder]] = {}
    for sub_order in sub_orders:
        sub_orders_by_order.setdefault(sub_order.order_id, []).append(sub_order)

    sub_order_ids = [sub_order.id for sub_order in sub_orders]
    items_by_sub_order: dict[int, list[OrderItem]] = {}
    if sub_order_ids:
        for item in session.scalars(
            select(OrderItem).where(OrderItem.sub_order_id.in_(sub_order_ids)).order_by(OrderItem.id)
        ):
            items_by_sub_order.setdefault(item.sub_order_id, []).append(item)

    shop_ids = {sub_order.shop_id for sub_order in sub_orders}
    shops = (
        {shop.id: shop for shop in session.scalars(select(Shop).where(Shop.id.in_(shop_ids)))}
        if shop_ids
        else {}
    )
    return [
        _order_response(order, sub_orders_by_order.get(order.id, []), items_by_sub_order, shops)
        for order in orders
    ]


def _order_response(
    order: Order,
    sub_orders: Sequence[SubOrder],
    items_by_sub_order: Mapping[int, list[OrderItem]],
    shops: Mapping[int, Shop],
) -> OrderResponse:
    return OrderResponse(
        id=order.id,
        order_number=order.order_number,
        status=order.status,
        currency=order.currency,
        total_amount=order.total_amount,
        coupon_code=order.coupon_code,
        discount_amount=order.discount_amount,
        gift_card_code=order.gift_card_code,
        gift_card_amount=order.gift_card_amount,
        payment_provider=order.payment_provider,
        locale=order.locale,
        reserved_until=order.reserved_until,
        paid_at=order.paid_at,
        shipping_address=order.shipping_address,
        sub_orders=[
            _sub_order_response(sub_order, items_by_sub_order, shops) for sub_order in sub_orders
        ],
        created_at=order.created_at,
    )


def _sub_order_response(
    sub_order: SubOrder,
    items_by_sub_order: Mapping[int, list[OrderItem]],
    shops: Mapping[int, Shop],
) -> SubOrderResponse:
    shop = shops.get(sub_order.shop_id)
    return SubOrderResponse(
        id=sub_order.id,
        shop_id=sub_order.shop_id,
        shop_name=shop.name if shop is not None else "",
        shop_slug=shop.slug if shop is not None else "",
        status=sub_order.status,
        subtotal_amount=sub_order.subtotal_amount,
        commission_rate=sub_order.commission_rate,
        commission_amount=sub_order.commission_amount,
        master_payout_amount=sub_order.master_payout_amount,
        tracking_carrier=sub_order.tracking_carrier,
        tracking_number=sub_order.tracking_number,
        shipped_at=sub_order.shipped_at,
        delivered_at=sub_order.delivered_at,
        items=[OrderItemResponse.model_validate(item) for item in items_by_sub_order.get(sub_order.id, [])],
    )



@router.post("/checkout", response_model=CheckoutResponse, status_code=status.HTTP_201_CREATED)
def create_checkout(
    payload: CheckoutCreateRequest,
    session: DbSession,
    current_user: CurrentUser,
    gateway_factory: GatewayFactoryDep,
) -> CheckoutResponse:
    try:
        order = order_service.create_checkout_order(
            session,
            current_user,
            items=payload.items,
            shipping_address=payload.shipping_address,
            payment_provider=payload.payment_provider,
            idempotency_key=payload.idempotency_key,
            locale=payload.locale,
            coupon_code=payload.coupon_code,
            gift_card_code=payload.gift_card_code,
        )
    except order_service.OrderError as exc:
        _raise_http_error(exc, ORDER_ERROR_RESPONSES)
    except promotion_service.PromotionError as exc:
        _raise_http_error(exc, PROMOTION_ERROR_RESPONSES)

    # A coupon or gift card may cover the whole order: settle it without any payment gateway
    if order.total_amount == Decimal("0.00"):
        paid_order = order_service.mark_order_paid(session, order.id)
        return CheckoutResponse(
            order=order_responses(session, [paid_order])[0],
            checkout_url=f"{get_settings().FRONTEND_BASE_URL}/{paid_order.locale}/orders",
        )

    try:
        gateway = gateway_factory(payload.payment_provider.value)
        checkout_session = gateway.create_checkout_session(order=order)
    except payment_service.PaymentError as exc:
        _raise_http_error(exc, PAYMENT_ERROR_RESPONSES)

    # A failed gateway call keeps the reservation: the same idempotency key retries the session
    order.payment_session_id = checkout_session.session_id
    session.commit()
    session.refresh(order)
    return CheckoutResponse(
        order=order_responses(session, [order])[0], checkout_url=checkout_session.checkout_url
    )


@router.get("/orders/my", response_model=list[OrderResponse])
def read_my_orders(session: DbSession, current_user: CurrentUser) -> list[OrderResponse]:
    return order_responses(session, order_service.list_buyer_orders(session, current_user))


@router.get("/orders/{order_id}", response_model=OrderResponse)
def read_my_order(order_id: int, session: DbSession, current_user: CurrentUser) -> OrderResponse:
    try:
        order = order_service.get_buyer_order(session, current_user, order_id)
    except order_service.OrderError as exc:
        _raise_http_error(exc, ORDER_ERROR_RESPONSES)
    return order_responses(session, [order])[0]


@router.post(
    "/orders/sub-orders/{sub_order_id}/return",
    response_model=ReturnRequestResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_sub_order_return(
    sub_order_id: int,
    payload: ReturnCreateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> ReturnRequestResponse:
    try:
        return_request = admin_service.request_sub_order_return(
            session,
            current_user,
            sub_order_id,
            reason=payload.reason,
            comment=payload.comment,
        )
    except admin_service.AdminOpsError as exc:
        _raise_http_error(exc, RETURN_ERROR_RESPONSES)
    return ReturnRequestResponse.model_validate(return_request)


def _handle_webhook(
    provider: str,
    webhook: WebhookRequest,
    session: Session,
    gateway_factory: GatewayFactory,
) -> dict[str, str]:
    try:
        gateway = gateway_factory(provider)
        event = gateway.parse_webhook(payload=webhook.body, headers=webhook.headers)
    except payment_service.PaymentError as exc:
        _raise_http_error(exc, PAYMENT_ERROR_RESPONSES)
    return {"status": payment_service.process_payment_webhook(session, event)}


@router.post("/webhooks/stripe")
def stripe_webhook(
    webhook: WebhookRequestDep,
    session: DbSession,
    gateway_factory: GatewayFactoryDep,
) -> dict[str, str]:
    return _handle_webhook("stripe", webhook, session, gateway_factory)


@router.post("/webhooks/paypal")
def paypal_webhook(
    webhook: WebhookRequestDep,
    session: DbSession,
    gateway_factory: GatewayFactoryDep,
) -> dict[str, str]:
    return _handle_webhook("paypal", webhook, session, gateway_factory)

