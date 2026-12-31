from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.operations import AuditLog
from app.models.order import Order, OrderItem, PaymentProvider, SubOrder, SubOrderStatus
from app.models.product import Product, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.services.order_service import get_effective_commission_rate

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


def register_user(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.BUYER
) -> tuple[dict[str, str], User]:
    email = f"rma-{uuid4().hex}@example.com"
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
        "/api/shops/me",
        json={"slug": slug, "name": "Keramikwerkstatt"},
        headers=headers,
    )
    assert response.status_code == 200, response.text
    shop = db_session.scalar(select(Shop).where(Shop.slug == slug))
    assert shop is not None
    return headers, shop


def make_product(
    session: Session, shop: Shop, *, price: str = "20.00", stock: int = 0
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
    buyer: User,
    quantity: int = 1,
    delivered_at: datetime | None = None,
    shipped_at: datetime | None = None,
) -> tuple[Order, SubOrder]:
    unit_price = Decimal(variant.price)
    total = unit_price * quantity
    order = Order(
        order_number=f"ORD-{uuid4().hex[:8].upper()}",
        buyer_id=buyer.id,
        total_amount=total,
        payment_provider=PaymentProvider.STRIPE.value,
        idempotency_key=uuid4().hex,
        shipping_address=dict(SHIPPING_ADDRESS),
        paid_at=datetime.now(timezone.utc),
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
        shipped_at=shipped_at,
        delivered_at=delivered_at,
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


def days_ago(days: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days)


def test_admin_return_request_and_refund_with_restock(
    client: TestClient, db_session: Session
) -> None:
    admin_headers, admin = register_user(client, db_session, role=UserRole.SUPERADMIN)
    master_headers, shop = master_with_shop(client, db_session)
    product, variant = make_product(db_session, shop, stock=0)
    buyer_headers, buyer = register_user(client, db_session)
    _, sub_order = make_order(
        db_session,
        shop,
        variant,
        status=SubOrderStatus.DELIVERED,
        buyer=buyer,
        delivered_at=days_ago(2),
    )

    before = client.get("/api/master/finance", headers=master_headers).json()
    assert before["total_earned"] == "18.00"

    created = client.post(
        f"/api/orders/sub-orders/{sub_order.id}/return",
        json={"reason": "damaged", "comment": "  Crushed in transit  "},
        headers=buyer_headers,
    )
    assert created.status_code == 201, created.text
    request_body = created.json()
    assert request_body["status"] == "requested"
    assert request_body["sub_order_id"] == sub_order.id
    assert request_body["buyer_id"] == buyer.id
    assert request_body["reason"] == "damaged"
    assert request_body["comment"] == "Crushed in transit"
    assert request_body["refund_amount"] == "20.00"
    assert request_body["restock_items"] is False
    assert request_body["resolved_at"] is None

    db_session.refresh(sub_order)
    assert sub_order.status == SubOrderStatus.RETURN_REQUESTED.value

    pending = client.get("/api/admin/returns", headers=admin_headers)
    assert pending.status_code == 200
    assert [row["id"] for row in pending.json()] == [request_body["id"]]

    resolved = client.patch(
        f"/api/admin/returns/{request_body['id']}",
        json={"action": "refund", "restock_items": True},
        headers=admin_headers,
    )
    assert resolved.status_code == 200, resolved.text
    resolved_body = resolved.json()
    assert resolved_body["status"] == "refunded"
    assert resolved_body["restock_items"] is True
    assert resolved_body["resolved_at"] is not None

    db_session.refresh(sub_order)
    db_session.refresh(variant)
    db_session.refresh(product)
    assert sub_order.status == SubOrderStatus.REFUNDED.value
    assert variant.stock == 1
    assert product.stock == 1

    after = client.get("/api/master/finance", headers=master_headers).json()
    assert after["total_earned"] == "0.00"
    assert after["available_balance"] == "0.00"

    twice = client.patch(
        f"/api/admin/returns/{request_body['id']}",
        json={"action": "reject"},
        headers=admin_headers,
    )
    assert twice.status_code == 409

    missing = client.patch(
        "/api/admin/returns/999999999", json={"action": "refund"}, headers=admin_headers
    )
    assert missing.status_code == 404

    audit = db_session.scalars(
        select(AuditLog).where(AuditLog.action == "return.refunded").order_by(AuditLog.id)
    )
    entries = list(audit)
    assert [entry.target_id for entry in entries] == [str(request_body["id"])]
    assert entries[0].actor_id == admin.id
    assert entries[0].details["restock_items"] is True


def test_admin_return_request_rejects_expired_window(
    client: TestClient, db_session: Session
) -> None:
    admin_headers, _ = register_user(client, db_session, role=UserRole.SUPERADMIN)
    _, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    buyer_headers, buyer = register_user(client, db_session)
    _, late_delivery = make_order(
        db_session,
        shop,
        variant,
        status=SubOrderStatus.DELIVERED,
        buyer=buyer,
        delivered_at=days_ago(20),
    )
    _, late_shipment = make_order(
        db_session,
        shop,
        variant,
        status=SubOrderStatus.SHIPPED,
        buyer=buyer,
        shipped_at=days_ago(15),
    )

    for sub_order in (late_delivery, late_shipment):
        response = client.post(
            f"/api/orders/sub-orders/{sub_order.id}/return",
            json={"reason": "damaged"},
            headers=buyer_headers,
        )
        assert response.status_code == 409, response.text
        db_session.refresh(sub_order)
        assert sub_order.status != SubOrderStatus.RETURN_REQUESTED.value

    assert client.get("/api/admin/returns", headers=admin_headers).json() == []


def test_admin_return_request_rejects_unpaid_and_foreign_sub_orders(
    client: TestClient, db_session: Session
) -> None:
    _, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    buyer_headers, buyer = register_user(client, db_session)
    _, unpaid = make_order(
        db_session, shop, variant, status=SubOrderStatus.PAID, buyer=buyer
    )
    _, delivered = make_order(
        db_session,
        shop,
        variant,
        status=SubOrderStatus.DELIVERED,
        buyer=buyer,
        delivered_at=days_ago(1),
    )
    rival_headers, _ = register_user(client, db_session)

    unpaid_response = client.post(
        f"/api/orders/sub-orders/{unpaid.id}/return",
        json={"reason": "not_needed"},
        headers=buyer_headers,
    )
    assert unpaid_response.status_code == 409

    foreign_response = client.post(
        f"/api/orders/sub-orders/{delivered.id}/return",
        json={"reason": "not_needed"},
        headers=rival_headers,
    )
    assert foreign_response.status_code == 404

    guest_response = client.post(
        f"/api/orders/sub-orders/{delivered.id}/return", json={"reason": "not_needed"}
    )
    assert guest_response.status_code == 401

    accepted = client.post(
        f"/api/orders/sub-orders/{delivered.id}/return",
        json={"reason": "not_needed"},
        headers=buyer_headers,
    )
    assert accepted.status_code == 201


def test_admin_return_rejection_restores_delivered_status(
    client: TestClient, db_session: Session
) -> None:
    admin_headers, _ = register_user(client, db_session, role=UserRole.SUPERADMIN)
    _, shop = master_with_shop(client, db_session)
    product, variant = make_product(db_session, shop, stock=0)
    buyer_headers, buyer = register_user(client, db_session)
    _, sub_order = make_order(
        db_session,
        shop,
        variant,
        status=SubOrderStatus.DELIVERED,
        buyer=buyer,
        delivered_at=days_ago(3),
    )

    requested = client.post(
        f"/api/orders/sub-orders/{sub_order.id}/return",
        json={"reason": "wrong_size"},
        headers=buyer_headers,
    )
    return_id = requested.json()["id"]
    rejected = client.patch(
        f"/api/admin/returns/{return_id}",
        json={"action": "reject", "restock_items": True},
        headers=admin_headers,
    )
    assert rejected.status_code == 200, rejected.text
    body = rejected.json()
    assert body["status"] == "rejected"
    assert body["restock_items"] is False
    assert body["resolved_at"] is not None

    db_session.refresh(sub_order)
    db_session.refresh(variant)
    db_session.refresh(product)
    assert sub_order.status == SubOrderStatus.DELIVERED.value
    assert variant.stock == 0
    assert product.stock == 0

    repeat = client.post(
        f"/api/orders/sub-orders/{sub_order.id}/return",
        json={"reason": "wrong_size"},
        headers=buyer_headers,
    )
    assert repeat.status_code == 409


def test_admin_payout_resolution_pay_and_reject(
    client: TestClient, db_session: Session
) -> None:
    admin_headers, _ = register_user(client, db_session, role=UserRole.SUPERADMIN)
    master_headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop)
    _, buyer = register_user(client, db_session)
    make_order(db_session, shop, variant, status=SubOrderStatus.COMPLETED, buyer=buyer)

    first = client.post(
        "/api/master/payouts", json={"amount": "10.00", "payout_method": "bank"}, headers=master_headers
    )
    second = client.post("/api/master/payouts", json={"amount": "5.00"}, headers=master_headers)
    assert first.status_code == 201 and second.status_code == 201
    first_id = first.json()["id"]
    second_id = second.json()["id"]

    listed = client.get("/api/admin/payouts", headers=admin_headers)
    assert listed.status_code == 200
    assert [row["id"] for row in listed.json()] == [second_id, first_id]

    paid = client.patch(
        f"/api/admin/payouts/{first_id}",
        json={"action": "pay", "reference": "PAYPAL-TXN-42", "note": "Sent via PayPal"},
        headers=admin_headers,
    )
    assert paid.status_code == 200, paid.text
    paid_body = paid.json()
    assert paid_body["status"] == "paid"
    assert paid_body["reference"] == "PAYPAL-TXN-42"
    assert paid_body["note"] == "Sent via PayPal"
    assert paid_body["paid_at"] is not None

    rejected = client.patch(
        f"/api/admin/payouts/{second_id}",
        json={"action": "reject", "note": "Wrong IBAN"},
        headers=admin_headers,
    )
    assert rejected.status_code == 200, rejected.text
    rejected_body = rejected.json()
    assert rejected_body["status"] == "rejected"
    assert rejected_body["paid_at"] is None
    assert rejected_body["note"] == "Wrong IBAN"

    twice = client.patch(
        f"/api/admin/payouts/{first_id}", json={"action": "reject"}, headers=admin_headers
    )
    assert twice.status_code == 409
    missing = client.patch(
        "/api/admin/payouts/999999999", json={"action": "pay"}, headers=admin_headers
    )
    assert missing.status_code == 404

    finance = client.get("/api/master/finance", headers=master_headers).json()
    assert finance["total_paid_out"] == "10.00"
    assert finance["pending_payouts"] == "0.00"
    assert finance["available_balance"] == "8.00"


