from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import InvalidTokenError, TokenType, decode_token
from app.models.refresh_token import RefreshToken
from app.models.user import User
from app.schemas.auth import (
    ActiveSessionResponse,
    LoginRequest,
    LogoutRequest,
    OAuthLoginRequest,
    PasswordResetAcceptedResponse,
    PasswordResetConfirmRequest,
    PasswordResetRequest,
    RefreshRequest,
    RegisterRequest,
    TokenPairResponse,
    UserResponse,
)
from app.services import auth_service, gdpr_service, oauth_service

router = APIRouter(prefix="/api/auth", tags=["auth"])
bearer_scheme = HTTPBearer(auto_error=False)

DbSession = Annotated[Session, Depends(get_db)]


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    session: DbSession,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> User:
    if credentials is None:
        raise _unauthorized("Not authenticated")
    try:
        payload = decode_token(credentials.credentials, TokenType.ACCESS)
    except InvalidTokenError:
        raise _unauthorized("Invalid or expired access token") from None

    user = session.get(User, payload.user_id)
    if user is None or not user.is_active:
        raise _unauthorized("User is not active")
    return user


def get_oauth_provider(provider: str) -> oauth_service.OAuthProviderClient:
    try:
        return oauth_service.build_oauth_provider(provider)
    except oauth_service.UnknownOAuthProviderError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Unknown OAuth provider"
        ) from None
    except oauth_service.OAuthProviderNotConfiguredError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="OAuth provider is not configured"
        ) from None


OAuthProviderDep = Annotated[oauth_service.OAuthProviderClient, Depends(get_oauth_provider)]


@router.post("/register", response_model=TokenPairResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, session: DbSession) -> TokenPairResponse:
    try:
        user = auth_service.register_user(
            session,
            email=payload.email,
            password=payload.password,
            gdpr_accepted=payload.gdpr_accepted,
            marketing_opt_in=payload.marketing_opt_in,
        )
    except auth_service.GdprConsentRequiredError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="GDPR consent is required"
        ) from None
    except auth_service.EmailAlreadyRegisteredError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Email is already registered"
        ) from None

    tokens = auth_service.issue_token_pair(session, user)
    return TokenPairResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=tokens.expires_in,
    )


@router.post("/login", response_model=TokenPairResponse)
def login(payload: LoginRequest, session: DbSession) -> TokenPairResponse:
    try:
        user = auth_service.authenticate_user(
            session, email=payload.email, password=payload.password
        )
    except auth_service.InvalidCredentialsError:
        raise _unauthorized("Invalid email or password") from None

    tokens = auth_service.issue_token_pair(session, user, device_info=payload.device_info)
    return TokenPairResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=tokens.expires_in,
    )


@router.post("/refresh", response_model=TokenPairResponse)
def refresh(payload: RefreshRequest, session: DbSession) -> TokenPairResponse:
    try:
        tokens = auth_service.rotate_refresh_token(
            session, payload.refresh_token, device_info=payload.device_info
        )
    except auth_service.InvalidRefreshTokenError:
        raise _unauthorized("Invalid or expired refresh token") from None

    return TokenPairResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=tokens.expires_in,
    )


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(payload: LogoutRequest, session: DbSession) -> None:
    # Idempotent: unknown or already revoked tokens are ignored
    auth_service.revoke_refresh_token(session, payload.refresh_token)


@router.get("/me", response_model=UserResponse)
def read_me(current_user: Annotated[User, Depends(get_current_user)]) -> User:
    return current_user


@router.post("/oauth/{provider}", response_model=TokenPairResponse)
def oauth_login(
    payload: OAuthLoginRequest,
    session: DbSession,
    provider_client: OAuthProviderDep,
) -> TokenPairResponse:
    try:
        profile = provider_client.fetch_user(code=payload.code, redirect_uri=payload.redirect_uri)
    except oauth_service.OAuthCodeExchangeError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth authorization code is invalid"
        ) from None

    try:
        tokens = auth_service.get_or_create_oauth_user(
            session,
            provider=profile.provider,
            provider_user_id=profile.provider_user_id,
            email=profile.email,
            email_verified=profile.email_verified,
            gdpr_accepted=payload.gdpr_accepted,
            device_info=payload.device_info,
        )
    except auth_service.OAuthEmailMissingError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth provider did not return an email"
        ) from None
    except auth_service.OAuthEmailNotVerifiedError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="OAuth email is not verified"
        ) from None
    except auth_service.InactiveUserError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="User is not active"
        ) from None

    return TokenPairResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=tokens.expires_in,
    )


@router.post("/password-reset/request", response_model=PasswordResetAcceptedResponse)
def request_password_reset(
    payload: PasswordResetRequest, session: DbSession
) -> PasswordResetAcceptedResponse:
    # Unknown emails get the same answer, so the endpoint cannot be used for account enumeration
    auth_service.request_password_reset(session, payload.email)
    return PasswordResetAcceptedResponse()


@router.post("/password-reset/confirm", status_code=status.HTTP_204_NO_CONTENT)
def confirm_password_reset(payload: PasswordResetConfirmRequest, session: DbSession) -> None:
    try:
        auth_service.confirm_password_reset(session, payload.token, payload.new_password)
    except auth_service.InvalidPasswordResetTokenError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset token",
        ) from None


@router.get("/sessions", response_model=list[ActiveSessionResponse])
def read_sessions(
    session: DbSession, current_user: Annotated[User, Depends(get_current_user)]
) -> list[RefreshToken]:
    return auth_service.list_active_sessions(session, current_user)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_session(
    session_id: int, session: DbSession, current_user: Annotated[User, Depends(get_current_user)]
) -> None:
    try:
        auth_service.revoke_session_by_id(session, current_user, session_id)
    except auth_service.SessionNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Session not found"
        ) from None


@router.post("/sessions/revoke-all", status_code=status.HTTP_204_NO_CONTENT)
def revoke_all_sessions(
    session: DbSession, current_user: Annotated[User, Depends(get_current_user)]
) -> None:
    auth_service.revoke_all_user_sessions(session, current_user)


@router.get("/me/export", response_model=None)
def export_my_data(
    session: DbSession, current_user: Annotated[User, Depends(get_current_user)]
) -> JSONResponse:
    payload = gdpr_service.export_user_gdpr_data(session, current_user)
    return JSONResponse(
        content=payload,
        headers={
            "Content-Disposition": f'attachment; filename="gdpr-export-{current_user.id}.json"'
        },
    )


@router.post("/me/anonymize", status_code=status.HTTP_204_NO_CONTENT)
def anonymize_my_account(
    session: DbSession, current_user: Annotated[User, Depends(get_current_user)]
) -> None:
    gdpr_service.anonymize_user_account(session, current_user)
