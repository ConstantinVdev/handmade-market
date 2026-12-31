import hashlib
import hmac
import json
import time
from collections.abc import Callable
from decimal import Decimal
from urllib.parse import parse_qs
from uuid import uuid4

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.orders import get_payment_gateway_factory
from app.main import app
from app.models.order import Order, OrderStatus, SubOrder, SubOrderStatus
from app.models.product import Product, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.services.payment_service import (
    ParsedWebhookEvent,
    PaymentGatewayRequestError,
    PaymentProviderNotConfiguredError,
    PaymentGateway,
    PayPalGateway,
    StripeGateway,
    WebhookSignatureError,
    build_payment_gateway,
    process_payment_webhook,
)

PASSWORD = "correct-horse-battery"
STRIPE_WEBHOOK_SECRET = "whsec_test_secret"
FRONTEND_BASE_URL = "http://localhost:3000"
PAYPAL_APPROVE_URL = "https://www.sandbox.paypal.com/checkoutnow?token=PP-ORDER-1"
PAYPAL_HEADERS = {
    "PayPal-Transmission-Id": "transmission-1",
    "PayPal-Transmission-Time": "2026-01-01T00:00:00Z",
    "PayPal-Transmission-Sig": "signature-1",
    "PayPal-Cert-Url": "https://api.paypal.com/cert.pem",
    "PayPal-Auth-Algo": "SHA256withRSA",
}


def transient_order(*, order_id: int = 7, provider: str = "stripe") -> Order:
    order = Order(
        order_number="HM-TEST-0001",
        total_amount=Decimal("49.90"),
        locale="de",
        payment_provider=provider,
        idempotency_key="idem-key-12345678",
    )
    order.id = order_id
    return order


def stripe_session_handler(seen: list[httpx2.Request]) -> Callable[[httpx2.Request], httpx2.Response]:
    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return httpx2.Response(
            200, json={"id": "cs_test_123", "url": "https://checkout.stripe.com/c/pay/cs_test_123"}
        )

    return handler


def paypal_handler(
    *, verify_status: str = "SUCCESS", seen: list[httpx2.Request] | None = None
) -> Callable[[httpx2.Request], httpx2.Response]:
    def handler(request: httpx2.Request) -> httpx2.Response:
        if seen is not None:
            seen.append(request)
        if request.url.path == "/v1/oauth2/token":
            return httpx2.Response(200, json={"access_token": "pp-token"})
        if request.url.path == "/v2/checkout/orders":
            return httpx2.Response(
                201,
                json={
                    "id": "PP-ORDER-1",
                    "links": [
                        {"rel": "self", "href": "https://api.paypal.com/v2/checkout/orders/PP-ORDER-1"},
                        {"rel": "approve", "href": PAYPAL_APPROVE_URL},
                    ],
                },
            )
        if request.url.path == "/v1/notifications/verify-webhook-signature":
            return httpx2.Response(200, json={"verification_status": verify_status})
        return httpx2.Response(404)

    return handler


def stripe_gateway(
    handler: Callable[[httpx2.Request], httpx2.Response],
) -> StripeGateway:
    return StripeGateway(
        secret_key="sk_test_key",
        webhook_secret=STRIPE_WEBHOOK_SECRET,
        frontend_base_url=FRONTEND_BASE_URL,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )


def paypal_gateway(
    handler: Callable[[httpx2.Request], httpx2.Response],
) -> PayPalGateway:
    return PayPalGateway(
        client_id="paypal-client",
        client_secret="paypal-secret",
        webhook_id="paypal-webhook-id",
        api_base="https://api-m.sandbox.paypal.com",
        frontend_base_url=FRONTEND_BASE_URL,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )


def override_gateway(gateway: PaymentGateway) -> None:
    """Route every provider name to one test gateway."""
    app.dependency_overrides[get_payment_gateway_factory] = lambda: (lambda provider: gateway)


def stripe_signature(
    payload: bytes, *, secret: str = STRIPE_WEBHOOK_SECRET, timestamp: int | None = None
) -> str:
    moment = int(time.time()) if timestamp is None else timestamp
    signed = f"{moment}.".encode("utf-8") + payload
    digest = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()
    return f"t={moment},v1={digest}"


def stripe_paid_payload(order_id: int, session_id: str, event_id: str) -> bytes:
    return json.dumps(
        {
            "id": event_id,
            "type": "checkout.session.completed",
            "data": {
                "object": {
                    "id": session_id,
                    "payment_status": "paid",
                    "metadata": {"order_id": str(order_id)},
                }
            },
        }
    ).encode("utf-8")


