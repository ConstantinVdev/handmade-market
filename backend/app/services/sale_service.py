from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import and_, exists, or_, select, true
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.models.operations import AuditLog
from app.models.product import Category, Product, ProductVariant
from app.models.promotion import SaleCampaign
from app.models.shop import Shop
from app.models.user import User
from app.services import shop_service

MONEY_PLACES = Decimal("0.01")
PERCENT = Decimal("100")
ZERO = Decimal("0.00")


class SaleCampaignError(Exception):
    """Base class for sale campaign domain errors."""


class SaleCampaignNotFoundError(SaleCampaignError):
    pass


class InvalidSaleCampaignError(SaleCampaignError):
    pass


class SaleCampaignProductNotFoundError(SaleCampaignError):
    """Product scope points at an unknown product or one outside the master's shop."""


@dataclass(frozen=True)
class VariantPricing:
    """Effective variant price plus the struck-through reference for catalog and checkout."""

    effective_price: Decimal
    original_price: Decimal | None
    discount_percent: Decimal | None


def list_active_sale_campaigns(
    session: Session, *, now: datetime | None = None
) -> list[SaleCampaign]:
    moment = now or _utcnow()
    query = (
        select(SaleCampaign)
        .where(
            SaleCampaign.is_active.is_(True),
            or_(SaleCampaign.starts_at.is_(None), SaleCampaign.starts_at <= moment),
            or_(SaleCampaign.ends_at.is_(None), SaleCampaign.ends_at > moment),
        )
        .order_by(SaleCampaign.id)
    )
    return list(session.scalars(query))


def find_best_sale_campaign(
    campaigns: Sequence[SaleCampaign],
    *,
    shop_id: int | None,
    category_id: int | None,
    product_id: int | None = None,
    now: datetime | None = None,
) -> SaleCampaign | None:
    """Highest-percent active campaign matching the product scope wins."""
    moment = now or _utcnow()
    best: SaleCampaign | None = None
    for campaign in campaigns:
        if not campaign.is_active or not _campaign_window_open(campaign, moment):
            continue
        if not _campaign_matches(
            campaign, shop_id=shop_id, category_id=category_id, product_id=product_id
        ):
            continue
        if best is None or Decimal(campaign.discount_percent) > Decimal(best.discount_percent):
            best = campaign
    return best


def resolve_variant_pricing(
    variant: ProductVariant,
    *,
    shop_id: int | None = None,
    category_id: int | None = None,
    campaigns: Sequence[SaleCampaign] = (),
) -> VariantPricing:
    """An active campaign beats the hand-set compare_at_price; without either there is no sale."""
    price = _money(variant.price)
    campaign = find_best_sale_campaign(
        campaigns,
        shop_id=shop_id,
        category_id=category_id,
        product_id=variant.product_id,
    )
    if campaign is not None:
        percent = _money(campaign.discount_percent)
        return VariantPricing(
            effective_price=_money(price * (PERCENT - percent) / PERCENT),
            original_price=price,
            discount_percent=percent,
        )
    compare_at = None if variant.compare_at_price is None else _money(variant.compare_at_price)
    if compare_at is not None and compare_at > price:
        return VariantPricing(
            effective_price=price,
            original_price=compare_at,
            discount_percent=_money((compare_at - price) * PERCENT / compare_at),
        )
    return VariantPricing(effective_price=price, original_price=None, discount_percent=None)


def on_sale_product_condition(
    session: Session, *, now: datetime | None = None
) -> ColumnElement[bool]:
    """SQL predicate: product covered by an active campaign or a struck-through variant price."""
    conditions: list[ColumnElement[bool]] = [
        exists(
            select(ProductVariant.id).where(
                ProductVariant.product_id == Product.id,
                ProductVariant.compare_at_price.is_not(None),
                ProductVariant.compare_at_price > ProductVariant.price,
            )
        )
    ]
    for campaign in list_active_sale_campaigns(session, now=now):
        scopes: list[ColumnElement[bool]] = []
        if campaign.shop_id is not None:
            scopes.append(Product.shop_id == campaign.shop_id)
        if campaign.category_id is not None:
            scopes.append(Product.category_id == campaign.category_id)
        if campaign.product_id is not None:
            scopes.append(Product.id == campaign.product_id)
        conditions.append(and_(*scopes) if scopes else true())
    return or_(*conditions)


def list_master_sale_campaigns(session: Session, user: User) -> list[SaleCampaign]:
    shop = shop_service.get_my_shop(session, user)
    return list(
        session.scalars(
            select(SaleCampaign)
            .where(SaleCampaign.shop_id == shop.id)
            .order_by(SaleCampaign.created_at.desc(), SaleCampaign.id.desc())
        )
    )


