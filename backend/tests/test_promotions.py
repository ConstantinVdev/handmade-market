from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.orders import get_payment_gateway_factory
from app.core.config import get_settings
from app.main import app
from app.models.operations import AuditLog
from app.models.order import Order, PaymentProvider, SubOrder
from app.models.product import Product, ProductVariant
from app.models.promotion import Coupon, DiscountType, GiftCard
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
from app.services import promotion_service
from app.services.order_service import create_checkout_order

PASSWORD = "correct-horse-battery"
SHIPPING_ADDRESS = {
    "full_name": "Anna Beispiel",
    "street": "Hauptstrasse 1",
    "city": "Berlin",
    "postal_code": "10115",
    "country_code": "DE",
}


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register_user(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.BUYER
) -> tuple[dict[str, str], User]:
    email = f"promo-{uuid4().hex}@example.com"
    response = client.post(
        "/api/auth/register",
        json={"email": email, "password": PASSWORD, "gdpr_accepted": True},
    )
    assert response.status_code == 201, response.text
    user = db_session.scalar(select(User).where(User.email == email))
    assert user is not None
    if user.role is not role:
        user.role = role
        db_session.commit()
        db_session.refresh(user)
    return auth_header(response.json()["access_token"]), user


def master_with_shop(client: TestClient, db_session: Session) -> tuple[dict[str, str], Shop]:
    headers, _ = register_user(client, db_session, role=UserRole.MASTER)
    slug = f"shop-{uuid4().hex[:12]}"
    response = client.put(
        "/api/shops/me", json={"slug": slug, "name": "Keramikwerkstatt"}, headers=headers
    )
    assert response.status_code == 200, response.text
    shop = db_session.scalar(select(Shop).where(Shop.slug == slug))
    assert shop is not None
    return headers, shop


