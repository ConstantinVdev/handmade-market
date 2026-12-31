from collections.abc import Iterator
from io import BytesIO
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.main import app
from app.media.image_processor import FULL_MAX_EDGE, THUMB_MAX_EDGE
from app.media.storage import StorageService, get_storage_service
from app.models.product import Category, Product, ProductImage
from app.models.user import User, UserRole
from app.services.product_service import MAX_PRODUCT_IMAGES

PASSWORD = "correct-horse-battery"


@pytest.fixture()
def media_storage(tmp_path: Path) -> Iterator[StorageService]:
    """Redirect media writes into tmp_path so tests never touch the real uploads folder."""
    storage = StorageService(tmp_path)
    app.dependency_overrides[get_storage_service] = lambda: storage
    try:
        yield storage
    finally:
        app.dependency_overrides.pop(get_storage_service, None)


def make_slug(prefix: str) -> str:
    return f"{prefix}-{uuid4().hex[:12]}"


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register_headers(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.MASTER
) -> dict[str, str]:
    email = f"products-{uuid4().hex}@example.com"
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


def master_with_shop(client: TestClient, db_session: Session) -> tuple[dict[str, str], str]:
    headers = register_headers(client, db_session)
    slug = make_slug("shop")
    response = client.put(
        "/api/shops/me",
        json={"slug": slug, "name": "Keramikwerkstatt"},
        headers=headers,
    )
    assert response.status_code == 200
    return headers, slug


def create_category(
    client: TestClient, admin_headers: dict[str, str], *, name: dict[str, str] | None = None
) -> dict[str, object]:
    response = client.post(
        "/api/categories",
        json={
            "slug": make_slug("cat"),
            "name": name or {"en": "Ceramics", "de": "Keramik"},
        },
        headers=admin_headers,
    )
    assert response.status_code == 201
    return response.json()


