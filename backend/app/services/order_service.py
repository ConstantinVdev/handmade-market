from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.order import (
    Order,
    OrderItem,
    OrderStatus,
    PaymentProvider,
    PlatformSettings,
    SubOrder,
    SubOrderStatus,
)
from app.models.product import Product, ProductVariant
from app.models.promotion import SaleCampaign
from app.models.shop import Shop
from app.models.user import User
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
from app.services import promotion_service, sale_service
from app.services.variant_service import sync_product_from_variants

MONEY_PLACES = Decimal("0.01")
PERCENT = Decimal("100")
ORDER_NUMBER_ATTEMPTS = 5


class OrderError(Exception):
    """Base class for checkout and order lifecycle domain errors."""


class EmptyCartError(OrderError):
    pass


class VariantUnavailableError(OrderError):
    pass


class InsufficientStockError(OrderError):
    pass


class SelfPurchaseForbiddenError(OrderError):
    pass


class IdempotencyConflictError(OrderError):
    pass


class OrderNotFoundError(OrderError):
    pass


class InvalidOrderTransitionError(OrderError):
    pass


@dataclass(frozen=True)
class _OrderLine:
    variant: ProductVariant
    product: Product
    quantity: int
    unit_price: Decimal
    line_total: Decimal


def get_effective_commission_rate(session: Session, shop: Shop | None = None) -> Decimal:
    """Prefer a shop-level override over the global PlatformSettings rate."""
    if shop is not None and shop.custom_commission_rate is not None:
        return _money(shop.custom_commission_rate)
    settings = session.get(PlatformSettings, 1)
    rate = (
        settings.default_commission_rate
        if settings is not None
        else get_settings().DEFAULT_COMMISSION_RATE
    )
    return _money(rate)


def create_checkout_order(
    session: Session,
    buyer: User,
    *,
    items: Sequence[CheckoutItemInput],
    shipping_address: ShippingAddressInput,
    payment_provider: PaymentProvider,
    idempotency_key: str,
    locale: str = "en",
    coupon_code: str | None = None,
    gift_card_code: str | None = None,
) -> Order:
    """Reserve stock, apply promotions and split one buyer payment into per-shop SubOrders; commits."""
    existing = _find_by_idempotency_key(session, idempotency_key)
    if existing is not None:
        return _ensure_replayable(existing, buyer)
    release_expired_reservations(session)

    demand = _merge_demands(items)
    variant_ids = sorted(demand)
    variants = _lock_variants(session, variant_ids)
    products = _load_products(session, [variant.product_id for variant in variants.values()])
    shops = _load_shops(session, [product.shop_id for product in products.values()])
    campaigns = sale_service.list_active_sale_campaigns(session)
    lines_by_shop = _collect_lines(buyer, variants, products, shops, demand, campaigns)
    applied = promotion_service.apply_promotions_on_checkout(
        session,
        shop_subtotals={
            shop_id: _money(sum(line.line_total for line in lines))
            for shop_id, lines in lines_by_shop.items()
        },
        coupon_code=coupon_code,
        gift_card_code=gift_card_code,
    )

    order = Order(
        order_number=_generate_order_number(session),
        buyer_id=buyer.id,
        status=OrderStatus.PENDING_PAYMENT.value,
        currency="EUR",
        total_amount=applied.final_total,
        coupon_code=applied.coupon_code,
        discount_amount=applied.discount_amount,
        gift_card_code=applied.gift_card_code,
        gift_card_amount=applied.gift_card_amount,
        locale=locale,
        shipping_address=shipping_address.model_dump(exclude_none=True),
        payment_provider=PaymentProvider(payment_provider).value,
        idempotency_key=idempotency_key,
        reserved_until=datetime.now(timezone.utc)
        + timedelta(minutes=get_settings().RESERVATION_TTL_MINUTES),
    )
    session.add(order)
    session.flush()
    _create_sub_orders(session, order, lines_by_shop, shops, applied.shop_discounts)

    for variant_id in variant_ids:
        variants[variant_id].stock -= demand[variant_id]
    for product_id in sorted({variants[variant_id].product_id for variant_id in variant_ids}):
        sync_product_from_variants(session, product_id)

    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        replay = _find_by_idempotency_key(session, idempotency_key)
        if replay is not None and replay.buyer_id == buyer.id:
            return replay
        raise IdempotencyConflictError(idempotency_key) from exc
    session.refresh(order)
    return order


