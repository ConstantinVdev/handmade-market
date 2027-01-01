from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.admin import get_superadmin
from app.api.auth import get_current_user
from app.core.db import get_db
from app.models.user import User
from app.schemas.promotion import (
    AdminSaleCampaignCreateRequest,
    AdminSaleCampaignUpdateRequest,
    CouponCreateRequest,
    CouponResponse,
    GiftCardCreateRequest,
    GiftCardResponse,
    PromotionPreviewRequest,
    PromotionPreviewResponse,
    SaleCampaignCreateRequest,
    SaleCampaignResponse,
    SaleCampaignUpdateRequest,
)
from app.services import promotion_service, sale_service, shop_service

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
AdminUser = Annotated[User, Depends(get_superadmin)]

router = APIRouter(prefix="/api/promotions", tags=["promotions"])
master_coupons_router = APIRouter(prefix="/api/master/coupons", tags=["master-ops"])
master_sales_router = APIRouter(prefix="/api/master/sales", tags=["master-ops"])
admin_promotions_router = APIRouter(
    prefix="/api/admin", tags=["admin"], dependencies=[Depends(get_superadmin)]
)

PROMOTION_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (
        sale_service.SaleCampaignNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Sale campaign not found",
    ),
    (
        sale_service.SaleCampaignProductNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Product is not available for this sale",
    ),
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
    (sale_service.SaleCampaignError, status.HTTP_400_BAD_REQUEST, "Sale campaign is invalid"),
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


SALE_ROUTE_ERRORS = (sale_service.SaleCampaignError, shop_service.ShopError)


@master_sales_router.get("", response_model=list[SaleCampaignResponse])
def read_master_sale_campaigns(
    session: DbSession, current_user: CurrentUser
) -> list[SaleCampaignResponse]:
    try:
        campaigns = sale_service.list_master_sale_campaigns(session, current_user)
    except SALE_ROUTE_ERRORS as exc:
        _raise_http_error(exc, MASTER_PROMOTION_ERROR_RESPONSES)
    return [SaleCampaignResponse.model_validate(campaign) for campaign in campaigns]


@master_sales_router.post(
    "", response_model=SaleCampaignResponse, status_code=status.HTTP_201_CREATED
)
def create_master_sale_campaign(
    payload: SaleCampaignCreateRequest, session: DbSession, current_user: CurrentUser
) -> SaleCampaignResponse:
    try:
        campaign = sale_service.create_master_sale_campaign(
            session,
            current_user,
            discount_percent=payload.discount_percent,
            category_id=payload.category_id,
            product_id=payload.product_id,
            name=payload.name,
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            is_active=payload.is_active,
        )
    except SALE_ROUTE_ERRORS as exc:
        _raise_http_error(exc, MASTER_PROMOTION_ERROR_RESPONSES)
    return SaleCampaignResponse.model_validate(campaign)


@master_sales_router.patch("/{campaign_id}", response_model=SaleCampaignResponse)
def update_master_sale_campaign(
    campaign_id: int,
    payload: SaleCampaignUpdateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> SaleCampaignResponse:
    try:
        campaign = sale_service.update_master_sale_campaign(
            session,
            current_user,
            campaign_id,
            name=payload.name,
            discount_percent=payload.discount_percent,
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            is_active=payload.is_active,
            category_id=payload.category_id,
            clear_window=payload.clear_window,
        )
    except SALE_ROUTE_ERRORS as exc:
        _raise_http_error(exc, MASTER_PROMOTION_ERROR_RESPONSES)
    return SaleCampaignResponse.model_validate(campaign)


@admin_promotions_router.get("/sales", response_model=list[SaleCampaignResponse])
def read_admin_sale_campaigns(session: DbSession) -> list[SaleCampaignResponse]:
    return [
        SaleCampaignResponse.model_validate(campaign)
        for campaign in sale_service.list_all_sale_campaigns(session)
    ]


@admin_promotions_router.post(
    "/sales", response_model=SaleCampaignResponse, status_code=status.HTTP_201_CREATED
)
def create_admin_sale_campaign(
    payload: AdminSaleCampaignCreateRequest, session: DbSession, admin: AdminUser
) -> SaleCampaignResponse:
    try:
        campaign = sale_service.create_admin_sale_campaign(
            session,
            admin,
            discount_percent=payload.discount_percent,
            shop_id=payload.shop_id,
            category_id=payload.category_id,
            product_id=payload.product_id,
            name=payload.name,
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            is_active=payload.is_active,
        )
    except sale_service.SaleCampaignError as exc:
        _raise_http_error(exc)
    return SaleCampaignResponse.model_validate(campaign)


@admin_promotions_router.patch("/sales/{campaign_id}", response_model=SaleCampaignResponse)
def update_admin_sale_campaign(
    campaign_id: int,
    payload: AdminSaleCampaignUpdateRequest,
    session: DbSession,
    admin: AdminUser,
) -> SaleCampaignResponse:
    try:
        campaign = sale_service.update_admin_sale_campaign(
            session,
            admin,
            campaign_id,
            shop_id=payload.shop_id,
            name=payload.name,
            discount_percent=payload.discount_percent,
            starts_at=payload.starts_at,
            ends_at=payload.ends_at,
            is_active=payload.is_active,
            category_id=payload.category_id,
            clear_window=payload.clear_window,
        )
    except sale_service.SaleCampaignError as exc:
        _raise_http_error(exc)
    return SaleCampaignResponse.model_validate(campaign)