def paypal_paid_payload(order_id: int, event_id: str) -> bytes:
    return json.dumps(
        {
            "id": event_id,
            "event_type": "PAYMENT.CAPTURE.COMPLETED",
            "resource": {
                "id": "CAPTURE-1",
                "custom_id": str(order_id),
                "supplementary_data": {"related_ids": {"order_id": "PP-ORDER-1"}},
            },
        }
    ).encode("utf-8")


def register_buyer(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/api/auth/register",
        json={
            "email": f"payer-{uuid4().hex}@example.com",
            "password": PASSWORD,
            "gdpr_accepted": True,
        },
    )
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def make_offer(session: Session, *, price: str = "49.90", name: str = "Keramikwerkstatt") -> ProductVariant:
    owner = User(email=f"maker-{uuid4().hex}@example.com", role=UserRole.MASTER)
    session.add(owner)
    session.flush()
    shop = Shop(user_id=owner.id, slug=f"shop-{uuid4().hex[:12]}", name=name)
    session.add(shop)
    session.flush()
    product = Product(
        shop_id=shop.id,
        slug=f"mug-{uuid4().hex[:12]}",
        title={"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal(price),
        stock=1,
        is_unique=True,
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
        stock=1,
        is_default=True,
    )
    session.add(variant)
    session.flush()
    return variant


def checkout_payload(variant_id: int, *, provider: str, locale: str = "de") -> dict[str, object]:
    return {
        "items": [{"variant_id": variant_id, "quantity": 1}],
        "shipping_address": {
            "full_name": "Anna Beispiel",
            "street": "Hauptstrasse 1",
            "city": "Berlin",
            "postal_code": "10115",
            "country_code": "DE",
            "phone": "+4915112345678",
        },
        "payment_provider": provider,
        "idempotency_key": uuid4().hex,
        "locale": locale,
    }


def sub_orders_of(session: Session, order_id: int) -> list[SubOrder]:
    return list(session.scalars(select(SubOrder).where(SubOrder.order_id == order_id)))




def test_payment_stripe_gateway_creates_checkout_session() -> None:
    seen: list[httpx2.Request] = []
    gateway = stripe_gateway(stripe_session_handler(seen))
    order = transient_order()

    session = gateway.create_checkout_session(order=order)

    assert session.provider == "stripe"
    assert session.session_id == "cs_test_123"
    assert session.checkout_url == "https://checkout.stripe.com/c/pay/cs_test_123"
    assert len(seen) == 1
    request = seen[0]
    assert request.url.path == "/v1/checkout/sessions"
    assert request.headers["Authorization"] == "Bearer sk_test_key"
    assert request.headers["Idempotency-Key"] == order.idempotency_key
    form = {
        key: values[0] for key, values in parse_qs(request.content.decode("utf-8")).items()
    }
    assert form["line_items[0][price_data][unit_amount]"] == "4990"
    assert form["line_items[0][price_data][currency]"] == "eur"
    assert form["metadata[order_id]"] == "7"
    assert form["success_url"] == f"{FRONTEND_BASE_URL}/de/orders?order_id=7&status=success"
    assert form["cancel_url"] == f"{FRONTEND_BASE_URL}/de/cart?order_id=7&status=cancel"


def test_payment_stripe_gateway_reports_gateway_failure() -> None:
    gateway = stripe_gateway(lambda request: httpx2.Response(500, json={"error": "boom"}))
    with pytest.raises(PaymentGatewayRequestError):
        gateway.create_checkout_session(order=transient_order())

    broken = stripe_gateway(lambda request: httpx2.Response(200, json={"id": "cs_only_id"}))
    with pytest.raises(PaymentGatewayRequestError):
        broken.create_checkout_session(order=transient_order())


def test_payment_paypal_gateway_creates_checkout_session() -> None:
    seen: list[httpx2.Request] = []
    gateway = paypal_gateway(paypal_handler(seen=seen))
    order = transient_order(provider="paypal")

    session = gateway.create_checkout_session(order=order)

    assert session.provider == "paypal"
    assert session.session_id == "PP-ORDER-1"
    assert session.checkout_url == PAYPAL_APPROVE_URL
    orders_requests = [request for request in seen if request.url.path == "/v2/checkout/orders"]
    assert len(orders_requests) == 1
    request = orders_requests[0]
    assert request.headers["Authorization"] == "Bearer pp-token"
    assert request.headers["PayPal-Request-Id"] == order.idempotency_key
    body = json.loads(request.content.decode("utf-8"))
    assert body["intent"] == "CAPTURE"
    unit = body["purchase_units"][0]
    assert unit["custom_id"] == "7"
    assert unit["amount"] == {"currency_code": "EUR", "value": "49.90"}
    assert body["application_context"]["return_url"].startswith(f"{FRONTEND_BASE_URL}/de/orders")


def test_payment_gateway_requires_credentials() -> None:
    with pytest.raises(PaymentProviderNotConfiguredError):
        StripeGateway(secret_key="", webhook_secret="", frontend_base_url=FRONTEND_BASE_URL)
    with pytest.raises(PaymentProviderNotConfiguredError):
        PayPalGateway(
            client_id="",
            client_secret="",
            webhook_id="",
            api_base="https://api-m.sandbox.paypal.com",
            frontend_base_url=FRONTEND_BASE_URL,
        )
    with pytest.raises(PaymentProviderNotConfiguredError):
        build_payment_gateway("bitcoin")


def test_payment_stripe_signature_guard_rejects_stale_and_forged_events() -> None:
    gateway = StripeGateway(
        secret_key="sk_test_key",
        webhook_secret=STRIPE_WEBHOOK_SECRET,
        frontend_base_url=FRONTEND_BASE_URL,
    )
    payload = stripe_paid_payload(7, "cs_test_123", "evt_1")

    event = gateway.parse_webhook(
        payload=payload, headers={"Stripe-Signature": stripe_signature(payload)}
    )
    assert event.provider == "stripe"
    assert event.event_id == "evt_1"
    assert event.order_id == 7
    assert event.payment_session_id == "cs_test_123"
    assert event.is_paid is True

    stale = stripe_signature(payload, timestamp=int(time.time()) - 400)
    with pytest.raises(WebhookSignatureError):
        gateway.parse_webhook(payload=payload, headers={"Stripe-Signature": stale})

    forged = stripe_signature(payload, secret="whsec_attacker")
    with pytest.raises(WebhookSignatureError):
        gateway.parse_webhook(payload=payload, headers={"Stripe-Signature": forged})

    with pytest.raises(WebhookSignatureError):
        gateway.parse_webhook(payload=payload, headers={})


def test_payment_paypal_verify_failure_rejects_webhook() -> None:
    gateway = paypal_gateway(paypal_handler(verify_status="FAILURE"))
    payload = paypal_paid_payload(7, "WH-1")
    with pytest.raises(WebhookSignatureError):
        gateway.parse_webhook(payload=payload, headers=PAYPAL_HEADERS)
    with pytest.raises(WebhookSignatureError):
        gateway.parse_webhook(payload=payload, headers={})


def test_payment_stripe_checkout_and_webhook_settle_order(
    client: TestClient, db_session: Session
) -> None:
    variant = make_offer(db_session)
    db_session.commit()
    headers = register_buyer(client)
    override_gateway(stripe_gateway(stripe_session_handler([])))

    created = client.post(
        "/api/checkout", json=checkout_payload(variant.id, provider="stripe"), headers=headers
    )
    assert created.status_code == 201, created.text
    body = created.json()
    order_id = body["order"]["id"]
    assert body["checkout_url"] == "https://checkout.stripe.com/c/pay/cs_test_123"
    assert body["order"]["status"] == OrderStatus.PENDING_PAYMENT.value
    assert body["order"]["payment_provider"] == "stripe"
    sub_order = body["order"]["sub_orders"][0]
    assert sub_order["shop_name"] == "Keramikwerkstatt"
    assert sub_order["shop_slug"].startswith("shop-")
    assert sub_order["items"][0]["title_snapshot"]["de"] == "Blaue Keramiktasse"
    stored = db_session.get(Order, order_id)
    assert stored is not None
    assert stored.payment_session_id == "cs_test_123"

    payload = stripe_paid_payload(order_id, "cs_test_123", f"evt_{uuid4().hex}")
    signed = stripe_signature(payload)
    delivered = client.post("/api/webhooks/stripe", content=payload, headers={"Stripe-Signature": signed})
    assert delivered.status_code == 200, delivered.text
    assert delivered.json() == {"status": "processed"}
    paid = db_session.get(Order, order_id)
    assert paid is not None
    assert paid.status == OrderStatus.PAID.value
    assert paid.paid_at is not None
    assert [sub.status for sub in sub_orders_of(db_session, order_id)] == [
        SubOrderStatus.PAID.value
    ]

    duplicate = client.post("/api/webhooks/stripe", content=payload, headers={"Stripe-Signature": signed})
    assert duplicate.status_code == 200
    assert duplicate.json() == {"status": "duplicate"}
    assert db_session.get(Order, order_id).status == OrderStatus.PAID.value


def test_payment_stripe_webhook_rejects_invalid_signature(
    client: TestClient, db_session: Session
) -> None:
    variant = make_offer(db_session)
    db_session.commit()
    headers = register_buyer(client)
    override_gateway(stripe_gateway(stripe_session_handler([])))
    created = client.post(
        "/api/checkout", json=checkout_payload(variant.id, provider="stripe"), headers=headers
    )
    assert created.status_code == 201, created.text
    order_id = created.json()["order"]["id"]

    payload = stripe_paid_payload(order_id, "cs_test_123", f"evt_{uuid4().hex}")
    forged = stripe_signature(payload, secret="whsec_attacker")
    rejected = client.post("/api/webhooks/stripe", content=payload, headers={"Stripe-Signature": forged})
    assert rejected.status_code == 400
    assert rejected.json()["detail"] == "Invalid webhook signature"

    unsigned = client.post("/api/webhooks/stripe", content=payload)
    assert unsigned.status_code == 400
    assert db_session.get(Order, order_id).status == OrderStatus.PENDING_PAYMENT.value


def test_payment_paypal_webhook_settles_order_through_verify_api(
    client: TestClient, db_session: Session
) -> None:
    variant = make_offer(db_session)
    db_session.commit()
    headers = register_buyer(client)
    seen: list[httpx2.Request] = []
    override_gateway(paypal_gateway(paypal_handler(seen=seen)))

    created = client.post(
        "/api/checkout", json=checkout_payload(variant.id, provider="paypal"), headers=headers
    )
    assert created.status_code == 201, created.text
    order_id = created.json()["order"]["id"]
    assert created.json()["checkout_url"] == PAYPAL_APPROVE_URL
    assert db_session.get(Order, order_id).payment_session_id == "PP-ORDER-1"

    payload = paypal_paid_payload(order_id, f"WH-{uuid4().hex}")
    delivered = client.post("/api/webhooks/paypal", content=payload, headers=PAYPAL_HEADERS)
    assert delivered.status_code == 200, delivered.text
    assert delivered.json() == {"status": "processed"}
    verify_requests = [
        request for request in seen if request.url.path == "/v1/notifications/verify-webhook-signature"
    ]
    assert len(verify_requests) == 1
    verified = json.loads(verify_requests[0].content.decode("utf-8"))
    assert verified["webhook_id"] == "paypal-webhook-id"
    assert verified["transmission_id"] == "transmission-1"
    paid = db_session.get(Order, order_id)
    assert paid is not None
    assert paid.status == OrderStatus.PAID.value
    assert paid.payment_session_id == "PP-ORDER-1"
    assert sub_orders_of(db_session, order_id)[0].status == SubOrderStatus.PAID.value

    duplicate = client.post("/api/webhooks/paypal", content=payload, headers=PAYPAL_HEADERS)
    assert duplicate.status_code == 200
    assert duplicate.json() == {"status": "duplicate"}



def test_payment_orders_api_lists_own_orders_and_hides_foreign_orders(
    client: TestClient, db_session: Session
) -> None:
    variant = make_offer(db_session)
    db_session.commit()
    buyer = register_buyer(client)
    stranger = register_buyer(client)
    override_gateway(stripe_gateway(stripe_session_handler([])))
    created = client.post(
        "/api/checkout", json=checkout_payload(variant.id, provider="stripe"), headers=buyer
    )
    assert created.status_code == 201, created.text
    order_id = created.json()["order"]["id"]

    mine = client.get("/api/orders/my", headers=buyer)
    assert mine.status_code == 200
    listed = mine.json()
    assert [item["id"] for item in listed] == [order_id]
    assert listed[0]["sub_orders"][0]["shop_name"] == "Keramikwerkstatt"
    assert listed[0]["shipping_address"]["city"] == "Berlin"

    detail = client.get(f"/api/orders/{order_id}", headers=buyer)
    assert detail.status_code == 200
    assert detail.json()["order_number"].startswith("HM-")

    assert client.get(f"/api/orders/{order_id}", headers=stranger).status_code == 404
    assert client.get("/api/orders/my", headers=stranger).json() == []
    assert client.get("/api/orders/my").status_code == 401


def test_payment_webhook_ignores_unpaid_and_unknown_events(db_session: Session) -> None:
    unpaid = ParsedWebhookEvent(
        provider="stripe",
        event_id=f"evt_{uuid4().hex}",
        event_type="checkout.session.completed",
        order_id=None,
        payment_session_id=None,
        is_paid=False,
    )
    assert process_payment_webhook(db_session, unpaid) == "ignored"

    unknown_order = ParsedWebhookEvent(
        provider="stripe",
        event_id=f"evt_{uuid4().hex}",
        event_type="checkout.session.completed",
        order_id=999_999_999,
        payment_session_id="cs_unknown",
        is_paid=True,
    )
    assert process_payment_webhook(db_session, unknown_order) == "ignored"

