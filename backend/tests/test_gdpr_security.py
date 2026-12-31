from decimal import Decimal
from uuid import uuid4

from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.device_token import DevicePlatform, DeviceToken
from app.models.oauth_account import OAuthAccount
from app.models.order import Order, PaymentProvider, SubOrder, SubOrderStatus
from app.models.product import Product, ProductVariant
from app.models.refresh_token import RefreshToken
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.order import CheckoutItemInput, ShippingAddressInput
from app.services import auth_service
from app.services.chat_service import open_or_get_thread, send_thread_message
from app.services.order_service import create_checkout_order, mark_order_paid
from app.services.review_service import create_verified_review

PASSWORD = "correct-horse-battery"
NEW_PASSWORD = "staple-battery-correct"
OTHER_PASSWORD = "another-long-password"


def make_email() -> str:
    return f"gdpr-{uuid4().hex}@example.com"


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register(client: TestClient, email: str, **overrides: object) -> Response:
    payload: dict[str, object] = {"email": email, "password": PASSWORD, "gdpr_accepted": True}
    payload.update(overrides)
    return client.post("/api/auth/register", json=payload)


def login(
    client: TestClient, email: str, password: str = PASSWORD, device_info: str | None = None
) -> Response:
    payload: dict[str, object] = {"email": email, "password": password}
    if device_info is not None:
        payload["device_info"] = device_info
    return client.post("/api/auth/login", json=payload)


def register_buyer(client: TestClient, session: Session) -> tuple[dict[str, str], User]:
    email = make_email()
    response = register(client, email)
    assert response.status_code == 201, response.text
    user = session.scalar(select(User).where(User.email == email))
    assert user is not None
    return auth_header(response.json()["access_token"]), user


def make_master(session: Session) -> tuple[User, Shop]:
    master = User(email=make_email(), role=UserRole.MASTER)
    session.add(master)
    session.flush()
    shop = Shop(user_id=master.id, slug=f"gdpr-atelier-{uuid4().hex[:12]}", name="Atelier Nord")
    session.add(shop)
    session.flush()
    return master, shop


def make_offer(session: Session, shop: Shop) -> tuple[Product, ProductVariant]:
    product = Product(
        shop_id=shop.id,
        slug=f"gdpr-bowl-{uuid4().hex[:12]}",
        title={"en": "Blue ceramic bowl", "de": "Blaue Keramikschale"},
        description={"en": "Hand-thrown stoneware"},
        price=Decimal("49.90"),
        stock=2,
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
        price=Decimal("49.90"),
        stock=2,
        is_default=True,
    )
    session.add(variant)
    session.flush()
    return product, variant


def place_order(session: Session, buyer: User, variant: ProductVariant) -> tuple[Order, SubOrder]:
    address = ShippingAddressInput(
        full_name="Anna Beispiel",
        street="Hauptstrasse 1",
        city="Berlin",
        postal_code="10115",
        country_code="de",
    )
    order = create_checkout_order(
        session,
        buyer,
        items=[CheckoutItemInput(variant_id=variant.id, quantity=1)],
        shipping_address=address,
        payment_provider=PaymentProvider.STRIPE,
        idempotency_key=uuid4().hex,
    )
    order = mark_order_paid(session, order.id)
    sub_order = session.scalar(select(SubOrder).where(SubOrder.order_id == order.id))
    assert sub_order is not None
    return order, sub_order


def test_password_reset_request_answers_identically_for_known_and_unknown_email(
    client: TestClient,
) -> None:
    email = make_email()
    register(client, email)

    known = client.post("/api/auth/password-reset/request", json={"email": email})
    unknown = client.post("/api/auth/password-reset/request", json={"email": make_email()})

    assert known.status_code == 200
    assert unknown.status_code == 200
    assert known.json() == unknown.json() == {"status": "accepted"}