def list_all_sale_campaigns(session: Session) -> list[SaleCampaign]:
    return list(
        session.scalars(
            select(SaleCampaign).order_by(SaleCampaign.created_at.desc(), SaleCampaign.id.desc())
        )
    )


def create_master_sale_campaign(
    session: Session,
    user: User,
    *,
    discount_percent: Decimal,
    category_id: int | None = None,
    product_id: int | None = None,
    name: Mapping[str, str] | None = None,
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    is_active: bool = True,
) -> SaleCampaign:
    shop = shop_service.get_my_shop(session, user)
    return _create_sale_campaign(
        session,
        shop_id=shop.id,
        category_id=category_id,
        product_id=product_id,
        name=name,
        discount_percent=discount_percent,
        starts_at=starts_at,
        ends_at=ends_at,
        is_active=is_active,
        actor=None,
    )


def create_admin_sale_campaign(
    session: Session,
    admin: User,
    *,
    discount_percent: Decimal,
    shop_id: int | None = None,
    category_id: int | None = None,
    product_id: int | None = None,
    name: Mapping[str, str] | None = None,
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    is_active: bool = True,
) -> SaleCampaign:
    return _create_sale_campaign(
        session,
        shop_id=shop_id,
        category_id=category_id,
        product_id=product_id,
        name=name,
        discount_percent=discount_percent,
        starts_at=starts_at,
        ends_at=ends_at,
        is_active=is_active,
        actor=admin,
    )


def update_master_sale_campaign(
    session: Session,
    user: User,
    campaign_id: int,
    *,
    name: Mapping[str, str] | None = None,
    discount_percent: Decimal | None = None,
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    is_active: bool | None = None,
    category_id: int | None = None,
    clear_window: bool = False,
) -> SaleCampaign:
    shop = shop_service.get_my_shop(session, user)
    campaign = _get_sale_campaign(session, campaign_id)
    if campaign.shop_id != shop.id:
        raise SaleCampaignNotFoundError(campaign_id)
    return _update_sale_campaign(
        session,
        campaign,
        shop_id=None,
        category_id=category_id,
        name=name,
        discount_percent=discount_percent,
        starts_at=starts_at,
        ends_at=ends_at,
        is_active=is_active,
        clear_window=clear_window,
        actor=None,
    )


def update_admin_sale_campaign(
    session: Session,
    admin: User,
    campaign_id: int,
    *,
    shop_id: int | None = None,
    name: Mapping[str, str] | None = None,
    discount_percent: Decimal | None = None,
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    is_active: bool | None = None,
    category_id: int | None = None,
    clear_window: bool = False,
) -> SaleCampaign:
    campaign = _get_sale_campaign(session, campaign_id)
    return _update_sale_campaign(
        session,
        campaign,
        shop_id=shop_id,
        category_id=category_id,
        name=name,
        discount_percent=discount_percent,
        starts_at=starts_at,
        ends_at=ends_at,
        is_active=is_active,
        clear_window=clear_window,
        actor=admin,
    )


def _money(value: Decimal) -> Decimal:
    return Decimal(value).quantize(MONEY_PLACES, rounding=ROUND_HALF_UP)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _as_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    return value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)


def _campaign_window_open(campaign: SaleCampaign, moment: datetime) -> bool:
    if campaign.starts_at is not None and campaign.starts_at > moment:
        return False
    return campaign.ends_at is None or campaign.ends_at > moment


def _campaign_matches(
    campaign: SaleCampaign,
    *,
    shop_id: int | None,
    category_id: int | None,
    product_id: int | None,
) -> bool:
    # A NULL scope on the campaign means "any"; all NULL scopes match every product
    if campaign.shop_id is not None and campaign.shop_id != shop_id:
        return False
    if campaign.category_id is not None and campaign.category_id != category_id:
        return False
    return campaign.product_id is None or campaign.product_id == product_id


def _get_sale_campaign(session: Session, campaign_id: int) -> SaleCampaign:
    campaign = session.get(SaleCampaign, campaign_id)
    if campaign is None:
        raise SaleCampaignNotFoundError(campaign_id)
    return campaign


def _validate_discount_percent(value: Decimal) -> Decimal:
    percent = _money(value)
    if percent <= ZERO or percent > PERCENT:
        raise InvalidSaleCampaignError("discount_percent must be greater than 0 and at most 100")
    return percent