def release_expired_reservations(session: Session, now: datetime | None = None) -> int:
    """Return reserved stock of unpaid orders whose hold has lapsed; commits."""
    moment = now or datetime.now(timezone.utc)
    expired_orders = list(
        session.scalars(
            select(Order)
            .where(
                Order.status == OrderStatus.PENDING_PAYMENT.value,
                Order.reserved_until.is_not(None),
                Order.reserved_until < moment,
            )
            .order_by(Order.id)
            .with_for_update()
        )
    )
    if not expired_orders:
        return 0
    for order in expired_orders:
        _release_order_reservation(session, order)
    session.commit()
    return len(expired_orders)


def mark_order_paid(
    session: Session, order_id: int, *, payment_session_id: str | None = None
) -> Order:
    """Move pending_payment -> paid; repeated calls for a paid order are no-ops."""
    order = session.get(Order, order_id)
    if order is None:
        raise OrderNotFoundError(order_id)
    if order.status == OrderStatus.PAID.value:
        if payment_session_id is not None and order.payment_session_id != payment_session_id:
            order.payment_session_id = payment_session_id
            session.commit()
            session.refresh(order)
        return order
    if order.status != OrderStatus.PENDING_PAYMENT.value:
        raise InvalidOrderTransitionError(f"{order.status} -> paid")

    order.status = OrderStatus.PAID.value
    order.paid_at = datetime.now(timezone.utc)
    order.reserved_until = None
    if payment_session_id is not None:
        order.payment_session_id = payment_session_id
    for sub_order in _load_sub_orders(session, order.id):
        sub_order.status = SubOrderStatus.PAID.value
    session.commit()
    session.refresh(order)
    return order


def list_buyer_orders(session: Session, buyer: User) -> list[Order]:
    return list(
        session.scalars(
            select(Order)
            .where(Order.buyer_id == buyer.id)
            .order_by(Order.created_at.desc(), Order.id.desc())
        )
    )


def get_buyer_order(session: Session, buyer: User, order_id: int) -> Order:
    order = session.scalar(select(Order).where(Order.id == order_id, Order.buyer_id == buyer.id))
    if order is None:
        raise OrderNotFoundError(order_id)
    return order



def _money(value: Decimal) -> Decimal:
    return Decimal(value).quantize(MONEY_PLACES, rounding=ROUND_HALF_UP)


def _find_by_idempotency_key(session: Session, idempotency_key: str) -> Order | None:
    return session.scalar(select(Order).where(Order.idempotency_key == idempotency_key))


def _ensure_replayable(order: Order, buyer: User) -> Order:
    if order.buyer_id != buyer.id:
        raise IdempotencyConflictError(order.idempotency_key)
    return order


def _merge_demands(items: Sequence[CheckoutItemInput]) -> dict[int, int]:
    demand: dict[int, int] = {}
    for item in items:
        demand[item.variant_id] = demand.get(item.variant_id, 0) + item.quantity
    if not demand:
        raise EmptyCartError()
    return demand


def _lock_variants(session: Session, variant_ids: Sequence[int]) -> dict[int, ProductVariant]:
    """Lock rows in ascending id order so parallel checkouts cannot deadlock."""
    if not variant_ids:
        return {}
    variants = session.scalars(
        select(ProductVariant)
        .where(ProductVariant.id.in_(variant_ids))
        .order_by(ProductVariant.id)
        .with_for_update()
    ).all()
    return {variant.id: variant for variant in variants}


def _load_products(session: Session, product_ids: Sequence[int]) -> dict[int, Product]:
    if not product_ids:
        return {}
    products = session.scalars(select(Product).where(Product.id.in_(product_ids))).all()
    return {product.id: product for product in products}


def _load_shops(session: Session, shop_ids: Sequence[int]) -> dict[int, Shop]:
    if not shop_ids:
        return {}
    shops = session.scalars(select(Shop).where(Shop.id.in_(shop_ids))).all()
    return {shop.id: shop for shop in shops}


