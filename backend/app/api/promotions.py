from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.admin import get_superadmin
from app.api.auth import get_current_user
from app.core.db import get_db
from app.models.user import User
from app.schemas.promotion import (
    CouponCreateRequest,
    CouponResponse,
    GiftCardCreateRequest,
    GiftCardResponse,
    PromotionPreviewRequest,
    PromotionPreviewResponse,
)
from app.services import promotion_service, shop_service

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
AdminUser = Annotated[User, Depends(get_superadmin)]

router = APIRouter(prefix="/api/promotions", tags=["promotions"])
master_coupons_router = APIRouter(prefix="/api/master/coupons", tags=["master-ops"])
admin_promotions_router = APIRouter(
    prefix="/api/admin", tags=["admin"], dependencies=[Depends(get_superadmin)]
)

PROMOTION_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (
        promotion_service.InvalidCouponError,
        status.HTTP_400_BAD_REQUEST,
        "Coupon is invalid or cannot be applied",
    ),
    (
        promotion_service.InvalidGiftCardError,
        status.HTTP_400_BAD_REQUEST,
        "Gift card is invalid or has no balance",
    ),
    (
        promotion_service.PromotionCodeAlreadyExistsError,
        status.HTTP_409_CONFLICT,
        "Promotion code is already in use",
    ),
    (promotion_service.PromotionError, status.HTTP_400_BAD_REQUEST, "Promotion cannot be applied"),
)

MASTER_PROMOTION_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    PROMOTION_ERROR_RESPONSES
    + (
        (shop_service.ShopOwnerRoleRequiredError, status.HTTP_403_FORBIDDEN, "Master role required"),
        (shop_service.ShopNotFoundError, status.HTTP_404_NOT_FOUND, "Shop is not created"),
        (shop_service.ShopError, status.HTTP_403_FORBIDDEN, "Shop is not available"),
    )
)


def _raise_http_error(
    exc: Exception,
    mapping: tuple[tuple[type[Exception], int, str], ...] = PROMOTION_ERROR_RESPONSES,
) -> NoReturn:
    for error_type, status_code, detail in mapping:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


@router.post("/preview", response_model=PromotionPreviewResponse)
def preview_promotions(
    payload: PromotionPreviewRequest, session: DbSession
) -> PromotionPreviewResponse:
    try:
        preview = promotion_service.preview_promotions(
            session,
            items=payload.items,
            coupon_code=payload.coupon_code,
            gift_card_code=payload.gift_card_code,
        )
    except promotion_service.PromotionError as exc:
        _raise_http_error(exc)
    return PromotionPreviewResponse(
        raw_total=preview.raw_total,
        discount_amount=preview.discount_amount,
        gift_card_amount=preview.gift_card_amount,
        final_total=preview.final_total,
        coupon_code=preview.coupon_code,
        gift_card_code=preview.gift_card_code,
    )


@master_coupons_router.get("", response_model=list[CouponResponse])
def read_master_coupons(session: DbSession, current_user: CurrentUser) -> list[CouponResponse]:
    try:
        coupons = promotion_service.list_master_coupons(session, current_user)
    except (promotion_service.PromotionError, shop_service.ShopError) as exc:
        _raise_http_error(exc, MASTER_PROMOTION_ERROR_RESPONSES)
    return [CouponResponse.model_validate(coupon) for coupon in coupons]


@master_coupons_router.post("", response_model=CouponResponse, status_code=status.HTTP_201_CREATED)
def create_master_coupon(
    payload: CouponCreateRequest, session: DbSession, current_user: CurrentUser
) -> CouponResponse:
    try:
        coupon = promotion_service.create_master_coupon(
            session,
            current_user,
            code=payload.code,
            discount_type=payload.discount_type,
            discount_value=payload.discount_value,
            min_order_amount=payload.min_order_amount,
            max_uses=payload.max_uses,
            expires_at=payload.expires_at,
        )
    except (promotion_service.PromotionError, shop_service.ShopError) as exc:
        _raise_http_error(exc, MASTER_PROMOTION_ERROR_RESPONSES)
    return CouponResponse.model_validate(coupon)


@admin_promotions_router.get("/coupons", response_model=list[CouponResponse])
def read_admin_coupons(session: DbSession) -> list[CouponResponse]:
    return [
        CouponResponse.model_validate(coupon)
        for coupon in promotion_service.list_platform_coupons(session)
    ]


@admin_promotions_router.post(
    "/coupons", response_model=CouponResponse, status_code=status.HTTP_201_CREATED
)
def create_admin_coupon(
    payload: CouponCreateRequest, session: DbSession, admin: AdminUser
) -> CouponResponse:
    try:
        coupon = promotion_service.create_platform_coupon(
            session,
            admin,
            code=payload.code,
            discount_type=payload.discount_type,
            discount_value=payload.discount_value,
            min_order_amount=payload.min_order_amount,
            max_uses=payload.max_uses,
            expires_at=payload.expires_at,
        )
    except promotion_service.PromotionError as exc:
        _raise_http_error(exc)
    return CouponResponse.model_validate(coupon)


@admin_promotions_router.get("/gift-cards", response_model=list[GiftCardResponse])
def read_gift_cards(session: DbSession) -> list[GiftCardResponse]:
    return [
        GiftCardResponse.model_validate(card) for card in promotion_service.list_gift_cards(session)
    ]


@admin_promotions_router.post(
    "/gift-cards", response_model=GiftCardResponse, status_code=status.HTTP_201_CREATED
)
def create_gift_card(
    payload: GiftCardCreateRequest, session: DbSession, admin: AdminUser
) -> GiftCardResponse:
    try:
        card = promotion_service.create_gift_card(
            session,
            admin,
            code=payload.code,
            initial_balance=payload.initial_balance,
            recipient_email=payload.recipient_email,
            expires_at=payload.expires_at,
        )
    except promotion_service.PromotionError as exc:
        _raise_http_error(exc)
    return GiftCardResponse.model_validate(card)
