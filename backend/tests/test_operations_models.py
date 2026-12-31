from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.operations import AuditLog, Payout, PayoutStatus, ReturnRequest, ReturnStatus
from app.models.order import Order, PaymentProvider, PlatformSettings, SubOrder
from app.models.product import Product, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
from app.services.order_service import create_checkout_order, get_effective_commission_rate


def make_token() -> str:
    return uuid4().hex[:12]


def make_user(session: Session, *, role: UserRole = UserRole.BUYER) -> User:
    user = User(email=f"ops-{uuid4().hex}@example.com", role=role)
    session.add(user)
    session.flush()
    return user


def make_shop(session: Session, *, custom_rate: Decimal | None = None) -> Shop:
    owner = make_user(session, role=UserRole.MASTER)
    shop = Shop(
        user_id=owner.id,
        slug=f"shop-{make_token()}",
        name="Keramikwerkstatt",
        custom_commission_rate=custom_rate,
    )
    session.add(shop)
    session.flush()
    return shop


def make_offer(session: Session, shop: Shop, *, price: str = "20.00") -> ProductVariant:
    product = Product(
        shop_id=shop.id,
        slug=f"mug-{make_token()}",
        title={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal(price),
        stock=2,
        is_published=True,
    )
    session.add(product)
    session.flush()
    variant = ProductVariant(
        product_id=product.id,
        sku=f"SKU-{make_token().upper()}",
        title={"en": "Standard"},
        price=Decimal(price),
        stock=2,
        is_default=True,
    )
    session.add(variant)
    session.flush()
    return variant


def make_sub_order(session: Session, shop: Shop) -> tuple[User, SubOrder]:
    buyer = make_user(session)
    order = Order(
        order_number=f"ORD-{make_token().upper()}",
        buyer_id=buyer.id,
        total_amount=Decimal("20.00"),
        payment_provider=PaymentProvider.STRIPE.value,
        idempotency_key=uuid4().hex,
    )
    session.add(order)
    session.flush()
    sub_order = SubOrder(
        order_id=order.id,
        shop_id=shop.id,
        subtotal_amount=Decimal("20.00"),
        commission_rate=Decimal("10.00"),
        commission_amount=Decimal("2.00"),
        master_payout_amount=Decimal("18.00"),
    )
    session.add(sub_order)
    session.flush()
    return buyer, sub_order


def shipping_address() -> ShippingAddressInput:
    return ShippingAddressInput(
        full_name="Anna Beispiel",
        street="Hauptstrasse 1",
        city="Berlin",
        postal_code="10115",
        country_code="de",
    )


def test_operations_models_payout_defaults_and_decimal_amount(db_session: Session) -> None:
    shop = make_shop(db_session)
    payout = Payout(shop_id=shop.id, amount=Decimal("120.50"))
    db_session.add(payout)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(Payout).where(Payout.id == payout.id))
    assert stored is not None
    assert stored.status == PayoutStatus.REQUESTED.value
    assert stored.currency == "EUR"
    assert stored.payout_method == "paypal"
    assert stored.reference is None and stored.note is None
    assert stored.paid_at is None
    assert stored.created_at.tzinfo is not None
    assert isinstance(stored.amount, Decimal)
    assert str(stored.amount) == "120.50"


def test_operations_models_return_request_is_unique_per_sub_order(db_session: Session) -> None:
    shop = make_shop(db_session)
    buyer, sub_order = make_sub_order(db_session, shop)
    request = ReturnRequest(
        sub_order_id=sub_order.id,
        buyer_id=buyer.id,
        reason="damaged",
        refund_amount=Decimal("20.00"),
    )
    db_session.add(request)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(ReturnRequest).where(ReturnRequest.id == request.id))
    assert stored is not None
    assert stored.status == ReturnStatus.REQUESTED.value
    assert stored.comment == ""
    assert stored.restock_items is False
    assert stored.resolved_at is None
    assert stored.created_at.tzinfo is not None
    assert str(stored.refund_amount) == "20.00"

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(
                ReturnRequest(
                    sub_order_id=sub_order.id,
                    buyer_id=buyer.id,
                    reason="wrong_size",
                    refund_amount=Decimal("5.00"),
                )
            )


def test_operations_models_status_enum_values() -> None:
    assert {status.value for status in PayoutStatus} == {"requested", "paid", "rejected"}
    assert {status.value for status in ReturnStatus} == {
        "requested",
        "approved",
        "rejected",
        "refunded",
    }


def test_operations_models_audit_log_stores_jsonb_details(db_session: Session) -> None:
    actor = make_user(db_session, role=UserRole.SUPERADMIN)
    entry = AuditLog(
        actor_id=actor.id,
        action="shop.commission_rate_updated",
        target_type="shop",
        target_id="42",
        details={"from": "10.00", "to": "5.00", "notified": False},
    )
    anonymous = AuditLog(
        actor_id=None,
        action="payout.marked_paid",
        target_type="payout",
        target_id="7",
    )
    db_session.add_all([entry, anonymous])
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(AuditLog).where(AuditLog.id == entry.id))
    stored_anonymous = db_session.scalar(select(AuditLog).where(AuditLog.id == anonymous.id))
    assert stored is not None and stored_anonymous is not None
    assert stored.details == {"from": "10.00", "to": "5.00", "notified": False}
    assert stored.created_at.tzinfo is not None
    assert stored_anonymous.actor_id is None
    assert stored_anonymous.details == {}


def test_operations_models_shop_custom_commission_rate_overrides_platform_rate(
    db_session: Session,
) -> None:
    db_session.add(PlatformSettings(id=1, default_commission_rate=Decimal("15.00")))
    db_session.flush()
    shop = make_shop(db_session, custom_rate=Decimal("5.00"))
    variant = make_offer(db_session, shop, price="20.00")
    buyer = make_user(db_session)

    assert get_effective_commission_rate(db_session, shop) == Decimal("5.00")

    order = create_checkout_order(
        db_session,
        buyer,
        items=[CheckoutItemInput(variant_id=variant.id, quantity=1)],
        shipping_address=shipping_address(),
        payment_provider=PaymentProvider.PAYPAL,
        idempotency_key=uuid4().hex,
    )

    sub_order = db_session.scalars(select(SubOrder).where(SubOrder.order_id == order.id)).one()
    assert sub_order.commission_rate == Decimal("5.00")
    assert sub_order.commission_amount == Decimal("1.00")
    assert sub_order.master_payout_amount == Decimal("19.00")

    fallback_shop = make_shop(db_session)
    assert get_effective_commission_rate(db_session, fallback_shop) == Decimal("15.00")
    assert get_effective_commission_rate(db_session) == Decimal("15.00")
