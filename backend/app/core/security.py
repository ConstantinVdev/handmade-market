import hashlib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from uuid import uuid4

import jwt
from pwdlib import PasswordHash
from pwdlib.exceptions import PwdlibError

from app.core.config import get_settings

JWT_ALGORITHM = "HS256"
PASSWORD_RESET_TOKEN_TTL = timedelta(minutes=30)
PASSWORD_FINGERPRINT_LENGTH = 24
OAUTH_PASSWORD_FINGERPRINT = "oauth"

_password_hash = PasswordHash.recommended()


class TokenType(StrEnum):
    ACCESS = "access"
    REFRESH = "refresh"
    PASSWORD_RESET = "password_reset"


class InvalidTokenError(Exception):
    """Raised when a token is malformed, expired, revoked or of an unexpected type."""


@dataclass(frozen=True)
class TokenPayload:
    user_id: int
    token_type: TokenType
    expires_at: datetime
    token_id: str


@dataclass(frozen=True)
class PasswordResetPayload:
    user_id: int
    expires_at: datetime
    password_fingerprint: str


def hash_password(password: str) -> str:
    return _password_hash.hash(password)


def verify_password(password: str, hashed_password: str) -> bool:
    try:
        return _password_hash.verify(password, hashed_password)
    except (PwdlibError, ValueError):
        return False


def hash_token(token: str) -> str:
    """Refresh tokens are persisted as SHA-256 digests, never as plain text."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def create_access_token(user_id: int, expires_delta: timedelta | None = None) -> str:
    delta = expires_delta or timedelta(minutes=get_settings().ACCESS_TOKEN_EXPIRE_MINUTES)
    return _encode_token(user_id, TokenType.ACCESS, delta)


def create_refresh_token(user_id: int, expires_delta: timedelta | None = None) -> str:
    delta = expires_delta or timedelta(days=get_settings().REFRESH_TOKEN_EXPIRE_DAYS)
    return _encode_token(user_id, TokenType.REFRESH, delta)


def password_fingerprint(hashed_password: str | None) -> str:
    """Tail slice of the stored hash, so rotating the password invalidates pending reset links."""
    if not hashed_password:
        return OAUTH_PASSWORD_FINGERPRINT
    return hashed_password[-PASSWORD_FINGERPRINT_LENGTH:]


def create_password_reset_token(user_id: int, password_fingerprint: str) -> str:
    return _encode_token(
        user_id,
        TokenType.PASSWORD_RESET,
        PASSWORD_RESET_TOKEN_TTL,
        {"fp": password_fingerprint},
    )


def decode_token(token: str, expected_type: TokenType) -> TokenPayload:
    raw_payload = _decode_raw(token)
    if raw_payload.get("type") != expected_type.value:
        raise InvalidTokenError("Unexpected token type")
    user_id, expires_at = _read_standard_claims(raw_payload)
    return TokenPayload(
        user_id=user_id,
        token_type=expected_type,
        expires_at=expires_at,
        token_id=str(raw_payload["jti"]),
    )


def decode_password_reset_token(token: str) -> PasswordResetPayload:
    raw_payload = _decode_raw(token)
    if raw_payload.get("type") != TokenType.PASSWORD_RESET.value:
        raise InvalidTokenError("Unexpected token type")
    user_id, expires_at = _read_standard_claims(raw_payload)
    fingerprint = raw_payload.get("fp")
    if not isinstance(fingerprint, str) or not fingerprint:
        raise InvalidTokenError("Token payload is malformed")
    return PasswordResetPayload(
        user_id=user_id, expires_at=expires_at, password_fingerprint=fingerprint
    )


def _encode_token(
    user_id: int,
    token_type: TokenType,
    expires_delta: timedelta,
    extra_claims: dict[str, object] | None = None,
) -> str:
    now = datetime.now(UTC)
    payload: dict[str, object] = {
        "sub": str(user_id),
        "type": token_type.value,
        "iat": now,
        "exp": now + expires_delta,
        "jti": uuid4().hex,
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, get_settings().JWT_SECRET_KEY, algorithm=JWT_ALGORITHM)


def _decode_raw(token: str) -> dict[str, object]:
    settings = get_settings()
    try:
        raw_payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[JWT_ALGORITHM],
            options={"require": ["exp", "iat", "sub", "jti", "type"]},
        )
    except jwt.PyJWTError as exc:
        raise InvalidTokenError("Token cannot be decoded") from exc
    return raw_payload


def _read_standard_claims(raw_payload: dict[str, object]) -> tuple[int, datetime]:
    try:
        user_id = int(str(raw_payload["sub"]))
        expires_at = int(str(raw_payload["exp"]))
    except (KeyError, TypeError, ValueError) as exc:
        raise InvalidTokenError("Token payload is malformed") from exc
    return user_id, datetime.fromtimestamp(expires_at, tz=UTC)
