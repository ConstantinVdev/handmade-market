from collections.abc import Iterator
from io import BytesIO
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.main import app
from app.media.image_processor import FULL_MAX_EDGE
from app.media.storage import StorageService, get_storage_service
from app.models.chat import ChatMessage
from app.models.user import User, UserRole

PASSWORD = "correct-horse-battery"
SHOP_NAME = "Atelier Nord"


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


def register_user(
    client: TestClient, db_session: Session, *, role: UserRole = UserRole.BUYER
) -> tuple[dict[str, str], str]:
    email = f"chat-{uuid4().hex}@example.com"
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
    return {"Authorization": f"Bearer {response.json()['access_token']}"}, email


def open_shop(client: TestClient, db_session: Session) -> tuple[dict[str, str], str, str]:
    headers, email = register_user(client, db_session, role=UserRole.MASTER)
    slug = make_slug("atelier")
    response = client.put(
        "/api/shops/me", json={"slug": slug, "name": SHOP_NAME}, headers=headers
    )
    assert response.status_code == 200
    return headers, slug, email


def create_product(client: TestClient, headers: dict[str, str]) -> dict[str, object]:
    response = client.post(
        "/api/master/products",
        json={
            "slug": make_slug("mug"),
            "title": {"en": "Blue ceramic mug", "de": "Blaue Keramiktasse"},
            "description": {"en": "Hand-thrown stoneware", "de": "Handgedrehte Steinzeugtasse"},
            "category_id": None,
            "price": "49.90",
            "vat_rate": "19.00",
            "stock": 1,
            "is_unique": True,
            "is_published": True,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def open_thread(
    client: TestClient, headers: dict[str, str], shop_slug: str, product_id: int | None = None
) -> dict[str, object]:
    response = client.post(
        "/api/chats/threads",
        json={"shop_slug": shop_slug, "product_id": product_id},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def send_text(
    client: TestClient, headers: dict[str, str], thread_id: int, body: str
) -> dict[str, object]:
    response = client.post(
        f"/api/chats/threads/{thread_id}/messages", json={"body": body}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


def read_inbox(client: TestClient, headers: dict[str, str]) -> dict[str, object]:
    response = client.get("/api/chats/threads", headers=headers)
    assert response.status_code == 200
    return response.json()


def build_png(size: tuple[int, int] = (1400, 900)) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", size, (120, 150, 180)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_buyer_opens_single_conversation_with_shop(client: TestClient, db_session: Session) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    product = create_product(client, shop_headers)
    buyer_headers, buyer_email = register_user(client, db_session)

    opened = client.post(
        "/api/chats/threads",
        json={"shop_slug": shop_slug, "product_id": product["id"]},
        headers=buyer_headers,
    )
    reopened = client.post(
        "/api/chats/threads", json={"shop_slug": shop_slug}, headers=buyer_headers
    )

    assert opened.status_code == 201
    payload = opened.json()
    assert payload["shop_slug"] == shop_slug
    assert payload["shop_name"] == SHOP_NAME
    assert payload["buyer_email"] == buyer_email
    assert payload["counterpart_name"] == SHOP_NAME
    assert payload["product_id"] == product["id"]
    assert payload["last_message_preview"] is None
    assert payload["unread_count"] == 0
    assert reopened.status_code == 201
    assert reopened.json()["id"] == payload["id"]
    assert reopened.json()["product_id"] == product["id"]


def test_shop_owner_cannot_chat_with_own_shop(client: TestClient, db_session: Session) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)

    response = client.post(
        "/api/chats/threads", json={"shop_slug": shop_slug}, headers=shop_headers
    )

    assert response.status_code == 403


def test_open_thread_rejects_unknown_shop_and_foreign_product(
    client: TestClient, db_session: Session
) -> None:
    other_headers, _, _ = open_shop(client, db_session)
    foreign_product = create_product(client, other_headers)
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    buyer_headers, _ = register_user(client, db_session)

    missing_shop = client.post(
        "/api/chats/threads", json={"shop_slug": "no-such-shop"}, headers=buyer_headers
    )
    foreign = client.post(
        "/api/chats/threads",
        json={"shop_slug": shop_slug, "product_id": foreign_product["id"]},
        headers=buyer_headers,
    )

    assert missing_shop.status_code == 404
    assert foreign.status_code == 404
    assert read_inbox(client, buyer_headers)["threads"] == []


def test_text_messages_and_unread_counters(client: TestClient, db_session: Session) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    buyer_headers, buyer_email = register_user(client, db_session)
    thread_id = int(open_thread(client, buyer_headers, shop_slug)["id"])

    question = send_text(client, buyer_headers, thread_id, "  Dishwasher safe?  ")
    assert question["body"] == "Dishwasher safe?"
    assert question["attachment_url"] is None

    # The author never counts their own message as unread
    buyer_inbox = read_inbox(client, buyer_headers)
    assert buyer_inbox["total_unread"] == 0
    assert buyer_inbox["threads"][0]["unread_count"] == 0
    assert buyer_inbox["threads"][0]["last_message_preview"] == "Dishwasher safe?"

    shop_inbox = read_inbox(client, shop_headers)
    assert shop_inbox["total_unread"] == 1
    assert shop_inbox["threads"][0]["unread_count"] == 1
    assert shop_inbox["threads"][0]["counterpart_name"] == buyer_email

    history = client.get(f"/api/chats/threads/{thread_id}/messages", headers=shop_headers)
    assert history.status_code == 200
    assert [message["body"] for message in history.json()["messages"]] == ["Dishwasher safe?"]
    assert history.json()["messages"][0]["is_read"] is True
    assert read_inbox(client, shop_headers)["total_unread"] == 0

    send_text(client, shop_headers, thread_id, "Top rack only.")
    buyer_inbox = read_inbox(client, buyer_headers)
    assert buyer_inbox["total_unread"] == 1
    assert buyer_inbox["threads"][0]["unread_count"] == 1
    assert buyer_inbox["threads"][0]["last_message_preview"] == "Top rack only."
    assert buyer_inbox["threads"][0]["counterpart_name"] == SHOP_NAME

    client.get(f"/api/chats/threads/{thread_id}/messages", headers=buyer_headers)
    after_read = read_inbox(client, buyer_headers)
    assert after_read["total_unread"] == 0
    assert after_read["threads"][0]["unread_count"] == 0


def test_attachment_message_is_stored_as_webp(
    client: TestClient, db_session: Session, media_storage: StorageService
) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    buyer_headers, _ = register_user(client, db_session)
    thread_id = int(open_thread(client, buyer_headers, shop_slug)["id"])

    response = client.post(
        f"/api/chats/threads/{thread_id}/attachments",
        files={"file": ("photo.png", build_png(), "image/png")},
        headers=buyer_headers,
    )

    assert response.status_code == 201, response.text
    payload = response.json()
    assert payload["body"] == ""
    assert payload["attachment_url"].startswith("/uploads/chat/")

    relative_path = payload["attachment_url"].removeprefix("/uploads/")
    assert relative_path.startswith(f"chat/{thread_id}/")
    assert relative_path.endswith(".webp")
    stored_file = media_storage.resolve_path(relative_path)
    assert media_storage.root in stored_file.parents
    assert stored_file.is_file()
    with Image.open(stored_file) as stored:
        assert stored.format == "WEBP"
        assert max(stored.size) <= FULL_MAX_EDGE

    shop_inbox = read_inbox(client, shop_headers)
    assert shop_inbox["threads"][0]["last_message_has_attachment"] is True
    assert shop_inbox["threads"][0]["last_message_preview"] is None
    assert shop_inbox["threads"][0]["unread_count"] == 1


def test_outsider_cannot_reach_foreign_thread(client: TestClient, db_session: Session) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    buyer_headers, _ = register_user(client, db_session)
    outsider_headers, _ = register_user(client, db_session)
    thread_id = int(open_thread(client, buyer_headers, shop_slug)["id"])
    message_id = send_text(client, buyer_headers, thread_id, "Hello there")["id"]

    history = client.get(f"/api/chats/threads/{thread_id}/messages", headers=outsider_headers)
    sending = client.post(
        f"/api/chats/threads/{thread_id}/messages",
        json={"body": "Intruder"},
        headers=outsider_headers,
    )
    flagging = client.post(f"/api/chats/messages/{message_id}/flag", headers=outsider_headers)

    assert history.status_code == 404
    assert sending.status_code == 404
    assert flagging.status_code == 404
    assert read_inbox(client, outsider_headers) == {"threads": [], "total_unread": 0}


def test_flag_message_marks_it_for_moderation(client: TestClient, db_session: Session) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    buyer_headers, _ = register_user(client, db_session)
    thread_id = int(open_thread(client, buyer_headers, shop_slug)["id"])
    message_id = int(send_text(client, buyer_headers, thread_id, "Deal outside the shop?")["id"])

    flagged = client.post(f"/api/chats/messages/{message_id}/flag", headers=shop_headers)
    unknown = client.post("/api/chats/messages/99999999/flag", headers=shop_headers)

    assert flagged.status_code == 200
    assert flagged.json()["is_flagged"] is True
    assert unknown.status_code == 404
    stored = db_session.get(ChatMessage, message_id)
    assert stored is not None
    assert stored.is_flagged is True


def test_message_payload_validation(
    client: TestClient, db_session: Session, media_storage: StorageService
) -> None:
    shop_headers, shop_slug, _ = open_shop(client, db_session)
    buyer_headers, _ = register_user(client, db_session)
    thread_id = int(open_thread(client, buyer_headers, shop_slug)["id"])

    empty = client.post(
        f"/api/chats/threads/{thread_id}/messages", json={"body": "   "}, headers=buyer_headers
    )
    too_long = client.post(
        f"/api/chats/threads/{thread_id}/messages",
        json={"body": "x" * 2001},
        headers=buyer_headers,
    )
    not_an_image = client.post(
        f"/api/chats/threads/{thread_id}/attachments",
        files={"file": ("notes.txt", b"not an image", "text/plain")},
        headers=buyer_headers,
    )

    assert empty.status_code == 422
    assert too_long.status_code == 422
    assert not_an_image.status_code == 422
    assert read_inbox(client, shop_headers)["threads"][0]["last_message_preview"] is None
