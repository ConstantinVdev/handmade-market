from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.device_token import DevicePlatform

LanguageCode = Annotated[str, StringConstraints(pattern=r"^[a-z]{2}$")]
LocalizedValue = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
# Localized texts are stored as {"en": "...", "de": "..."} JSONB objects
LocalizedText = dict[LanguageCode, LocalizedValue]

Slug = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=3,
        max_length=100,
        pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$",
    ),
]
ShopName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
LegalName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
LegalAddress = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
VatId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=50)]
DeviceTokenValue = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=512)]


class ShopUpsertRequest(BaseModel):
    slug: Slug
    name: ShopName
    bio: LocalizedText = Field(default_factory=dict)
    legal_name: LegalName | None = None
    legal_address: LegalAddress | None = None
    vat_id: VatId | None = None
    return_policy: LocalizedText = Field(default_factory=dict)


class ShopResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    slug: str
    name: str
    bio: dict[str, str]
    legal_name: str | None
    legal_address: str | None
    vat_id: str | None
    return_policy: dict[str, str]
    is_verified: bool
    created_at: datetime
    updated_at: datetime


class PublicShopResponse(BaseModel):
    slug: str
    name: str
    bio: str = Field(description="Localized bio resolved to a single language")
    return_policy: str = Field(description="Localized return policy resolved to a single language")
    legal_name: str | None
    legal_address: str | None
    vat_id: str | None
    is_verified: bool


class DeviceTokenRequest(BaseModel):
    platform: DevicePlatform
    token: DeviceTokenValue


class DeviceTokenDeleteRequest(BaseModel):
    token: DeviceTokenValue


class DeviceTokenResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    platform: DevicePlatform
    token: str
    updated_at: datetime
