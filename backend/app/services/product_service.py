from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from uuid import uuid4

from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.media.image_processor import ImageProcessingError, ImageTooLargeError, process_product_image
from app.media.storage import StorageService
from app.models.product import Category, Product, ProductImage, ProductVariant
from app.models.shop import Shop
from app.models.user import User, UserRole
from app.schemas.product import ProductCreateRequest, ProductUpdateRequest
from app.services import sale_service

PRODUCT_MANAGER_ROLES = frozenset({UserRole.MASTER, UserRole.SUPERADMIN})
MAX_BATCH_IDS = 20
MAX_PRODUCT_IMAGES = 8
SEARCH_LOCALES = ("en", "de")


class ProductError(Exception):
    """Base class for catalog and product management domain errors."""


class ProductManagerRoleRequiredError(ProductError):
    pass


class MasterShopRequiredError(ProductError):
    pass


class ProductNotFoundError(ProductError):
    pass


class ProductSlugAlreadyTakenError(ProductError):
    pass


class CategoryNotFoundError(ProductError):
    pass


class CategorySlugAlreadyTakenError(ProductError):
    pass


class ProductRuleViolationError(ProductError):
    pass


class ProductImageNotFoundError(ProductError):
    pass


class ProductImageLimitError(ProductError):
    pass


class ProductImageTooLargeError(ProductError):
    pass


class ProductImageRejectedError(ProductError):
    pass


@dataclass(frozen=True)
class ProductCard:
    """Product joined with its shop card data, ordered images and variants."""

    product: Product
    shop_slug: str
    shop_name: str
    images: tuple[ProductImage, ...]
    variants: tuple[ProductVariant, ...]


def list_categories(session: Session) -> list[Category]:
    return list(session.scalars(select(Category).order_by(Category.slug)).all())


def create_category(session: Session, slug: str, name: Mapping[str, str]) -> Category:
    normalized_slug = _normalize_slug(slug)
    if session.scalar(select(Category.id).where(Category.slug == normalized_slug)) is not None:
        raise CategorySlugAlreadyTakenError()

    category = Category(slug=normalized_slug, name=dict(name))
    session.add(category)
    try:
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise CategorySlugAlreadyTakenError() from exc
    session.refresh(category)
    return category


def list_public_products(
    session: Session,
    *,
    category_slug: str | None = None,
    shop_slug: str | None = None,
    search: str | None = None,
    in_stock_only: bool = False,
    on_sale_only: bool = False,
    limit: int = 20,
    offset: int = 0,
) -> tuple[list[ProductCard], int]:
    stmt = (
        select(Product, Shop.slug, Shop.name)
        .join(Shop, Shop.id == Product.shop_id)
        .where(Product.is_published.is_(True))
    )
    if category_slug:
        stmt = stmt.join(Category, Category.id == Product.category_id).where(
            Category.slug == _normalize_slug(category_slug)
        )
    if shop_slug:
        stmt = stmt.where(Shop.slug == _normalize_slug(shop_slug))
    if in_stock_only:
        stmt = stmt.where(Product.stock > 0)
    if on_sale_only:
        stmt = stmt.where(sale_service.on_sale_product_condition(session))
    term = (search or "").strip()
    if term:
        pattern = _like_pattern(term)
        stmt = stmt.where(
            or_(
                *(
                    Product.title[locale].astext.ilike(pattern, escape="\\")
                    for locale in SEARCH_LOCALES
                )
            )
        )

    total = session.scalar(select(func.count()).select_from(stmt.subquery())) or 0
    rows = session.execute(
        stmt.order_by(Product.created_at.desc(), Product.id.desc()).limit(limit).offset(offset)
    ).all()
    return _cards_from_rows(session, rows), total


def get_public_product_by_slug(session: Session, slug: str) -> ProductCard:
    row = session.execute(
        select(Product, Shop.slug, Shop.name)
        .join(Shop, Shop.id == Product.shop_id)
        .where(Product.slug == _normalize_slug(slug), Product.is_published.is_(True))
    ).first()
    if row is None:
        raise ProductNotFoundError()
    return _card_from_row(session, row)


