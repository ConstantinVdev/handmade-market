from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.core.db import get_db
from app.models.user import User, UserRole
from app.schemas.operations import (
    AdminShopResponse,
    AdminShopUpdateRequest,
    AuditLogResponse,
    PayoutResolveRequest,
    PayoutResponse,
    PlatformSettingsResponse,
    PlatformSettingsUpdateRequest,
    ReturnRequestResponse,
    ReturnResolveRequest,
)
from app.services import admin_service, shop_service

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]

ADMIN_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (shop_service.ShopNotFoundError, status.HTTP_404_NOT_FOUND, "Shop not found"),
    (admin_service.PayoutNotFoundError, status.HTTP_404_NOT_FOUND, "Payout not found"),
    (
        admin_service.InvalidPayoutTransitionError,
        status.HTTP_409_CONFLICT,
        "Payout is already resolved",
    ),
    (admin_service.ReturnNotFoundError, status.HTTP_404_NOT_FOUND, "Return request not found"),
    (
        admin_service.ReturnNotAllowedError,
        status.HTTP_409_CONFLICT,
        "Return request cannot be resolved in its current state",
    ),
)


def get_superadmin(current_user: CurrentUser) -> User:
    if current_user.role is not UserRole.SUPERADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only superadmin accounts can access the admin panel",
        )
    return current_user


AdminUser = Annotated[User, Depends(get_superadmin)]

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(get_superadmin)])


def _raise_http_error(exc: Exception) -> NoReturn:
    for error_type, status_code, detail in ADMIN_ERROR_RESPONSES:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


@router.get("/settings", response_model=PlatformSettingsResponse)
def read_platform_settings(session: DbSession) -> PlatformSettingsResponse:
    settings = admin_service.get_platform_settings(session)
    return PlatformSettingsResponse.model_validate(settings)


@router.patch("/settings", response_model=PlatformSettingsResponse)
def update_platform_settings(
    payload: PlatformSettingsUpdateRequest, session: DbSession, admin: AdminUser
) -> PlatformSettingsResponse:
    try:
        settings = admin_service.update_platform_settings(
            session, admin, payload.default_commission_rate
        )
    except admin_service.AdminOpsError as exc:
        _raise_http_error(exc)
    return PlatformSettingsResponse.model_validate(settings)


@router.get("/shops", response_model=list[AdminShopResponse])
def read_admin_shops(session: DbSession) -> list[AdminShopResponse]:
    return [
        AdminShopResponse.model_validate(shop) for shop in admin_service.list_admin_shops(session)
    ]


@router.patch("/shops/{shop_id}", response_model=AdminShopResponse)
def update_admin_shop(
    shop_id: int, payload: AdminShopUpdateRequest, session: DbSession, admin: AdminUser
) -> AdminShopResponse:
    try:
        shop = admin_service.update_admin_shop(
            session,
            admin,
            shop_id,
            is_verified=payload.is_verified,
            custom_commission_rate=payload.custom_commission_rate,
            clear_custom_commission=payload.clear_custom_commission,
        )
    except (admin_service.AdminOpsError, shop_service.ShopError) as exc:
        _raise_http_error(exc)
    return AdminShopResponse.model_validate(shop)


@router.get("/payouts", response_model=list[PayoutResponse])
def read_admin_payouts(session: DbSession) -> list[PayoutResponse]:
    return [
        PayoutResponse.model_validate(payout) for payout in admin_service.list_admin_payouts(session)
    ]


@router.patch("/payouts/{payout_id}", response_model=PayoutResponse)
def resolve_admin_payout(
    payout_id: int, payload: PayoutResolveRequest, session: DbSession, admin: AdminUser
) -> PayoutResponse:
    try:
        payout = admin_service.resolve_payout(
            session,
            admin,
            payout_id,
            action=payload.action,
            reference=payload.reference,
            note=payload.note,
        )
    except admin_service.AdminOpsError as exc:
        _raise_http_error(exc)
    return PayoutResponse.model_validate(payout)


@router.get("/returns", response_model=list[ReturnRequestResponse])
def read_admin_returns(session: DbSession) -> list[ReturnRequestResponse]:
    return [
        ReturnRequestResponse.model_validate(return_request)
        for return_request in admin_service.list_admin_returns(session)
    ]


@router.patch("/returns/{return_id}", response_model=ReturnRequestResponse)
def resolve_admin_return(
    return_id: int, payload: ReturnResolveRequest, session: DbSession, admin: AdminUser
) -> ReturnRequestResponse:
    try:
        return_request = admin_service.resolve_return_request(
            session,
            admin,
            return_id,
            action=payload.action,
            restock_items=payload.restock_items,
        )
    except admin_service.AdminOpsError as exc:
        _raise_http_error(exc)
    return ReturnRequestResponse.model_validate(return_request)


@router.get("/audit-logs", response_model=list[AuditLogResponse])
def read_audit_logs(
    session: DbSession, limit: Annotated[int, Query(ge=1, le=200)] = 50
) -> list[AuditLogResponse]:
    return [
        AuditLogResponse.model_validate(entry)
        for entry in admin_service.list_audit_logs(session, limit)
    ]

