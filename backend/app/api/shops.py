from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.core.db import get_db
from app.models.device_token import DeviceToken
from app.models.shop import Shop
from app.models.user import User
from app.schemas.shop import (
    DeviceTokenDeleteRequest,
    DeviceTokenRequest,
    DeviceTokenResponse,
    PublicShopResponse,
    ShopResponse,
    ShopUpsertRequest,
)
from app.services import shop_service

router = APIRouter(prefix="/api/shops", tags=["shops"])
devices_router = APIRouter(prefix="/api/devices", tags=["devices"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def _owner_role_required() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Only master or superadmin accounts can manage a shop profile",
    )


# "/me" routes must stay above the "/{slug}" route to avoid being read as a slug
@router.get("/me", response_model=ShopResponse)
def read_my_shop(session: DbSession, current_user: CurrentUser) -> Shop:
    try:
        return shop_service.get_my_shop(session, current_user)
    except shop_service.ShopOwnerRoleRequiredError:
        raise _owner_role_required() from None
    except shop_service.ShopNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Shop profile is not created yet"
        ) from None


@router.put("/me", response_model=ShopResponse)
def upsert_my_shop(
    payload: ShopUpsertRequest, session: DbSession, current_user: CurrentUser
) -> Shop:
    try:
        return shop_service.upsert_my_shop(
            session,
            current_user,
            slug=payload.slug,
            name=payload.name,
            bio=payload.bio,
            legal_name=payload.legal_name,
            legal_address=payload.legal_address,
            vat_id=payload.vat_id,
            return_policy=payload.return_policy,
        )
    except shop_service.ShopOwnerRoleRequiredError:
        raise _owner_role_required() from None
    except shop_service.SlugAlreadyTakenError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Shop slug is already taken"
        ) from None


@router.get("/{slug}", response_model=PublicShopResponse)
def read_public_shop(slug: str, session: DbSession) -> PublicShopResponse:
    try:
        shop = shop_service.get_public_shop_by_slug(session, slug)
    except shop_service.ShopNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Shop not found"
        ) from None

    return PublicShopResponse(
        slug=shop.slug,
        name=shop.name,
        bio=shop_service.resolve_localized_text(shop.bio),
        return_policy=shop_service.resolve_localized_text(shop.return_policy),
        legal_name=shop.legal_name,
        legal_address=shop.legal_address,
        vat_id=shop.vat_id,
        is_verified=shop.is_verified,
    )


@devices_router.post(
    "/token", response_model=DeviceTokenResponse, status_code=status.HTTP_201_CREATED
)
def register_device_token(
    payload: DeviceTokenRequest, session: DbSession, current_user: CurrentUser
) -> DeviceToken:
    try:
        return shop_service.upsert_device_token(
            session, current_user, platform=payload.platform, token=payload.token
        )
    except shop_service.DeviceTokenConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Device token is registered by another user"
        ) from None


@devices_router.delete("/token", status_code=status.HTTP_204_NO_CONTENT)
def unregister_device_token(
    payload: DeviceTokenDeleteRequest, session: DbSession, current_user: CurrentUser
) -> None:
    # Idempotent: unknown or already removed tokens are ignored
    shop_service.delete_device_token(session, current_user, token=payload.token)
