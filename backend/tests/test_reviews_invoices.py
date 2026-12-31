import re
import zlib
from base64 import a85decode
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.order import Order, PaymentProvider, SubOrder, SubOrderStatus
from app.models.product import Product, ProductVariant
from app.models.review import Review
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
from app.services.email_service import (
    EmailOutbox,
    EmailTemplate,
    build_order_confirmation_email,
    build_order_shipped_email,
)
from app.services.master_ops_service import transition_sub_order_status
from app.services.order_service import create_checkout_order, mark_order_paid

PASSWORD = "correct-horse-battery"


def register_buyer(client: TestClient, db_session: Session) -> tuple[dict[str, str], User]:
    email = f"review-{uuid4().hex}@example.com"
    response = client.post(
        "/api/auth/register",
        json={"email": email, "password": PASSWORD, "gdpr_accepted": True},
    )
    assert response.status_code == 201, response.text
    user = db_session.scalar(select(User).where(User.email == email))
    assert user is not None
    return {"Authorization": f"Bearer {response.json()['access_token']}"}, user


def make_master(session: Session, *, legal_name: str, vat_id: str | None) -> tuple[User, Shop]:
    master = User(email=f"atelier-{uuid4().hex}@example.com", role=UserRole.MASTER)
    session.add(master)
    session.flush()
    shop = Shop(
        user_id=master.id,
        slug=f"atelier-{uuid4().hex[:12]}",
        name="Atelier Nord",
        legal_name=legal_name,
        legal_address="Werkstrasse 7, 10115 Berlin",
        vat_id=vat_id,
    )
    session.add(shop)
    session.flush()
    return master, shop


