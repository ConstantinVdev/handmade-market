import hashlib
import hmac
import json
import re
import time
import zlib
from base64 import a85decode
from decimal import Decimal
from uuid import uuid4

import httpx2
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.orders import get_payment_gateway_factory
from app.main import app
from app.models.operations import ReturnStatus
from app.models.order import Order, OrderItem, OrderStatus, SubOrder, WebhookEvent
from app.models.product import Product, ProductImage, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.services import order_service
from app.services.payment_service import StripeGateway

PASSWORD = "correct-horse-battery"
STRIPE_WEBHOOK_SECRET = "whsec_test_secret"
FRONTEND_BASE_URL = "http://localhost:3000"
TEST_SESSION_ID = "cs_audit_session"
XSS_PAYLOAD = '<script>alert("xss")</script> & < > "'
CLEAN_ADDRESS = {
    "full_name": "Anna Beispiel",
    "street": "Hauptstrasse 1",
    "city": "Berlin",
    "postal_code": "10115",
    "country_code": "DE",
    "phone": "+4915112345678",
}
DIRTY_ADDRESS = {
    "full_name": XSS_PAYLOAD,
    "street": 'Привет & <b>Straße</b> "Zürich"',
    "city": "München <i>Остров</i>",
    "postal_code": "10115",
    "country_code": "de",
    "phone": "+4915112345678",
}
RETURN_REASON = "Item arrived cracked"


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.BUYER
) -> dict[str, str]:
    email = f"audit-{uuid4().hex}@example.com"
    response = client.post(
        "/api/auth/register",
        json={"email": email, "password": PASSWORD, "gdpr_accepted": True},
    )
    assert response.status_code == 201, response.text
    if role is not UserRole.BUYER:
        user = db_session.scalar(select(User).where(User.email == email))
        assert user is not None
        user.role = role
        db_session.commit()
    return auth_header(response.json()["access_token"])


def master_with_shop(client: TestClient, db_session: Session) -> tuple[dict[str, str], Shop]:
    headers = register(client, db_session, role=UserRole.MASTER)
    slug = f"shop-{uuid4().hex[:12]}"
    response = client.put(
        "/api/shops/me", json={"slug": slug, "name": "Keramikwerkstatt"}, headers=headers
    )
    assert response.status_code == 200, response.text
    shop = db_session.scalar(select(Shop).where(Shop.slug == slug))
    assert shop is not None
    return headers, shop