def get_products_by_ids(session: Session, ids: Sequence[int]) -> list[ProductCard]:
    """Published products for the "recently viewed" strip, capped at MAX_BATCH_IDS."""
    unique_ids = list(dict.fromkeys(ids))[:MAX_BATCH_IDS]
    if not unique_ids:
        return []

    rows = session.execute(
        select(Product, Shop.slug, Shop.name)
        .join(Shop, Shop.id == Product.shop_id)
        .where(Product.id.in_(unique_ids), Product.is_published.is_(True))
    ).all()
    cards = _cards_from_rows(session, rows)
    order = {product_id: index for index, product_id in enumerate(unique_ids)}
    cards.sort(key=lambda card: order.get(card.product.id, len(order)))
    return cards


def increment_product_views(session: Session, slug: str) -> int:
    stmt = (
        update(Product)
        .where(Product.slug == _normalize_slug(slug), Product.is_published.is_(True))
        .values(views_count=Product.views_count + 1)
        .returning(Product.views_count)
    )
    views_count = session.scalar(stmt)
    if views_count is None:
        session.rollback()
        raise ProductNotFoundError()
    session.commit()
    return views_count


def build_product_cards(
    session: Session, rows: Sequence[tuple[Product, str, str]]
) -> list[ProductCard]:
    """Assemble cards (shop data + ordered images) from (Product, shop_slug, shop_name) rows."""
    return _cards_from_rows(session, rows)


def list_master_products(session: Session, user: User) -> list[ProductCard]:
    shop = _get_owned_shop(session, user)
    products = session.scalars(
        select(Product)
        .where(Product.shop_id == shop.id)
        .order_by(Product.created_at.desc(), Product.id.desc())
    ).all()
    rows = [(product, shop.slug, shop.name) for product in products]
    return _cards_from_rows(session, rows)


def create_master_product(session: Session, user: User, data: ProductCreateRequest) -> ProductCard:
    shop = _get_owned_shop(session, user)
    _validate_stock_rule(is_unique=data.is_unique, stock=data.stock)
    slug = _normalize_slug(data.slug)
    if session.scalar(select(Product.id).where(Product.slug == slug)) is not None:
        raise ProductSlugAlreadyTakenError()
    _ensure_category_exists(session, data.category_id)

    product = Product(
        shop_id=shop.id,
        category_id=data.category_id,
        slug=slug,
        title=dict(data.title),
        description=dict(data.description),
        price=data.price,
        vat_rate=data.vat_rate,
        stock=data.stock,
        is_unique=data.is_unique,
        is_published=data.is_published,
    )
    session.add(product)
    try:
        session.flush()
        # Deferred import: variant_service imports this module for its error hierarchy
        from app.services import variant_service

        session.add(variant_service.build_default_variant(product))
        session.commit()
    except IntegrityError as exc:
        session.rollback()
        raise ProductSlugAlreadyTakenError() from exc
    session.refresh(product)
    return _cards_from_rows(session, [(product, shop.slug, shop.name)])[0]


def update_master_product(
    session: Session, user: User, product_id: int, data: ProductUpdateRequest
) -> ProductCard:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)
    _validate_stock_rule(is_unique=data.is_unique, stock=data.stock)
    slug = _normalize_slug(data.slug)
    conflict_id = session.scalar(
        select(Product.id).where(Product.slug == slug, Product.id != product.id)
    )
    if conflict_id is not None:
        raise ProductSlugAlreadyTakenError()
    _ensure_category_exists(session, data.category_id)

    product.category_id = data.category_id
    product.slug = slug
    product.title = dict(data.title)
    product.description = dict(data.description)
    product.price = data.price
    product.vat_rate = data.vat_rate
    product.stock = data.stock
    product.is_unique = data.is_unique
    product.is_published = data.is_published
    # Deferred import: variant_service imports this module for its error hierarchy
    from app.services import variant_service

    try:
        variant_service.apply_product_update_to_variants(
            session, product, price=data.price, stock=data.stock
        )
        session.commit()
    except ProductError:
        session.rollback()
        raise
    except IntegrityError as exc:
        session.rollback()
        raise ProductSlugAlreadyTakenError() from exc
    session.refresh(product)
    return _cards_from_rows(session, [(product, shop.slug, shop.name)])[0]


def delete_master_product(
    session: Session, user: User, product_id: int, storage: StorageService
) -> bool:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)
    image_paths = [
        path
        for image in session.scalars(
            select(ProductImage).where(ProductImage.product_id == product.id)
        ).all()
        for path in (image.thumb_path, image.full_path)
    ]
    session.delete(product)
    session.commit()
    # Files are removed after the commit so a rolled back delete never orphans stored media
    storage.delete_files(image_paths)
    return True


