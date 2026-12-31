from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.operations import Payout, PayoutStatus
from app.models.order import Order, OrderItem, SubOrder, SubOrderStatus
from app.models.product import Product, ProductVariant
from app.models.shop import Shop
from app.models.user import User
from app.models.wishlist import AnalyticsEvent, AnalyticsEventType
from app.services import shop_service
from app.services.variant_service import sync_product_from_variants

MONEY_PLACES = Decimal("0.01")
PERCENT = Decimal("100")

# Strict SubOrder state machine: a master only moves forward or cancels a fresh order
TRANSITIONS: dict[SubOrderStatus, frozenset[SubOrderStatus]] = {
    SubOrderStatus.PAID: frozenset({SubOrderStatus.PACKED, SubOrderStatus.CANCELLED}),
    SubOrderStatus.PACKED: frozenset({SubOrderStatus.SHIPPED}),
    SubOrderStatus.SHIPPED: frozenset({SubOrderStatus.DELIVERED}),
    SubOrderStatus.DELIVERED: frozenset({SubOrderStatus.COMPLETED}),
}
# Sub-orders whose master payout belongs to the earned balance
REVENUE_STATUSES: tuple[str, ...] = (
    SubOrderStatus.PAID.value,
    SubOrderStatus.PACKED.value,
    SubOrderStatus.SHIPPED.value,
    SubOrderStatus.DELIVERED.value,
    SubOrderStatus.COMPLETED.value,
)


class MasterOpsError(Exception):
    """Base class for master cabinet domain errors."""


class SubOrderNotFoundError(MasterOpsError):
    pass


class InvalidSubOrderTransitionError(MasterOpsError):
    pass


class TrackingRequiredError(MasterOpsError):
    pass


class InsufficientBalanceError(MasterOpsError):
    pass


@dataclass(frozen=True)
class MasterSubOrderView:
    """SubOrder enriched with parent order data the master cabinet renders."""

    sub_order: SubOrder
    order_number: str
    shipping_address: dict[str, str]
    items: tuple[OrderItem, ...]


@dataclass(frozen=True)
class MasterFinanceSummary:
    total_earned: Decimal
    total_paid_out: Decimal
    pending_payouts: Decimal
    available_balance: Decimal
    payouts: tuple[Payout, ...]


@dataclass(frozen=True)
class ProductAnalytics:
    product_id: int
    slug: str
    title: dict[str, str]
    views_count: int
    likes_count: int
    cart_adds_count: int
    units_sold: int
    revenue: Decimal


@dataclass(frozen=True)
class MasterAnalytics:
    total_views: int
    total_likes: int
    total_cart_adds: int
    total_orders: int
    total_revenue: Decimal
    conversion_rate: Decimal
    products: tuple[ProductAnalytics, ...]


def list_master_sub_orders(session: Session, user: User) -> list[MasterSubOrderView]:
    shop = _get_owned_shop(session, user)
    sub_orders = list(
        session.scalars(
            select(SubOrder)
            .where(SubOrder.shop_id == shop.id)
            .order_by(SubOrder.created_at.desc(), SubOrder.id.desc())
        )
    )
    return _build_views(session, sub_orders)


def transition_sub_order_status(
    session: Session,
    user: User,
    sub_order_id: int,
    *,
    new_status: SubOrderStatus,
    tracking_carrier: str | None = None,
    tracking_number: str | None = None,
) -> MasterSubOrderView:
    shop = _get_owned_shop(session, user)
    sub_order = session.scalar(
        select(SubOrder)
        .where(SubOrder.id == sub_order_id, SubOrder.shop_id == shop.id)
        .with_for_update()
    )
    if sub_order is None:
        raise SubOrderNotFoundError(sub_order_id)

    current = SubOrderStatus(sub_order.status)
    if new_status not in TRANSITIONS.get(current, frozenset()):
        raise InvalidSubOrderTransitionError(f"{current.value} -> {new_status.value}")

    if new_status is SubOrderStatus.SHIPPED:
        carrier = _clean(tracking_carrier)
        number = _clean(tracking_number)
        if carrier is None or number is None:
            raise TrackingRequiredError()
        sub_order.tracking_carrier = carrier
        sub_order.tracking_number = number
        sub_order.shipped_at = datetime.now(timezone.utc)
    elif new_status is SubOrderStatus.DELIVERED:
        sub_order.delivered_at = datetime.now(timezone.utc)

    sub_order.status = new_status.value
    if new_status is SubOrderStatus.CANCELLED:
        _restock_sub_order(session, sub_order)
    session.commit()
    session.refresh(sub_order)
    return _build_views(session, [sub_order])[0]


