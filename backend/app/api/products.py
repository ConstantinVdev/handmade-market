from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.api.serializers import card_to_public, cards_to_public, image_response, variant_response
from app.core.config import get_settings
from app.core.db import get_db
from app.media.storage import StorageService, get_storage_service
from app.models.product import Category
from app.models.user import User, UserRole
from app.schemas.config import PublicConfigResponse
from app.schemas.product import (
    CategoryCreateRequest,
    CategoryResponse,
    ProductCreateRequest,
    ProductImageResponse,
    ProductListResponse,
    ProductPublicResponse,
    ProductUpdateRequest,
    ProductVariantCreateRequest,
    ProductVariantResponse,
    ProductVariantUpdateRequest,
    ProductViewResponse,
)
from app.services import product_service, sale_service, variant_service

categories_router = APIRouter(prefix="/api/categories", tags=["categories"])
products_router = APIRouter(prefix="/api/products", tags=["products"])
config_router = APIRouter(prefix="/api/config", tags=["config"])
master_router = APIRouter(prefix="/api/master/products", tags=["master-products"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
MediaStorage = Annotated[StorageService, Depends(get_storage_service)]

ERROR_RESPONSES: tuple[tuple[type[product_service.ProductError], int, str], ...] = (
    (
        product_service.ProductManagerRoleRequiredError,
        status.HTTP_403_FORBIDDEN,
        "Only master or superadmin accounts can manage products",
    ),
    (
        product_service.MasterShopRequiredError,
        status.HTTP_404_NOT_FOUND,
        "Shop profile is not created yet",
    ),
    (product_service.ProductNotFoundError, status.HTTP_404_NOT_FOUND, "Product not found"),
    (product_service.ProductImageNotFoundError, status.HTTP_404_NOT_FOUND, "Product image not found"),
    (product_service.CategoryNotFoundError, status.HTTP_404_NOT_FOUND, "Category not found"),
    (variant_service.VariantNotFoundError, status.HTTP_404_NOT_FOUND, "Product variant not found"),
    (
        product_service.ProductSlugAlreadyTakenError,
        status.HTTP_409_CONFLICT,
        "Product slug is already taken",
    ),
    (
        product_service.CategorySlugAlreadyTakenError,
        status.HTTP_409_CONFLICT,
        "Category slug is already taken",
    ),
    (
        variant_service.VariantSkuAlreadyTakenError,
        status.HTTP_409_CONFLICT,
        "Variant SKU is already taken",
    ),
    (
        product_service.ProductImageLimitError,
        status.HTTP_409_CONFLICT,
        f"A product can have at most {product_service.MAX_PRODUCT_IMAGES} images",
    ),
    (
        product_service.ProductRuleViolationError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Product violates stock or variant rules",
    ),
    (
        product_service.ProductImageTooLargeError,
        status.HTTP_413_CONTENT_TOO_LARGE,
        "Image exceeds the upload size limit",
    ),
    (
        product_service.ProductImageRejectedError,
        status.HTTP_400_BAD_REQUEST,
        "Image file is not a valid JPEG, PNG or WebP picture",
    ),
)


def _raise_http_error(exc: product_service.ProductError) -> NoReturn:
    for error_type, status_code, detail in ERROR_RESPONSES:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


def _parse_ids(raw_ids: str) -> list[int]:
    tokens = [token.strip() for token in raw_ids.split(",") if token.strip()]
    try:
        ids = [int(token) for token in tokens]
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="ids must be comma-separated integers",
        ) from None
    if not ids or any(product_id <= 0 for product_id in ids):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="ids must be positive integers",
        )
    return ids


@categories_router.get("", response_model=list[CategoryResponse])
def read_categories(session: DbSession) -> list[Category]:
    return product_service.list_categories(session)


@categories_router.post(
    "", response_model=CategoryResponse, status_code=status.HTTP_201_CREATED
)
def create_category(
    payload: CategoryCreateRequest, session: DbSession, current_user: CurrentUser
) -> Category:
    if current_user.role is not UserRole.SUPERADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only superadmin accounts can manage categories",
        )
    try:
        return product_service.create_category(session, payload.slug, payload.name)
    except product_service.ProductError as exc:
        _raise_http_error(exc)


