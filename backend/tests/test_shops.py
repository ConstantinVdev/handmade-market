from uuid import uuid4

from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.device_token import DeviceToken
from app.models.shop import Shop
from app.models.user import User, UserRole

PASSWORD = "correct-horse-battery"


def make_email() -> str:
    return f"shop-{uuid4().hex}@example.com"


def make_slug() -> str:
    return f"shop-{uuid4().hex[:12]}"


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register_headers(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.MASTER
) -> dict[str, str]:
    """Register through the API, then promote the account to the requested role."""
    email = make_email()
    response = client.post(
        "/api/auth/register", json={"email": email, "password": PASSWORD, "gdpr_accepted": True}
    )
    assert response.status_code == 201
    if role is not UserRole.BUYER:
        user = db_session.scalar(select(User).where(User.email == email))
        assert user is not None
        user.role = role
        db_session.commit()
    return auth_header(response.json()["access_token"])


def shop_payload(slug: str, **overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "slug": slug,
        "name": "Keramikwerkstatt",
        "bio": {"en": "Handmade ceramics from Berlin", "de": "Handgemachte Keramik aus Berlin"},
        "legal_name": "Keramikwerkstatt GmbH",
        "legal_address": "Hauptstrasse 1, 10115 Berlin, Germany",
        "vat_id": "DE123456789",
        "return_policy": {"en": "30 days return", "de": "30 Tage Rueckgaberecht"},
    }
    payload.update(overrides)
    return payload


def create_shop(
    client: TestClient, headers: dict[str, str], slug: str, **overrides: object
) -> Response:
    return client.put("/api/shops/me", json=shop_payload(slug, **overrides), headers=headers)