def make_product(
    session: Session, shop: Shop, *, price: str = "20.00", stock: int = 5
) -> ProductVariant:
    token = uuid4().hex[:12]
    product = Product(
        shop_id=shop.id,
        slug=f"mug-{token}",
        title={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal(price),
        stock=stock,
        is_published=True,
    )
    session.add(product)
    session.flush()
    variant = ProductVariant(
        product_id=product.id,
        sku=f"SKU-{token.upper()}",
        title={"en": "Standard"},
        price=Decimal(price),
        stock=stock,
        is_default=True,
    )
    session.add(variant)
    session.flush()
    return variant


def make_coupon(
    session: Session,
    *,
    code: str | None = None,
    shop_id: int | None = None,
    discount_type: str = "percent",
    discount_value: str = "10.00",
    min_order_amount: str = "0.00",
    max_uses: int | None = None,
    used_count: int = 0,
    expires_at: datetime | None = None,
    is_active: bool = True,
) -> Coupon:
    coupon = Coupon(
        code=(code or f"save{uuid4().hex[:6]}").upper(),
        shop_id=shop_id,
        discount_type=discount_type,
        discount_value=Decimal(discount_value),
        min_order_amount=Decimal(min_order_amount),
        max_uses=max_uses,
        used_count=used_count,
        expires_at=expires_at,
        is_active=is_active,
    )
    session.add(coupon)
    session.commit()
    return coupon


def make_gift_card(
    session: Session, *, code: str | None = None, balance: str = "50.00"
) -> GiftCard:
    card = GiftCard(
        code=(code or f"gift{uuid4().hex[:6]}").upper(),
        initial_balance=Decimal(balance),
        current_balance=Decimal(balance),
    )
    session.add(card)
    session.commit()
    return card


def shipping_address() -> ShippingAddressInput:
    return ShippingAddressInput(**SHIPPING_ADDRESS)


def checkout(
    session: Session,
    buyer: User,
    variant: ProductVariant,
    *,
    quantity: int = 1,
    coupon_code: str | None = None,
    gift_card_code: str | None = None,
) -> Order:
    return create_checkout_order(
        session,
        buyer,
        items=[CheckoutItemInput(variant_id=variant.id, quantity=quantity)],
        shipping_address=shipping_address(),
        payment_provider=PaymentProvider.STRIPE,
        idempotency_key=uuid4().hex,
        coupon_code=coupon_code,
        gift_card_code=gift_card_code,
    )


def test_promotion_admin_creates_platform_coupon_and_audit_log(
    client: TestClient, db_session: Session
) -> None:
    headers, admin = register_user(client, db_session, role=UserRole.SUPERADMIN)
    code = f"save{uuid4().hex[:6]}"
    response = client.post(
        "/api/admin/coupons",
        json={
            "code": code,
            "discount_type": "percent",
            "discount_value": "10.00",
            "min_order_amount": "20.00",
            "max_uses": 5,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["code"] == code.upper()
    assert body["shop_id"] is None
    assert body["discount_type"] == "percent"
    assert body["discount_value"] == "10.00"
    assert body["min_order_amount"] == "20.00"
    assert body["used_count"] == 0
    assert body["is_active"] is True

    listed = client.get("/api/admin/coupons", headers=headers)
    assert [item["code"] for item in listed.json()] == [code.upper()]

    entry = db_session.scalar(
        select(AuditLog)
        .where(AuditLog.action == "coupon.created")
        .order_by(AuditLog.id.desc())
    )
    assert entry is not None
    assert entry.actor_id == admin.id
    assert entry.target_id == str(body["id"])
    assert entry.details["code"] == code.upper()

    duplicate = client.post(
        "/api/admin/coupons",
        json={"code": code, "discount_type": "fixed", "discount_value": "5.00"},
        headers=headers,
    )
    assert duplicate.status_code == 409

    buyer_headers, _ = register_user(client, db_session)
    forbidden = client.get("/api/admin/coupons", headers=buyer_headers)
    assert forbidden.status_code == 403


def test_promotion_master_creates_shop_coupon(client: TestClient, db_session: Session) -> None:
    headers, shop = master_with_shop(client, db_session)
    code = f"shop{uuid4().hex[:6]}"
    response = client.post(
        "/api/master/coupons",
        json={
            "code": code,
            "discount_type": "fixed",
            "discount_value": "5.00",
            "min_order_amount": "10.00",
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["code"] == code.upper()
    assert body["shop_id"] == shop.id

    listed = client.get("/api/master/coupons", headers=headers)
    assert [item["code"] for item in listed.json()] == [code.upper()]

    buyer_headers, _ = register_user(client, db_session)
    assert client.get("/api/master/coupons", headers=buyer_headers).status_code == 403
    assert client.post(
        "/api/master/coupons",
        json={"code": f"x{uuid4().hex[:6]}", "discount_type": "fixed", "discount_value": "1.00"},
        headers=buyer_headers,
    ).status_code == 403


def test_promotion_admin_issues_gift_card(client: TestClient, db_session: Session) -> None:
    headers, _ = register_user(client, db_session, role=UserRole.SUPERADMIN)
    code = f"gift{uuid4().hex[:6]}"
    response = client.post(
        "/api/admin/gift-cards",
        json={
            "code": code,
            "initial_balance": "50.00",
            "recipient_email": "friend@example.com",
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["code"] == code.upper()
    assert body["initial_balance"] == "50.00"
    assert body["current_balance"] == "50.00"
    assert body["currency"] == "EUR"
    assert body["recipient_email"] == "friend@example.com"

    listed = client.get("/api/admin/gift-cards", headers=headers)
    assert any(item["code"] == code.upper() for item in listed.json())

    buyer_headers, _ = register_user(client, db_session)
    assert client.get("/api/admin/gift-cards", headers=buyer_headers).status_code == 403


def test_promotion_preview_applies_coupon_and_gift_card(
    client: TestClient, db_session: Session
) -> None:
    _, shop = master_with_shop(client, db_session)
    variant = make_product(db_session, shop, price="20.00", stock=5)
    coupon = make_coupon(db_session, discount_type="percent", discount_value="10.00")
    card = make_gift_card(db_session, balance="5.00")

    response = client.post(
        "/api/promotions/preview",
        json={
            "items": [{"variant_id": variant.id, "quantity": 2}],
            "coupon_code": coupon.code.lower(),
            "gift_card_code": card.code.lower(),
        },
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["raw_total"] == "40.00"
    assert body["discount_amount"] == "4.00"
    assert body["gift_card_amount"] == "5.00"
    assert body["final_total"] == "31.00"
    assert body["coupon_code"] == coupon.code
    assert body["gift_card_code"] == card.code

    unknown = client.post(
        "/api/promotions/preview",
        json={
            "items": [{"variant_id": variant.id, "quantity": 1}],
            "coupon_code": "NOPE-NOPE",
        },
    )
    assert unknown.status_code == 400


def make_shop(session: Session) -> Shop:
    owner = User(email=f"owner-{uuid4().hex}@example.com", role=UserRole.MASTER)
    session.add(owner)
    session.flush()
    shop = Shop(user_id=owner.id, slug=f"shop-{uuid4().hex[:12]}", name="Keramikwerkstatt")
    session.add(shop)
    session.commit()
    return shop


def make_buyer(session: Session) -> User:
    buyer = User(email=f"buyer-{uuid4().hex}@example.com", role=UserRole.BUYER)
    session.add(buyer)
    session.commit()
    return buyer


def test_promotion_checkout_applies_shop_coupon_to_sub_order(db_session: Session) -> None:
    shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="40.00", stock=3)
    coupon = make_coupon(
        db_session, shop_id=shop.id, discount_type="percent", discount_value="10.00"
    )
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant, coupon_code=coupon.code)

    assert order.coupon_code == coupon.code
    assert order.discount_amount == Decimal("4.00")
    assert order.gift_card_amount == Decimal("0.00")
    assert order.total_amount == Decimal("36.00")
    sub_order = db_session.scalars(select(SubOrder).where(SubOrder.order_id == order.id)).one()
    assert sub_order.subtotal_amount == Decimal("36.00")
    assert sub_order.commission_rate == Decimal("10.00")
    assert sub_order.commission_amount == Decimal("3.60")
    assert sub_order.master_payout_amount == Decimal("32.40")
    db_session.refresh(coupon)
    assert coupon.used_count == 1


def test_promotion_checkout_rejects_shop_coupon_for_foreign_cart(db_session: Session) -> None:
    shop = make_shop(db_session)
    foreign_shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="20.00", stock=3)
    coupon = make_coupon(db_session, shop_id=foreign_shop.id)
    buyer = make_buyer(db_session)

    with pytest.raises(promotion_service.InvalidCouponError):
        checkout(db_session, buyer, variant, coupon_code=coupon.code)
    db_session.refresh(coupon)
    assert coupon.used_count == 0


def test_promotion_checkout_partially_redeems_gift_card(db_session: Session) -> None:
    shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="20.00", stock=3)
    card = make_gift_card(db_session, balance="5.00")
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant, gift_card_code=card.code)

    assert order.gift_card_code == card.code
    assert order.gift_card_amount == Decimal("5.00")
    assert order.discount_amount == Decimal("0.00")
    assert order.total_amount == Decimal("15.00")
    db_session.refresh(card)
    assert card.current_balance == Decimal("0.00")
    sub_order = db_session.scalars(select(SubOrder).where(SubOrder.order_id == order.id)).one()
    assert sub_order.subtotal_amount == Decimal("20.00")


def test_promotion_checkout_keeps_unused_gift_card_balance(db_session: Session) -> None:
    shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="20.00", stock=3)
    card = make_gift_card(db_session, balance="50.00")
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant, gift_card_code=card.code)

    assert order.gift_card_amount == Decimal("20.00")
    assert order.total_amount == Decimal("0.00")
    db_session.refresh(card)
    assert card.current_balance == Decimal("30.00")


def test_promotion_checkout_coupon_plus_gift_card_combine(db_session: Session) -> None:
    shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="20.00", stock=3)
    coupon = make_coupon(db_session, shop_id=shop.id, discount_type="fixed", discount_value="5.00")
    card = make_gift_card(db_session, balance="100.00")
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant, coupon_code=coupon.code, gift_card_code=card.code)

    assert order.discount_amount == Decimal("5.00")
    assert order.gift_card_amount == Decimal("15.00")
    assert order.total_amount == Decimal("0.00")
    db_session.refresh(card)
    assert card.current_balance == Decimal("85.00")


