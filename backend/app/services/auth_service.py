from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import (
    InvalidTokenError,
    TokenType,
    create_access_token,
    create_password_reset_token,
    create_refresh_token,
    decode_password_reset_token,
    decode_token,
    hash_password,
    hash_token,
    password_fingerprint,
    verify_password,
)
from app.models.oauth_account import OAuthAccount
from app.models.refresh_token import RefreshToken
from app.models.user import User, UserRole


class AuthError(Exception):
    """Base class for authentication domain errors."""


class GdprConsentRequiredError(AuthError):
    pass


class EmailAlreadyRegisteredError(AuthError):
    pass


class InvalidCredentialsError(AuthError):
    pass


class InvalidRefreshTokenError(AuthError):
    pass


class OAuthEmailMissingError(AuthError):
    pass


class OAuthEmailNotVerifiedError(AuthError):
    pass


class InactiveUserError(AuthError):
    pass


class InvalidPasswordResetTokenError(AuthError):
    pass


class SessionNotFoundError(AuthError):
    pass


@dataclass(frozen=True)
class TokenPair:
    access_token: str
    refresh_token: str
    expires_in: int


def register_user(
    session: Session,
    *,
    email: str,
    password: str,
    gdpr_accepted: bool,
    marketing_opt_in: bool = False,
) -> User:
    if not gdpr_accepted:
        raise GdprConsentRequiredError()
    normalized_email = _normalize_email(email)
    if session.scalar(select(User.id).where(User.email == normalized_email)) is not None:
        raise EmailAlreadyRegisteredError()

    user = User(
        email=normalized_email,
        hashed_password=hash_password(password),
        role=UserRole.BUYER,
        gdpr_accepted_at=datetime.now(UTC),
        marketing_opt_in=marketing_opt_in,
    )
    session.add(user)
    try:
        session.commit()
    except IntegrityError as exc:
        # Lost a race with a concurrent registration of the same email
        session.rollback()
        raise EmailAlreadyRegisteredError() from exc
    session.refresh(user)
    return user


def authenticate_user(session: Session, *, email: str, password: str) -> User:
    user = session.scalar(select(User).where(User.email == _normalize_email(email)))
    if user is None or not user.hashed_password:
        raise InvalidCredentialsError()
    if not verify_password(password, user.hashed_password) or not user.is_active:
        raise InvalidCredentialsError()
    return user


def issue_token_pair(session: Session, user: User, *, device_info: str | None = None) -> TokenPair:
    pair = _build_token_pair(session, user, device_info)
    session.commit()
    return pair


def rotate_refresh_token(session: Session, refresh_token: str, *, device_info: str | None = None) -> TokenPair:
    stored = _load_usable_refresh_token(session, refresh_token)
    user = session.get(User, stored.user_id)
    if user is None or not user.is_active:
        raise InvalidRefreshTokenError()

    # Single-use rotation: revoking the presented token and issuing the new one commit atomically
    stored.revoked_at = datetime.now(UTC)
    pair = _build_token_pair(session, user, device_info or stored.device_info)
    session.commit()
    return pair


def get_or_create_oauth_user(
    session: Session,
    *,
    provider: str,
    provider_user_id: str,
    email: str | None,
    email_verified: bool,
    gdpr_accepted: bool,
    device_info: str | None = None,
) -> TokenPair:
    account = session.scalar(
        select(OAuthAccount).where(
            OAuthAccount.provider == provider,
            OAuthAccount.provider_user_id == provider_user_id,
        )
    )
    if account is not None:
        user = session.get(User, account.user_id)
        if user is None or not user.is_active:
            raise InactiveUserError()
        return issue_token_pair(session, user, device_info=device_info)

    if email is None:
        raise OAuthEmailMissingError()
    if not email_verified:
        # An unverified provider email must never be linked to an existing account
        raise OAuthEmailNotVerifiedError()

    normalized_email = _normalize_email(email)
    user = session.scalar(select(User).where(User.email == normalized_email))
    if user is not None:
        if not user.is_active:
            raise InactiveUserError()
    else:
        user = User(
            email=normalized_email,
            hashed_password=None,
            role=UserRole.BUYER,
            gdpr_accepted_at=datetime.now(UTC) if gdpr_accepted else None,
        )
        session.add(user)
        session.flush()  # assigns user.id before linking the provider account

    session.add(OAuthAccount(user_id=user.id, provider=provider, provider_user_id=provider_user_id))
    return issue_token_pair(session, user, device_info=device_info)


