from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.order import (
    Order,
    OrderItem,
    OrderStatus,
    PaymentProvider,
    PlatformSettings,
    SubOrder,
    SubOrderStatus,
    WebhookEvent,
)
from app.models.product import Product, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole


def make_token() -> str:
    return uuid4().hex[:12]


def make_buyer(session: Session) -> User:
    buyer = User(email=f"buyer-{uuid4().hex}@example.com")
    session.add(buyer)
    session.flush()
    return buyer


def make_shop(session: Session) -> Shop:
    owner = User(email=f"master-{uuid4().hex}@example.com", role=UserRole.MASTER)
    session.add(owner)
    session.flush()
    shop = Shop(user_id=owner.id, slug=f"shop-{make_token()}", name="Keramikwerkstatt")
    session.add(shop)
    session.flush()
    return shop


def make_product(session: Session, shop: Shop) -> tuple[Product, ProductVariant]:
    product = Product(
        shop_id=shop.id,
        slug=f"mug-{make_token()}",
        title={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal("49.90"),
    )
    session.add(product)
    session.flush()
    variant = ProductVariant(
        product_id=product.id,
        sku=f"MUG-{make_token().upper()}",
        title={"en": "Default"},
        price=Decimal("49.90"),
        stock=1,
        is_default=True,
    )
    session.add(variant)
    session.flush()
    return product, variant



def build_order_chain(session: Session) -> tuple[Order, SubOrder, OrderItem]:
    buyer = make_buyer(session)
    product, variant = make_product(session, make_shop(session))
    order = Order(
        order_number=f"ORD-{make_token().upper()}",
        buyer_id=buyer.id,
        total_amount=Decimal("99.80"),
        payment_provider=PaymentProvider.STRIPE.value,
        idempotency_key=uuid4().hex,
        locale="de",
        shipping_address={"country": "DE", "city": "Berlin"},
        reserved_until=datetime.now(timezone.utc) + timedelta(minutes=15),
    )
    session.add(order)
    session.flush()
    sub_order = SubOrder(
        order_id=order.id,
        shop_id=product.shop_id,
        subtotal_amount=Decimal("99.80"),
        commission_rate=Decimal("10.00"),
        commission_amount=Decimal("9.98"),
        master_payout_amount=Decimal("89.82"),
    )
    session.add(sub_order)
    session.flush()
    item = OrderItem(
        sub_order_id=sub_order.id,
        product_id=product.id,
        variant_id=variant.id,
        title_snapshot={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        variant_snapshot={"title": "Default", "size": "350 ml"},
        sku_snapshot=variant.sku,
        unit_price=Decimal("49.90"),
        vat_rate=Decimal("19.00"),
        quantity=2,
        line_total=Decimal("99.80"),
    )
    session.add(item)
    session.flush()
    return order, sub_order, item


def test_order_models_chain_persists_decimal_amounts(db_session: Session) -> None:
    order, sub_order, item = build_order_chain(db_session)
    db_session.commit()
    db_session.expire_all()

    stored_order = db_session.scalar(select(Order).where(Order.id == order.id))
    stored_sub_order = db_session.scalar(select(SubOrder).where(SubOrder.id == sub_order.id))
    stored_item = db_session.scalar(select(OrderItem).where(OrderItem.id == item.id))

    assert stored_order is not None and stored_sub_order is not None and stored_item is not None
    assert stored_order.status == OrderStatus.PENDING_PAYMENT.value
    assert stored_order.currency == "EUR"
    assert stored_order.payment_provider == PaymentProvider.STRIPE.value
    assert isinstance(stored_order.total_amount, Decimal)
    assert str(stored_order.total_amount) == "99.80"
    assert stored_order.paid_at is None
    assert stored_order.created_at.tzinfo is not None
    assert stored_order.reserved_until is not None

    assert stored_sub_order.status == SubOrderStatus.PENDING_PAYMENT.value
    assert stored_sub_order.commission_rate == Decimal("10.00")
    assert (
        stored_sub_order.commission_amount + stored_sub_order.master_payout_amount
        == stored_sub_order.subtotal_amount
    )
    assert stored_sub_order.shipped_at is None
    assert stored_sub_order.tracking_number is None

    assert stored_item.sub_order_id == sub_order.id
    assert stored_item.quantity == 2
    assert stored_item.line_total == stored_item.unit_price * stored_item.quantity
    assert stored_item.vat_rate == Decimal("19.00")
    assert stored_item.title_snapshot["de"] == "Blaue Keramiktasse"
    assert stored_item.variant_snapshot["size"] == "350 ml"


def test_order_models_idempotency_key_is_unique(db_session: Session) -> None:
    order, _, _ = build_order_chain(db_session)
    db_session.commit()

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(
                Order(
                    order_number=f"ORD-{make_token().upper()}",
                    buyer_id=order.buyer_id,
                    total_amount=Decimal("10.00"),
                    payment_provider=PaymentProvider.PAYPAL.value,
                    idempotency_key=order.idempotency_key,
                )
            )


def test_order_models_webhook_event_is_unique_per_provider(db_session: Session) -> None:
    event_id = f"evt-{make_token()}"
    db_session.add(
        WebhookEvent(
            provider=PaymentProvider.STRIPE.value,
            event_id=event_id,
            event_type="checkout.session.completed",
        )
    )
    db_session.commit()

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(
                WebhookEvent(
                    provider=PaymentProvider.STRIPE.value,
                    event_id=event_id,
                    event_type="payment_intent.succeeded",
                )
            )

    db_session.add(
        WebhookEvent(
            provider=PaymentProvider.PAYPAL.value,
            event_id=event_id,
            event_type="PAYMENT.CAPTURE.COMPLETED",
        )
    )
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalars(select(WebhookEvent).where(WebhookEvent.event_id == event_id)).all()
    assert {event.provider for event in stored} == {
        PaymentProvider.STRIPE.value,
        PaymentProvider.PAYPAL.value,
    }
    assert all(event.processed_at.tzinfo is not None for event in stored)


def test_order_models_platform_settings_singleton_defaults(db_session: Session) -> None:
    settings = PlatformSettings()
    db_session.add(settings)
    db_session.commit()
    db_session.refresh(settings)

    assert settings.id == 1
    assert settings.default_commission_rate == Decimal("10.00")
    assert settings.updated_at.tzinfo is not None

    db_session.expunge_all()
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(PlatformSettings(id=1, default_commission_rate=Decimal("5.00")))
