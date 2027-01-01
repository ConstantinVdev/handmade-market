from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.operations import AuditLog
from app.models.order import Order, OrderItem, PaymentProvider, SubOrder
from app.models.product import Category, Product, ProductVariant
from app.models.promotion import SaleCampaign
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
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
    email = f"sale-{uuid4().hex}@example.com"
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
    slug = f"sale-shop-{uuid4().hex[:12]}"
    response = client.put(
        "/api/shops/me", json={"slug": slug, "name": "Keramikwerkstatt"}, headers=headers
    )
    assert response.status_code == 200, response.text
    shop = db_session.scalar(select(Shop).where(Shop.slug == slug))
    assert shop is not None
    return headers, shop


def make_shop(session: Session) -> Shop:
    owner = User(email=f"owner-{uuid4().hex}@example.com", role=UserRole.MASTER)
    session.add(owner)
    session.flush()
    shop = Shop(user_id=owner.id, slug=f"sale-shop-{uuid4().hex[:12]}", name="Keramikwerkstatt")
    session.add(shop)
    session.commit()
    return shop


def make_buyer(session: Session) -> User:
    buyer = User(email=f"buyer-{uuid4().hex}@example.com", role=UserRole.BUYER)
    session.add(buyer)
    session.commit()
    return buyer


def make_category(session: Session) -> Category:
    category = Category(slug=f"cat-{uuid4().hex[:12]}", name={"en": "Mugs", "de": "Tassen"})
    session.add(category)
    session.commit()
    return category


def make_product(
    session: Session,
    shop: Shop,
    *,
    price: str = "20.00",
    compare_at_price: str | None = None,
    stock: int = 5,
    category_id: int | None = None,
) -> tuple[Product, ProductVariant]:
    token = uuid4().hex[:12]
    product = Product(
        shop_id=shop.id,
        category_id=category_id,
        slug=f"sale-mug-{token}",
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
        sku=f"SALE-{token.upper()}",
        title={"en": "Standard"},
        price=Decimal(price),
        compare_at_price=None if compare_at_price is None else Decimal(compare_at_price),
        stock=stock,
        is_default=True,
    )
    session.add(variant)
    session.commit()
    return product, variant


def make_campaign(
    session: Session,
    *,
    shop_id: int | None = None,
    category_id: int | None = None,
    product_id: int | None = None,
    discount_percent: str = "10.00",
    starts_at: datetime | None = None,
    ends_at: datetime | None = None,
    is_active: bool = True,
) -> SaleCampaign:
    campaign = SaleCampaign(
        shop_id=shop_id,
        category_id=category_id,
        product_id=product_id,
        name={"en": "Winter sale", "de": "Winterschlussverkauf"},
        discount_percent=Decimal(discount_percent),
        starts_at=starts_at,
        ends_at=ends_at,
        is_active=is_active,
    )
    session.add(campaign)
    session.commit()
    return campaign


def shipping_address() -> ShippingAddressInput:
    return ShippingAddressInput(**SHIPPING_ADDRESS)


def checkout(session: Session, buyer: User, variant: ProductVariant) -> Order:
    return create_checkout_order(
        session,
        buyer,
        items=[CheckoutItemInput(variant_id=variant.id, quantity=1)],
        shipping_address=shipping_address(),
        payment_provider=PaymentProvider.STRIPE,
        idempotency_key=uuid4().hex,
    )


def fetch_public_product(client: TestClient, slug: str) -> dict[str, object]:
    response = client.get(f"/api/products/{slug}")
    assert response.status_code == 200, response.text
    return response.json()


