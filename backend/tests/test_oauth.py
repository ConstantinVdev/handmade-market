from collections.abc import Iterator
from dataclasses import dataclass
from uuid import uuid4

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.auth import get_oauth_provider
from app.core.config import get_settings
from app.core.db import engine, get_db
from app.main import app
from app.models.oauth_account import OAuthAccount
from app.models.user import User
from app.services.oauth_service import (
    GoogleOAuthProvider,
    MetaOAuthProvider,
    OAuthCodeExchangeError,
    OAuthUserInfo,
)

PASSWORD = "correct-horse-battery"
REDIRECT_URI = "http://localhost:3000/oauth/callback"


@dataclass(frozen=True)
class OAuthHarness:
    client: TestClient
    session: Session


@pytest.fixture()
def harness() -> Iterator[OAuthHarness]:
    """Test client bound to a session inside a rolled-back outer transaction."""
    connection = engine.connect()
    transaction = connection.begin()
    session = Session(bind=connection, join_transaction_mode="create_savepoint")

    def override_get_db() -> Iterator[Session]:
        yield session

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield OAuthHarness(client=TestClient(app), session=session)
    finally:
        app.dependency_overrides.clear()
        session.close()
        transaction.rollback()
        connection.close()


class FakeOAuthProvider:
    """Stub provider returning a canned profile or raising a canned exchange error."""

    def __init__(
        self, *, profile: OAuthUserInfo | None = None, error: Exception | None = None
    ) -> None:
        self.name = profile.provider if profile is not None else "google"
        self._profile = profile
        self._error = error
        self.calls: list[tuple[str, str]] = []

    def fetch_user(self, *, code: str, redirect_uri: str) -> OAuthUserInfo:
        self.calls.append((code, redirect_uri))
        if self._error is not None:
            raise self._error
        assert self._profile is not None
        return self._profile


def use_provider(provider: FakeOAuthProvider) -> None:
    app.dependency_overrides[get_oauth_provider] = lambda: provider


def make_email() -> str:
    return f"oauth-{uuid4().hex}@example.com"


def make_provider_user_id() -> str:
    return f"provider-{uuid4().hex}"


def profile(
    provider: str,
    provider_user_id: str,
    email: str | None,
    *,
    email_verified: bool = True,
) -> OAuthUserInfo:
    return OAuthUserInfo(
        provider=provider,
        provider_user_id=provider_user_id,
        email=email,
        email_verified=email_verified,
    )


def oauth_login(client: TestClient, provider_name: str, **overrides: object) -> httpx2.Response:
    payload: dict[str, object] = {
        "code": "auth-code",
        "redirect_uri": REDIRECT_URI,
        "gdpr_accepted": True,
    }
    payload.update(overrides)
    return client.post(f"/api/auth/oauth/{provider_name}", json=payload)


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def register_account(client: TestClient, email: str) -> int:
    response = client.post(
        "/api/auth/register", json={"email": email, "password": PASSWORD, "gdpr_accepted": True}
    )
    assert response.status_code == 201
    me = client.get("/api/auth/me", headers=auth_header(response.json()["access_token"]))
    return int(me.json()["id"])


def find_link(session: Session, provider_user_id: str) -> OAuthAccount | None:
    return session.scalar(
        select(OAuthAccount).where(OAuthAccount.provider_user_id == provider_user_id)
    )


def test_google_login_creates_user_and_links_account(harness: OAuthHarness) -> None:
    email = make_email()
    provider_user_id = make_provider_user_id()
    use_provider(FakeOAuthProvider(profile=profile("google", provider_user_id, email)))

    response = oauth_login(harness.client, "google")

    assert response.status_code == 200
    body = response.json()
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == 1800
    me = harness.client.get("/api/auth/me", headers=auth_header(body["access_token"]))
    assert me.status_code == 200
    assert me.json()["email"] == email
    assert me.json()["role"] == "buyer"

    user = harness.session.scalar(select(User).where(User.email == email))
    assert user is not None
    assert user.hashed_password is None
    assert user.gdpr_accepted_at is not None
    link = find_link(harness.session, provider_user_id)
    assert link is not None
    assert link.user_id == user.id
    assert link.provider == "google"


def test_google_login_reuses_existing_link(harness: OAuthHarness) -> None:
    email = make_email()
    provider_user_id = make_provider_user_id()
    use_provider(FakeOAuthProvider(profile=profile("google", provider_user_id, email)))
    first = oauth_login(harness.client, "google")

    # A changed provider email must not create a second account for the same provider id
    use_provider(
        FakeOAuthProvider(profile=profile("google", provider_user_id, f"other-{email}"))
    )
    second = oauth_login(harness.client, "google")

    assert first.status_code == 200
    assert second.status_code == 200
    first_me = harness.client.get(
        "/api/auth/me", headers=auth_header(first.json()["access_token"])
    )
    second_me = harness.client.get(
        "/api/auth/me", headers=auth_header(second.json()["access_token"])
    )
    assert first_me.json()["id"] == second_me.json()["id"]
    assert second.json()["refresh_token"] != first.json()["refresh_token"]
    links = harness.session.scalars(
        select(OAuthAccount).where(OAuthAccount.provider_user_id == provider_user_id)
    ).all()
    assert len(links) == 1


