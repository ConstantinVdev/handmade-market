from decimal import Decimal
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.order import Order, OrderItem, PaymentProvider, SubOrder, SubOrderStatus
from app.models.product import Product, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.models.wishlist import AnalyticsEvent, AnalyticsEventType

PASSWORD = "correct-horse-battery"
COMMISSION_RATE = Decimal("10.00")
SHIPPING_ADDRESS = {
    "full_name": "Anna Beispiel",
    "street": "Hauptstrasse 1",
    "city": "Berlin",
    "postal_code": "10115",
    "country_code": "DE",
}


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register_headers(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.MASTER
) -> dict[str, str]:
    email = f"ops-{uuid4().hex}@example.com"
    response = client.post(
        "/api/auth/register",
        json={"email": email, "password": PASSWORD, "gdpr_accepted": True},
    )
    assert response.status_code == 201
    if role is not UserRole.BUYER:
        user = db_session.scalar(select(User).where(User.email == email))
        assert user is not None
        user.role = role
        db_session.commit()
    return auth_header(response.json()["access_token"])


def master_with_shop(client: TestClient, db_session: Session) -> tuple[dict[str, str], Shop]:
    headers = register_headers(client, db_session)
    slug = f"shop-{uuid4().hex[:12]}"
    response = client.put(
        "/api/shops/me",
        json={"slug": slug, "name": "Keramikwerkstatt"},
        headers=headers,
    )
    assert response.status_code == 200
    shop = db_session.scalar(select(Shop).where(Shop.slug == slug))
    assert shop is not None
    return headers, shop


def make_product(
    session: Session, shop: Shop, *, price: str = "20.00", stock: int = 1
) -> tuple[Product, ProductVariant]:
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
    return product, variant