@products_router.get("", response_model=ProductListResponse)
def read_public_products(
    session: DbSession,
    category_slug: str | None = None,
    shop_slug: str | None = None,
    search: str | None = None,
    in_stock_only: bool = False,
    on_sale_only: bool = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ProductListResponse:
    cards, total = product_service.list_public_products(
        session,
        category_slug=category_slug,
        shop_slug=shop_slug,
        search=search,
        in_stock_only=in_stock_only,
        on_sale_only=on_sale_only,
        limit=limit,
        offset=offset,
    )
    return ProductListResponse(
        items=cards_to_public(session, cards), total=total, limit=limit, offset=offset
    )


# "/by-ids" must stay above the "/{slug}" route to avoid being read as a slug
@products_router.get("/by-ids", response_model=list[ProductPublicResponse])
def read_products_by_ids(ids: str, session: DbSession) -> list[ProductPublicResponse]:
    cards = product_service.get_products_by_ids(session, _parse_ids(ids))
    return cards_to_public(session, cards)


@products_router.get("/{slug}", response_model=ProductPublicResponse)
def read_public_product(slug: str, session: DbSession) -> ProductPublicResponse:
    try:
        card = product_service.get_public_product_by_slug(session, slug)
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    campaigns = sale_service.list_active_sale_campaigns(session)
    return card_to_public(card, campaigns)


@products_router.post("/{slug}/view", response_model=ProductViewResponse)
def register_product_view(slug: str, session: DbSession) -> ProductViewResponse:
    try:
        views_count = product_service.increment_product_views(session, slug)
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return ProductViewResponse(views_count=views_count)


@master_router.get("", response_model=list[ProductPublicResponse])
def read_master_products(
    session: DbSession, current_user: CurrentUser
) -> list[ProductPublicResponse]:
    try:
        cards = product_service.list_master_products(session, current_user)
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return cards_to_public(session, cards)


@master_router.post("", response_model=ProductPublicResponse, status_code=status.HTTP_201_CREATED)
def create_master_product(
    payload: ProductCreateRequest, session: DbSession, current_user: CurrentUser
) -> ProductPublicResponse:
    try:
        card = product_service.create_master_product(session, current_user, payload)
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return cards_to_public(session, [card])[0]


@master_router.put("/{product_id}", response_model=ProductPublicResponse)
def update_master_product(
    product_id: int, payload: ProductUpdateRequest, session: DbSession, current_user: CurrentUser
) -> ProductPublicResponse:
    try:
        card = product_service.update_master_product(session, current_user, product_id, payload)
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return cards_to_public(session, [card])[0]


@master_router.delete("/{product_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_master_product(
    product_id: int, session: DbSession, current_user: CurrentUser, storage: MediaStorage
) -> None:
    try:
        product_service.delete_master_product(session, current_user, product_id, storage)
    except product_service.ProductError as exc:
        _raise_http_error(exc)


@master_router.post(
    "/{product_id}/images", response_model=ProductImageResponse, status_code=status.HTTP_201_CREATED
)
async def upload_product_image(
    product_id: int,
    file: UploadFile,
    session: DbSession,
    current_user: CurrentUser,
    storage: MediaStorage,
) -> ProductImageResponse:
    raw_bytes = await file.read()
    try:
        image = product_service.add_product_image(
            session, current_user, product_id, raw_bytes, storage
        )
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return image_response(image)


@master_router.delete("/{product_id}/images/{image_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_product_image(
    product_id: int,
    image_id: int,
    session: DbSession,
    current_user: CurrentUser,
    storage: MediaStorage,
) -> None:
    try:
        product_service.delete_product_image(session, current_user, product_id, image_id, storage)
    except product_service.ProductError as exc:
        _raise_http_error(exc)


@config_router.get("/public", response_model=PublicConfigResponse)
def read_public_config() -> PublicConfigResponse:
    settings = get_settings()
    return PublicConfigResponse(
        base_currency="EUR",
        rates={"EUR": "1.00", "USD": str(settings.USD_PER_EUR)},
    )


@master_router.post(
    "/{product_id}/variants",
    response_model=ProductVariantResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_master_variant(
    product_id: int,
    payload: ProductVariantCreateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> ProductVariantResponse:
    try:
        variant = variant_service.create_product_variant(session, current_user, product_id, payload)
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return variant_response(variant)


@master_router.put("/{product_id}/variants/{variant_id}", response_model=ProductVariantResponse)
def update_master_variant(
    product_id: int,
    variant_id: int,
    payload: ProductVariantUpdateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> ProductVariantResponse:
    try:
        variant = variant_service.update_product_variant(
            session, current_user, product_id, variant_id, payload
        )
    except product_service.ProductError as exc:
        _raise_http_error(exc)
    return variant_response(variant)


@master_router.delete(
    "/{product_id}/variants/{variant_id}", status_code=status.HTTP_204_NO_CONTENT
)
def delete_master_variant(
    product_id: int,
    variant_id: int,
    session: DbSession,
    current_user: CurrentUser,
) -> None:
    try:
        variant_service.delete_product_variant(session, current_user, product_id, variant_id)
    except product_service.ProductError as exc:
        _raise_http_error(exc)


