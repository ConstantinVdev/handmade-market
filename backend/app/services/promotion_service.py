from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.operations import AuditLog
from app.models.product import Product, ProductVariant
from app.models.promotion import Coupon, DiscountType, GiftCard
from app.models.user import User
from app.schemas.order import CheckoutItemInput
from app.services import sale_service, shop_service

MONEY_PLACES = Decimal("0.01")
PERCENT = Decimal("100")
ZERO = Decimal("0.00")


class PromotionError(Exception):
    """Base class for coupon and gift card domain errors."""


class InvalidCouponError(PromotionError):
    pass


class InvalidGiftCardError(PromotionError):
    pass


class PromotionCodeAlreadyExistsError(PromotionError):
    pass


@dataclass(frozen=True)
class PromotionPreview:
    raw_total: Decimal
    discount_amount: Decimal
    gift_card_amount: Decimal
    final_total: Decimal
    coupon_code: str | None
    gift_card_code: str | None


@dataclass(frozen=True)
class AppliedPromotions(PromotionPreview):
    shop_discounts: dict[int, Decimal]


def preview_promotions(
    session: Session,
    *,
    items: Sequence[CheckoutItemInput],
    coupon_code: str | None = None,
    gift_card_code: str | None = None,
) -> PromotionPreview:
    """Cart preview without locks: unavailable lines are skipped, nothing is consumed."""
    shop_subtotals = _cart_subtotals(session, items)
    raw_total = _money(sum(shop_subtotals.values(), ZERO))

    coupon = _find_coupon(session, coupon_code)
    discount = _coupon_discount(coupon, shop_subtotals, raw_total) if coupon is not None else ZERO

    card = _find_gift_card(session, gift_card_code)
    gift_amount = _gift_card_amount(card, raw_total - discount) if card is not None else ZERO

    return PromotionPreview(
        raw_total=raw_total,
        discount_amount=discount,
        gift_card_amount=gift_amount,
        final_total=_money(raw_total - discount - gift_amount),
        coupon_code=coupon.code if coupon is not None else None,
        gift_card_code=card.code if card is not None else None,
    )


def apply_promotions_on_checkout(
    session: Session,
    *,
    shop_subtotals: Mapping[int, Decimal],
    coupon_code: str | None = None,
    gift_card_code: str | None = None,
) -> AppliedPromotions:
    """Consume coupon uses and gift card balance inside the caller's checkout transaction.

    Rows are locked with SELECT ... FOR UPDATE and nothing is committed here, so a failing
    checkout (stock or payment provider) leaves coupon limits and card balances untouched.
    """
    subtotals = {shop_id: _money(amount) for shop_id, amount in shop_subtotals.items()}
    raw_total = _money(sum(subtotals.values(), ZERO))

    # Both promotions are validated before any counter or balance changes
    coupon = _find_coupon(session, coupon_code, lock=True)
    card = _find_gift_card(session, gift_card_code, lock=True)
    discount = ZERO
    shop_discounts: dict[int, Decimal] = {}
    if coupon is not None:
        discount = _coupon_discount(coupon, subtotals, raw_total)
        shop_discounts = _allocate_discount(coupon, discount, subtotals, raw_total)
    gift_amount = _gift_card_amount(card, raw_total - discount) if card is not None else ZERO

    if coupon is not None:
        coupon.used_count += 1
    if card is not None and gift_amount > ZERO:
        card.current_balance = _money(card.current_balance) - gift_amount
    session.flush()

    return AppliedPromotions(
        raw_total=raw_total,
        discount_amount=discount,
        gift_card_amount=gift_amount,
        final_total=_money(raw_total - discount - gift_amount),
        coupon_code=coupon.code if coupon is not None else None,
        gift_card_code=card.code if card is not None else None,
        shop_discounts=shop_discounts,
    )


def create_platform_coupon(
    session: Session,
    admin: User,
    *,
    code: str,
    discount_type: DiscountType,
    discount_value: Decimal,
    min_order_amount: Decimal = ZERO,
    max_uses: int | None = None,
    expires_at: datetime | None = None,
) -> Coupon:
    coupon = _create_coupon(
        session, shop_id=None, code=code, discount_type=discount_type,
        discount_value=discount_value, min_order_amount=min_order_amount,
        max_uses=max_uses, expires_at=expires_at,
    )
    _record_audit(
        session,
        admin,
        "coupon.created",
        "coupon",
        str(coupon.id),
        {
            "code": coupon.code,
            "shop_id": None,
            "discount_type": coupon.discount_type,
            "discount_value": str(coupon.discount_value),
        },
    )
    _commit_unique(session, coupon)
    session.refresh(coupon)
    return coupon