def make_order(
    session: Session,
    shop: Shop,
    variant: ProductVariant,
    *,
    status: SubOrderStatus,
    quantity: int = 1,
) -> tuple[Order, SubOrder]:
    buyer = User(email=f"buyer-{uuid4().hex}@example.com", role=UserRole.BUYER)
    session.add(buyer)
    session.flush()
    unit_price = Decimal(variant.price)
    total = unit_price * quantity
    order = Order(
        order_number=f"ORD-{uuid4().hex[:8].upper()}",
        buyer_id=buyer.id,
        total_amount=total,
        payment_provider=PaymentProvider.STRIPE.value,
        idempotency_key=uuid4().hex,
        shipping_address=dict(SHIPPING_ADDRESS),
    )
    session.add(order)
    session.flush()
    commission = total * COMMISSION_RATE / Decimal("100")
    sub_order = SubOrder(
        order_id=order.id,
        shop_id=shop.id,
        status=status.value,
        subtotal_amount=total,
        commission_rate=COMMISSION_RATE,
        commission_amount=commission,
        master_payout_amount=total - commission,
    )
    session.add(sub_order)
    session.flush()
    session.add(
        OrderItem(
            sub_order_id=sub_order.id,
            product_id=variant.product_id,
            variant_id=variant.id,
            title_snapshot={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
            variant_snapshot={"title": "Standard"},
            sku_snapshot=variant.sku,
            unit_price=unit_price,
            vat_rate=Decimal("19.00"),
            quantity=quantity,
            line_total=total,
        )
    )
    session.commit()
    return order, sub_order


def set_status(
    client: TestClient, headers: dict[str, str], sub_order_id: int, **payload: object
) -> dict[str, object]:
    response = client.patch(
        f"/api/master/orders/{sub_order_id}/status", json=payload, headers=headers
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_master_ops_status_flow_requires_tracking_and_timestamps(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    order, sub_order = make_order(db_session, shop, variant, status=SubOrderStatus.PAID)

    packed = set_status(client, headers, sub_order.id, status="packed")
    assert packed["status"] == "packed"

    no_tracking = client.patch(
        f"/api/master/orders/{sub_order.id}/status", json={"status": "shipped"}, headers=headers
    )
    assert no_tracking.status_code == 422
    blank_tracking = client.patch(
        f"/api/master/orders/{sub_order.id}/status",
        json={"status": "shipped", "tracking_carrier": "  ", "tracking_number": " "},
        headers=headers,
    )
    assert blank_tracking.status_code == 422

    shipped = set_status(
        client,
        headers,
        sub_order.id,
        status="shipped",
        tracking_carrier="DHL",
        tracking_number="DE123456789",
    )
    assert shipped["status"] == "shipped"
    assert shipped["tracking_carrier"] == "DHL"
    assert shipped["tracking_number"] == "DE123456789"
    assert shipped["shipped_at"] is not None
    assert shipped["order_number"] == order.order_number
    assert shipped["shipping_address"]["city"] == "Berlin"
    assert shipped["items"][0]["quantity"] == 1

    delivered = set_status(client, headers, sub_order.id, status="delivered")
    assert delivered["status"] == "delivered"
    assert delivered["delivered_at"] is not None

    completed = set_status(client, headers, sub_order.id, status="completed")
    assert completed["status"] == "completed"

    backwards = client.patch(
        f"/api/master/orders/{sub_order.id}/status", json={"status": "packed"}, headers=headers
    )
    assert backwards.status_code == 409


def test_master_ops_rejects_illegal_transitions(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    _, pending = make_order(db_session, shop, variant, status=SubOrderStatus.PENDING_PAYMENT)
    _, paid = make_order(db_session, shop, variant, status=SubOrderStatus.PAID)

    shipped_pending = client.patch(
        f"/api/master/orders/{pending.id}/status",
        json={"status": "shipped", "tracking_carrier": "DHL", "tracking_number": "DE1"},
        headers=headers,
    )
    assert shipped_pending.status_code == 409

    skipped_packing = client.patch(
        f"/api/master/orders/{paid.id}/status",
        json={"status": "shipped", "tracking_carrier": "DHL", "tracking_number": "DE2"},
        headers=headers,
    )
    assert skipped_packing.status_code == 409


def test_master_ops_foreign_sub_order_and_role_gates(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    make_order(db_session, shop, variant, status=SubOrderStatus.PAID)

    rival_headers, rival_shop = master_with_shop(client, db_session)
    _, rival_variant = make_product(db_session, rival_shop)
    _, rival = make_order(db_session, rival_shop, rival_variant, status=SubOrderStatus.PAID)

    assert (
        client.patch(
            f"/api/master/orders/{rival.id}/status",
            json={"status": "packed"},
            headers=rival_headers,
        ).status_code
        == 200
    )
    cross_tenant = client.patch(
        f"/api/master/orders/{rival.id}/status",
        json={"status": "shipped", "tracking_carrier": "DHL", "tracking_number": "DE9"},
        headers=headers,
    )
    assert cross_tenant.status_code == 404

    buyer_headers = register_headers(client, db_session, role=UserRole.BUYER)
    assert client.get("/api/master/orders", headers=buyer_headers).status_code == 403
    assert (
        client.post(
            "/api/master/payouts", json={"amount": "1.00"}, headers=buyer_headers
        ).status_code
        == 403
    )

    shopless_headers = register_headers(client, db_session)
    assert client.get("/api/master/finance", headers=shopless_headers).status_code == 404
    assert client.get("/api/master/orders", headers=shopless_headers).status_code == 404


def test_master_ops_cancel_paid_sub_order_restocks_variant(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    product, variant = make_product(db_session, shop, stock=0)
    _, sub_order = make_order(db_session, shop, variant, status=SubOrderStatus.PAID, quantity=2)

    cancelled = set_status(client, headers, sub_order.id, status="cancelled")
    assert cancelled["status"] == "cancelled"

    db_session.refresh(variant)
    db_session.refresh(product)
    assert variant.stock == 2
    assert product.stock == 2
    assert product.price == Decimal("20.00")


def test_master_ops_lists_only_own_sub_orders_newest_first(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    _, older = make_order(db_session, shop, variant, status=SubOrderStatus.PAID)
    _, newer = make_order(db_session, shop, variant, status=SubOrderStatus.PACKED)

    _, rival_shop = master_with_shop(client, db_session)
    _, rival_variant = make_product(db_session, rival_shop)
    _, rival = make_order(db_session, rival_shop, rival_variant, status=SubOrderStatus.PAID)

    response = client.get("/api/master/orders", headers=headers)
    assert response.status_code == 200
    rows = response.json()
    assert [row["id"] for row in rows] == [newer.id, older.id]
    assert rows[0]["shipping_address"]["postal_code"] == "10115"
    assert rows[0]["items"][0]["line_total"] == "20.00"
    assert rival.id not in {row["id"] for row in rows}


def test_master_ops_finance_summary_and_payout_requests(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    make_order(db_session, shop, variant, status=SubOrderStatus.PAID)
    make_order(db_session, shop, variant, status=SubOrderStatus.COMPLETED)
    make_order(db_session, shop, variant, status=SubOrderStatus.PENDING_PAYMENT)
    make_order(db_session, shop, variant, status=SubOrderStatus.CANCELLED)

    finance = client.get("/api/master/finance", headers=headers)
    assert finance.status_code == 200
    body = finance.json()
    assert body["total_earned"] == "36.00"
    assert body["total_paid_out"] == "0.00"
    assert body["pending_payouts"] == "0.00"
    assert body["available_balance"] == "36.00"
    assert body["payouts"] == []

    created = client.post(
        "/api/master/payouts",
        json={"amount": "10.00", "payout_method": "bank", "note": "March payout"},
        headers=headers,
    )
    assert created.status_code == 201
    payout = created.json()
    assert payout["status"] == "requested"
    assert payout["currency"] == "EUR"
    assert payout["amount"] == "10.00"
    assert payout["payout_method"] == "bank"
    assert payout["note"] == "March payout"
    assert payout["paid_at"] is None

    after = client.get("/api/master/finance", headers=headers).json()
    assert after["pending_payouts"] == "10.00"
    assert after["available_balance"] == "26.00"
    assert [row["id"] for row in after["payouts"]] == [payout["id"]]

    too_much = client.post(
        "/api/master/payouts", json={"amount": "100.00"}, headers=headers
    )
    assert too_much.status_code == 409
    zero = client.post("/api/master/payouts", json={"amount": "0"}, headers=headers)
    assert zero.status_code == 422


def test_master_ops_analytics_aggregates_events_and_sales(
    client: TestClient, db_session: Session
) -> None:
    headers, shop = master_with_shop(client, db_session)
    product, variant = make_product(db_session, shop, stock=5)
    product.views_count = 4
    product.likes_count = 2
    db_session.add_all(
        [
            AnalyticsEvent(product_id=product.id, event_type=AnalyticsEventType.ADD_TO_CART.value),
            AnalyticsEvent(product_id=product.id, event_type=AnalyticsEventType.ADD_TO_CART.value),
            AnalyticsEvent(product_id=product.id, event_type=AnalyticsEventType.ADD_TO_CART.value),
            AnalyticsEvent(product_id=product.id, event_type=AnalyticsEventType.VIEW_ITEM.value),
        ]
    )
    make_order(db_session, shop, variant, status=SubOrderStatus.PAID, quantity=2)
    make_order(db_session, shop, variant, status=SubOrderStatus.CANCELLED, quantity=1)

    response = client.get("/api/master/analytics", headers=headers)
    assert response.status_code == 200
    body = response.json()
    assert body["total_views"] == 4
    assert body["total_likes"] == 2
    assert body["total_cart_adds"] == 3
    assert body["total_orders"] == 1
    assert body["total_revenue"] == "40.00"
    assert body["conversion_rate"] == "25.00"

    row = body["products"][0]
    assert row["product_id"] == product.id
    assert row["title"]["en"] == "Blue ceramic mug"
    assert row["cart_adds_count"] == 3
    assert row["units_sold"] == 2
    assert row["revenue"] == "40.00"