def test_admin_updates_platform_and_shop_commission(
    client: TestClient, db_session: Session
) -> None:
    admin_headers, _ = register_user(client, db_session, role=UserRole.SUPERADMIN)
    _, shop = master_with_shop(client, db_session)
    _, rival_shop = master_with_shop(client, db_session)

    settings = client.get("/api/admin/settings", headers=admin_headers)
    assert settings.status_code == 200
    assert set(settings.json()) == {"default_commission_rate", "updated_at"}

    patched = client.patch(
        "/api/admin/settings",
        json={"default_commission_rate": "7.50"},
        headers=admin_headers,
    )
    assert patched.status_code == 200, patched.text
    assert patched.json()["default_commission_rate"] == "7.50"

    out_of_range = client.patch(
        "/api/admin/settings",
        json={"default_commission_rate": "150.00"},
        headers=admin_headers,
    )
    assert out_of_range.status_code == 422

    shops = client.get("/api/admin/shops", headers=admin_headers)
    assert shops.status_code == 200
    shop_ids = {row["id"] for row in shops.json()}
    assert {shop.id, rival_shop.id} <= shop_ids

    updated = client.patch(
        f"/api/admin/shops/{shop.id}",
        json={"is_verified": True, "custom_commission_rate": "5.00"},
        headers=admin_headers,
    )
    assert updated.status_code == 200, updated.text
    body = updated.json()
    assert body["is_verified"] is True
    assert body["custom_commission_rate"] == "5.00"
    assert body["slug"] == shop.slug
    assert body["name"] == "Keramikwerkstatt"
    assert body["user_id"] == shop.user_id

    db_session.refresh(shop)
    assert shop.is_verified is True
    assert shop.custom_commission_rate == Decimal("5.00")
    assert get_effective_commission_rate(db_session, shop) == Decimal("5.00")

    cleared = client.patch(
        f"/api/admin/shops/{shop.id}",
        json={"clear_custom_commission": True},
        headers=admin_headers,
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["custom_commission_rate"] is None
    assert cleared.json()["is_verified"] is True

    db_session.refresh(shop)
    assert shop.custom_commission_rate is None
    assert get_effective_commission_rate(db_session, shop) == Decimal("7.50")

    unverified = client.patch(
        f"/api/admin/shops/{rival_shop.id}", json={"is_verified": False}, headers=admin_headers
    )
    assert unverified.status_code == 200
    assert unverified.json()["is_verified"] is False

    missing = client.patch(
        "/api/admin/shops/999999999", json={"is_verified": True}, headers=admin_headers
    )
    assert missing.status_code == 404


def test_admin_endpoints_require_superadmin(client: TestClient, db_session: Session) -> None:
    master_headers, shop = master_with_shop(client, db_session)
    buyer_headers, _ = register_user(client, db_session)

    assert client.get("/api/admin/settings").status_code == 401
    assert client.get("/api/admin/audit-logs").status_code == 401

    for headers in (master_headers, buyer_headers):
        assert client.get("/api/admin/settings", headers=headers).status_code == 403
        assert client.get("/api/admin/shops", headers=headers).status_code == 403
        assert client.get("/api/admin/payouts", headers=headers).status_code == 403
        assert client.get("/api/admin/returns", headers=headers).status_code == 403
        assert client.get("/api/admin/audit-logs", headers=headers).status_code == 403
        assert (
            client.patch(
                "/api/admin/settings",
                json={"default_commission_rate": "5.00"},
                headers=headers,
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/admin/shops/{shop.id}", json={"is_verified": True}, headers=headers
            ).status_code
            == 403
        )
        assert (
            client.patch(
                "/api/admin/payouts/1", json={"action": "pay"}, headers=headers
            ).status_code
            == 403
        )
        assert (
            client.patch(
                "/api/admin/returns/1", json={"action": "refund"}, headers=headers
            ).status_code
            == 403
        )


def test_admin_audit_logs_capture_critical_actions(
    client: TestClient, db_session: Session
) -> None:
    admin_headers, admin = register_user(client, db_session, role=UserRole.SUPERADMIN)
    master_headers, shop = master_with_shop(client, db_session)
    _, variant = make_product(db_session, shop, stock=0)
    buyer_headers, buyer = register_user(client, db_session)
    _, sub_order = make_order(
        db_session,
        shop,
        variant,
        status=SubOrderStatus.COMPLETED,
        buyer=buyer,
        delivered_at=days_ago(1),
    )

    assert (
        client.patch(
            "/api/admin/settings",
            json={"default_commission_rate": "8.00"},
            headers=admin_headers,
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/admin/shops/{shop.id}",
            json={"is_verified": True, "custom_commission_rate": "6.00"},
            headers=admin_headers,
        ).status_code
        == 200
    )
    payout = client.post(
        "/api/master/payouts", json={"amount": "5.00"}, headers=master_headers
    ).json()
    assert (
        client.patch(
            f"/api/admin/payouts/{payout['id']}",
            json={"action": "pay", "reference": "PAYPAL-2026-01"},
            headers=admin_headers,
        ).status_code
        == 200
    )
    return_request = client.post(
        f"/api/orders/sub-orders/{sub_order.id}/return",
        json={"reason": "damaged"},
        headers=buyer_headers,
    ).json()
    assert (
        client.patch(
            f"/api/admin/returns/{return_request['id']}",
            json={"action": "refund", "restock_items": True},
            headers=admin_headers,
        ).status_code
        == 200
    )

    response = client.get("/api/admin/audit-logs", headers=admin_headers)
    assert response.status_code == 200
    rows = response.json()
    by_action = {row["action"]: row for row in rows}
    expected = {
        "platform_settings.commission_rate_updated",
        "shop.verified",
        "shop.commission_rate_updated",
        "payout.marked_paid",
        "return.requested",
        "return.refunded",
    }
    assert expected <= set(by_action)

    assert by_action["platform_settings.commission_rate_updated"]["details"]["to"] == "8.00"
    assert by_action["platform_settings.commission_rate_updated"]["actor_id"] == admin.id
    assert by_action["shop.verified"]["target_type"] == "shop"
    assert by_action["shop.verified"]["target_id"] == str(shop.id)
    assert by_action["shop.commission_rate_updated"]["details"]["to"] == "6.00"
    assert by_action["payout.marked_paid"]["details"]["reference"] == "PAYPAL-2026-01"
    assert by_action["return.requested"]["actor_id"] == buyer.id
    assert by_action["return.requested"]["target_id"] == str(return_request["id"])
    assert by_action["return.refunded"]["details"]["restock_items"] is True
    assert all(row["created_at"] for row in rows)

    limited = client.get("/api/admin/audit-logs?limit=2", headers=admin_headers)
    assert limited.status_code == 200
    assert len(limited.json()) == 2
    assert client.get("/api/admin/audit-logs?limit=0", headers=admin_headers).status_code == 422

    stored = list(
        db_session.scalars(
            select(AuditLog).where(AuditLog.action == "return.refunded").order_by(AuditLog.id)
        )
    )
    assert [entry.target_id for entry in stored] == [str(return_request["id"])]