def add_product_image(
    session: Session, user: User, product_id: int, raw_bytes: bytes, storage: StorageService
) -> ProductImage:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)

    existing_count = session.scalar(
        select(func.count()).select_from(ProductImage).where(ProductImage.product_id == product.id)
    )
    if (existing_count or 0) >= MAX_PRODUCT_IMAGES:
        raise ProductImageLimitError()

    try:
        processed = process_product_image(raw_bytes)
    except ImageTooLargeError as exc:
        raise ProductImageTooLargeError(str(exc)) from exc
    except ImageProcessingError as exc:
        raise ProductImageRejectedError(str(exc)) from exc

    stem = f"products/{product.id}/{uuid4().hex}"
    thumb_path = f"{stem}_thumb.webp"
    full_path = f"{stem}_full.webp"
    storage.save_bytes(processed.thumb_bytes, thumb_path)
    try:
        storage.save_bytes(processed.full_bytes, full_path)
        max_position = session.scalar(
            select(func.max(ProductImage.position)).where(ProductImage.product_id == product.id)
        )
        image = ProductImage(
            product_id=product.id,
            thumb_path=thumb_path,
            full_path=full_path,
            position=0 if max_position is None else max_position + 1,
        )
        session.add(image)
        session.commit()
    except Exception:
        session.rollback()
        storage.delete_files((thumb_path, full_path))
        raise
    session.refresh(image)
    return image


def delete_product_image(
    session: Session, user: User, product_id: int, image_id: int, storage: StorageService
) -> bool:
    shop = _get_owned_shop(session, user)
    product = _get_owned_product(session, shop, product_id)
    image = session.scalar(
        select(ProductImage).where(
            ProductImage.id == image_id, ProductImage.product_id == product.id
        )
    )
    if image is None:
        raise ProductImageNotFoundError()

    paths = (image.thumb_path, image.full_path)
    session.delete(image)
    session.commit()
    storage.delete_files(paths)
    return True


def _require_product_manager(user: User) -> None:
    if user.role not in PRODUCT_MANAGER_ROLES:
        raise ProductManagerRoleRequiredError()


def _get_owned_shop(session: Session, user: User) -> Shop:
    _require_product_manager(user)
    shop = session.scalar(select(Shop).where(Shop.user_id == user.id))
    if shop is None:
        raise MasterShopRequiredError()
    return shop


def _get_owned_product(session: Session, shop: Shop, product_id: int) -> Product:
    product = session.scalar(
        select(Product).where(Product.id == product_id, Product.shop_id == shop.id)
    )
    if product is None:
        raise ProductNotFoundError()
    return product


def _validate_stock_rule(*, is_unique: bool, stock: int) -> None:
    if is_unique and stock > 1:
        raise ProductRuleViolationError("stock must be 0 or 1 when is_unique is enabled")


def _ensure_category_exists(session: Session, category_id: int | None) -> None:
    if category_id is None:
        return
    if session.scalar(select(Category.id).where(Category.id == category_id)) is None:
        raise CategoryNotFoundError()


def _normalize_slug(slug: str) -> str:
    return slug.strip().lower()


def _like_pattern(term: str) -> str:
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _load_images(session: Session, product_ids: Sequence[int]) -> dict[int, tuple[ProductImage, ...]]:
    if not product_ids:
        return {}
    images = session.scalars(
        select(ProductImage)
        .where(ProductImage.product_id.in_(product_ids))
        .order_by(ProductImage.position, ProductImage.id)
    ).all()
    grouped: dict[int, list[ProductImage]] = {}
    for image in images:
        grouped.setdefault(image.product_id, []).append(image)
    return {product_id: tuple(items) for product_id, items in grouped.items()}


def _card_from_row(session: Session, row: tuple[Product, str, str]) -> ProductCard:
    return _cards_from_rows(session, [row])[0]


def _cards_from_rows(session: Session, rows: Sequence[tuple[Product, str, str]]) -> list[ProductCard]:
    # Deferred import: variant_service imports this module for its error hierarchy
    from app.services.variant_service import load_variants

    products = [row[0] for row in rows]
    product_ids = [product.id for product in products]
    images_by_product = _load_images(session, product_ids)
    variants_by_product = load_variants(session, product_ids)
    return [
        ProductCard(
            product=product,
            shop_slug=shop_slug,
            shop_name=shop_name,
            images=images_by_product.get(product.id, ()),
            variants=variants_by_product.get(product.id, ()),
        )
        for product, shop_slug, shop_name in rows
    ]