def test_promotion_checkout_free_order_is_auto_paid_without_gateway(
    client: TestClient, db_session: Session
) -> None:
    headers, _ = register_user(client, db_session)
    shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="20.00", stock=3)
    card = make_gift_card(db_session, balance="20.00")

    def fail_factory(provider: str) -> object:
        raise AssertionError(f"payment gateway must not be called: {provider}")

    app.dependency_overrides[get_payment_gateway_factory] = lambda: fail_factory
    try:
        response = client.post(
            "/api/checkout",
            json={
                "items": [{"variant_id": variant.id, "quantity": 1}],
                "shipping_address": SHIPPING_ADDRESS,
                "payment_provider": "stripe",
                "idempotency_key": uuid4().hex,
                "locale": "en",
                "gift_card_code": card.code,
            },
            headers=headers,
        )
    finally:
        app.dependency_overrides.pop(get_payment_gateway_factory, None)

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["order"]["status"] == "paid"
    assert body["order"]["total_amount"] == "0.00"
    assert body["order"]["gift_card_amount"] == "20.00"
    assert body["order"]["gift_card_code"] == card.code
    assert body["order"]["paid_at"] is not None
    expected_url = f"{get_settings().FRONTEND_BASE_URL}/en/orders"
    assert body["checkout_url"] == expected_url
    db_session.refresh(card)
    assert card.current_balance == Decimal("0.00")