def get_master_finance_summary(session: Session, user: User) -> MasterFinanceSummary:
    shop = _get_owned_shop(session, user)
    return _finance_summary(session, shop)


def request_master_payout(
    session: Session,
    user: User,
    *,
    amount: Decimal,
    payout_method: str = "paypal",
    note: str | None = None,
) -> Payout:
    shop = _get_owned_shop(session, user)
    # Row lock serialises concurrent balance checks of the same shop
    session.scalar(select(Shop.id).where(Shop.id == shop.id).with_for_update())
    summary = _finance_summary(session, shop)
    requested = _money(amount)
    if requested <= 0 or requested > summary.available_balance:
        raise InsufficientBalanceError(str(summary.available_balance))
    payout = Payout(
        shop_id=shop.id,
        amount=requested,
        status=PayoutStatus.REQUESTED.value,
        payout_method=payout_method,
        note=note,
    )
    session.add(payout)
    session.commit()
    session.refresh(payout)
    return payout


def get_master_analytics(session: Session, user: User) -> MasterAnalytics:
    shop = _get_owned_shop(session, user)
    products = list(
        session.scalars(select(Product).where(Product.shop_id == shop.id).order_by(Product.id))
    )
    product_ids = [product.id for product in products]

    cart_adds: dict[int, int] = {}
    units_sold: dict[int, int] = {}
    product_revenue: dict[int, Decimal] = {}
    if product_ids:
        cart_adds = _cart_adds_by_product(session, product_ids)
        units_sold, product_revenue = _sales_by_product(session, shop.id, product_ids)

    total_orders = int(
        session.scalar(
            select(func.count(SubOrder.id)).where(
                SubOrder.shop_id == shop.id, SubOrder.status.in_(REVENUE_STATUSES)
            )
        )
        or 0
    )
    rows = tuple(
        ProductAnalytics(
            product_id=product.id,
            slug=product.slug,
            title=dict(product.title),
            views_count=product.views_count,
            likes_count=product.likes_count,
            cart_adds_count=cart_adds.get(product.id, 0),
            units_sold=units_sold.get(product.id, 0),
            revenue=_money(product_revenue.get(product.id, Decimal("0"))),
        )
        for product in products
    )
    total_views = sum(row.views_count for row in rows)
    total_likes = sum(row.likes_count for row in rows)
    total_cart_adds = sum(row.cart_adds_count for row in rows)
    # Gross merchandise value of revenue sub-orders; net payout lives in finance summary
    total_revenue = _money(sum((row.revenue for row in rows), Decimal("0")))
    conversion_rate = (
        _money(Decimal(total_orders) * PERCENT / Decimal(total_views)) if total_views else _money(0)
    )
    return MasterAnalytics(
        total_views=total_views,
        total_likes=total_likes,
        total_cart_adds=total_cart_adds,
        total_orders=total_orders,
        total_revenue=total_revenue,
        conversion_rate=conversion_rate,
        products=rows,
    )


def _get_owned_shop(session: Session, user: User) -> Shop:
    """Reuses shop gates: a non-owner role becomes 403, a missing shop becomes 404."""
    return shop_service.get_my_shop(session, user)