def make_offer(
    session: Session, shop: Shop, *, price: str = "49.90", stock: int = 2
) -> tuple[Product, ProductVariant]:
    product = Product(
        shop_id=shop.id,
        slug=f"bowl-{uuid4().hex[:12]}",
        title={"en": "Blue ceramic bowl", "de": "Blaue Keramikschale"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal(price),
        stock=stock,
        is_unique=False,
        is_published=True,
    )
    session.add(product)
    session.flush()
    variant = ProductVariant(
        product_id=product.id,
        sku=f"SKU-{uuid4().hex[:10].upper()}",
        title={"en": "Standard", "de": "Standard"},
        attributes={"size": "500 ml"},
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
    )


def place_order(
    session: Session,
    buyer: User,
    variant: ProductVariant,
    *,
    locale: str = "en",
    quantity: int = 1,
    pay: bool = True,
) -> tuple[Order, SubOrder]:
    order = create_checkout_order(
        session,
        buyer,
        items=[CheckoutItemInput(variant_id=variant.id, quantity=quantity)],
        shipping_address=shipping_address(),
        payment_provider=PaymentProvider.STRIPE,
        idempotency_key=uuid4().hex,
        locale=locale,
    )
    if pay:
        order = mark_order_paid(session, order.id)
    sub_order = session.scalar(select(SubOrder).where(SubOrder.order_id == order.id))
    assert sub_order is not None
    return order, sub_order


def deliver(session: Session, master: User, sub_order_id: int) -> None:
    for target, carrier, number in (
        (SubOrderStatus.PACKED, None, None),
        (SubOrderStatus.SHIPPED, "DHL", "DE123456789"),
        (SubOrderStatus.DELIVERED, None, None),
    ):
        transition_sub_order_status(
            session,
            master,
            sub_order_id,
            new_status=target,
            tracking_carrier=carrier,
            tracking_number=number,
        )


def pdf_text(pdf_bytes: bytes) -> bytes:
    """Decode reportlab content streams (ASCII85 + Flate) to assert on rendered text."""
    streams = re.findall(rb"stream\r?\n(.*?)endstream", pdf_bytes, re.S)
    return b"".join(
        zlib.decompress(a85decode(chunk.strip(), adobe=True)) for chunk in streams
    )


def post_review(
    client: TestClient,
    headers: dict[str, str],
    sub_order_id: int,
    *,
    product_id: int,
    rating: int = 5,
    comment: str = "Beautiful glaze, arrived safely.",
):
    return client.post(
        f"/api/orders/sub-orders/{sub_order_id}/reviews",
        json={"product_id": product_id, "rating": rating, "comment": comment},
        headers=headers,
    )


def test_review_is_created_for_delivered_sub_order(
    client: TestClient, db_session: Session
) -> None:
    headers, buyer = register_buyer(client, db_session)
    master, shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    product, variant = make_offer(db_session, shop)
    _, sub_order = place_order(db_session, buyer, variant)
    deliver(db_session, master, sub_order.id)

    response = post_review(client, headers, sub_order.id, product_id=product.id, rating=5)

    assert response.status_code == 201, response.text
    payload = response.json()
    assert payload["sub_order_id"] == sub_order.id
    assert payload["product_id"] == product.id
    assert payload["rating"] == 5
    assert payload["comment"] == "Beautiful glaze, arrived safely."
    assert payload["author_label"].endswith("@example.com")
    assert payload["author_label"].startswith(buyer.email[0])
    stored = db_session.scalar(select(Review).where(Review.id == payload["id"]))
    assert stored is not None
    assert stored.shop_id == shop.id
    assert stored.buyer_id == buyer.id


def test_review_rejected_for_unpaid_and_undelivered_orders(
    client: TestClient, db_session: Session
) -> None:
    headers, buyer = register_buyer(client, db_session)
    _, shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    product, variant = make_offer(db_session, shop)
    _, unpaid_sub_order = place_order(db_session, buyer, variant, pay=False)
    _, paid_sub_order = place_order(db_session, buyer, variant, pay=True, quantity=1)

    unpaid = post_review(client, headers, unpaid_sub_order.id, product_id=product.id)
    undelivered = post_review(client, headers, paid_sub_order.id, product_id=product.id)

    assert unpaid.status_code == 409
    assert undelivered.status_code == 409
    assert db_session.scalar(select(Review).where(Review.product_id == product.id)) is None


def test_review_rejects_foreign_sub_order_missing_product_and_duplicate(
    client: TestClient, db_session: Session
) -> None:
    headers, buyer = register_buyer(client, db_session)
    other_headers, _ = register_buyer(client, db_session)
    master, shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    product, variant = make_offer(db_session, shop)
    foreign_product, _ = make_offer(db_session, shop)
    _, sub_order = place_order(db_session, buyer, variant)
    deliver(db_session, master, sub_order.id)

    foreign = post_review(client, other_headers, sub_order.id, product_id=product.id)
    not_in_order = post_review(client, headers, sub_order.id, product_id=foreign_product.id)
    bad_rating = post_review(client, headers, sub_order.id, product_id=product.id, rating=6)
    created = post_review(client, headers, sub_order.id, product_id=product.id)
    duplicate = post_review(client, headers, sub_order.id, product_id=product.id)

    assert foreign.status_code == 404
    assert not_in_order.status_code == 422
    assert bad_rating.status_code == 422
    assert created.status_code == 201
    assert duplicate.status_code == 409


def test_product_reviews_expose_average_rating_and_masked_authors(
    client: TestClient, db_session: Session
) -> None:
    master, shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    product, variant = make_offer(db_session, shop, stock=3)
    for rating in (5, 4, 4):
        headers, buyer = register_buyer(client, db_session)
        _, sub_order = place_order(db_session, buyer, variant)
        deliver(db_session, master, sub_order.id)
        assert post_review(client, headers, sub_order.id, product_id=product.id, rating=rating).status_code == 201

    response = client.get(f"/api/products/{product.slug}/reviews")

    assert response.status_code == 200, response.text
    payload = response.json()
    assert payload["product_slug"] == product.slug
    assert payload["reviews_count"] == 3
    assert Decimal(str(payload["average_rating"])) == Decimal("4.3")
    assert [row["rating"] for row in payload["reviews"]] == [4, 4, 5]
    assert all("***@" in row["author_label"] for row in payload["reviews"])
    assert client.get("/api/products/missing-slug/reviews").status_code == 404


@pytest.mark.parametrize("locale", ["en", "de"])
def test_invoice_pdf_is_served_for_paid_order(
    client: TestClient, db_session: Session, locale: str
) -> None:
    headers, buyer = register_buyer(client, db_session)
    _, shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    _, variant = make_offer(db_session, shop)
    order, _ = place_order(db_session, buyer, variant, locale=locale)

    response = client.get(f"/api/orders/{order.id}/invoice.pdf", headers=headers)

    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"] == (
        f'attachment; filename="invoice-{order.order_number}.pdf"'
    )
    assert response.content.startswith(b"%PDF-")
    assert b"/Title (INV-" in response.content
    assert len(response.content) > 2000
    text = pdf_text(response.content)
    expected = {
        "en": (b"INVOICE", b"Blue ceramic bowl", b"VAT ID", b"Item"),
        "de": (b"RECHNUNG", b"Blaue Keramikschale", b"USt-IdNr.", b"Artikel"),
    }[locale]
    for marker in expected:
        assert marker in text
    assert b"Atelier Nord GmbH" in text
    assert b"DE123456789" in text
    assert b"49.90 EUR" in text
    assert b"7.97 EUR" in text
    assert f"INV-{order.order_number}".encode() in text


