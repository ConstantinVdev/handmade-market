from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.product import Product
from app.models.user import User, UserRole
from app.models.wishlist import AnalyticsEvent, WishlistItem

PASSWORD = "correct-horse-battery"


def make_slug(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:12]}"


def register_headers(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.MASTER
) -> dict[str, str]:
    email = f"wishlist-{uuid4().hex}@example.com"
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
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def master_with_product(
    client: TestClient, db_session: Session, **overrides: object
) -> dict[str, object]:
    headers = register_headers(client, db_session)
    shop_response = client.put(
        "/api/shops/me",
        json={"slug": make_slug("shop"), "name": "Keramikwerkstatt"},
        headers=headers,
    )
    assert shop_response.status_code == 200

    payload: dict[str, object] = {
        "slug": make_slug("mug"),
        "title": {"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        "description": {"en": "Hand-thrown stoneware"},
        "category_id": None,
        "price": "49.90",
        "vat_rate": "19.00",
        "stock": 1,
        "is_unique": True,
        "is_published": True,
    }
    payload.update(overrides)
    created = client.post("/api/master/products", json=payload, headers=headers)
    assert created.status_code == 201, created.text
    return created.json()


def buyer_headers(client: TestClient, db_session: Session) -> dict[str, str]:
    return register_headers(client, db_session, role=UserRole.BUYER)


def stored_likes(db_session: Session, product_id: object) -> int:
    return int(
        db_session.scalar(select(Product.likes_count).where(Product.id == product_id)) or 0
    )


def test_like_and_unlike_updates_likes_count(client: TestClient, db_session: Session) -> None:
    product = master_with_product(client, db_session)
    headers = buyer_headers(client, db_session)

    liked = client.post(f"/api/products/{product['id']}/like", headers=headers)
    unliked = client.post(f"/api/products/{product['id']}/like", headers=headers)

    assert liked.status_code == 200
    assert liked.json() == {"liked": True, "likes_count": 1}
    assert unliked.status_code == 200
    assert unliked.json() == {"liked": False, "likes_count": 0}
    assert stored_likes(db_session, product["id"]) == 0
    assert db_session.scalar(select(func.count()).select_from(WishlistItem)) == 0


def test_like_requires_token_and_published_product(
    client: TestClient, db_session: Session
) -> None:
    draft = master_with_product(client, db_session, is_published=False)
    headers = buyer_headers(client, db_session)

    anonymous = client.post(f"/api/products/{draft['id']}/like")
    draft_like = client.post(f"/api/products/{draft['id']}/like", headers=headers)

    assert anonymous.status_code == 401
    assert draft_like.status_code == 404
    assert db_session.scalar(select(func.count()).select_from(WishlistItem)) == 0
    assert stored_likes(db_session, draft["id"]) == 0


def test_wishlist_listing_returns_cards_and_product_ids(
    client: TestClient, db_session: Session
) -> None:
    first = master_with_product(client, db_session)
    second = master_with_product(client, db_session)
    draft = master_with_product(client, db_session, is_published=False)
    headers = buyer_headers(client, db_session)
    for product in (first, second):
        like = client.post(f"/api/products/{product['id']}/like", headers=headers)
        assert like.status_code == 200

    listing = client.get("/api/wishlist", headers=headers)

    assert listing.status_code == 200
    body = listing.json()
    assert set(body["product_ids"]) == {first["id"], second["id"]}
    assert [item["id"] for item in body["items"]] == body["product_ids"]
    assert {item["id"] for item in body["items"]} == {first["id"], second["id"]}
    assert all(item["likes_count"] == 1 for item in body["items"])
    assert all(item["shop_slug"].startswith("shop-") for item in body["items"])
    assert draft["id"] not in body["product_ids"]
    assert client.get("/api/wishlist").status_code == 401


def test_merge_guest_wishlist_deduplicates_and_skips_drafts(
    client: TestClient, db_session: Session
) -> None:
    liked = master_with_product(client, db_session)
    fresh = master_with_product(client, db_session)
    draft = master_with_product(client, db_session, is_published=False)
    headers = buyer_headers(client, db_session)
    assert client.post(f"/api/products/{liked['id']}/like", headers=headers).status_code == 200

    payload = {"product_ids": [fresh["id"], fresh["id"], liked["id"], draft["id"], 999_999_999]}
    merged = client.post("/api/wishlist/merge", json=payload, headers=headers)
    repeated = client.post("/api/wishlist/merge", json=payload, headers=headers)

    assert merged.status_code == 200
    assert set(merged.json()["product_ids"]) == {liked["id"], fresh["id"]}
    assert set(repeated.json()["product_ids"]) == {liked["id"], fresh["id"]}
    assert stored_likes(db_session, liked["id"]) == 1
    assert stored_likes(db_session, fresh["id"]) == 1
    assert stored_likes(db_session, draft["id"]) == 0
    assert db_session.scalar(select(func.count()).select_from(WishlistItem)) == 2
    assert client.post("/api/wishlist/merge", json=payload).status_code == 401



@pytest.mark.parametrize("event_type", ["view_item", "add_to_cart", "share"])
def test_analytics_events_are_recorded(
    client: TestClient, db_session: Session, event_type: str
) -> None:
    product = master_with_product(client, db_session)

    response = client.post(
        "/api/analytics/events",
        json={"product_id": product["id"], "event_type": event_type},
    )

    assert response.status_code == 204
    assert response.content == b""
    saved = db_session.scalars(select(AnalyticsEvent.event_type)).all()
    assert saved == [event_type]


def test_analytics_event_rejects_drafts_and_unknown_types(
    client: TestClient, db_session: Session
) -> None:
    draft = master_with_product(client, db_session, is_published=False)

    draft_response = client.post(
        "/api/analytics/events",
        json={"product_id": draft["id"], "event_type": "view_item"},
    )
    unknown_response = client.post(
        "/api/analytics/events",
        json={"product_id": draft["id"], "event_type": "checkout_started"},
    )

    assert draft_response.status_code == 404
    assert unknown_response.status_code == 422
    assert db_session.scalar(select(func.count()).select_from(AnalyticsEvent)) == 0