def _validate_window(starts_at: datetime | None, ends_at: datetime | None) -> None:
    if starts_at is not None and ends_at is not None and ends_at <= starts_at:
        raise InvalidSaleCampaignError("ends_at must be later than starts_at")


def _ensure_scope_exists(
    session: Session,
    *,
    shop_id: int | None,
    category_id: int | None,
    product_id: int | None,
    owner_shop_id: int | None = None,
) -> None:
    if shop_id is not None and session.scalar(select(Shop.id).where(Shop.id == shop_id)) is None:
        raise InvalidSaleCampaignError(f"unknown shop {shop_id}")
    if (
        category_id is not None
        and session.scalar(select(Category.id).where(Category.id == category_id)) is None
    ):
        raise InvalidSaleCampaignError(f"unknown category {category_id}")
    if product_id is None:
        return
    product_shop_id = session.scalar(select(Product.shop_id).where(Product.id == product_id))
    if product_shop_id is None:
        raise SaleCampaignProductNotFoundError(product_id)
    if owner_shop_id is not None and product_shop_id != owner_shop_id:
        raise SaleCampaignProductNotFoundError(product_id)


def _create_sale_campaign(
    session: Session,
    *,
    shop_id: int | None,
    category_id: int | None,
    product_id: int | None,
    name: Mapping[str, str] | None,
    discount_percent: Decimal,
    starts_at: datetime | None,
    ends_at: datetime | None,
    is_active: bool,
    actor: User | None,
) -> SaleCampaign:
    percent = _validate_discount_percent(discount_percent)
    window_start = _as_utc(starts_at)
    window_end = _as_utc(ends_at)
    _validate_window(window_start, window_end)
    # owner_shop_id keeps masters inside their own catalogue (admin creates carry no shop)
    _ensure_scope_exists(
        session,
        shop_id=shop_id,
        category_id=category_id,
        product_id=product_id,
        owner_shop_id=shop_id,
    )
    campaign = SaleCampaign(
        shop_id=shop_id,
        category_id=category_id,
        product_id=product_id,
        name=dict(name or {}),
        discount_percent=percent,
        starts_at=window_start,
        ends_at=window_end,
        is_active=is_active,
    )
    session.add(campaign)
    session.flush()
    if actor is not None:
        _record_sale_audit(session, actor, "sale_campaign.created", campaign)
    session.commit()
    session.refresh(campaign)
    return campaign


def _update_sale_campaign(
    session: Session,
    campaign: SaleCampaign,
    *,
    shop_id: int | None,
    category_id: int | None,
    name: Mapping[str, str] | None,
    discount_percent: Decimal | None,
    starts_at: datetime | None,
    ends_at: datetime | None,
    is_active: bool | None,
    clear_window: bool,
    actor: User | None,
) -> SaleCampaign:
    percent = (
        campaign.discount_percent
        if discount_percent is None
        else _validate_discount_percent(discount_percent)
    )
    new_shop_id = campaign.shop_id if shop_id is None else shop_id
    new_category_id = campaign.category_id if category_id is None else category_id
    if clear_window:
        window_start: datetime | None = None
        window_end: datetime | None = None
    else:
        window_start = campaign.starts_at if starts_at is None else _as_utc(starts_at)
        window_end = campaign.ends_at if ends_at is None else _as_utc(ends_at)
    _validate_window(window_start, window_end)
    _ensure_scope_exists(
        session,
        shop_id=new_shop_id,
        category_id=new_category_id,
        product_id=campaign.product_id,
        owner_shop_id=new_shop_id,
    )

    campaign.shop_id = new_shop_id
    campaign.category_id = new_category_id
    if name is not None:
        campaign.name = dict(name)
    campaign.discount_percent = percent
    campaign.starts_at = window_start
    campaign.ends_at = window_end
    if is_active is not None:
        campaign.is_active = is_active
    session.flush()
    if actor is not None:
        _record_sale_audit(session, actor, "sale_campaign.updated", campaign)
    session.commit()
    session.refresh(campaign)
    return campaign


def _record_sale_audit(session: Session, actor: User, action: str, campaign: SaleCampaign) -> None:
    session.add(
        AuditLog(
            actor_id=actor.id,
            action=action,
            target_type="sale_campaign",
            target_id=str(campaign.id),
            details={
                "shop_id": campaign.shop_id,
                "category_id": campaign.category_id,
                "product_id": campaign.product_id,
                "discount_percent": str(campaign.discount_percent),
                "is_active": campaign.is_active,
            },
        )
    )
    session.flush()