def _collect_lines(
    buyer: User,
    variants: dict[int, ProductVariant],
    products: dict[int, Product],
    shops: dict[int, Shop],
    demand: dict[int, int],
    campaigns: Sequence[SaleCampaign] = (),
) -> dict[int, list[_OrderLine]]:
    lines_by_shop: dict[int, list[_OrderLine]] = {}
    for variant_id in sorted(demand):
        variant = variants.get(variant_id)
        if variant is None:
            raise VariantUnavailableError(variant_id)
        product = products.get(variant.product_id)
        if product is None or not product.is_published:
            raise VariantUnavailableError(variant_id)
        shop = shops.get(product.shop_id)
        if shop is None:
            raise VariantUnavailableError(variant_id)
        if shop.user_id == buyer.id:
            raise SelfPurchaseForbiddenError(variant_id)
        quantity = demand[variant_id]
        if variant.stock < quantity:
            raise InsufficientStockError(variant_id)
        # Active sale campaigns and compare_at_price resolve through one shared pricing helper
        unit_price = sale_service.resolve_variant_pricing(
            variant,
            shop_id=product.shop_id,
            category_id=product.category_id,
            campaigns=campaigns,
        ).effective_price
        line = _OrderLine(
            variant=variant,
            product=product,
            quantity=quantity,
            unit_price=unit_price,
            line_total=_money(unit_price * quantity),
        )
        lines_by_shop.setdefault(shop.id, []).append(line)
    return lines_by_shop


def _create_sub_orders(
    session: Session,
    order: Order,
    lines_by_shop: dict[int, list[_OrderLine]],
    shops: dict[int, Shop],
    shop_discounts: dict[int, Decimal] | None = None,
) -> list[SubOrder]:
    sub_orders: list[SubOrder] = []
    discounts = shop_discounts or {}
    for shop_id in sorted(lines_by_shop):
        lines = lines_by_shop[shop_id]
        rate = get_effective_commission_rate(session, shops.get(shop_id))
        # Coupon share reduces the shop subtotal before commission and master payout
        subtotal = _money(
            sum(line.line_total for line in lines) - discounts.get(shop_id, Decimal("0.00"))
        )
        commission = _money(subtotal * rate / PERCENT)
        sub_order = SubOrder(
            order_id=order.id,
            shop_id=shop_id,
            status=SubOrderStatus.PENDING_PAYMENT.value,
            subtotal_amount=subtotal,
            commission_rate=rate,
            commission_amount=commission,
            master_payout_amount=_money(subtotal - commission),
        )
        session.add(sub_order)
        session.flush()
        for line in lines:
            session.add(
                OrderItem(
                    sub_order_id=sub_order.id,
                    product_id=line.product.id,
                    variant_id=line.variant.id,
                    title_snapshot=dict(line.product.title),
                    variant_snapshot={
                        "title": dict(line.variant.title),
                        "attributes": dict(line.variant.attributes),
                    },
                    sku_snapshot=line.variant.sku,
                    unit_price=line.unit_price,
                    vat_rate=_money(line.product.vat_rate),
                    quantity=line.quantity,
                    line_total=line.line_total,
                )
            )
        session.flush()
        sub_orders.append(sub_order)
    return sub_orders


def _release_order_reservation(session: Session, order: Order) -> None:
    sub_orders = _load_sub_orders(session, order.id)
    demand: dict[int, int] = {}
    for item in _load_items(session, [sub_order.id for sub_order in sub_orders]):
        if item.variant_id is not None:
            demand[item.variant_id] = demand.get(item.variant_id, 0) + item.quantity

    variants = _lock_variants(session, sorted(demand))
    touched_products: set[int] = set()
    for variant_id, quantity in demand.items():
        variant = variants.get(variant_id)
        if variant is None:
            continue
        variant.stock += quantity
        touched_products.add(variant.product_id)
    for product_id in sorted(touched_products):
        sync_product_from_variants(session, product_id)

    # SubOrderStatus has no "expired": a lapsed hold cancels the sub-order
    for sub_order in sub_orders:
        sub_order.status = SubOrderStatus.CANCELLED.value
    order.status = OrderStatus.EXPIRED.value
    order.reserved_until = None


def _load_sub_orders(session: Session, order_id: int) -> list[SubOrder]:
    return list(
        session.scalars(
            select(SubOrder).where(SubOrder.order_id == order_id).order_by(SubOrder.id)
        )
    )


def _load_items(session: Session, sub_order_ids: Sequence[int]) -> list[OrderItem]:
    if not sub_order_ids:
        return []
    return list(
        session.scalars(
            select(OrderItem)
            .where(OrderItem.sub_order_id.in_(sub_order_ids))
            .order_by(OrderItem.id)
        )
    )


def _generate_order_number(session: Session) -> str:
    day = datetime.now(timezone.utc).strftime("%Y%m%d")
    for _ in range(ORDER_NUMBER_ATTEMPTS):
        candidate = f"HM-{day}-{uuid4().hex[:6].upper()}"
        if session.scalar(select(Order.id).where(Order.order_number == candidate)) is None:
            return candidate
    raise OrderError("could not allocate a unique order number")