def publish_product(
    client: TestClient,
    headers: dict[str, str],
    *,
    title: dict[str, str] | None = None,
    description: dict[str, str] | None = None,
    price: str = "49.90",
    stock: int = 1,
    is_unique: bool = True,
) -> tuple[int, int]:
    """Create a product through the master API and return (product_id, variant_id)."""
    payload = {
        "slug": f"audit-{uuid4().hex[:12]}",
        "title": title or {"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        "description": description or {"en": "Hand-thrown stoneware"},
        "price": price,
        "stock": stock,
        "is_unique": is_unique,
        "is_published": True,
    }
    response = client.post("/api/master/products", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    body = response.json()
    return int(body["id"]), int(body["variants"][0]["id"])


def install_stripe_gateway() -> None:
    """Route Stripe calls to an in-memory transport so checkout never touches the network."""

    def handler(_request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(
            200,
            json={
                "id": TEST_SESSION_ID,
                "url": f"https://checkout.stripe.com/c/pay/{TEST_SESSION_ID}",
            },
        )

    gateway = StripeGateway(
        secret_key="sk_test_key",
        webhook_secret=STRIPE_WEBHOOK_SECRET,
        frontend_base_url=FRONTEND_BASE_URL,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )
    app.dependency_overrides[get_payment_gateway_factory] = lambda: (lambda provider: gateway)


def checkout(
    client: TestClient,
    headers: dict[str, str],
    variant_id: int,
    *,
    address: dict[str, str] | None = None,
    locale: str = "en",
) -> httpx2.Response:
    payload = {
        "items": [{"variant_id": variant_id, "quantity": 1}],
        "shipping_address": address or CLEAN_ADDRESS,
        "payment_provider": "stripe",
        "idempotency_key": uuid4().hex,
        "locale": locale,
    }
    return client.post("/api/checkout", json=payload, headers=headers)


def stripe_signature(payload: bytes, *, timestamp: int | None = None) -> str:
    moment = int(time.time()) if timestamp is None else timestamp
    signed = f"{moment}.".encode("utf-8") + payload
    digest = hmac.new(STRIPE_WEBHOOK_SECRET.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return f"t={moment},v1={digest}"


def stripe_paid_payload(order_id: int, event_id: str) -> bytes:
    return json.dumps(
        {
            "id": event_id,
            "type": "checkout.session.completed",
            "data": {
                "object": {
                    "id": TEST_SESSION_ID,
                    "payment_status": "paid",
                    "metadata": {"order_id": str(order_id)},
                }
            },
        }
    ).encode("utf-8")


def deliver_sub_order(
    client: TestClient, master_headers: dict[str, str], sub_order_id: int
) -> None:
    for payload in (
        {"status": "packed"},
        {"status": "shipped", "tracking_carrier": "DHL", "tracking_number": "DE123456789"},
        {"status": "delivered"},
    ):
        response = client.patch(
            f"/api/master/orders/{sub_order_id}/status", json=payload, headers=master_headers
        )
        assert response.status_code == 200, response.text


def pdf_text(pdf_bytes: bytes) -> bytes:
    """Decode reportlab content streams (ASCII85 + Flate) to inspect rendered text."""
    streams = re.findall(rb"stream\r?\n(.*?)endstream", pdf_bytes, re.S)
    return b"".join(zlib.decompress(a85decode(chunk.strip(), adobe=True)) for chunk in streams)


def pdf_without_literals(stream_text: bytes) -> bytes:
    """Drop (...) text strings so only PDF operators remain and markup injections stand out."""
    return re.sub(rb"\((?:\\.|[^\\()])*\)", b"()", stream_text)


def test_security_audit_race_for_unique_item_creates_single_order(
    client: TestClient, db_session: Session
) -> None:
    install_stripe_gateway()
    master_headers, _ = master_with_shop(client, db_session)
    product_id, variant_id = publish_product(client, master_headers, stock=1, is_unique=True)
    first_buyer = register(client, db_session)
    second_buyer = register(client, db_session)

    bought = checkout(client, first_buyer, variant_id)
    assert bought.status_code == 201, bought.text
    order_id = bought.json()["order"]["id"]
    assert bought.json()["order"]["sub_orders"][0]["items"][0]["variant_id"] == variant_id

    rival = checkout(client, second_buyer, variant_id)
    assert rival.status_code == 409, rival.text
    assert rival.json()["detail"] == "Not enough stock left"

    db_session.expire_all()
    variant = db_session.get(ProductVariant, variant_id)
    assert variant is not None
    assert variant.stock == 0
    product = db_session.get(Product, product_id)
    assert product is not None
    assert product.stock == 0
    orders_created = db_session.scalar(
        select(func.count(Order.id))
        .join(SubOrder, SubOrder.order_id == Order.id)
        .join(OrderItem, OrderItem.sub_order_id == SubOrder.id)
        .where(OrderItem.variant_id == variant_id)
    )
    assert orders_created == 1
    stored = db_session.get(Order, order_id)
    assert stored is not None
    assert stored.status == OrderStatus.PENDING_PAYMENT.value


def test_security_audit_blocks_foreign_access_to_invoice_chat_return_and_image(
    client: TestClient, db_session: Session
) -> None:
    install_stripe_gateway()
    master_a_headers, shop_a = master_with_shop(client, db_session)
    product_id, variant_id = publish_product(client, master_a_headers, stock=2, is_unique=False)
    master_b_headers, _ = master_with_shop(client, db_session)
    buyer_a = register(client, db_session)
    buyer_b = register(client, db_session)

    created = checkout(client, buyer_a, variant_id)
    assert created.status_code == 201, created.text
    order = created.json()["order"]
    order_id = order["id"]
    sub_order_id = order["sub_orders"][0]["id"]
    payload = stripe_paid_payload(order_id, f"evt_{uuid4().hex}")
    settled = client.post(
        "/api/webhooks/stripe",
        content=payload,
        headers={"Stripe-Signature": stripe_signature(payload)},
    )
    assert settled.status_code == 200, settled.text
    assert settled.json() == {"status": "processed"}

    own_invoice = client.get(f"/api/orders/{order_id}/invoice.pdf", headers=buyer_a)
    foreign_invoice = client.get(f"/api/orders/{order_id}/invoice.pdf", headers=buyer_b)
    assert own_invoice.status_code == 200
    assert own_invoice.content.startswith(b"%PDF-")
    assert foreign_invoice.status_code == 404

    thread = client.post("/api/chats/threads", json={"shop_slug": shop_a.slug}, headers=buyer_a)
    assert thread.status_code == 201, thread.text
    thread_id = thread.json()["id"]
    own_messages = client.get(f"/api/chats/threads/{thread_id}/messages", headers=buyer_a)
    foreign_messages = client.get(f"/api/chats/threads/{thread_id}/messages", headers=buyer_b)
    assert own_messages.status_code == 200
    assert foreign_messages.status_code == 404

    deliver_sub_order(client, master_a_headers, sub_order_id)
    foreign_return = client.post(
        f"/api/orders/sub-orders/{sub_order_id}/return",
        json={"reason": RETURN_REASON},
        headers=buyer_b,
    )
    assert foreign_return.status_code == 404
    own_return = client.post(
        f"/api/orders/sub-orders/{sub_order_id}/return",
        json={"reason": RETURN_REASON},
        headers=buyer_a,
    )
    assert own_return.status_code == 201, own_return.text

    image = ProductImage(
        product_id=product_id,
        thumb_path=f"products/{product_id}/seed_thumb.webp",
        full_path=f"products/{product_id}/seed_full.webp",
        position=0,
    )
    db_session.add(image)
    db_session.commit()
    image_url = f"/api/master/products/{product_id}/images/{image.id}"
    foreign_delete = client.delete(image_url, headers=master_b_headers)
    assert foreign_delete.status_code == 404
    db_session.expire_all()
    assert db_session.get(ProductImage, image.id) is not None
    own_delete = client.delete(image_url, headers=master_a_headers)
    assert own_delete.status_code == 204
    db_session.expire_all()
    assert db_session.get(ProductImage, image.id) is None


def test_security_audit_triple_webhook_replay_and_double_refund(
    client: TestClient, db_session: Session
) -> None:
    install_stripe_gateway()
    master_headers, _ = master_with_shop(client, db_session)
    _, variant_id = publish_product(client, master_headers, stock=1, is_unique=True)
    buyer = register(client, db_session)
    admin_headers = register(client, db_session, role=UserRole.SUPERADMIN)

    before = client.get("/api/master/finance", headers=master_headers)
    assert before.status_code == 200, before.text
    assert Decimal(str(before.json()["total_earned"])) == Decimal("0.00")

    created = checkout(client, buyer, variant_id)
    assert created.status_code == 201, created.text
    order = created.json()["order"]
    order_id = order["id"]
    sub_order_id = order["sub_orders"][0]["id"]
    payout = Decimal(str(order["sub_orders"][0]["master_payout_amount"]))
    assert payout > 0

    event_id = f"evt_{uuid4().hex}"
    payload = stripe_paid_payload(order_id, event_id)
    signed = {"Stripe-Signature": stripe_signature(payload)}
    replays = [
        client.post("/api/webhooks/stripe", content=payload, headers=signed) for _ in range(3)
    ]
    assert [replay.status_code for replay in replays] == [200, 200, 200]
    assert [replay.json()["status"] for replay in replays] == [
        "processed",
        "duplicate",
        "duplicate",
    ]

    earned = client.get("/api/master/finance", headers=master_headers)
    assert earned.status_code == 200, earned.text
    assert Decimal(str(earned.json()["total_earned"])) == payout
    stored_events = db_session.scalar(
        select(func.count(WebhookEvent.id)).where(WebhookEvent.event_id == event_id)
    )
    assert stored_events == 1

    deliver_sub_order(client, master_headers, sub_order_id)
    requested = client.post(
        f"/api/orders/sub-orders/{sub_order_id}/return",
        json={"reason": RETURN_REASON},
        headers=buyer,
    )
    assert requested.status_code == 201, requested.text
    return_url = f"/api/admin/returns/{requested.json()['id']}"
    refunded = client.patch(return_url, json={"action": "refund"}, headers=admin_headers)
    assert refunded.status_code == 200, refunded.text
    assert refunded.json()["status"] == ReturnStatus.REFUNDED.value
    repeated = client.patch(return_url, json={"action": "refund"}, headers=admin_headers)
    assert repeated.status_code == 409

    db_session.expire_all()
    variant = db_session.get(ProductVariant, variant_id)
    assert variant is not None
    assert variant.stock == 0
    refunded_finance = client.get("/api/master/finance", headers=master_headers)
    assert Decimal(str(refunded_finance.json()["total_earned"])) == Decimal("0.00")


def test_security_audit_invoice_pdf_escapes_dirty_localized_input(
    client: TestClient, db_session: Session
) -> None:
    install_stripe_gateway()
    master_headers, _ = master_with_shop(client, db_session)
    _, variant_id = publish_product(
        client,
        master_headers,
        title={"en": f"Ceramic Зефир {XSS_PAYLOAD}", "de": f"Keramik Ümlaut {XSS_PAYLOAD}"},
        description={"en": XSS_PAYLOAD},
        stock=1,
        is_unique=True,
    )
    buyer = register(client, db_session)

    created = checkout(client, buyer, variant_id, address=DIRTY_ADDRESS, locale="de")
    assert created.status_code == 201, created.text
    order = created.json()["order"]
    assert order["shipping_address"]["full_name"] == XSS_PAYLOAD
    order_service.mark_order_paid(db_session, order["id"])

    response = client.get(f"/api/orders/{order['id']}/invoice.pdf", headers=buyer)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.content.startswith(b"%PDF-")
    assert b"<script" not in response.content
    text = pdf_text(response.content)
    assert b"script" in text
    assert b"<script" not in pdf_without_literals(text)


def test_security_audit_invoice_pdf_tolerates_oversized_unbroken_title(
    client: TestClient, db_session: Session
) -> None:
    install_stripe_gateway()
    master_headers, _ = master_with_shop(client, db_session)
    oversized = f"{'A' * 1000} {'B' * 999}"
    _, variant_id = publish_product(
        client, master_headers, title={"en": oversized, "de": oversized}
    )
    buyer = register(client, db_session)
    created = checkout(client, buyer, variant_id)
    assert created.status_code == 201, created.text
    order_id = created.json()["order"]["id"]
    order_service.mark_order_paid(db_session, order_id)

    response = client.get(f"/api/orders/{order_id}/invoice.pdf", headers=buyer)

    assert response.status_code == 200, response.text
    assert response.content.startswith(b"%PDF-")
