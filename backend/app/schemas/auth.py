from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.user import UserRole

EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$"

Email = Annotated[
    str,
    StringConstraints(strip_whitespace=True, to_lower=True, max_length=320, pattern=EMAIL_PATTERN),
]
NewPassword = Annotated[str, StringConstraints(min_length=8, max_length=128)]
ExistingPassword = Annotated[str, StringConstraints(min_length=1, max_length=128)]
Token = Annotated[str, StringConstraints(min_length=1, max_length=4096)]
DeviceInfo = Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)]
AuthorizationCode = Annotated[str, StringConstraints(min_length=1, max_length=4096)]
RedirectUri = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2048)]


class RegisterRequest(BaseModel):
    email: Email
    password: NewPassword
    gdpr_accepted: bool = False
    marketing_opt_in: bool = False


class LoginRequest(BaseModel):
    email: Email
    password: ExistingPassword
    device_info: DeviceInfo | None = None


class RefreshRequest(BaseModel):
    refresh_token: Token
    device_info: DeviceInfo | None = None


class LogoutRequest(BaseModel):
    refresh_token: Token


class OAuthLoginRequest(BaseModel):
    code: AuthorizationCode
    redirect_uri: RedirectUri
    gdpr_accepted: bool = False
    device_info: DeviceInfo | None = None


class TokenPairResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int = Field(description="Access token lifetime in seconds")


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    role: UserRole
    is_active: bool
    marketing_opt_in: bool
    created_at: datetime


class PasswordResetRequest(BaseModel):
    email: Email


class PasswordResetConfirmRequest(BaseModel):
    token: Token
    new_password: NewPassword


class PasswordResetAcceptedResponse(BaseModel):
    status: str = "accepted"


class ActiveSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    device_info: str | None
    created_at: datetime
    expires_at: datetime