def list_platform_coupons(session: Session) -> list[Coupon]:
    query = select(Coupon).where(Coupon.shop_id.is_(None))
    return list(session.scalars(query.order_by(Coupon.created_at.desc(), Coupon.id.desc())))


def create_master_coupon(
    session: Session,
    user: User,
    *,
    code: str,
    discount_type: DiscountType,
    discount_value: Decimal,
    min_order_amount: Decimal = ZERO,
    max_uses: int | None = None,
    expires_at: datetime | None = None,
) -> Coupon:
    shop = shop_service.get_my_shop(session, user)
    coupon = _create_coupon(
        session, shop_id=shop.id, code=code, discount_type=discount_type,
        discount_value=discount_value, min_order_amount=min_order_amount,
        max_uses=max_uses, expires_at=expires_at,
    )
    _commit_unique(session, coupon)
    session.refresh(coupon)
    return coupon


def list_master_coupons(session: Session, user: User) -> list[Coupon]:
    shop = shop_service.get_my_shop(session, user)
    query = select(Coupon).where(Coupon.shop_id == shop.id)
    return list(session.scalars(query.order_by(Coupon.created_at.desc(), Coupon.id.desc())))


def create_gift_card(
    session: Session,
    admin: User,
    *,
    code: str,
    initial_balance: Decimal,
    recipient_email: str | None = None,
    expires_at: datetime | None = None,
) -> GiftCard:
    normalized = _require_code(code, InvalidGiftCardError)
    balance = _money(initial_balance)
    if balance <= ZERO:
        raise InvalidGiftCardError("initial balance must be positive")
    if session.scalar(select(GiftCard.id).where(GiftCard.code == normalized)) is not None:
        raise PromotionCodeAlreadyExistsError(normalized)
    card = GiftCard(
        code=normalized,
        initial_balance=balance,
        current_balance=balance,
        recipient_email=recipient_email,
        expires_at=expires_at,
    )
    session.add(card)
    session.flush()
    _record_audit(
        session,
        admin,
        "gift_card.created",
        "gift_card",
        str(card.id),
        {"code": card.code, "initial_balance": str(card.initial_balance)},
    )
    _commit_unique(session, card)
    session.refresh(card)
    return card


def list_gift_cards(session: Session) -> list[GiftCard]:
    query = select(GiftCard)
    return list(session.scalars(query.order_by(GiftCard.created_at.desc(), GiftCard.id.desc())))


def list_master_sale_campaigns(session: Session, user: User) -> list[SaleCampaign]:
    shop = shop_service.get_my_shop(session, user)
    return list(
        session.scalars(
            select(SaleCampaign)
            .where(SaleCampaign.shop_id == shop.id)
            .order_by(SaleCampaign.created_at.desc(), SaleCampaign.id.desc())
        )
    )


def _money(value: Decimal) -> Decimal:
    return Decimal(value).quantize(MONEY_PLACES, rounding=ROUND_HALF_UP)


def _require_code(value: str, error_type: type[PromotionError]) -> str:
    code = (value or "").strip().upper()
    if not code:
        raise error_type("promotion code must not be empty")
    return code


def _normalize_code(value: str | None) -> str | None:
    if value is None:
        return None
    code = value.strip().upper()
    return code or None


def _cart_subtotals(session: Session, items: Sequence[CheckoutItemInput]) -> dict[int, Decimal]:
    demand: dict[int, int] = {}
    for item in items:
        demand[item.variant_id] = demand.get(item.variant_id, 0) + item.quantity
    if not demand:
        return {}
    rows = session.execute(
        select(ProductVariant, Product.shop_id, Product.category_id)
        .join(Product, Product.id == ProductVariant.product_id)
        .where(ProductVariant.id.in_(sorted(demand)), Product.is_published.is_(True))
    ).all()
    campaigns = sale_service.list_active_sale_campaigns(session)
    subtotals: dict[int, Decimal] = {}
    for variant, shop_id, category_id in rows:
        pricing = sale_service.resolve_variant_pricing(
            variant, shop_id=shop_id, category_id=category_id, campaigns=campaigns
        )
        line_total = _money(pricing.effective_price * demand[variant.id])
        subtotals[shop_id] = _money(subtotals.get(shop_id, ZERO) + line_total)
    return subtotals


def _find_coupon(
    session: Session, coupon_code: str | None, *, lock: bool = False
) -> Coupon | None:
    code = _normalize_code(coupon_code)
    if code is None:
        return None
    query = select(Coupon).where(Coupon.code == code)
    coupon = session.scalar(query.with_for_update() if lock else query)
    if coupon is None:
        raise InvalidCouponError(f"unknown coupon code {code}")
    return coupon


