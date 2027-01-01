from collections.abc import Sequence

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models.product import ProductImage, ProductVariant
from app.models.promotion import SaleCampaign
from app.schemas.product import (
    ProductImageResponse,
    ProductPublicResponse,
    ProductVariantResponse,
)
from app.services import sale_service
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


def variant_response(
    variant: ProductVariant, pricing: sale_service.VariantPricing | None = None
) -> ProductVariantResponse:
    resolved = pricing or sale_service.resolve_variant_pricing(variant)
    return ProductVariantResponse(
        id=variant.id,
        product_id=variant.product_id,
        sku=variant.sku,
        title=variant.title,
        attributes=variant.attributes,
        price=variant.price,
        compare_at_price=variant.compare_at_price,
        effective_price=resolved.effective_price,
        original_price=resolved.original_price,
        discount_percent=resolved.discount_percent,
        stock=variant.stock,
        is_default=variant.is_default,
        position=variant.position,
    )


def card_to_public(
    card: ProductCard, campaigns: Sequence[SaleCampaign] = ()
) -> ProductPublicResponse:
    product = card.product
    variants = [
        variant_response(
            variant,
            sale_service.resolve_variant_pricing(
                variant,
                shop_id=product.shop_id,
                category_id=product.category_id,
                campaigns=campaigns,
            ),
        )
        for variant in card.variants
    ]
    # Product-level sale info follows the cheapest variant so "from" prices stay consistent
    cheapest = min(variants, key=lambda item: (item.effective_price, item.id), default=None)
    return ProductPublicResponse(
        id=product.id,
        slug=product.slug,
        title=product.title,
        description=product.description,
        price=product.price,
        effective_price=cheapest.effective_price if cheapest else product.price,
        original_price=cheapest.original_price if cheapest else None,
        discount_percent=cheapest.discount_percent if cheapest else None,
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
        variants=variants,
        created_at=product.created_at,
        updated_at=product.updated_at,
    )


def cards_to_public(session: Session, cards: Sequence[ProductCard]) -> list[ProductPublicResponse]:
    campaigns = sale_service.list_active_sale_campaigns(session)
    return [card_to_public(card, campaigns) for card in cards]