def revoke_refresh_token(session: Session, refresh_token: str) -> bool:
    stored = session.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
    if stored is None or stored.revoked_at is not None:
        return False
    stored.revoked_at = datetime.now(UTC)
    session.commit()
    return True


def request_password_reset(session: Session, email: str) -> str | None:
    """Returns a reset token for active users only; callers must answer the same way for unknown emails."""
    user = session.scalar(select(User).where(User.email == _normalize_email(email)))
    if user is None or not user.is_active:
        return None
    return create_password_reset_token(user.id, password_fingerprint(user.hashed_password))


def confirm_password_reset(session: Session, token: str, new_password: str) -> User:
    try:
        payload = decode_password_reset_token(token)
    except InvalidTokenError as exc:
        raise InvalidPasswordResetTokenError() from exc

    user = session.get(User, payload.user_id)
    # The fingerprint binds the token to the hash it was issued for, which makes it single-use
    if (
        user is None
        or not user.is_active
        or password_fingerprint(user.hashed_password) != payload.password_fingerprint
    ):
        raise InvalidPasswordResetTokenError()

    user.hashed_password = hash_password(new_password)
    _revoke_active_tokens(session, user.id)
    session.commit()
    session.refresh(user)
    return user


def list_active_sessions(session: Session, user: User) -> list[RefreshToken]:
    now = datetime.now(UTC)
    return list(
        session.scalars(
            select(RefreshToken)
            .where(
                RefreshToken.user_id == user.id,
                RefreshToken.revoked_at.is_(None),
                RefreshToken.expires_at > now,
            )
            .order_by(RefreshToken.created_at.desc(), RefreshToken.id.desc())
        )
    )


def revoke_session_by_id(session: Session, user: User, session_id: int) -> bool:
    stored = session.scalar(
        select(RefreshToken).where(
            RefreshToken.id == session_id, RefreshToken.user_id == user.id
        )
    )
    if stored is None:
        raise SessionNotFoundError(session_id)
    if stored.revoked_at is not None:
        return False
    stored.revoked_at = datetime.now(UTC)
    session.commit()
    return True


def revoke_all_user_sessions(session: Session, user: User) -> int:
    revoked = _revoke_active_tokens(session, user.id)
    session.commit()
    return revoked


def _revoke_active_tokens(session: Session, user_id: int) -> int:
    now = datetime.now(UTC)
    rows = list(
        session.scalars(
            select(RefreshToken).where(
                RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None)
            )
        )
    )
    for row in rows:
        row.revoked_at = now
    return len(rows)


def _build_token_pair(session: Session, user: User, device_info: str | None) -> TokenPair:
    settings = get_settings()
    access_token = create_access_token(user.id)
    refresh_token = create_refresh_token(user.id)
    session.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(refresh_token),
            device_info=device_info,
            expires_at=datetime.now(UTC) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        )
    )
    return TokenPair(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
    )


def _load_usable_refresh_token(session: Session, refresh_token: str) -> RefreshToken:
    try:
        payload = decode_token(refresh_token, TokenType.REFRESH)
    except InvalidTokenError as exc:
        raise InvalidRefreshTokenError() from exc

    stored = session.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(refresh_token)))
    if stored is None or stored.revoked_at is not None or stored.expires_at <= datetime.now(UTC):
        # Replayed rotated tokens are rejected here as well
        raise InvalidRefreshTokenError()
    if stored.user_id != payload.user_id:
        raise InvalidRefreshTokenError()
    return stored


def _normalize_email(email: str) -> str:
    return email.strip().lower()