def test_promotion_errors_for_expired_exhausted_coupon_and_empty_card(
    client: TestClient, db_session: Session
) -> None:
    headers, _ = register_user(client, db_session)
    shop = make_shop(db_session)
    variant = make_product(db_session, shop, price="20.00", stock=5)
    expired = make_coupon(
        db_session, expires_at=datetime.now(timezone.utc) - timedelta(days=1)
    )
    exhausted = make_coupon(db_session, max_uses=1, used_count=1)
    empty_card = make_gift_card(db_session, balance="0.00")
    disabled_card = make_gift_card(db_session, balance="10.00")
    disabled_card.is_active = False
    db_session.commit()
    items = [{"variant_id": variant.id, "quantity": 1}]

    def preview(**codes: str) -> int:
        response = client.post("/api/promotions/preview", json={"items": items, **codes})
        return response.status_code

    assert preview(coupon_code=expired.code) == 400
    assert preview(coupon_code=exhausted.code) == 400
    assert preview(gift_card_code=empty_card.code) == 400
    assert preview(gift_card_code=disabled_card.code) == 400

    rejected = client.post(
        "/api/checkout",
        json={
            "items": items,
            "shipping_address": SHIPPING_ADDRESS,
            "payment_provider": "stripe",
            "idempotency_key": uuid4().hex,
            "coupon_code": exhausted.code,
        },
        headers=headers,
    )
    assert rejected.status_code == 400
    db_session.refresh(exhausted)
    assert exhausted.used_count == 1


def test_promotion_service_rejects_duplicate_codes_and_bad_values(db_session: Session) -> None:
    admin = User(email=f"admin-{uuid4().hex}@example.com", role=UserRole.SUPERADMIN)
    db_session.add(admin)
    db_session.commit()

    code = f"dup{uuid4().hex[:6]}"
    promotion_service.create_platform_coupon(
        db_session,
        admin,
        code=code,
        discount_type=DiscountType.PERCENT,
        discount_value=Decimal("10.00"),
    )
    with pytest.raises(promotion_service.PromotionCodeAlreadyExistsError):
        promotion_service.create_platform_coupon(
            db_session,
            admin,
            code=code.lower(),
            discount_type=DiscountType.FIXED,
            discount_value=Decimal("1.00"),
        )
    with pytest.raises(promotion_service.InvalidCouponError):
        promotion_service.create_platform_coupon(
            db_session,
            admin,
            code=f"bad{uuid4().hex[:6]}",
            discount_type=DiscountType.PERCENT,
            discount_value=Decimal("150.00"),
        )

    card_code = f"gift{uuid4().hex[:6]}"
    promotion_service.create_gift_card(
        db_session, admin, code=card_code, initial_balance=Decimal("10.00")
    )
    with pytest.raises(promotion_service.PromotionCodeAlreadyExistsError):
        promotion_service.create_gift_card(
            db_session, admin, code=card_code, initial_balance=Decimal("5.00")
        )
    with pytest.raises(promotion_service.InvalidGiftCardError):
        promotion_service.create_gift_card(
            db_session, admin, code=f"zero{uuid4().hex[:6]}", initial_balance=Decimal("0.00")
        )

