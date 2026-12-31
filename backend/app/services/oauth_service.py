from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

import httpx2

from app.core.config import get_settings
from app.models.oauth_account import OAuthProvider

GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo"
META_GRAPH_API_URL = "https://graph.facebook.com/v21.0"
PROVIDER_TIMEOUT_SECONDS = 10.0


class OAuthError(Exception):
    """Base class for OAuth provider domain errors."""


class UnknownOAuthProviderError(OAuthError):
    pass


class OAuthProviderNotConfiguredError(OAuthError):
    pass


class OAuthCodeExchangeError(OAuthError):
    pass


@dataclass(frozen=True)
class OAuthUserInfo:
    provider: str
    provider_user_id: str
    email: str | None
    email_verified: bool


class OAuthProviderClient(Protocol):
    name: str

    def fetch_user(self, *, code: str, redirect_uri: str) -> OAuthUserInfo: ...


def build_oauth_provider(provider: str) -> OAuthProviderClient:
    settings = get_settings()
    if provider == OAuthProvider.GOOGLE:
        return GoogleOAuthProvider(
            client_id=settings.GOOGLE_CLIENT_ID, client_secret=settings.GOOGLE_CLIENT_SECRET
        )
    if provider == OAuthProvider.META:
        return MetaOAuthProvider(
            client_id=settings.META_CLIENT_ID, client_secret=settings.META_CLIENT_SECRET
        )
    raise UnknownOAuthProviderError(provider)


class _ConfiguredProvider:
    name: str

    def __init__(
        self,
        *,
        client_id: str,
        client_secret: str,
        http_client: httpx2.Client | None = None,
    ) -> None:
        if not client_id or not client_secret:
            raise OAuthProviderNotConfiguredError(self.name)
        self._client_id = client_id
        self._client_secret = client_secret
        self._http_client = http_client

    def _open_client(self) -> tuple[httpx2.Client, bool]:
        # Injected client is owned by the caller and must stay open across calls
        if self._http_client is not None:
            return self._http_client, False
        return httpx2.Client(timeout=PROVIDER_TIMEOUT_SECONDS), True


class GoogleOAuthProvider(_ConfiguredProvider):
    name = OAuthProvider.GOOGLE.value

    def fetch_user(self, *, code: str, redirect_uri: str) -> OAuthUserInfo:
        client, owned = self._open_client()
        try:
            token_payload = _request_json(
                lambda: client.post(
                    GOOGLE_TOKEN_URL,
                    data={
                        "code": code,
                        "client_id": self._client_id,
                        "client_secret": self._client_secret,
                        "redirect_uri": redirect_uri,
                        "grant_type": "authorization_code",
                    },
                )
            )
            access_token = _require_str(token_payload, "access_token")
            profile = _request_json(
                lambda: client.get(
                    GOOGLE_USERINFO_URL,
                    headers={"Authorization": f"Bearer {access_token}"},
                )
            )
        finally:
            if owned:
                client.close()

        return OAuthUserInfo(
            provider=self.name,
            provider_user_id=_require_str(profile, "sub"),
            email=_optional_email(profile.get("email")),
            email_verified=_read_bool(profile, "email_verified"),
        )


class MetaOAuthProvider(_ConfiguredProvider):
    name = OAuthProvider.META.value

    def fetch_user(self, *, code: str, redirect_uri: str) -> OAuthUserInfo:
        client, owned = self._open_client()
        try:
            token_payload = _request_json(
                lambda: client.get(
                    f"{META_GRAPH_API_URL}/oauth/access_token",
                    params={
                        "code": code,
                        "client_id": self._client_id,
                        "client_secret": self._client_secret,
                        "redirect_uri": redirect_uri,
                    },
                )
            )
            access_token = _require_str(token_payload, "access_token")
            profile = _request_json(
                lambda: client.get(
                    f"{META_GRAPH_API_URL}/me",
                    params={"fields": "id,email", "access_token": access_token},
                )
            )
        finally:
            if owned:
                client.close()

        email = _optional_email(profile.get("email"))
        return OAuthUserInfo(
            provider=self.name,
            provider_user_id=_require_str(profile, "id"),
            email=email,
            # Graph API exposes no email verification flag, a returned email implies granted email permission
            email_verified=email is not None,
        )


def _request_json(send: Callable[[], httpx2.Response]) -> dict[str, object]:
    try:
        response = send()
    except httpx2.HTTPError as exc:
        raise OAuthCodeExchangeError() from exc
    if response.is_error:
        raise OAuthCodeExchangeError()
    try:
        payload: object = response.json()
    except ValueError as exc:
        raise OAuthCodeExchangeError() from exc
    if not isinstance(payload, dict):
        raise OAuthCodeExchangeError()
    return payload


def _require_str(payload: dict[str, object], key: str) -> str:
    value = payload.get(key)
    if not isinstance(value, str) or not value:
        raise OAuthCodeExchangeError()
    return value


def _optional_email(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    email = value.strip()
    return email or None


def _read_bool(payload: dict[str, object], key: str) -> bool:
    value = payload.get(key)
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        return value.strip().lower() == "true"
    return False
