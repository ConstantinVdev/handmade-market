from datetime import datetime
from decimal import Decimal
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.shop import LocalizedText

ProductSlug = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        min_length=3,
        max_length=150,
        pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$",
    ),
]
Money = Annotated[Decimal, Field(max_digits=10, decimal_places=2)]
VatRate = Annotated[Decimal, Field(max_digits=5, decimal_places=2)]
Sku = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64)]
AttributeName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=50)]
AttributeValue = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class CategoryCreateRequest(BaseModel):
    slug: ProductSlug
    name: LocalizedText = Field(min_length=1)


class CategoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    slug: str
    name: dict[str, str]


class ProductImageResponse(BaseModel):
    id: int
    thumb_url: str
    full_url: str
    position: int


class ProductVariantResponse(BaseModel):
    id: int
    product_id: int
    sku: str | None
    title: dict[str, str]
    attributes: dict[str, str]
    price: Decimal
    compare_at_price: Decimal | None
    effective_price: Decimal
    original_price: Decimal | None
    discount_percent: Decimal | None
    stock: int
    is_default: bool
    position: int


class ProductVariantCreateRequest(BaseModel):
    sku: Sku | None = None
    title: LocalizedText = Field(min_length=1)
    attributes: dict[AttributeName, AttributeValue] = Field(default_factory=dict)
    price: Money = Field(gt=0)
    compare_at_price: Money | None = None
    stock: int = Field(default=1, ge=0)
    is_default: bool = False
    position: int = Field(default=0, ge=0)

    @model_validator(mode="after")
    def _compare_at_price_above_price(self) -> Self:
        # A struck-through price only makes sense when it is higher than the charged price
        if self.compare_at_price is not None and self.compare_at_price <= self.price:
            raise ValueError("compare_at_price must be greater than price")
        return self


class ProductVariantUpdateRequest(ProductVariantCreateRequest):
    """Full replacement payload for PUT /api/master/products/{product_id}/variants/{variant_id}."""


class ProductCreateRequest(BaseModel):
    slug: ProductSlug
    title: LocalizedText = Field(min_length=1)
    description: LocalizedText = Field(default_factory=dict)
    category_id: int | None = None
    price: Money = Field(gt=0)
    vat_rate: VatRate = Field(default=Decimal("19.00"), ge=0, le=100)
    stock: int = Field(default=1, ge=0)
    is_unique: bool = True
    is_published: bool = True

    @model_validator(mode="after")
    def _unique_product_has_single_item(self) -> Self:
        # A unique handmade item cannot exist in more than one copy
        if self.is_unique and self.stock > 1:
            raise ValueError("stock must be 0 or 1 when is_unique is enabled")
        return self


class ProductUpdateRequest(ProductCreateRequest):
    """Full replacement payload for PUT /api/master/products/{product_id}."""


class ProductPublicResponse(BaseModel):
    id: int
    slug: str
    title: dict[str, str]
    description: dict[str, str]
    price: Decimal
    effective_price: Decimal
    original_price: Decimal | None
    discount_percent: Decimal | None
    vat_rate: Decimal
    stock: int
    is_unique: bool
    is_published: bool
    views_count: int
    likes_count: int
    category_id: int | None
    shop_slug: str
    shop_name: str
    images: list[ProductImageResponse]
    variants: list[ProductVariantResponse]
    created_at: datetime
    updated_at: datetime


class ProductListResponse(BaseModel):
    items: list[ProductPublicResponse]
    total: int
    limit: int
    offset: int


class ProductViewResponse(BaseModel):
    views_count: int
