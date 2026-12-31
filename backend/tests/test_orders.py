from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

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
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
from app.services.order_service import (
    EmptyCartError,
    IdempotencyConflictError,
    InsufficientStockError,
    InvalidOrderTransitionError,
    OrderNotFoundError,
    SelfPurchaseForbiddenError,
    VariantUnavailableError,
    create_checkout_order,
    get_buyer_order,
    list_buyer_orders,
    mark_order_paid,
    release_expired_reservations,
)
from app.services.variant_service import sync_product_from_variants


def make_user(session: Session, *, role: UserRole = UserRole.BUYER) -> User:
    user = User(email=f"order-{uuid4().hex}@example.com", role=role)
    session.add(user)
    session.flush()
    return user


def make_offer(
    session: Session, *, price: str = "49.90", stock: int = 1, master: User | None = None
) -> tuple[Product, ProductVariant]:
    owner = master or make_user(session, role=UserRole.MASTER)
    shop = Shop(user_id=owner.id, slug=f"shop-{uuid4().hex[:12]}", name="Keramikwerkstatt")
    session.add(shop)
    session.flush()
    product = Product(
        shop_id=shop.id,
        slug=f"mug-{uuid4().hex[:12]}",
        title={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal(price),
        stock=stock,
        is_unique=stock <= 1,
        is_published=True,
    )
    session.add(product)
    session.flush()
    variant = ProductVariant(
        product_id=product.id,
        sku=f"SKU-{uuid4().hex[:10].upper()}",
        title={"en": "Standard", "de": "Standard"},
        attributes={"size": "350 ml"},
        price=Decimal(price),
        stock=stock,
        is_default=True,
    )
    session.add(variant)
    session.flush()
    return product, variant


def shipping_address() -> ShippingAddressInput:
    return ShippingAddressInput(
        full_name="Anna Beispiel",
        street="Hauptstrasse 1",
        city="Berlin",
        postal_code="10115",
        country_code="de",
        phone="+4915112345678",
    )


def checkout(
    session: Session,
    buyer: User,
    items: list[CheckoutItemInput],
    *,
    key: str | None = None,
    provider: PaymentProvider = PaymentProvider.STRIPE,
) -> Order:
    return create_checkout_order(
        session,
        buyer,
        items=items,
        shipping_address=shipping_address(),
        payment_provider=provider,
        idempotency_key=key or uuid4().hex,
        locale="de",
    )


def sub_orders_of(session: Session, order_id: int) -> list[SubOrder]:
    return list(
        session.scalars(
            select(SubOrder).where(SubOrder.order_id == order_id).order_by(SubOrder.shop_id)
        )
    )


def items_of(session: Session, order_id: int) -> list[OrderItem]:
    return list(
        session.scalars(
            select(OrderItem)
            .join(SubOrder, OrderItem.sub_order_id == SubOrder.id)
            .where(SubOrder.order_id == order_id)
            .order_by(OrderItem.id)
        )
    )


def test_order_checkout_splits_multivendor_cart_into_sub_orders(db_session: Session) -> None:
    buyer = make_user(db_session)
    product_a, variant_a = make_offer(db_session, price="49.90", stock=1)
    product_b, variant_b = make_offer(db_session, price="20.10", stock=3)

    order = checkout(
        db_session,
        buyer,
        [
            CheckoutItemInput(variant_id=variant_a.id, quantity=1),
            CheckoutItemInput(variant_id=variant_b.id, quantity=2),
        ],
    )

    assert order.status == OrderStatus.PENDING_PAYMENT.value
    assert order.currency == "EUR"
    assert order.payment_provider == PaymentProvider.STRIPE.value
    assert order.total_amount == Decimal("90.10")
    assert order.locale == "de"
    assert order.shipping_address["country_code"] == "DE"
    assert order.order_number.startswith("HM-")
    assert order.reserved_until is not None
    assert timedelta(minutes=14) < order.reserved_until - datetime.now(timezone.utc) <= timedelta(
        minutes=15
    )

    sub_orders = sub_orders_of(db_session, order.id)
    assert len(sub_orders) == 2
    by_shop = {sub_order.shop_id: sub_order for sub_order in sub_orders}
    assert set(by_shop) == {product_a.shop_id, product_b.shop_id}
    assert all(sub.status == SubOrderStatus.PENDING_PAYMENT.value for sub in sub_orders)

    single = by_shop[product_a.shop_id]
    assert single.subtotal_amount == Decimal("49.90")
    assert single.commission_rate == Decimal("10.00")
    assert single.commission_amount == Decimal("4.99")
    assert single.master_payout_amount == Decimal("44.91")

    double = by_shop[product_b.shop_id]
    assert double.subtotal_amount == Decimal("40.20")
    assert double.commission_amount == Decimal("4.02")
    assert double.master_payout_amount == Decimal("36.18")

    items = items_of(db_session, order.id)
    assert len(items) == 2
    assert {item.variant_id for item in items} == {variant_a.id, variant_b.id}
    assert sum(item.line_total for item in items) == order.total_amount
    for item in items:
        assert item.title_snapshot["de"] == "Blaue Keramiktasse"
        assert item.variant_snapshot["attributes"] == {"size": "350 ml"}
        assert item.sku_snapshot is not None
        assert item.vat_rate == Decimal("19.00")

    db_session.refresh(variant_a)
    db_session.refresh(variant_b)
    assert variant_a.stock == 0
    assert variant_b.stock == 1
    db_session.refresh(product_a)
    db_session.refresh(product_b)
    assert product_a.stock == 0
    assert product_b.stock == 1


def test_order_checkout_reserves_unique_item_for_first_buyer(db_session: Session) -> None:
    first_buyer = make_user(db_session)
    second_buyer = make_user(db_session)
    _, variant = make_offer(db_session, stock=1)

    checkout(db_session, first_buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])
    db_session.refresh(variant)
    assert variant.stock == 0

    with pytest.raises(InsufficientStockError):
        checkout(db_session, second_buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])

    orders = db_session.scalar(
        select(func.count()).select_from(Order).where(Order.buyer_id == second_buyer.id)
    )
    assert orders == 0


