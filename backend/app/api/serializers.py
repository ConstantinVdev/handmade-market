from app.core.config import get_settings
from app.models.product import ProductImage, ProductVariant
from app.schemas.product import (
    ProductImageResponse,
    ProductPublicResponse,
    ProductVariantResponse,
)
from app.services.product_service import ProductCard


def media_url(path: str) -> str:
    return f"{get_settings().MEDIA_URL.rstrip('/')}/{path}"


def image_response(image: ProductImage) -> ProductImageResponse:
    return ProductImageResponse(
        id=image.id,
        thumb_url=media_url(image.thumb_path),
        full_url=media_url(image.full_path),
        position=image.position,
    )


def variant_response(variant: ProductVariant) -> ProductVariantResponse:
    return ProductVariantResponse(
        id=variant.id,
        product_id=variant.product_id,
        sku=variant.sku,
        title=variant.title,
        attributes=variant.attributes,
        price=variant.price,
        stock=variant.stock,
        is_default=variant.is_default,
        position=variant.position,
    )


def card_to_public(card: ProductCard) -> ProductPublicResponse:
    product = card.product
    return ProductPublicResponse(
        id=product.id,
        slug=product.slug,
        title=product.title,
        description=product.description,
        price=product.price,
        vat_rate=product.vat_rate,
        stock=product.stock,
        is_unique=product.is_unique,
        is_published=product.is_published,
        views_count=product.views_count,
        likes_count=product.likes_count,
        category_id=product.category_id,
        shop_slug=card.shop_slug,
        shop_name=card.shop_name,
        images=[image_response(image) for image in card.images],
        variants=[variant_response(variant) for variant in card.variants],
        created_at=product.created_at,
        updated_at=product.updated_at,
    )