def product_payload(slug: str, **overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "slug": slug,
        "title": {"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
        "description": {"en": "Hand-thrown stoneware", "de": "Handgedrehte Steinzeugtasse"},
        "category_id": None,
        "price": "49.90",
        "vat_rate": "19.00",
        "stock": 1,
        "is_unique": True,
        "is_published": True,
    }
    payload.update(overrides)
    return payload


def create_product(
    client: TestClient, headers: dict[str, str], slug: str, **overrides: object
) -> dict[str, object]:
    response = client.post(
        "/api/master/products", json=product_payload(slug, **overrides), headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


def build_png(size: tuple[int, int] = (1200, 900)) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", size, (180, 120, 90)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_superadmin_creates_and_lists_categories(
    client: TestClient, db_session: Session
) -> None:
    admin_headers = register_headers(client, db_session, role=UserRole.SUPERADMIN)
    slug = make_slug("cat")

    created = client.post(
        "/api/categories",
        json={"slug": slug, "name": {"en": "Ceramics", "de": "Keramik"}},
        headers=admin_headers,
    )
    duplicate = client.post(
        "/api/categories",
        json={"slug": slug, "name": {"en": "Ceramics", "de": "Keramik"}},
        headers=admin_headers,
    )
    listing = client.get("/api/categories")

    assert created.status_code == 201
    assert created.json()["slug"] == slug
    assert created.json()["name"] == {"en": "Ceramics", "de": "Keramik"}
    assert duplicate.status_code == 409
    assert listing.status_code == 200
    assert [item["slug"] for item in listing.json()] == [slug]


def test_only_superadmin_manages_categories(client: TestClient, db_session: Session) -> None:
    master_headers = register_headers(client, db_session)

    response = client.post(
        "/api/categories",
        json={"slug": make_slug("cat"), "name": {"en": "Ceramics"}},
        headers=master_headers,
    )
    anonymous = client.post(
        "/api/categories", json={"slug": make_slug("cat"), "name": {"en": "Ceramics"}}
    )

    assert response.status_code == 403
    assert anonymous.status_code == 401
    assert db_session.scalar(select(func.count()).select_from(Category)) == 0


def test_master_creates_updates_and_deletes_product(
    client: TestClient, db_session: Session
) -> None:
    headers, shop_slug = master_with_shop(client, db_session)
    category = create_category(client, register_headers(client, db_session, role=UserRole.SUPERADMIN))
    slug = make_slug("mug")

    created = create_product(client, headers, slug, category_id=category["id"])

    assert created["slug"] == slug
    assert created["shop_slug"] == shop_slug
    assert created["shop_name"] == "Keramikwerkstatt"
    assert created["price"] == "49.90"
    assert created["vat_rate"] == "19.00"
    assert created["stock"] == 1
    assert created["is_unique"] is True
    assert created["views_count"] == 0
    assert created["images"] == []

    updated_slug = make_slug("vase")
    updated = client.put(
        f"/api/master/products/{created['id']}",
        json=product_payload(
            updated_slug,
            title={"en": "Tall vase"},
            price="79.50",
            stock=3,
            is_unique=False,
            is_published=False,
        ),
        headers=headers,
    )

    assert updated.status_code == 200
    body = updated.json()
    assert body["id"] == created["id"]
    assert body["slug"] == updated_slug
    assert body["title"] == {"en": "Tall vase"}
    assert body["price"] == "79.50"
    assert body["stock"] == 3
    assert body["is_unique"] is False
    assert body["is_published"] is False

    listing = client.get("/api/master/products", headers=headers)
    assert listing.status_code == 200
    assert [item["id"] for item in listing.json()] == [created["id"]]

    deleted = client.delete(f"/api/master/products/{created['id']}", headers=headers)
    assert deleted.status_code == 204
    assert client.get(f"/api/products/{updated_slug}").status_code == 404
    assert db_session.scalar(select(func.count()).select_from(Product)) == 0


def test_master_without_shop_gets_404(client: TestClient, db_session: Session) -> None:
    headers = register_headers(client, db_session)

    listing = client.get("/api/master/products", headers=headers)
    creating = client.post(
        "/api/master/products", json=product_payload(make_slug("mug")), headers=headers
    )

    assert listing.status_code == 404
    assert creating.status_code == 404
    assert db_session.scalar(select(func.count()).select_from(Product)) == 0


def test_buyer_cannot_manage_products(client: TestClient, db_session: Session) -> None:
    buyer_headers = register_headers(client, db_session, role=UserRole.BUYER)

    listing = client.get("/api/master/products", headers=buyer_headers)
    creating = client.post(
        "/api/master/products", json=product_payload(make_slug("mug")), headers=buyer_headers
    )

    assert listing.status_code == 403
    assert creating.status_code == 403


def test_foreign_master_cannot_touch_product(client: TestClient, db_session: Session) -> None:
    owner_headers, _ = master_with_shop(client, db_session)
    foreign_headers, _ = master_with_shop(client, db_session)
    product = create_product(client, owner_headers, make_slug("mug"))

    update = client.put(
        f"/api/master/products/{product['id']}",
        json=product_payload(make_slug("hijack")),
        headers=foreign_headers,
    )
    delete = client.delete(f"/api/master/products/{product['id']}", headers=foreign_headers)
    upload = client.post(
        f"/api/master/products/{product['id']}/images",
        files={"file": ("photo.png", build_png((64, 64)), "image/png")},
        headers=foreign_headers,
    )
    listing = client.get("/api/master/products", headers=foreign_headers)

    assert update.status_code == 404
    assert delete.status_code == 404
    assert upload.status_code == 404
    assert listing.status_code == 200
    assert listing.json() == []


def test_unique_product_rejects_stock_above_one(client: TestClient, db_session: Session) -> None:
    headers, _ = master_with_shop(client, db_session)

    created = client.post(
        "/api/master/products",
        json=product_payload(make_slug("mug"), stock=2, is_unique=True),
        headers=headers,
    )
    product = create_product(client, headers, make_slug("bowl"))
    updated = client.put(
        f"/api/master/products/{product['id']}",
        json=product_payload(make_slug("bowl"), stock=5, is_unique=True),
        headers=headers,
    )
    duplicate_stock = create_product(client, headers, make_slug("cup"), stock=4, is_unique=False)

    assert created.status_code == 422
    assert updated.status_code == 422
    assert duplicate_stock["stock"] == 4
    assert db_session.scalar(select(func.count()).select_from(Product)) == 2


def test_product_slug_is_unique_across_masters(client: TestClient, db_session: Session) -> None:
    first_headers, _ = master_with_shop(client, db_session)
    second_headers, _ = master_with_shop(client, db_session)
    slug = make_slug("mug")
    create_product(client, first_headers, slug)

    conflict = client.post(
        "/api/master/products", json=product_payload(slug), headers=second_headers
    )

    assert conflict.status_code == 409
    assert conflict.json()["detail"] == "Product slug is already taken"
    assert db_session.scalar(select(func.count()).select_from(Product)) == 1


def test_public_catalog_filters(client: TestClient, db_session: Session) -> None:
    admin_headers = register_headers(client, db_session, role=UserRole.SUPERADMIN)
    ceramics = create_category(client, admin_headers, name={"en": "Ceramics", "de": "Keramik"})
    jewellery = create_category(client, admin_headers, name={"en": "Jewellery", "de": "Schmuck"})
    first_headers, first_shop = master_with_shop(client, db_session)
    second_headers, second_shop = master_with_shop(client, db_session)

    mug = create_product(
        client,
        first_headers,
        make_slug("mug"),
        title={"en": "Blue Ceramic Mug", "de": "Blaue Keramiktasse"},
        category_id=ceramics["id"],
        stock=0,
    )
    ring = create_product(
        client,
        first_headers,
        make_slug("ring"),
        title={"en": "Silver ring", "de": "Silberner Ring"},
        category_id=jewellery["id"],
        stock=3,
        is_unique=False,
    )
    bowl = create_product(
        client,
        second_headers,
        make_slug("bowl"),
        title={"en": "Wooden bowl", "de": "Holzschale"},
        category_id=ceramics["id"],
    )

    by_category = client.get(f"/api/products?category_slug={ceramics['slug']}")
    by_shop = client.get(f"/api/products?shop_slug={first_shop}")
    by_search = client.get("/api/products?search=KERAMIKTASSE")
    by_german_word = client.get("/api/products?search=holz")
    in_stock = client.get("/api/products?in_stock_only=true")
    paged = client.get("/api/products?limit=1&offset=1")

    assert [item["id"] for item in by_category.json()["items"]] == [bowl["id"], mug["id"]]
    assert by_category.json()["total"] == 2
    assert {item["id"] for item in by_shop.json()["items"]} == {mug["id"], ring["id"]}
    assert [item["id"] for item in by_search.json()["items"]] == [mug["id"]]
    assert [item["id"] for item in by_german_word.json()["items"]] == [bowl["id"]]
    assert {item["id"] for item in in_stock.json()["items"]} == {ring["id"], bowl["id"]}
    assert paged.json()["total"] == 3
    assert len(paged.json()["items"]) == 1
    assert paged.json()["limit"] == 1 and paged.json()["offset"] == 1
    assert by_search.json()["items"][0]["shop_slug"] == first_shop
    assert by_shop.json()["items"][0]["shop_name"] == "Keramikwerkstatt"
    assert second_shop != first_shop


def test_draft_product_is_hidden_from_catalog(client: TestClient, db_session: Session) -> None:
    headers, shop_slug = master_with_shop(client, db_session)
    slug = make_slug("draft")
    draft = create_product(client, headers, slug, is_published=False)

    listing = client.get("/api/products")
    by_shop = client.get(f"/api/products?shop_slug={shop_slug}")
    detail = client.get(f"/api/products/{slug}")
    by_ids = client.get(f"/api/products/by-ids?ids={draft['id']}")
    view = client.post(f"/api/products/{slug}/view")
    master_listing = client.get("/api/master/products", headers=headers)

    assert listing.json()["items"] == []
    assert listing.json()["total"] == 0
    assert by_shop.json()["total"] == 0
    assert detail.status_code == 404
    assert by_ids.json() == []
    assert view.status_code == 404
    assert [item["id"] for item in master_listing.json()] == [draft["id"]]


def test_products_by_ids_batch_keeps_requested_order(client: TestClient, db_session: Session) -> None:
    headers, _ = master_with_shop(client, db_session)
    first = create_product(client, headers, make_slug("mug"))
    second = create_product(client, headers, make_slug("vase"))
    third = create_product(client, headers, make_slug("bowl"))

    response = client.get(
        f"/api/products/by-ids?ids={third['id']},{first['id']},{third['id']},999999"
    )
    invalid = client.get("/api/products/by-ids?ids=abc")
    empty = client.get("/api/products/by-ids?ids=")

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [third["id"], first["id"]]
    assert second["id"] not in [item["id"] for item in response.json()]
    assert invalid.status_code == 422
    assert empty.status_code == 422


def test_product_views_are_incremented(client: TestClient, db_session: Session) -> None:
    headers, _ = master_with_shop(client, db_session)
    slug = make_slug("mug")
    create_product(client, headers, slug)

    first_view = client.post(f"/api/products/{slug}/view")
    second_view = client.post(f"/api/products/{slug}/view")
    detail = client.get(f"/api/products/{slug}")
    unknown = client.post(f"/api/products/{make_slug('ghost')}/view")

    assert first_view.status_code == 200
    assert first_view.json()["views_count"] == 1
    assert second_view.json()["views_count"] == 2
    assert detail.json()["views_count"] == 2
    assert unknown.status_code == 404


def test_master_uploads_and_deletes_product_image(
    client: TestClient, db_session: Session, media_storage: StorageService
) -> None:
    headers, _ = master_with_shop(client, db_session)
    product = create_product(client, headers, make_slug("mug"))

    uploaded = client.post(
        f"/api/master/products/{product['id']}/images",
        files={"file": ("photo.png", build_png((1800, 1200)), "image/png")},
        headers=headers,
    )

    assert uploaded.status_code == 201
    body = uploaded.json()
    assert body["thumb_url"].startswith("/uploads/products/")
    assert body["thumb_url"].endswith("_thumb.webp")
    assert body["full_url"].endswith("_full.webp")
    assert body["position"] == 0

    image = db_session.scalar(select(ProductImage).where(ProductImage.id == body["id"]))
    assert image is not None
    thumb_file = media_storage.resolve_path(image.thumb_path)
    full_file = media_storage.resolve_path(image.full_path)
    assert thumb_file.is_file() and full_file.is_file()
    with Image.open(thumb_file) as thumb_image:
        assert thumb_image.format == "WEBP"
        assert max(thumb_image.size) == THUMB_MAX_EDGE
    with Image.open(full_file) as full_image:
        assert full_image.format == "WEBP"
        assert max(full_image.size) == FULL_MAX_EDGE

    detail = client.get(f"/api/products/{product['slug']}")
    assert [item["id"] for item in detail.json()["images"]] == [body["id"]]

    deleted = client.delete(
        f"/api/master/products/{product['id']}/images/{body['id']}", headers=headers
    )

    assert deleted.status_code == 204
    assert not thumb_file.exists()
    assert not full_file.exists()
    assert db_session.scalar(select(func.count()).select_from(ProductImage)) == 0


def test_upload_rejects_invalid_image_and_enforces_limit(
    client: TestClient, db_session: Session, media_storage: StorageService
) -> None:
    headers, _ = master_with_shop(client, db_session)
    product = create_product(client, headers, make_slug("mug"))
    url = f"/api/master/products/{product['id']}/images"

    invalid = client.post(
        url, files={"file": ("notes.txt", b"not an image", "text/plain")}, headers=headers
    )
    small_png = build_png((80, 60))
    positions = []
    for _ in range(MAX_PRODUCT_IMAGES):
        response = client.post(
            url, files={"file": ("photo.png", small_png, "image/png")}, headers=headers
        )
        assert response.status_code == 201
        positions.append(response.json()["position"])
    overflow = client.post(
        url, files={"file": ("photo.png", small_png, "image/png")}, headers=headers
    )

    assert invalid.status_code == 400
    assert positions == list(range(MAX_PRODUCT_IMAGES))
    assert overflow.status_code == 409
    assert db_session.scalar(select(func.count()).select_from(ProductImage)) == MAX_PRODUCT_IMAGES


def test_delete_product_removes_image_files(
    client: TestClient, db_session: Session, media_storage: StorageService
) -> None:
    headers, _ = master_with_shop(client, db_session)
    product = create_product(client, headers, make_slug("mug"))
    uploaded = client.post(
        f"/api/master/products/{product['id']}/images",
        files={"file": ("photo.png", build_png((600, 400)), "image/png")},
        headers=headers,
    )
    image = db_session.scalar(select(ProductImage).where(ProductImage.id == uploaded.json()["id"]))
    assert image is not None
    stored_paths = (
        media_storage.resolve_path(image.thumb_path),
        media_storage.resolve_path(image.full_path),
    )
    assert all(path.is_file() for path in stored_paths)

    deleted = client.delete(f"/api/master/products/{product['id']}", headers=headers)

    assert deleted.status_code == 204
    assert not any(path.exists() for path in stored_paths)
    assert db_session.scalar(select(func.count()).select_from(ProductImage)) == 0