def test_order_checkout_merges_duplicate_variant_lines(db_session: Session) -> None:
    buyer = make_user(db_session)
    _, variant = make_offer(db_session, price="10.00", stock=2)

    order = checkout(
        db_session,
        buyer,
        [
            CheckoutItemInput(variant_id=variant.id, quantity=1),
            CheckoutItemInput(variant_id=variant.id, quantity=1),
        ],
    )

    assert order.total_amount == Decimal("20.00")
    items = items_of(db_session, order.id)
    assert len(items) == 1
    assert items[0].quantity == 2
    assert items[0].line_total == Decimal("20.00")



def test_order_release_expired_reservation_returns_stock(db_session: Session) -> None:
    first_buyer = make_user(db_session)
    second_buyer = make_user(db_session)
    product, variant = make_offer(db_session, stock=1)
    order = checkout(db_session, first_buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])

    order.reserved_until = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()
    assert release_expired_reservations(db_session) == 1

    db_session.refresh(variant)
    db_session.refresh(product)
    assert variant.stock == 1
    assert product.stock == 1
    expired = db_session.get(Order, order.id)
    assert expired is not None
    assert expired.status == OrderStatus.EXPIRED.value
    assert expired.reserved_until is None
    sub_order = sub_orders_of(db_session, order.id)[0]
    assert sub_order.status == SubOrderStatus.CANCELLED.value

    second_order = checkout(
        db_session, second_buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)]
    )
    assert second_order.buyer_id == second_buyer.id


def test_order_checkout_is_idempotent_by_key(db_session: Session) -> None:
    buyer = make_user(db_session)
    other_buyer = make_user(db_session)
    _, variant = make_offer(db_session, stock=2)
    key = uuid4().hex
    items = [CheckoutItemInput(variant_id=variant.id, quantity=1)]

    first = checkout(db_session, buyer, items, key=key)
    repeated = checkout(db_session, buyer, items, key=key)

    assert repeated.id == first.id
    assert db_session.scalar(select(func.count()).select_from(Order).where(Order.buyer_id == buyer.id)) == 1
    db_session.refresh(variant)
    assert variant.stock == 1

    with pytest.raises(IdempotencyConflictError):
        checkout(db_session, other_buyer, items, key=key)


def test_order_checkout_forbids_self_purchase(db_session: Session) -> None:
    master = make_user(db_session, role=UserRole.MASTER)
    _, variant = make_offer(db_session, stock=1, master=master)

    with pytest.raises(SelfPurchaseForbiddenError):
        checkout(db_session, master, [CheckoutItemInput(variant_id=variant.id, quantity=1)])

    db_session.refresh(variant)
    assert variant.stock == 1
    assert db_session.scalar(select(func.count()).select_from(Order).where(Order.buyer_id == master.id)) == 0