def test_master_creates_shop_profile(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session)
    slug = make_slug()

    response = create_shop(client, headers, slug)

    assert response.status_code == 200
    body = response.json()
    assert body["slug"] == slug
    assert body["bio"] == {
        "en": "Handmade ceramics from Berlin",
        "de": "Handgemachte Keramik aus Berlin",
    }
    assert body["legal_name"] == "Keramikwerkstatt GmbH"
    assert body["legal_address"] == "Hauptstrasse 1, 10115 Berlin, Germany"
    assert body["vat_id"] == "DE123456789"
    assert body["is_verified"] is False
    assert body["created_at"] and body["updated_at"]

    stored = db_session.scalar(select(Shop).where(Shop.slug == slug))
    assert stored is not None
    assert stored.bio["de"] == "Handgemachte Keramik aus Berlin"

    me = client.get("/api/shops/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["id"] == body["id"]


def test_master_updates_existing_shop(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session)
    created = create_shop(client, headers, make_slug())
    renamed_slug = make_slug()

    updated = create_shop(
        client,
        headers,
        renamed_slug,
        name="Neue Keramikwerkstatt",
        bio={"de": "Nur noch Deutsch"},
        vat_id=None,
    )

    assert updated.status_code == 200
    body = updated.json()
    assert body["id"] == created.json()["id"]
    assert body["slug"] == renamed_slug
    assert body["name"] == "Neue Keramikwerkstatt"
    assert body["bio"] == {"de": "Nur noch Deutsch"}
    assert body["vat_id"] is None
    assert db_session.scalar(select(func.count()).select_from(Shop)) == 1


def test_buyer_cannot_manage_shop(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session, role=UserRole.BUYER)

    put_response = create_shop(client, headers, make_slug())
    get_response = client.get("/api/shops/me", headers=headers)

    assert put_response.status_code == 403
    assert get_response.status_code == 403
    assert db_session.scalar(select(func.count()).select_from(Shop)) == 0


def test_master_without_shop_gets_404(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session)

    response = client.get("/api/shops/me", headers=headers)

    assert response.status_code == 404


def test_shop_slug_is_unique_across_masters(client: TestClient, db_session: Session) -> None:
    slug = make_slug()
    first = register_headers(client, db_session)
    second = register_headers(client, db_session)
    assert create_shop(client, first, slug).status_code == 200

    conflict = create_shop(client, second, slug)

    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "Shop slug is already taken"
    assert db_session.scalar(select(func.count()).select_from(Shop)) == 1


def test_shop_rejects_invalid_slug(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session)

    response = create_shop(client, headers, "My Shop!")

    assert response.status_code == 422


def test_public_shop_is_readable_by_slug(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session)
    slug = make_slug()
    assert create_shop(client, headers, slug).status_code == 200

    response = client.get(f"/api/shops/{slug}")

    assert response.status_code == 200
    body = response.json()
    assert body["slug"] == slug
    assert body["name"] == "Keramikwerkstatt"
    assert body["bio"] == "Handmade ceramics from Berlin"
    assert body["return_policy"] == "30 days return"
    assert body["legal_address"] == "Hauptstrasse 1, 10115 Berlin, Germany"
    assert body["is_verified"] is False


def test_public_shop_falls_back_to_available_language(
    client: TestClient, db_session: Session
) -> None:
    headers = register_headers(client, db_session)
    slug = make_slug()
    created = create_shop(
        client, headers, slug, bio={"de": "Nur Deutsch"}, return_policy={"fr": "Retour"}
    )
    assert created.status_code == 200

    response = client.get(f"/api/shops/{slug}")

    assert response.status_code == 200
    assert response.json()["bio"] == "Nur Deutsch"
    assert response.json()["return_policy"] == "Retour"


def test_public_shop_returns_404_for_unknown_slug(client: TestClient) -> None:
    response = client.get(f"/api/shops/{make_slug()}")

    assert response.status_code == 404
    assert response.json()["detail"] == "Shop not found"


def test_device_token_registration_and_deletion(
    client: TestClient, db_session: Session
) -> None:
    headers = register_headers(client, db_session, role=UserRole.BUYER)
    token = f"device-{uuid4().hex}"

    created = client.post(
        "/api/devices/token", json={"platform": "ios", "token": token}, headers=headers
    )
    again = client.post(
        "/api/devices/token", json={"platform": "android", "token": token}, headers=headers
    )

    assert created.status_code == 201
    assert created.json()["platform"] == "ios"
    assert again.status_code == 201
    assert again.json()["id"] == created.json()["id"]
    assert again.json()["platform"] == "android"
    assert db_session.scalar(select(func.count()).select_from(DeviceToken)) == 1

    deleted = client.request("DELETE", "/api/devices/token", json={"token": token}, headers=headers)

    assert deleted.status_code == 204
    assert db_session.scalar(select(func.count()).select_from(DeviceToken)) == 0
    repeated = client.request("DELETE", "/api/devices/token", json={"token": token}, headers=headers)
    assert repeated.status_code == 204


def test_device_token_requires_authentication(client: TestClient) -> None:
    token = f"device-{uuid4().hex}"

    created = client.post("/api/devices/token", json={"platform": "web", "token": token})
    deleted = client.request("DELETE", "/api/devices/token", json={"token": token})

    assert created.status_code == 401
    assert deleted.status_code == 401


def test_device_token_cannot_be_taken_over_by_another_user(
    client: TestClient, db_session: Session
) -> None:
    owner_headers = register_headers(client, db_session, role=UserRole.BUYER)
    other_headers = register_headers(client, db_session, role=UserRole.BUYER)
    token = f"device-{uuid4().hex}"
    created = client.post(
        "/api/devices/token", json={"platform": "ios", "token": token}, headers=owner_headers
    )
    assert created.status_code == 201

    conflict = client.post(
        "/api/devices/token", json={"platform": "ios", "token": token}, headers=other_headers
    )

    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "Device token is registered by another user"
    stored = db_session.scalar(select(DeviceToken).where(DeviceToken.token == token))
    assert stored is not None
    assert stored.user_id != 0
    assert db_session.scalar(select(func.count()).select_from(DeviceToken)) == 1