def test_invoice_lists_every_seller_section(
    client: TestClient, db_session: Session
) -> None:
    headers, buyer = register_buyer(client, db_session)
    _, first_shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    _, second_shop = make_master(db_session, legal_name="Kunsthandwerk Sued", vat_id=None)
    _, first_variant = make_offer(db_session, first_shop)
    _, second_variant = make_offer(db_session, second_shop, price="30.00")
    order = create_checkout_order(
        db_session,
        buyer,
        items=[
            CheckoutItemInput(variant_id=first_variant.id, quantity=1),
            CheckoutItemInput(variant_id=second_variant.id, quantity=1),
        ],
        shipping_address=shipping_address(),
        payment_provider=PaymentProvider.STRIPE,
        idempotency_key=uuid4().hex,
        locale="en",
    )
    order = mark_order_paid(db_session, order.id)

    response = client.get(f"/api/orders/{order.id}/invoice.pdf", headers=headers)

    assert response.status_code == 200, response.text
    text = pdf_text(response.content)
    assert b"Atelier Nord GmbH" in text
    assert b"Kunsthandwerk Sued" in text
    assert b"49.90 EUR" in text
    assert b"30.00 EUR" in text
    assert b"79.90 EUR" in text


def test_invoice_rejects_unpaid_foreign_and_missing_orders(
    client: TestClient, db_session: Session

) -> None:
    headers, buyer = register_buyer(client, db_session)
    foreign_headers, _ = register_buyer(client, db_session)
    admin_headers, admin = register_buyer(client, db_session)
    admin.role = "superadmin"
    db_session.commit()
    _, shop = make_master(db_session, legal_name="Atelier Nord GmbH", vat_id="DE123456789")
    _, variant = make_offer(db_session, shop)
    unpaid_order, _ = place_order(db_session, buyer, variant, pay=False)
    paid_order, _ = place_order(db_session, buyer, variant, pay=True)

    unpaid = client.get(f"/api/orders/{unpaid_order.id}/invoice.pdf", headers=headers)
    foreign = client.get(f"/api/orders/{paid_order.id}/invoice.pdf", headers=foreign_headers)
    missing = client.get("/api/orders/99999999/invoice.pdf", headers=headers)
    admin = client.get(f"/api/orders/{paid_order.id}/invoice.pdf", headers=admin_headers)

    assert unpaid.status_code == 409
    assert foreign.status_code == 404
    assert missing.status_code == 404
    assert admin.status_code == 200
    assert client.get(f"/api/orders/{paid_order.id}/invoice.pdf").status_code == 401


def test_email_templates_render_in_english_and_german() -> None:
    confirmation_en = build_order_confirmation_email(
        to="anna@example.com",
        locale="en",
        order_number="ORD-2026-0001",
        total_amount=Decimal("99.80"),
        items_count=2,
    )
    confirmation_de = build_order_confirmation_email(
        to="anna@example.com",
        locale="de",
        order_number="ORD-2026-0001",
        total_amount=Decimal("99.80"),
        items_count=2,
    )
    shipped_en = build_order_shipped_email(
        to="anna@example.com",
        locale="en",
        order_number="ORD-2026-0001",
        tracking_carrier="DHL",
        tracking_number="DE123456789",
    )
    shipped_de = build_order_shipped_email(
        to="anna@example.com",
        locale="de",
        order_number="ORD-2026-0001",
        tracking_carrier="DHL",
        tracking_number="DE123456789",
    )
    fallback = build_order_confirmation_email(
        to="anna@example.com",
        locale="fr",
        order_number="ORD-2026-0001",
        total_amount=Decimal("99.8"),
        items_count=1,
    )

    assert confirmation_en.template is EmailTemplate.ORDER_CONFIRMED
    assert "ORD-2026-0001" in confirmation_en.subject
    assert "99.80 EUR" in confirmation_en.body
    assert "Items: 2" in confirmation_en.body
    assert confirmation_de.locale == "de"
    assert "Bestellung ORD-2026-0001" in confirmation_de.subject
    assert "Gesamtbetrag: 99.80 EUR" in confirmation_de.body
    assert "Tracking number: DE123456789" in shipped_en.body
    assert "Sendungsnummer: DE123456789" in shipped_de.body
    assert shipped_de.template is EmailTemplate.ORDER_SHIPPED
    assert fallback.locale == "en"
    assert "99.80 EUR" in fallback.body


def test_email_outbox_collects_and_clears_messages() -> None:
    outbox = EmailOutbox()
    message = build_order_confirmation_email(
        to="anna@example.com",
        locale="de",
        order_number="ORD-2026-0002",
        total_amount=Decimal("49.90"),
        items_count=1,
    )

    assert outbox.send(message) is message
    assert outbox.messages == (message,)
    outbox.clear()
    assert outbox.messages == ()