def test_password_reset_confirm_rotates_password_and_revokes_old_sessions(
    client: TestClient, db_session: Session
) -> None:
    email = make_email()
    tokens = register(client, email).json()
    reset_token = auth_service.request_password_reset(db_session, email)
    assert reset_token is not None

    confirmed = client.post(
        "/api/auth/password-reset/confirm",
        json={"token": reset_token, "new_password": NEW_PASSWORD},
    )

    assert confirmed.status_code == 204
    assert login(client, email, PASSWORD).status_code == 401
    assert login(client, email, NEW_PASSWORD).status_code == 200
    stale_refresh = client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]})
    assert stale_refresh.status_code == 401


def test_password_reset_token_is_single_use(client: TestClient, db_session: Session) -> None:
    email = make_email()
    register(client, email)
    reset_token = auth_service.request_password_reset(db_session, email)
    assert reset_token is not None

    first = client.post(
        "/api/auth/password-reset/confirm",
        json={"token": reset_token, "new_password": NEW_PASSWORD},
    )
    replayed = client.post(
        "/api/auth/password-reset/confirm",
        json={"token": reset_token, "new_password": OTHER_PASSWORD},
    )

    assert first.status_code == 204
    assert replayed.status_code == 400
    assert login(client, email, NEW_PASSWORD).status_code == 200
    assert login(client, email, OTHER_PASSWORD).status_code == 401


def test_password_reset_confirm_rejects_malformed_and_foreign_tokens(client: TestClient) -> None:
    email = make_email()
    tokens = register(client, email).json()

    malformed = client.post(
        "/api/auth/password-reset/confirm",
        json={"token": "not-a-jwt", "new_password": NEW_PASSWORD},
    )
    foreign = client.post(
        "/api/auth/password-reset/confirm",
        json={"token": tokens["access_token"], "new_password": NEW_PASSWORD},
    )

    assert malformed.status_code == 400
    assert foreign.status_code == 400
    assert login(client, email, PASSWORD).status_code == 200


def test_password_reset_request_ignores_inactive_users(
    client: TestClient, db_session: Session
) -> None:
    email = make_email()
    register(client, email)
    user = db_session.scalar(select(User).where(User.email == email))
    assert user is not None
    user.is_active = False
    db_session.commit()

    assert auth_service.request_password_reset(db_session, email) is None
    assert client.post("/api/auth/password-reset/request", json={"email": email}).status_code == 200


def test_active_sessions_are_listed_and_revoked(client: TestClient) -> None:
    email = make_email()
    register(client, email)
    table = login(client, email, device_info="pixel-8").json()
    laptop = login(client, email, device_info="macbook").json()
    headers = auth_header(laptop["access_token"])

    listed = client.get("/api/auth/sessions", headers=headers)
    assert listed.status_code == 200
    sessions = listed.json()
    assert len(sessions) == 3
    assert {session["device_info"] for session in sessions} == {None, "pixel-8", "macbook"}

    target = next(session for session in sessions if session["device_info"] == "pixel-8")
    assert client.delete(f"/api/auth/sessions/{target['id']}", headers=headers).status_code == 204
    assert len(client.get("/api/auth/sessions", headers=headers).json()) == 2
    revoked_refresh = client.post("/api/auth/refresh", json={"refresh_token": table["refresh_token"]})
    assert revoked_refresh.status_code == 401

    assert client.post("/api/auth/sessions/revoke-all", headers=headers).status_code == 204
    assert client.get("/api/auth/sessions", headers=headers).json() == []
    remaining_refresh = client.post(
        "/api/auth/refresh", json={"refresh_token": laptop["refresh_token"]}
    )
    assert remaining_refresh.status_code == 401


def test_revoking_foreign_session_is_rejected(client: TestClient) -> None:
    owner_email = make_email()
    register(client, owner_email)
    owner = auth_header(login(client, owner_email).json()["access_token"])
    intruder_email = make_email()
    register(client, intruder_email)
    intruder = auth_header(login(client, intruder_email).json()["access_token"])
    victim_session_id = client.get("/api/auth/sessions", headers=intruder).json()[0]["id"]

    response = client.delete(f"/api/auth/sessions/{victim_session_id}", headers=owner)

    assert response.status_code == 404
    assert len(client.get("/api/auth/sessions", headers=intruder).json()) == 2