def test_meta_login_links_existing_email_account(harness: OAuthHarness) -> None:
    email = make_email()
    existing_user_id = register_account(harness.client, email)
    provider_user_id = make_provider_user_id()
    use_provider(
        FakeOAuthProvider(profile=profile("meta", provider_user_id, email.upper(), email_verified=True))
    )

    response = oauth_login(harness.client, "meta")

    assert response.status_code == 200
    me = harness.client.get("/api/auth/me", headers=auth_header(response.json()["access_token"]))
    assert me.json()["id"] == existing_user_id
    assert me.json()["email"] == email
    link = find_link(harness.session, provider_user_id)
    assert link is not None
    assert link.user_id == existing_user_id


def test_oauth_rejects_unverified_email_of_existing_account(harness: OAuthHarness) -> None:
    email = make_email()
    existing_user_id = register_account(harness.client, email)
    provider_user_id = make_provider_user_id()
    use_provider(
        FakeOAuthProvider(profile=profile("meta", provider_user_id, email, email_verified=False))
    )

    response = oauth_login(harness.client, "meta")

    assert response.status_code == 400
    assert response.json()["detail"] == "OAuth email is not verified"
    assert find_link(harness.session, provider_user_id) is None
    users = harness.session.scalars(select(User).where(User.email == email)).all()
    assert [user.id for user in users] == [existing_user_id]


def test_oauth_rejects_profile_without_email(harness: OAuthHarness) -> None:
    provider_user_id = make_provider_user_id()
    use_provider(
        FakeOAuthProvider(profile=profile("google", provider_user_id, None, email_verified=False))
    )

    response = oauth_login(harness.client, "google")

    assert response.status_code == 400
    assert response.json()["detail"] == "OAuth provider did not return an email"
    assert find_link(harness.session, provider_user_id) is None


def test_oauth_rejects_failed_code_exchange(harness: OAuthHarness) -> None:
    provider_client = FakeOAuthProvider(error=OAuthCodeExchangeError())
    use_provider(provider_client)

    response = oauth_login(harness.client, "google", code="bad-code")

    assert response.status_code == 400
    assert response.json()["detail"] == "OAuth authorization code is invalid"
    assert provider_client.calls == [("bad-code", REDIRECT_URI)]


def test_oauth_rejects_unconfigured_provider(
    harness: OAuthHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "")
    get_settings.cache_clear()
    try:
        response = oauth_login(harness.client, "google")
    finally:
        get_settings.cache_clear()

    assert response.status_code == 503
    assert response.json()["detail"] == "OAuth provider is not configured"


def test_oauth_rejects_unknown_provider(harness: OAuthHarness) -> None:
    response = oauth_login(harness.client, "twitter")

    assert response.status_code == 404
    assert response.json()["detail"] == "Unknown OAuth provider"


def test_google_provider_exchanges_code_and_reads_profile() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        if request.url.path == "/token":
            return httpx2.Response(200, json={"access_token": "google-access"})
        if request.url.path == "/oauth2/v3/userinfo":
            return httpx2.Response(
                200, json={"sub": "google-1", "email": "user@example.com", "email_verified": True}
            )
        return httpx2.Response(404)

    with httpx2.Client(transport=httpx2.MockTransport(handler)) as client:
        provider = GoogleOAuthProvider(client_id="google-id", client_secret="secret", http_client=client)
        info = provider.fetch_user(code="google-code", redirect_uri=REDIRECT_URI)

    assert info == OAuthUserInfo(
        provider="google",
        provider_user_id="google-1",
        email="user@example.com",
        email_verified=True,
    )
    assert len(seen) == 2
    assert b"code=google-code" in seen[0].content
    assert b"grant_type=authorization_code" in seen[0].content
    assert seen[1].headers["authorization"] == "Bearer google-access"


def test_meta_provider_reads_graph_profile() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        if request.url.path.endswith("/oauth/access_token"):
            return httpx2.Response(200, json={"access_token": "meta-access"})
        if request.url.path.endswith("/me"):
            return httpx2.Response(200, json={"id": "meta-1", "email": "meta@example.com"})
        return httpx2.Response(404)

    with httpx2.Client(transport=httpx2.MockTransport(handler)) as client:
        provider = MetaOAuthProvider(client_id="meta-id", client_secret="secret", http_client=client)
        info = provider.fetch_user(code="meta-code", redirect_uri=REDIRECT_URI)

    assert info == OAuthUserInfo(
        provider="meta",
        provider_user_id="meta-1",
        email="meta@example.com",
        email_verified=True,
    )


def test_provider_raises_on_rejected_code() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(400, json={"error": "invalid_grant"})

    with httpx2.Client(transport=httpx2.MockTransport(handler)) as client:
        provider = GoogleOAuthProvider(client_id="google-id", client_secret="secret", http_client=client)
        with pytest.raises(OAuthCodeExchangeError):
            provider.fetch_user(code="bad-code", redirect_uri=REDIRECT_URI)
