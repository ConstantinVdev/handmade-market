from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.core.db import get_db
from app.models.user import User
from app.schemas.operations import (
    MasterAnalyticsResponse,
    MasterFinanceSummaryResponse,
    MasterSubOrderResponse,
    PayoutCreateRequest,
    PayoutResponse,
    ProductAnalyticsRow,
    SubOrderStatusUpdateRequest,
)
from app.schemas.order import OrderItemResponse
from app.services import master_ops_service, shop_service

router = APIRouter(prefix="/api/master", tags=["master-ops"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]

MASTER_OPS_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (shop_service.ShopOwnerRoleRequiredError, status.HTTP_403_FORBIDDEN, "Master role required"),
    (shop_service.ShopNotFoundError, status.HTTP_404_NOT_FOUND, "Shop is not created"),
    (master_ops_service.SubOrderNotFoundError, status.HTTP_404_NOT_FOUND, "Sub order not found"),
    (
        master_ops_service.TrackingRequiredError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Tracking carrier and number are required for shipping",
    ),
    (
        master_ops_service.InvalidSubOrderTransitionError,
        status.HTTP_409_CONFLICT,
        "Sub order cannot move to this status",
    ),
    (
        master_ops_service.InsufficientBalanceError,
        status.HTTP_409_CONFLICT,
        "Payout amount exceeds the available balance",
    ),
)


def _raise_http_error(exc: Exception) -> NoReturn:
    for error_type, status_code, detail in MASTER_OPS_ERROR_RESPONSES:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


def _sub_order_response(view: master_ops_service.MasterSubOrderView) -> MasterSubOrderResponse:
    sub_order = view.sub_order
    return MasterSubOrderResponse(
        id=sub_order.id,
        order_id=sub_order.order_id,
        order_number=view.order_number,
        status=sub_order.status,
        subtotal_amount=sub_order.subtotal_amount,
        commission_rate=sub_order.commission_rate,
        commission_amount=sub_order.commission_amount,
        master_payout_amount=sub_order.master_payout_amount,
        tracking_carrier=sub_order.tracking_carrier,
        tracking_number=sub_order.tracking_number,
        shipped_at=sub_order.shipped_at,
        delivered_at=sub_order.delivered_at,
        shipping_address=view.shipping_address,
        items=[OrderItemResponse.model_validate(item) for item in view.items],
        created_at=sub_order.created_at,
    )


@router.get("/orders", response_model=list[MasterSubOrderResponse])
def read_master_orders(
    session: DbSession, current_user: CurrentUser
) -> list[MasterSubOrderResponse]:
    try:
        views = master_ops_service.list_master_sub_orders(session, current_user)
    except (master_ops_service.MasterOpsError, shop_service.ShopError) as exc:
        _raise_http_error(exc)
    return [_sub_order_response(view) for view in views]


@router.patch("/orders/{sub_order_id}/status", response_model=MasterSubOrderResponse)
def update_sub_order_status(
    sub_order_id: int,
    payload: SubOrderStatusUpdateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> MasterSubOrderResponse:
    try:
        view = master_ops_service.transition_sub_order_status(
            session,
            current_user,
            sub_order_id,
            new_status=payload.status,
            tracking_carrier=payload.tracking_carrier,
            tracking_number=payload.tracking_number,
        )
    except (master_ops_service.MasterOpsError, shop_service.ShopError) as exc:
        _raise_http_error(exc)
    return _sub_order_response(view)


@router.get("/finance", response_model=MasterFinanceSummaryResponse)
def read_master_finance(
    session: DbSession, current_user: CurrentUser
) -> MasterFinanceSummaryResponse:
    try:
        summary = master_ops_service.get_master_finance_summary(session, current_user)
    except (master_ops_service.MasterOpsError, shop_service.ShopError) as exc:
        _raise_http_error(exc)
    return MasterFinanceSummaryResponse(
        total_earned=summary.total_earned,
        total_paid_out=summary.total_paid_out,
        pending_payouts=summary.pending_payouts,
        available_balance=summary.available_balance,
        payouts=[PayoutResponse.model_validate(payout) for payout in summary.payouts],
    )


@router.post("/payouts", response_model=PayoutResponse, status_code=status.HTTP_201_CREATED)
def create_master_payout(
    payload: PayoutCreateRequest, session: DbSession, current_user: CurrentUser
) -> PayoutResponse:
    try:
        payout = master_ops_service.request_master_payout(
            session,
            current_user,
            amount=payload.amount,
            payout_method=payload.payout_method,
            note=payload.note,
        )
    except (master_ops_service.MasterOpsError, shop_service.ShopError) as exc:
        _raise_http_error(exc)
    return PayoutResponse.model_validate(payout)


@router.get("/analytics", response_model=MasterAnalyticsResponse)
def read_master_analytics(
    session: DbSession, current_user: CurrentUser
) -> MasterAnalyticsResponse:
    try:
        analytics = master_ops_service.get_master_analytics(session, current_user)
    except (master_ops_service.MasterOpsError, shop_service.ShopError) as exc:
        _raise_http_error(exc)
    return MasterAnalyticsResponse(
        total_views=analytics.total_views,
        total_likes=analytics.total_likes,
        total_cart_adds=analytics.total_cart_adds,
        total_orders=analytics.total_orders,
        total_revenue=analytics.total_revenue,
        conversion_rate=analytics.conversion_rate,
        products=[
            ProductAnalyticsRow(
                product_id=row.product_id,
                slug=row.slug,
                title=row.title,
                views_count=row.views_count,
                likes_count=row.likes_count,
                cart_adds_count=row.cart_adds_count,
                units_sold=row.units_sold,
                revenue=row.revenue,
            )
            for row in analytics.products
        ],
    )
