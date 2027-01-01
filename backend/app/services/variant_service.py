from collections.abc import Mapping, Sequence
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.product import Product, ProductVariant
from app.models.user import User
from app.schemas.product import ProductVariantCreateRequest, ProductVariantUpdateRequest
from app.services.product_service import (
    ProductError,
    ProductNotFoundError,
    ProductRuleViolationError,
    _get_owned_product,
    _get_owned_shop,
)

DEFAULT_VARIANT_TITLE: Mapping[str, str] = {"en": "Standard", "de": "Standard"}


class VariantNotFoundError(ProductError):
    pass


class VariantSkuAlreadyTakenError(ProductError):
    pass


def build_default_variant(product: Product) -> ProductVariant:
    """Baseline variant built after the Product is flushed so its id is available."""
    return ProductVariant(
        product_id=product.id,
        title=dict(DEFAULT_VARIANT_TITLE),
        price=product.price,
        stock=product.stock,
        is_default=True,
        position=0,
    )


def load_variants(
    session: Session, product_ids: Sequence[int]
) -> dict[int, tuple[ProductVariant, ...]]:
    if not product_ids:
        return {}
    variants = session.scalars(
        select(ProductVariant)
        .where(ProductVariant.product_id.in_(product_ids))
        .order_by(ProductVariant.position, ProductVariant.id)
    ).all()
    grouped: dict[int, list[ProductVariant]] = {}
    for variant in variants:
        grouped.setdefault(variant.product_id, []).append(variant)
    return {product_id: tuple(items) for product_id, items in grouped.items()}


def sync_product_from_variants(session: Session, product_id: int) -> Product:
    """Recompute Product stock (sum) and price (min) from its variants; caller commits."""
    product = session.scalar(select(Product).where(Product.id == product_id))
    if product is None:
        raise ProductNotFoundError()
    variants = list(
        session.scalars(select(ProductVariant).where(ProductVariant.product_id == product_id))
    )
    if not variants:
        return product
    product.stock = sum(variant.stock for variant in variants)
    product.price = min(variant.price for variant in variants)
    session.flush()
    return product


def create_product_variant(
    session: Session, user: User, product_id: int, data: ProductVariantCreateRequest
) -> ProductVariant:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)
    _validate_unique_stock(product, _variants_stock_total(session, product.id) + data.stock)
    _ensure_sku_free(session, data.sku)
    if data.is_default:
        _clear_default_variants(session, product.id)

    variant = ProductVariant(
        product_id=product.id,
        sku=data.sku,
        title=dict(data.title),
        attributes=dict(data.attributes),
        price=data.price,
        compare_at_price=data.compare_at_price,
        stock=data.stock,
        is_default=data.is_default,
        position=data.position,
    )
    session.add(variant)
    try:
        session.flush()
        sync_product_from_variants(session, product.id)
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise VariantSkuAlreadyTakenError() from exc
    session.refresh(variant)
    return variant


def update_product_variant(
    session: Session,
    user: User,
    product_id: int,
    variant_id: int,
    data: ProductVariantUpdateRequest,
) -> ProductVariant:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)
    variant = _get_owned_variant(session, product, variant_id)
    other_stock = _variants_stock_total(session, product.id, exclude_id=variant.id)
    _validate_unique_stock(product, other_stock + data.stock)
    _ensure_sku_free(session, data.sku, exclude_id=variant.id)
    if data.is_default:
        _clear_default_variants(session, product.id, keep_id=variant.id)

    variant.sku = data.sku
    variant.title = dict(data.title)
    variant.attributes = dict(data.attributes)
    variant.price = data.price
    variant.compare_at_price = data.compare_at_price
    variant.stock = data.stock
    variant.is_default = data.is_default
    variant.position = data.position
    try:
        session.flush()
        sync_product_from_variants(session, product.id)
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise VariantSkuAlreadyTakenError() from exc
    session.refresh(variant)
    return variant


def delete_product_variant(
    session: Session, user: User, product_id: int, variant_id: int
) -> bool:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)
    variant = _get_owned_variant(session, product, variant_id)
    remaining = list(
        session.scalars(
            select(ProductVariant)
            .where(ProductVariant.product_id == product.id, ProductVariant.id != variant.id)
            .order_by(ProductVariant.position, ProductVariant.id)
        )
    )
    if not remaining:
        raise ProductRuleViolationError("a product must keep at least one variant")

    was_default = variant.is_default
    session.delete(variant)
    session.flush()
    if was_default:
        remaining[0].is_default = True
    sync_product_from_variants(session, product.id)
    session.commit()
    return True


def apply_product_update_to_variants(
    session: Session, product: Product, *, price: Decimal, stock: int
) -> None:
    """Keep variants and the denormalized Product price/stock fields consistent on PUT."""
    variants = list(
        session.scalars(select(ProductVariant).where(ProductVariant.product_id == product.id))
    )
    if not variants:
        return
    # A single variant mirrors the payload; several variants own price/stock themselves
    if len(variants) == 1:
        variants[0].price = price
        variants[0].stock = stock
        session.flush()
    _validate_unique_stock(product, sum(variant.stock for variant in variants))
    product.price = min(variant.price for variant in variants)
    product.stock = sum(variant.stock for variant in variants)


def _get_owned_variant(session: Session, product: Product, variant_id: int) -> ProductVariant:
    variant = session.scalar(
        select(ProductVariant).where(
            ProductVariant.id == variant_id, ProductVariant.product_id == product.id
        )
    )
    if variant is None:
        raise VariantNotFoundError()
    return variant


def _variants_stock_total(
    session: Session, product_id: int, *, exclude_id: int | None = None
) -> int:
    stmt = select(func.coalesce(func.sum(ProductVariant.stock), 0)).where(
        ProductVariant.product_id == product_id
    )
    if exclude_id is not None:
        stmt = stmt.where(ProductVariant.id != exclude_id)
    return int(session.scalar(stmt) or 0)


def _validate_unique_stock(product: Product, total_stock: int) -> None:
    if product.is_unique and total_stock > 1:
        raise ProductRuleViolationError("stock must be 0 or 1 when is_unique is enabled")


def _ensure_sku_free(session: Session, sku: str | None, *, exclude_id: int | None = None) -> None:
    if sku is None:
        return
    stmt = select(ProductVariant.id).where(ProductVariant.sku == sku)
    if exclude_id is not None:
        stmt = stmt.where(ProductVariant.id != exclude_id)
    if session.scalar(stmt) is not None:
        raise VariantSkuAlreadyTakenError()


def _clear_default_variants(
    session: Session, product_id: int, *, keep_id: int | None = None
) -> None:
    variants = session.scalars(
        select(ProductVariant).where(
            ProductVariant.product_id == product_id, ProductVariant.is_default.is_(True)
        )
    ).all()
    for variant in variants:
        if variant.id != keep_id:
            variant.is_default = False
