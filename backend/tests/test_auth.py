from collections.abc import Iterator
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy.orm import Session

from app.core.db import engine, get_db
from app.core.security import (
    InvalidTokenError,
    TokenType,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.main import app

PASSWORD = "correct-horse-battery"


@pytest.fixture()
def client() -> Iterator[TestClient]:
    """Test client bound to a session inside a rolled-back outer transaction."""
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")

    def override_get_db() -> Iterator[Session]:
        yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()
        session.close()
        transaction.rollback()
        connection.close()


def make_email() -> str:
    return f"auth-{uuid4().hex}@example.com"


def register(client: TestClient, email: str, **overrides: object) -> Response:
    payload: dict[str, object] = {"email": email, "password": PASSWORD, "gdpr_accepted": True}
    payload.update(overrides)
    return client.post("/api/auth/register", json=payload)


def login(client: TestClient, email: str, password: str = PASSWORD) -> Response:
    return client.post("/api/auth/login", json={"email": email, "password": password})


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_password_hash_roundtrip() -> None:
    hashed = hash_password(PASSWORD)

    assert hashed != PASSWORD
    assert verify_password(PASSWORD, hashed) is True
    assert verify_password("wrong-password", hashed) is False
    assert verify_password(PASSWORD, "not-a-valid-hash") is False


def test_token_type_is_enforced() -> None:
    refresh_token = create_refresh_token(1)

    with pytest.raises(InvalidTokenError):
        decode_token(refresh_token, TokenType.ACCESS)
    assert decode_token(refresh_token, TokenType.REFRESH).user_id == 1


def test_register_returns_token_pair_and_creates_user(client: TestClient) -> None:
    email = make_email()

    response = register(client, email)

    assert response.status_code == 201
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == 1800
    assert body["access_token"] and body["refresh_token"]

    me = client.get("/api/auth/me", headers=auth_header(body["access_token"]))
    assert me.status_code == 200
    assert me.json()["email"] == email
    assert me.json()["role"] == "buyer"
    assert me.json()["is_active"] is True


def test_register_without_gdpr_consent_is_rejected(client: TestClient) -> None:
    email = make_email()

    response = register(client, email, gdpr_accepted=False)

    assert response.status_code == 400
    assert login(client, email).status_code == 401


def test_register_rejects_duplicate_email(client: TestClient) -> None:
    email = make_email()
    assert register(client, email).status_code == 201

    duplicate = register(client, email.lower())
    assert duplicate.status_code == 409
    assert register(client, email.upper()).status_code == 409


def test_login_issues_tokens(client: TestClient) -> None:
    email = make_email()
    register(client, email)

    response = login(client, email)

    assert response.status_code == 200
    body = response.json()
    me = client.get("/api/auth/me", headers=auth_header(body["access_token"]))
    assert me.status_code == 200
    assert me.json()["email"] == email


def test_login_rejects_wrong_password_and_unknown_email(client: TestClient) -> None:
    email = make_email()
    register(client, email)

    assert login(client, email, "wrong-password").status_code == 401
    assert login(client, make_email()).status_code == 401


def test_me_requires_valid_access_token(client: TestClient) -> None:
    email = make_email()
    tokens = register(client, email).json()

    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=auth_header("garbage")).status_code == 401
    assert client.get("/api/auth/me", headers=auth_header(tokens["refresh_token"])).status_code == 401


def test_refresh_rotates_tokens_and_rejects_reuse(client: TestClient) -> None:
    email = make_email()
    original = register(client, email).json()

    rotated = client.post("/api/auth/refresh", json={"refresh_token": original["refresh_token"]})
    assert rotated.status_code == 200
    fresh = rotated.json()
    assert fresh["refresh_token"] != original["refresh_token"]
    assert fresh["access_token"] != original["access_token"]

    reused = client.post("/api/auth/refresh", json={"refresh_token": original["refresh_token"]})
    assert reused.status_code == 401

    continued = client.post("/api/auth/refresh", json={"refresh_token": fresh["refresh_token"]})
    assert continued.status_code == 200
    assert client.get("/api/auth/me", headers=auth_header(continued.json()["access_token"])).status_code == 200


def test_logout_revokes_refresh_token(client: TestClient) -> None:
    email = make_email()
    tokens = register(client, email).json()

    assert client.post("/api/auth/logout", json={"refresh_token": tokens["refresh_token"]}).status_code == 204
    assert client.post("/api/auth/logout", json={"refresh_token": tokens["refresh_token"]}).status_code == 204
    assert client.post("/api/auth/refresh", json={"refresh_token": tokens["refresh_token"]}).status_code == 401
