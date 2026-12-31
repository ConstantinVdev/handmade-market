from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.product import Product, ProductVariant
from app.models.user import User, UserRole

PASSWORD = "correct-horse-battery"


def make_slug(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:12]}"


def register_headers(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.MASTER
) -> dict[str, str]:
    email = f"variants-{uuid4().hex}@example.com"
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


def master_with_shop(client: TestClient, db_session: Session) -> dict[str, str]:
    headers = register_headers(client, db_session)
    response = client.put(
        "/api/shops/me",
        json={"slug": make_slug("shop"), "name": "Keramikwerkstatt"},
        headers=headers,
    )
    assert response.status_code == 200
    return headers


def create_product(
    client: TestClient, headers: dict[str, str], **overrides: object
) -> dict[str, object]:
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
    response = client.post("/api/master/products", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def variant_payload(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "sku": None,
        "title": {"en": "Large", "de": "Groß"},
        "attributes": {"size": "L", "color": "Blue"},
        "price": "40.00",
        "stock": 1,
        "is_default": False,
        "position": 1,
    }
    payload.update(overrides)
    return payload


def stored_product(db_session: Session, product_id: object) -> Product:
    product = db_session.scalar(select(Product).where(Product.id == product_id))
    assert product is not None
    db_session.refresh(product)
    return product


def variant_count(db_session: Session) -> int:
    return int(db_session.scalar(select(func.count()).select_from(ProductVariant)) or 0)


def test_product_creation_adds_default_variant(
    client: TestClient, db_session: Session
) -> None:
    headers = master_with_shop(client, db_session)

    created = create_product(client, headers, is_unique=False, price="49.90", stock=2)

    variants = created["variants"]
    assert len(variants) == 1
    default = variants[0]
    assert default["product_id"] == created["id"]
    assert default["is_default"] is True
    assert default["title"] == {"en": "Standard", "de": "Standard"}
    assert default["attributes"] == {}
    assert default["sku"] is None
    assert default["price"] == "49.90"
    assert default["stock"] == 2
    assert variant_count(db_session) == 1

    public = client.get(f"/api/products/{created['slug']}")
    assert public.status_code == 200
    assert [item["id"] for item in public.json()["variants"]] == [default["id"]]


def test_master_manages_variants_and_syncs_product(
    client: TestClient, db_session: Session
) -> None:
    headers = master_with_shop(client, db_session)
    product = create_product(client, headers, is_unique=False, price="50.00", stock=1)
    default_id = product["variants"][0]["id"]

    added = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(sku="SKU-1", price="40.00", stock=2),
        headers=headers,
    )
    assert added.status_code == 201, added.text
    variant = added.json()
    assert variant["sku"] == "SKU-1"
    assert variant["attributes"] == {"size": "L", "color": "Blue"}
    assert variant["is_default"] is False

    after_add = client.get(f"/api/products/{product['slug']}").json()
    assert after_add["price"] == "40.00"
    assert after_add["stock"] == 3
    assert [item["id"] for item in after_add["variants"]] == [default_id, variant["id"]]

    updated = client.put(
        f"/api/master/products/{product['id']}/variants/{variant['id']}",
        json=variant_payload(
            sku="SKU-1",
            title={"en": "Extra large"},
            attributes={"size": "XL"},
            price="60.00",
            stock=5,
            is_default=True,
            position=2,
        ),
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["price"] == "60.00"
    assert updated.json()["stock"] == 5
    assert updated.json()["is_default"] is True

    after_update = client.get(f"/api/products/{product['slug']}").json()
    assert after_update["price"] == "50.00"
    assert after_update["stock"] == 6
    assert [item["is_default"] for item in after_update["variants"]] == [False, True]

    deleted = client.delete(
        f"/api/master/products/{product['id']}/variants/{variant['id']}", headers=headers
    )
    assert deleted.status_code == 204

    after_delete = client.get(f"/api/products/{product['slug']}").json()
    assert after_delete["price"] == "50.00"
    assert after_delete["stock"] == 1
    # Deleting the default variant promotes the earliest remaining variant
    assert [item["id"] for item in after_delete["variants"]] == [default_id]
    assert after_delete["variants"][0]["is_default"] is True
    assert variant_count(db_session) == 1
    assert stored_product(db_session, product["id"]).stock == 1


def test_cannot_delete_last_variant(client: TestClient, db_session: Session) -> None:
    headers = master_with_shop(client, db_session)
    product = create_product(client, headers)
    default_id = product["variants"][0]["id"]

    response = client.delete(
        f"/api/master/products/{product['id']}/variants/{default_id}", headers=headers
    )

    assert response.status_code == 422
    assert variant_count(db_session) == 1


def test_unique_product_variant_stock_limit(client: TestClient, db_session: Session) -> None:
    headers = master_with_shop(client, db_session)
    product = create_product(client, headers, is_unique=True, stock=1)
    default_id = product["variants"][0]["id"]

    too_many = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(stock=1),
        headers=headers,
    )
    spare = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(stock=0, price="30.00"),
        headers=headers,
    )
    assert too_many.status_code == 422
    assert spare.status_code == 201, spare.text
    spare_id = spare.json()["id"]

    refill = client.put(
        f"/api/master/products/{product['id']}/variants/{spare_id}",
        json=variant_payload(stock=1, price="30.00"),
        headers=headers,
    )
    assert refill.status_code == 422

    synced = client.get(f"/api/products/{product['slug']}").json()
    assert synced["stock"] == 1
    assert synced["price"] == "30.00"
    assert [item["id"] for item in synced["variants"]] == [default_id, spare_id]


