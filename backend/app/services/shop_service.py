from collections.abc import Mapping

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.device_token import DevicePlatform, DeviceToken
from app.models.shop import Shop
from app.models.user import User, UserRole

SHOP_OWNER_ROLES = frozenset({UserRole.MASTER, UserRole.SUPERADMIN})
# Fallback chain for localized texts: en is the reference locale, de the second one
LOCALE_FALLBACK_ORDER = ("en", "de")


class ShopError(Exception):
    """Base class for shop profile domain errors."""


class ShopOwnerRoleRequiredError(ShopError):
    pass


class SlugAlreadyTakenError(ShopError):
    pass


class ShopNotFoundError(ShopError):
    pass


class DeviceTokenConflictError(ShopError):
    pass


def upsert_my_shop(
    session: Session,
    user: User,
    *,
    slug: str,
    name: str,
    bio: Mapping[str, str] | None = None,
    legal_name: str | None = None,
    legal_address: str | None = None,
    vat_id: str | None = None,
    return_policy: Mapping[str, str] | None = None,
) -> Shop:
    _require_shop_owner(user)
    normalized_slug = _normalize_slug(slug)

    shop = session.scalar(select(Shop).where(Shop.user_id == user.id))
    slug_owner = session.scalar(select(Shop).where(Shop.slug == normalized_slug))
    if slug_owner is not None and (shop is None or slug_owner.id != shop.id):
        raise SlugAlreadyTakenError()

    if shop is None:
        shop = Shop(user_id=user.id, slug=normalized_slug, name=name)
        session.add(shop)
    else:
        shop.slug = normalized_slug
        shop.name = name
    shop.bio = dict(bio or {})
    shop.return_policy = dict(return_policy or {})
    shop.legal_name = legal_name
    shop.legal_address = legal_address
    shop.vat_id = vat_id

    try:
        session.commit()
    except IntegrityError as exc:
        # Lost a race on the unique slug or user_id constraints
        session.rollback()
        raise SlugAlreadyTakenError() from exc
    session.refresh(shop)
    return shop


def get_my_shop(session: Session, user: User) -> Shop:
    _require_shop_owner(user)
    shop = session.scalar(select(Shop).where(Shop.user_id == user.id))
    if shop is None:
        raise ShopNotFoundError()
    return shop


def get_public_shop_by_slug(session: Session, slug: str) -> Shop:
    shop = session.scalar(select(Shop).where(Shop.slug == _normalize_slug(slug)))
    if shop is None:
        raise ShopNotFoundError()
    return shop


def resolve_localized_text(value: Mapping[str, str] | None) -> str:
    """Pick the preferred locale value with fallback en -> de -> first available."""
    if not value:
        return ""
    for locale in LOCALE_FALLBACK_ORDER:
        candidate = value.get(locale)
        if candidate:
            return candidate
    return next((text for text in value.values() if text), "")


def upsert_device_token(
    session: Session, user: User, *, platform: DevicePlatform, token: str
) -> DeviceToken:
    normalized_token = token.strip()
    device_token = session.scalar(select(DeviceToken).where(DeviceToken.token == normalized_token))
    if device_token is not None and device_token.user_id != user.id:
        # A device token belongs to the account that registered it; silent takeover is not allowed
        raise DeviceTokenConflictError()

    if device_token is None:
        device_token = DeviceToken(user_id=user.id, platform=platform, token=normalized_token)
        session.add(device_token)
    else:
        device_token.platform = platform

    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise DeviceTokenConflictError() from exc
    session.refresh(device_token)
    return device_token


def delete_device_token(session: Session, user: User, *, token: str) -> bool:
    device_token = session.scalar(
        select(DeviceToken).where(
            DeviceToken.token == token.strip(), DeviceToken.user_id == user.id
        )
    )
    if device_token is None:
        return False
    session.delete(device_token)
    session.commit()
    return True


def _require_shop_owner(user: User) -> None:
    if user.role not in SHOP_OWNER_ROLES:
        raise ShopOwnerRoleRequiredError()


def _normalize_slug(slug: str) -> str:
    return slug.strip().lower()