def test_order_checkout_rejects_empty_cart_and_unpublished_variant(db_session: Session) -> None:
    buyer = make_user(db_session)
    product, variant = make_offer(db_session, stock=1)

    with pytest.raises(EmptyCartError):
        checkout(db_session, buyer, [])

    product.is_published = False
    db_session.commit()
    with pytest.raises(VariantUnavailableError):
        checkout(db_session, buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])

    with pytest.raises(VariantUnavailableError):
        checkout(db_session, buyer, [CheckoutItemInput(variant_id=999_999_999, quantity=1)])


def test_order_item_keeps_price_snapshot_after_variant_price_change(db_session: Session) -> None:
    buyer = make_user(db_session)
    product, variant = make_offer(db_session, price="49.90", stock=1)
    order = checkout(db_session, buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])

    variant.price = Decimal("89.00")
    sync_product_from_variants(db_session, product.id)
    db_session.commit()

    item = items_of(db_session, order.id)[0]
    assert item.unit_price == Decimal("49.90")
    assert item.line_total == Decimal("49.90")
    db_session.refresh(order)
    assert order.total_amount == Decimal("49.90")
    db_session.refresh(product)
    assert product.price == Decimal("89.00")



def test_order_mark_paid_transitions_order_and_sub_orders(db_session: Session) -> None:
    buyer = make_user(db_session)
    _, variant = make_offer(db_session, stock=1)
    order = checkout(
        db_session,
        buyer,
        [CheckoutItemInput(variant_id=variant.id, quantity=1)],
        provider=PaymentProvider.PAYPAL,
    )

    paid = mark_order_paid(db_session, order.id, payment_session_id="paypal-order-123")

    assert paid.status == OrderStatus.PAID.value
    assert paid.paid_at is not None
    assert paid.paid_at.tzinfo is not None
    assert paid.reserved_until is None
    assert paid.payment_session_id == "paypal-order-123"
    assert sub_orders_of(db_session, order.id)[0].status == SubOrderStatus.PAID.value

    paid_at = paid.paid_at
    replay = mark_order_paid(db_session, order.id, payment_session_id="paypal-order-123")
    assert replay.status == OrderStatus.PAID.value
    assert replay.paid_at == paid_at

    with pytest.raises(OrderNotFoundError):
        mark_order_paid(db_session, 999_999_999)


def test_order_mark_paid_rejects_expired_order(db_session: Session) -> None:
    buyer = make_user(db_session)
    _, variant = make_offer(db_session, stock=1)
    order = checkout(db_session, buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])
    order.reserved_until = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()
    release_expired_reservations(db_session)

    with pytest.raises(InvalidOrderTransitionError):
        mark_order_paid(db_session, order.id)


def test_order_checkout_uses_platform_commission_rate_and_lists_buyer_orders(
    db_session: Session,
) -> None:
    db_session.add(PlatformSettings(id=1, default_commission_rate=Decimal("15.00")))
    db_session.flush()
    buyer = make_user(db_session)
    _, variant = make_offer(db_session, price="20.00", stock=2)

    order = checkout(db_session, buyer, [CheckoutItemInput(variant_id=variant.id, quantity=1)])

    sub_order = sub_orders_of(db_session, order.id)[0]
    assert sub_order.commission_rate == Decimal("15.00")
    assert sub_order.commission_amount == Decimal("3.00")
    assert sub_order.master_payout_amount == Decimal("17.00")

    assert [listed.id for listed in list_buyer_orders(db_session, buyer)] == [order.id]
    assert get_buyer_order(db_session, buyer, order.id).id == order.id
    with pytest.raises(OrderNotFoundError):
        get_buyer_order(db_session, make_user(db_session), order.id)


def test_order_schema_normalizes_country_code_and_rejects_bad_values() -> None:
    assert shipping_address().country_code == "DE"
    with pytest.raises(ValidationError):
        ShippingAddressInput(
            full_name="A", street="B", city="C", postal_code="1", country_code="DEU"
        )
    with pytest.raises(ValidationError):
        CheckoutItemInput(variant_id=1, quantity=0)