def test_foreign_master_cannot_touch_variants(
    client: TestClient, db_session: Session
) -> None:
    owner_headers = master_with_shop(client, db_session)
    foreign_headers = master_with_shop(client, db_session)
    buyer_headers = register_headers(client, db_session, role=UserRole.BUYER)
    product = create_product(client, owner_headers, is_unique=False)
    default_id = product["variants"][0]["id"]
    other = create_product(client, owner_headers, is_unique=False)
    other_variant_id = other["variants"][0]["id"]

    foreign_create = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(),
        headers=foreign_headers,
    )
    foreign_update = client.put(
        f"/api/master/products/{product['id']}/variants/{default_id}",
        json=variant_payload(),
        headers=foreign_headers,
    )
    foreign_delete = client.delete(
        f"/api/master/products/{product['id']}/variants/{default_id}", headers=foreign_headers
    )
    wrong_product = client.put(
        f"/api/master/products/{product['id']}/variants/{other_variant_id}",
        json=variant_payload(),
        headers=owner_headers,
    )
    buyer_delete = client.delete(
        f"/api/master/products/{product['id']}/variants/{default_id}", headers=buyer_headers
    )

    assert foreign_create.status_code == 404
    assert foreign_update.status_code == 404
    assert foreign_delete.status_code == 404
    assert wrong_product.status_code == 404
    assert buyer_delete.status_code == 403
    assert variant_count(db_session) == 2


def test_variant_sku_is_unique(client: TestClient, db_session: Session) -> None:
    headers = master_with_shop(client, db_session)
    product = create_product(client, headers, is_unique=False)
    other = create_product(client, headers, is_unique=False)

    first = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(sku="SKU-DUP"),
        headers=headers,
    )
    duplicate = client.post(
        f"/api/master/products/{other['id']}/variants",
        json=variant_payload(sku="SKU-DUP"),
        headers=headers,
    )
    unnamed = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(sku=None),
        headers=headers,
    )
    unnamed_again = client.post(
        f"/api/master/products/{product['id']}/variants",
        json=variant_payload(sku=None),
        headers=headers,
    )

    assert first.status_code == 201
    assert duplicate.status_code == 409
    assert unnamed.status_code == 201
    assert unnamed_again.status_code == 201


def test_public_config_exposes_currency_rates(client: TestClient) -> None:
    response = client.get("/api/config/public")

    assert response.status_code == 200
    assert response.json() == {
        "base_currency": "EUR",
        "rates": {"EUR": "1.00", "USD": str(get_settings().USD_PER_EUR)},
    }
    assert response.json()["rates"]["USD"] == "1.08"