def test_gdpr_export_returns_profile_orders_reviews_and_chats(
    client: TestClient, db_session: Session
) -> None:
    headers, buyer = register_buyer(client, db_session)
    _, shop = make_master(db_session)
    product, variant = make_offer(db_session, shop)
    order, sub_order = place_order(db_session, buyer, variant)
    sub_order.status = SubOrderStatus.COMPLETED.value
    db_session.commit()
    create_verified_review(
        db_session, buyer, sub_order_id=sub_order.id, product_id=product.id, rating=5,
        comment="Lovely bowl",
    )
    thread = open_or_get_thread(db_session, buyer, shop_slug=shop.slug)
    send_thread_message(db_session, buyer, thread.id, body="Is the bowl dishwasher safe?")

    response = client.get("/api/auth/me/export", headers=headers)

    assert response.status_code == 200
    assert f'filename="gdpr-export-{buyer.id}.json"' in response.headers["content-disposition"]
    export = response.json()
    assert export["profile"]["email"] == buyer.email
    assert export["profile"]["role"] == "buyer"
    assert export["oauth_accounts"] == []
    assert export["shop"] is None
    assert export["orders"][0]["order_number"] == order.order_number
    assert export["orders"][0]["shipping_address"]["city"] == "Berlin"
    assert export["orders"][0]["sub_orders"][0]["items"][0]["product_id"] == product.id
    assert export["orders"][0]["sub_orders"][0]["items"][0]["quantity"] == 1
    assert export["reviews"][0]["comment"] == "Lovely bowl"
    assert export["chat_messages"][0]["body"] == "Is the bowl dishwasher safe?"


def test_gdpr_anonymize_keeps_orders_and_blocks_further_login(
    client: TestClient, db_session: Session
) -> None:
    email = make_email()
    tokens = register(client, email).json()
    buyer = db_session.scalar(select(User).where(User.email == email))
    assert buyer is not None
    buyer.marketing_opt_in = True
    _, shop = make_master(db_session)
    _, variant = make_offer(db_session, shop)
    order, _ = place_order(db_session, buyer, variant)
    db_session.add(
        OAuthAccount(user_id=buyer.id, provider="google", provider_user_id=f"google-{uuid4().hex}")
    )
    db_session.add(
        DeviceToken(user_id=buyer.id, platform=DevicePlatform.WEB, token=f"token-{uuid4().hex}")
    )
    db_session.commit()
    order_id = order.id

    response = client.post("/api/auth/me/anonymize", headers=auth_header(tokens["access_token"]))

    assert response.status_code == 204
    db_session.expire_all()
    anonymized = db_session.get(User, buyer.id)
    assert anonymized is not None
    assert anonymized.email == f"deleted_{anonymized.id}@anonymized.local"
    assert anonymized.hashed_password is None
    assert anonymized.is_active is False
    assert anonymized.marketing_opt_in is False
    assert (
        db_session.scalars(select(OAuthAccount).where(OAuthAccount.user_id == anonymized.id)).all()
        == []
    )
    assert (
        db_session.scalars(select(DeviceToken).where(DeviceToken.user_id == anonymized.id)).all()
        == []
    )
    active_tokens = db_session.scalars(
        select(RefreshToken).where(
            RefreshToken.user_id == anonymized.id, RefreshToken.revoked_at.is_(None)
        )
    ).all()
    assert active_tokens == []
    kept_order = db_session.get(Order, order_id)
    assert kept_order is not None
    assert kept_order.shipping_address == {"anonymized": True}
    assert kept_order.total_amount == Decimal("49.90")

    assert login(client, email, PASSWORD).status_code == 401
    assert client.get("/api/auth/me", headers=auth_header(tokens["access_token"])).status_code == 401
    assert auth_service.request_password_reset(db_session, email) is None