def _finance_summary(session: Session, shop: Shop) -> MasterFinanceSummary:
    earned = session.scalar(
        select(func.coalesce(func.sum(SubOrder.master_payout_amount), 0)).where(
            SubOrder.shop_id == shop.id, SubOrder.status.in_(REVENUE_STATUSES)
        )
    )
    payouts = list(
        session.scalars(
            select(Payout)
            .where(Payout.shop_id == shop.id)
            .order_by(Payout.created_at.desc(), Payout.id.desc())
        )
    )
    total_earned = _money(earned or 0)
    total_paid_out = _money(
        sum(
            (p.amount for p in payouts if p.status == PayoutStatus.PAID.value), Decimal("0")
        )
    )
    pending = _money(
        sum(
            (p.amount for p in payouts if p.status == PayoutStatus.REQUESTED.value), Decimal("0")
        )
    )
    available = max(total_earned - total_paid_out - pending, Decimal("0"))
    return MasterFinanceSummary(
        total_earned=total_earned,
        total_paid_out=total_paid_out,
        pending_payouts=pending,
        available_balance=_money(available),
        payouts=tuple(payouts),
    )


def _build_views(session: Session, sub_orders: Sequence[SubOrder]) -> list[MasterSubOrderView]:
    if not sub_orders:
        return []
    order_ids = {sub_order.order_id for sub_order in sub_orders}
    orders = {order.id: order for order in session.scalars(select(Order).where(Order.id.in_(order_ids)))}
    items_by_sub_order: dict[int, list[OrderItem]] = {}
    for item in session.scalars(
        select(OrderItem)
        .where(OrderItem.sub_order_id.in_([sub.id for sub in sub_orders]))
        .order_by(OrderItem.id)
    ):
        items_by_sub_order.setdefault(item.sub_order_id, []).append(item)

    views: list[MasterSubOrderView] = []
    for sub_order in sub_orders:
        order = orders.get(sub_order.order_id)
        views.append(
            MasterSubOrderView(
                sub_order=sub_order,
                order_number=order.order_number if order is not None else "",
                shipping_address=dict(order.shipping_address) if order is not None else {},
                items=tuple(items_by_sub_order.get(sub_order.id, [])),
            )
        )
    return views


def _restock_sub_order(session: Session, sub_order: SubOrder) -> None:
    demand: dict[int, int] = {}
    for item in session.scalars(select(OrderItem).where(OrderItem.sub_order_id == sub_order.id)):
        if item.variant_id is not None:
            demand[item.variant_id] = demand.get(item.variant_id, 0) + item.quantity
    if not demand:
        return
    variants = session.scalars(
        select(ProductVariant)
        .where(ProductVariant.id.in_(sorted(demand)))
        .order_by(ProductVariant.id)
        .with_for_update()
    )
    touched: set[int] = set()
    for variant in variants:
        variant.stock += demand.get(variant.id, 0)
        touched.add(variant.product_id)
    for product_id in sorted(touched):
        sync_product_from_variants(session, product_id)


def _cart_adds_by_product(session: Session, product_ids: Sequence[int]) -> dict[int, int]:
    rows = session.execute(
        select(AnalyticsEvent.product_id, func.count(AnalyticsEvent.id))
        .where(
            AnalyticsEvent.product_id.in_(product_ids),
            AnalyticsEvent.event_type == AnalyticsEventType.ADD_TO_CART.value,
        )
        .group_by(AnalyticsEvent.product_id)
    )
    return {product_id: int(count) for product_id, count in rows}


def _sales_by_product(
    session: Session, shop_id: int, product_ids: Sequence[int]
) -> tuple[dict[int, int], dict[int, Decimal]]:
    rows = session.execute(
        select(
            OrderItem.product_id,
            func.coalesce(func.sum(OrderItem.quantity), 0),
            func.coalesce(func.sum(OrderItem.line_total), 0),
        )
        .join(SubOrder, SubOrder.id == OrderItem.sub_order_id)
        .where(
            SubOrder.shop_id == shop_id,
            SubOrder.status.in_(REVENUE_STATUSES),
            OrderItem.product_id.in_(product_ids),
        )
        .group_by(OrderItem.product_id)
    )
    units: dict[int, int] = {}
    revenue: dict[int, Decimal] = {}
    for product_id, quantity, amount in rows:
        if product_id is None:
            continue
        units[product_id] = int(quantity)
        revenue[product_id] = Decimal(amount)
    return units, revenue


def _clean(value: str | None) -> str | None:
    if value is None:
        return None
    text = value.strip()
    return text or None


def _money(value: Decimal | int) -> Decimal:
    return Decimal(value).quantize(MONEY_PLACES, rounding=ROUND_HALF_UP)