def _find_gift_card(
    session: Session, gift_card_code: str | None, *, lock: bool = False
) -> GiftCard | None:
    code = _normalize_code(gift_card_code)
    if code is None:
        return None
    query = select(GiftCard).where(GiftCard.code == code)
    card = session.scalar(query.with_for_update() if lock else query)
    if card is None:
        raise InvalidGiftCardError(f"unknown gift card code {code}")
    return card


def _coupon_discount(
    coupon: Coupon, shop_subtotals: Mapping[int, Decimal], raw_total: Decimal
) -> Decimal:
    now = datetime.now(timezone.utc)
    if not coupon.is_active:
        raise InvalidCouponError(f"coupon {coupon.code} is inactive")
    if coupon.expires_at is not None and coupon.expires_at <= now:
        raise InvalidCouponError(f"coupon {coupon.code} has expired")
    if coupon.max_uses is not None and coupon.used_count >= coupon.max_uses:
        raise InvalidCouponError(f"coupon {coupon.code} has no uses left")

    if coupon.shop_id is not None:
        eligible = shop_subtotals.get(coupon.shop_id, ZERO)
        if eligible <= ZERO:
            raise InvalidCouponError(f"coupon {coupon.code} does not apply to this cart")
    else:
        eligible = raw_total
    if eligible < _money(coupon.min_order_amount):
        raise InvalidCouponError(f"coupon {coupon.code} requires a higher order amount")

    if coupon.discount_type == DiscountType.PERCENT.value:
        discount = _money(eligible * Decimal(coupon.discount_value) / PERCENT)
    else:
        discount = _money(coupon.discount_value)
    return min(discount, eligible)


def _gift_card_amount(card: GiftCard, payable: Decimal) -> Decimal:
    now = datetime.now(timezone.utc)
    if not card.is_active:
        raise InvalidGiftCardError(f"gift card {card.code} is inactive")
    if card.expires_at is not None and card.expires_at <= now:
        raise InvalidGiftCardError(f"gift card {card.code} has expired")
    balance = _money(card.current_balance)
    if balance <= ZERO:
        raise InvalidGiftCardError(f"gift card {card.code} has no remaining balance")
    return _money(min(balance, max(payable, ZERO)))


def _allocate_discount(
    coupon: Coupon, discount: Decimal, shop_subtotals: Mapping[int, Decimal], raw_total: Decimal
) -> dict[int, Decimal]:
    """Shop coupons hit one shop; platform coupons split proportionally, last shop takes the remainder."""
    if discount <= ZERO:
        return {}
    if coupon.shop_id is not None:
        return {coupon.shop_id: discount}
    allocation: dict[int, Decimal] = {}
    remaining = discount
    shop_ids = sorted(shop_subtotals)
    for index, shop_id in enumerate(shop_ids):
        subtotal = shop_subtotals[shop_id]
        if index == len(shop_ids) - 1:
            share = min(remaining, subtotal)
        else:
            share = min(_money(discount * subtotal / raw_total), subtotal, remaining)
        remaining -= share
        if share > ZERO:
            allocation[shop_id] = share
    return allocation


def _create_coupon(
    session: Session,
    *,
    shop_id: int | None,
    code: str,
    discount_type: DiscountType,
    discount_value: Decimal,
    min_order_amount: Decimal,
    max_uses: int | None,
    expires_at: datetime | None,
) -> Coupon:
    normalized = _require_code(code, InvalidCouponError)
    kind = DiscountType(discount_type)
    value = _money(discount_value)
    if value <= ZERO:
        raise InvalidCouponError("discount value must be positive")
    if kind is DiscountType.PERCENT and value > PERCENT:
        raise InvalidCouponError("percent discount value cannot exceed 100")
    if session.scalar(select(Coupon.id).where(Coupon.code == normalized)) is not None:
        raise PromotionCodeAlreadyExistsError(normalized)
    coupon = Coupon(
        code=normalized,
        shop_id=shop_id,
        discount_type=kind.value,
        discount_value=value,
        min_order_amount=_money(min_order_amount),
        max_uses=max_uses,
        expires_at=expires_at,
    )
    session.add(coupon)
    session.flush()
    return coupon


def _commit_unique(session: Session, promotion: Coupon | GiftCard) -> None:
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise PromotionCodeAlreadyExistsError(promotion.code) from exc


def _record_audit(
    session: Session,
    actor: User | None,
    action: str,
    target_type: str,
    target_id: str,
    details: dict[str, object],
) -> None:
    session.add(
        AuditLog(
            actor_id=actor.id if actor is not None else None,
            action=action,
            target_type=target_type,
            target_id=target_id,
            details=details,
        )
    )
    session.flush()