def test_sale_compare_at_price_exposes_struck_through_price(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    product, _ = make_product(db_session, shop, price="20.00", compare_at_price="25.00")

    body = fetch_public_product(client, product.slug)

    assert body["effective_price"] == "20.00"
    assert body["original_price"] == "25.00"
    assert body["discount_percent"] == "20.00"
    variant = body["variants"][0]
    assert variant["price"] == "20.00"
    assert variant["compare_at_price"] == "25.00"
    assert variant["effective_price"] == "20.00"
    assert variant["original_price"] == "25.00"
    assert variant["discount_percent"] == "20.00"


def test_sale_compare_at_price_below_price_is_not_a_discount(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    product, variant = make_product(db_session, shop, price="20.00")
    variant.compare_at_price = Decimal("15.00")
    db_session.commit()

    body = fetch_public_product(client, product.slug)

    assert body["effective_price"] == "20.00"
    assert body["original_price"] is None
    assert body["discount_percent"] is None


def test_sale_active_shop_campaign_applies_percentage(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    product, _ = make_product(db_session, shop, price="19.99")
    make_campaign(db_session, shop_id=shop.id, discount_percent="15.00")

    body = fetch_public_product(client, product.slug)

    # 19.99 * 85 / 100 = 16.9915 rounds half-up to 16.99
    assert body["effective_price"] == "16.99"
    assert body["original_price"] == "19.99"
    assert body["discount_percent"] == "15.00"
    assert body["variants"][0]["effective_price"] == "16.99"


def test_sale_active_category_campaign_beats_compare_at_price(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    category = make_category(db_session)
    product, _ = make_product(
        db_session, shop, price="20.00", compare_at_price="25.00", category_id=category.id
    )
    make_campaign(db_session, category_id=category.id, discount_percent="10.00")

    body = fetch_public_product(client, product.slug)

    assert body["effective_price"] == "18.00"
    assert body["original_price"] == "20.00"
    assert body["discount_percent"] == "10.00"


def test_sale_expired_or_disabled_campaign_keeps_full_price(
    client: TestClient, db_session: Session
) -> None:
    expired_shop = make_shop(db_session)
    disabled_shop = make_shop(db_session)
    expired_product, _ = make_product(db_session, expired_shop, price="20.00")
    disabled_product, _ = make_product(db_session, disabled_shop, price="20.00")
    make_campaign(
        db_session,
        shop_id=expired_shop.id,
        discount_percent="30.00",
        starts_at=datetime.now(timezone.utc) - timedelta(days=5),
        ends_at=datetime.now(timezone.utc) - timedelta(days=1),
    )
    make_campaign(db_session, shop_id=disabled_shop.id, discount_percent="30.00", is_active=False)

    expired_body = fetch_public_product(client, expired_product.slug)
    disabled_body = fetch_public_product(client, disabled_product.slug)

    assert expired_body["effective_price"] == "20.00"
    assert expired_body["original_price"] is None
    assert disabled_body["effective_price"] == "20.00"
    assert disabled_body["discount_percent"] is None


def test_sale_campaign_started_in_future_is_ignored(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    product, _ = make_product(db_session, shop, price="20.00")
    make_campaign(
        db_session,
        shop_id=shop.id,
        discount_percent="25.00",
        starts_at=datetime.now(timezone.utc) + timedelta(days=2),
    )

    body = fetch_public_product(client, product.slug)

    assert body["effective_price"] == "20.00"
    assert body["original_price"] is None


def test_sale_on_sale_filter_returns_only_discounted_products(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    other_shop = make_shop(db_session)
    category = make_category(db_session)
    struck_product, _ = make_product(db_session, shop, price="20.00", compare_at_price="30.00")
    plain_product, _ = make_product(db_session, shop, price="20.00")
    make_product(db_session, other_shop, price="20.00")
    campaign_product, _ = make_product(
        db_session, other_shop, price="20.00", category_id=category.id
    )
    make_campaign(db_session, category_id=category.id, discount_percent="10.00")

    shop_sale = client.get(f"/api/products?shop_slug={shop.slug}&on_sale_only=true")
    assert shop_sale.status_code == 200, shop_sale.text
    assert [item["slug"] for item in shop_sale.json()["items"]] == [struck_product.slug]
    assert shop_sale.json()["total"] == 1

    other_sale = client.get(f"/api/products?shop_slug={other_shop.slug}&on_sale_only=true")
    assert other_sale.status_code == 200, other_sale.text
    assert [item["slug"] for item in other_sale.json()["items"]] == [campaign_product.slug]
    assert other_sale.json()["total"] == 1

    without_filter = client.get(f"/api/products?shop_slug={shop.slug}")
    assert without_filter.status_code == 200
    assert without_filter.json()["total"] == 2
    assert plain_product.slug in {item["slug"] for item in without_filter.json()["items"]}


def test_sale_on_sale_filter_skips_expired_campaign(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    product, _ = make_product(db_session, shop, price="20.00")
    make_campaign(
        db_session,
        shop_id=shop.id,
        discount_percent="10.00",
        ends_at=datetime.now(timezone.utc) - timedelta(hours=1),
    )

    response = client.get(f"/api/products?shop_slug={shop.slug}&on_sale_only=true")

    assert response.status_code == 200, response.text
    assert response.json()["total"] == 0
    assert product.slug not in {item["slug"] for item in response.json()["items"]}


def test_sale_checkout_charges_campaign_price(db_session: Session) -> None:
    shop = make_shop(db_session)
    _, variant = make_product(db_session, shop, price="40.00", stock=3)
    make_campaign(db_session, shop_id=shop.id, discount_percent="10.00")
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant)

    assert order.total_amount == Decimal("36.00")
    sub_order = db_session.scalars(select(SubOrder).where(SubOrder.order_id == order.id)).one()
    assert sub_order.subtotal_amount == Decimal("36.00")
    assert sub_order.commission_amount == Decimal("3.60")
    assert sub_order.master_payout_amount == Decimal("32.40")
    item = db_session.scalars(
        select(OrderItem).where(OrderItem.sub_order_id == sub_order.id)
    ).one()
    assert item.unit_price == Decimal("36.00")
    assert item.line_total == Decimal("36.00")


def test_sale_checkout_ignores_compare_at_price_and_preview_matches(
    client: TestClient, db_session: Session
) -> None:
    shop = make_shop(db_session)
    _, variant = make_product(db_session, shop, price="20.00", compare_at_price="25.00", stock=3)
    sale_shop = make_shop(db_session)
    _, sale_variant = make_product(db_session, sale_shop, price="20.00", stock=3)
    make_campaign(db_session, shop_id=sale_shop.id, discount_percent="15.00")
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant)
    assert order.total_amount == Decimal("20.00")

    preview = client.post(
        "/api/promotions/preview",
        json={
            "items": [
                {"variant_id": variant.id, "quantity": 1},
                {"variant_id": sale_variant.id, "quantity": 2},
            ]
        },
    )
    assert preview.status_code == 200, preview.text
    # 20.00 + 2 * 17.00 = 54.00
    assert preview.json()["raw_total"] == "54.00"
    assert preview.json()["final_total"] == "54.00"


def test_sale_master_manages_shop_campaigns_via_api(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    category = make_category(db_session)
    payload = {
        "name": {"en": "Winter sale", "de": "Winterschlussverkauf"},
        "discount_percent": "20.00",
        "category_id": category.id,
        "starts_at": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat(),
        "ends_at": (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(),
    }

    created = client.post("/api/master/sales", json=payload, headers=headers)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["shop_id"] == shop.id
    assert body["category_id"] == category.id
    assert body["discount_percent"] == "20.00"
    assert body["is_active"] is True
    assert body["name"]["en"] == "Winter sale"

    listed = client.get("/api/master/sales", headers=headers)
    assert listed.status_code == 200
    assert [item["id"] for item in listed.json()] == [body["id"]]

    patched = client.patch(
        f"/api/master/sales/{body['id']}",
        json={"discount_percent": "35.00", "is_active": False, "clear_window": True},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["discount_percent"] == "35.00"
    assert patched.json()["is_active"] is False
    assert patched.json()["starts_at"] is None
    assert patched.json()["ends_at"] is None
    assert patched.json()["category_id"] == category.id

    foreign_headers, _ = master_with_shop(client, db_session)
    assert (
        client.patch(
            f"/api/master/sales/{body['id']}", json={"is_active": True}, headers=foreign_headers
        ).status_code
        == 404
    )

    buyer_headers, _ = register_user(client, db_session)
    assert client.get("/api/master/sales", headers=buyer_headers).status_code == 403
    assert client.post("/api/master/sales", json=payload, headers=buyer_headers).status_code == 403


def test_sale_admin_manages_campaigns_with_audit_log(
    client: TestClient, db_session: Session
) -> None:
    headers, admin = register_user(client, db_session, role=UserRole.SUPERADMIN)
    shop = make_shop(db_session)

    created = client.post(
        "/api/admin/sales",
        json={"shop_id": shop.id, "discount_percent": "12.50", "name": {"en": "Flash sale"}},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["shop_id"] == shop.id
    assert body["category_id"] is None
    assert body["discount_percent"] == "12.50"

    entry = db_session.scalar(
        select(AuditLog)
        .where(AuditLog.action == "sale_campaign.created")
        .order_by(AuditLog.id.desc())
    )
    assert entry is not None
    assert entry.actor_id == admin.id
    assert entry.target_id == str(body["id"])
    assert entry.details["discount_percent"] == "12.50"

    patched = client.patch(
        f"/api/admin/sales/{body['id']}", json={"is_active": False}, headers=headers
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["is_active"] is False
    updated_entry = db_session.scalar(
        select(AuditLog)
        .where(AuditLog.action == "sale_campaign.updated")
        .order_by(AuditLog.id.desc())
    )
    assert updated_entry is not None
    assert updated_entry.details["is_active"] is False

    listed = client.get("/api/admin/sales", headers=headers)
    assert listed.status_code == 200
    assert any(item["id"] == body["id"] for item in listed.json())

    assert (
        client.patch("/api/admin/sales/999999", json={"is_active": True}, headers=headers).status_code
        == 404
    )

    buyer_headers, _ = register_user(client, db_session)
    assert client.get("/api/admin/sales", headers=buyer_headers).status_code == 403


def test_sale_campaign_validation_rejects_bad_payloads(
    client: TestClient, db_session: Session
) -> None:
    headers, _ = master_with_shop(client, db_session)
    now = datetime.now(timezone.utc)

    too_high = client.post(
        "/api/master/sales", json={"discount_percent": "120.00"}, headers=headers
    )
    assert too_high.status_code == 422

    inverted_window = client.post(
        "/api/master/sales",
        json={
            "discount_percent": "10.00",
            "starts_at": now.isoformat(),
            "ends_at": (now - timedelta(hours=1)).isoformat(),
        },
        headers=headers,
    )
    assert inverted_window.status_code == 422

    unknown_category = client.post(
        "/api/master/sales",
        json={"discount_percent": "10.00", "category_id": 999999},
        headers=headers,
    )
    assert unknown_category.status_code == 400


def test_sale_master_variant_endpoint_persists_compare_at_price(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    product, variant = make_product(db_session, shop, price="20.00")

    response = client.put(
        f"/api/master/products/{product.id}/variants/{variant.id}",
        json={
            "title": {"en": "Standard"},
            "price": "20.00",
            "compare_at_price": "30.00",
            "stock": 5,
            "is_default": True,
        },
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["compare_at_price"] == "30.00"
    assert body["effective_price"] == "20.00"
    assert body["original_price"] == "30.00"
    assert body["discount_percent"] == "33.33"

    too_low = client.put(
        f"/api/master/products/{product.id}/variants/{variant.id}",
        json={"title": {"en": "Standard"}, "price": "20.00", "compare_at_price": "20.00"},
        headers=headers,
    )
    assert too_low.status_code == 422


def test_sale_master_product_campaign_discounts_only_the_target(client: TestClient, db_session: Session) -> None:
    headers, shop = master_with_shop(client, db_session)
    product, _ = make_product(db_session, shop, price="20.00")
    other_product, _ = make_product(db_session, shop, price="30.00")

    created = client.post(
        "/api/master/sales",
        json={"discount_percent": "25.00", "product_id": product.id, "name": {"en": "Mug week"}},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["product_id"] == product.id
    assert body["shop_id"] == shop.id
    assert body["category_id"] is None

    targeted = fetch_public_product(client, product.slug)
    # 20.00 * 75 / 100 = 15.00
    assert targeted["effective_price"] == "15.00"
    assert targeted["original_price"] == "20.00"
    assert targeted["discount_percent"] == "25.00"
    untouched = fetch_public_product(client, other_product.slug)
    assert untouched["effective_price"] == "30.00"
    assert untouched["discount_percent"] is None

    listed = client.get("/api/master/sales", headers=headers)
    assert listed.status_code == 200
    assert [item["product_id"] for item in listed.json()] == [product.id]

    on_sale = client.get(f"/api/products?shop_slug={shop.slug}&on_sale_only=true")
    assert on_sale.status_code == 200, on_sale.text
    assert [item["slug"] for item in on_sale.json()["items"]] == [product.slug]


def test_sale_master_cannot_target_foreign_or_unknown_product(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    foreign_shop = make_shop(db_session)
    foreign_product, _ = make_product(db_session, foreign_shop, price="20.00")

    assert (
        client.post(
            "/api/master/sales",
            json={"discount_percent": "10.00", "product_id": foreign_product.id},
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/master/sales",
            json={"discount_percent": "10.00", "product_id": 999999},
            headers=headers,
        ).status_code
        == 404
    )
    assert client.get("/api/master/sales", headers=headers).json() == []
    assert shop.id is not None


def test_sale_admin_product_campaign_requires_existing_product(
    client: TestClient, db_session: Session
) -> None:
    headers, _ = register_user(client, db_session, role=UserRole.SUPERADMIN)
    shop = make_shop(db_session)
    product, _ = make_product(db_session, shop, price="20.00")

    created = client.post(
        "/api/admin/sales",
        json={"discount_percent": "15.00", "product_id": product.id},
        headers=headers,
    )
    assert created.status_code == 201, created.text
    assert created.json()["product_id"] == product.id
    assert created.json()["shop_id"] is None

    missing = client.post(
        "/api/admin/sales",
        json={"discount_percent": "15.00", "product_id": 999999},
        headers=headers,
    )
    assert missing.status_code == 404


def test_sale_product_campaign_outranks_shop_campaign(client: TestClient, db_session: Session) -> None:
    shop = make_shop(db_session)
    product, _ = make_product(db_session, shop, price="20.00")
    other_product, _ = make_product(db_session, shop, price="20.00")
    make_campaign(db_session, shop_id=shop.id, discount_percent="10.00")
    make_campaign(db_session, shop_id=shop.id, product_id=product.id, discount_percent="40.00")

    assert fetch_public_product(client, product.slug)["effective_price"] == "12.00"
    assert fetch_public_product(client, other_product.slug)["effective_price"] == "18.00"


def test_sale_checkout_charges_product_campaign_price(db_session: Session) -> None:
    shop = make_shop(db_session)
    product, variant = make_product(db_session, shop, price="40.00", stock=3)
    _, other_variant = make_product(db_session, shop, price="40.00", stock=3)
    make_campaign(db_session, shop_id=shop.id, product_id=product.id, discount_percent="25.00")
    buyer = make_buyer(db_session)

    order = checkout(db_session, buyer, variant)
    assert order.total_amount == Decimal("30.00")
    sub_order = db_session.scalars(select(SubOrder).where(SubOrder.order_id == order.id)).one()
    assert sub_order.subtotal_amount == Decimal("30.00")
    item = db_session.scalars(
        select(OrderItem).where(OrderItem.sub_order_id == sub_order.id)
    ).one()
    assert item.unit_price == Decimal("30.00")

    # The neighbouring product of the same shop keeps its list price
    assert checkout(db_session, buyer, other_variant).total_amount == Decimal("40.00")
