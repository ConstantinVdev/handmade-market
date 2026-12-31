from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.order import Order, PaymentProvider
from app.models.promotion import Coupon, DiscountType, GiftCard
from app.models.shop import Shop
from app.models.user import User, UserRole


def make_token() -> str:
    return uuid4().hex[:12]


def make_user(session: Session, *, role: UserRole = UserRole.BUYER) -> User:
    user = User(email=f"promo-{uuid4().hex}@example.com", role=role)
    session.add(user)
    session.flush()
    return user


def make_shop(session: Session) -> Shop:
    owner = make_user(session, role=UserRole.MASTER)
    shop = Shop(user_id=owner.id, slug=f"shop-{make_token()}", name="Keramikwerkstatt")
    session.add(shop)
    session.flush()
    return shop


def make_order(session: Session, buyer: User) -> Order:
    order = Order(
        order_number=f"ORD-{make_token().upper()}",
        buyer_id=buyer.id,
        total_amount=Decimal("20.00"),
        payment_provider=PaymentProvider.STRIPE.value,
        idempotency_key=uuid4().hex,
    )
    session.add(order)
    session.flush()
    return order


def test_promotion_models_discount_type_values() -> None:
    assert {value.value for value in DiscountType} == {"percent", "fixed"}


def test_promotion_models_coupon_defaults_platform_wide(db_session: Session) -> None:
    coupon = Coupon(code=f"SAVE{make_token().upper()}", discount_value=Decimal("10.00"))
    db_session.add(coupon)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(Coupon).where(Coupon.id == coupon.id))
    assert stored is not None
    assert stored.shop_id is None
    assert stored.discount_type == DiscountType.PERCENT.value
    assert stored.min_order_amount == Decimal("0.00")
    assert stored.max_uses is None
    assert stored.used_count == 0
    assert stored.expires_at is None
    assert stored.is_active is True
    assert stored.created_at.tzinfo is not None
    assert isinstance(stored.discount_value, Decimal)
    assert str(stored.discount_value) == "10.00"


def test_promotion_models_coupon_shop_scope_and_fixed_discount(db_session: Session) -> None:
    shop = make_shop(db_session)
    coupon = Coupon(
        code=f"FIXED{make_token().upper()}",
        shop_id=shop.id,
        discount_type=DiscountType.FIXED.value,
        discount_value=Decimal("5.50"),
        min_order_amount=Decimal("30.00"),
        max_uses=100,
    )
    db_session.add(coupon)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(Coupon).where(Coupon.id == coupon.id))
    assert stored is not None
    assert stored.shop_id == shop.id
    assert stored.discount_type == DiscountType.FIXED.value
    assert str(stored.discount_value) == "5.50"
    assert str(stored.min_order_amount) == "30.00"
    assert stored.max_uses == 100


def test_promotion_models_coupon_code_is_unique(db_session: Session) -> None:
    code = f"DUP{make_token().upper()}"
    db_session.add(Coupon(code=code, discount_value=Decimal("10.00")))
    db_session.commit()

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(Coupon(code=code, discount_value=Decimal("5.00")))


def test_promotion_models_gift_card_balances_and_defaults(db_session: Session) -> None:
    card = GiftCard(
        code=f"GIFT{make_token().upper()}",
        initial_balance=Decimal("50.00"),
        current_balance=Decimal("50.00"),
    )
    db_session.add(card)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(GiftCard).where(GiftCard.id == card.id))
    assert stored is not None
    assert stored.currency == "EUR"
    assert stored.recipient_email is None
    assert stored.expires_at is None
    assert stored.is_active is True
    assert stored.created_at.tzinfo is not None
    assert isinstance(stored.initial_balance, Decimal)
    assert str(stored.initial_balance) == "50.00"
    assert str(stored.current_balance) == "50.00"


def test_promotion_models_gift_card_code_is_unique(db_session: Session) -> None:
    code = f"GIFTDUP{make_token().upper()}"
    db_session.add(
        GiftCard(code=code, initial_balance=Decimal("25.00"), current_balance=Decimal("25.00"))
    )
    db_session.commit()

    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.add(
                GiftCard(
                    code=code, initial_balance=Decimal("10.00"), current_balance=Decimal("10.00")
                )
            )


def test_promotion_models_order_discount_defaults_keep_legacy_rows(db_session: Session) -> None:
    buyer = make_user(db_session)
    order = make_order(db_session, buyer)
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(Order).where(Order.id == order.id))
    assert stored is not None
    assert stored.coupon_code is None
    assert stored.gift_card_code is None
    assert stored.discount_amount == Decimal("0.00")
    assert stored.gift_card_amount == Decimal("0.00")


def test_promotion_models_order_stores_coupon_and_gift_card_amounts(db_session: Session) -> None:
    buyer = make_user(db_session)
    order = make_order(db_session, buyer)
    order.coupon_code = f"SAVE{make_token().upper()}"
    order.discount_amount = Decimal("4.00")
    order.gift_card_code = f"GIFT{make_token().upper()}"
    order.gift_card_amount = Decimal("16.00")
    db_session.commit()
    db_session.expire_all()

    stored = db_session.scalar(select(Order).where(Order.id == order.id))
    assert stored is not None
    assert stored.coupon_code is not None and stored.coupon_code.isupper()
    assert stored.gift_card_code is not None and stored.gift_card_code.isupper()
    assert str(stored.discount_amount) == "4.00"
    assert str(stored.gift_card_amount) == "16.00"
