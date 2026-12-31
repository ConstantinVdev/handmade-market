from collections.abc import Sequence

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.product import Product
from app.models.shop import Shop
from app.models.user import User
from app.models.wishlist import AnalyticsEvent, AnalyticsEventType, WishlistItem
from app.services.product_service import (
    ProductCard,
    ProductNotFoundError,
    build_product_cards,
)

MAX_WISHLIST_MERGE_IDS = 50


class WishlistError(Exception):
    """Base class for wishlist and analytics domain errors."""


class UnknownAnalyticsEventTypeError(WishlistError):
    pass


def toggle_wishlist_item(session: Session, user: User, product_id: int) -> tuple[bool, int]:
    _get_published_product(session, product_id)
    existing_id = session.scalar(
        select(WishlistItem.id).where(
            WishlistItem.user_id == user.id, WishlistItem.product_id == product_id
        )
    )
    if existing_id is not None:
        session.execute(delete(WishlistItem).where(WishlistItem.id == existing_id))
        likes_count = _adjust_likes_count(session, product_id, -1)
        session.commit()
        return False, likes_count

    session.add(WishlistItem(user_id=user.id, product_id=product_id))
    try:
        likes_count = _adjust_likes_count(session, product_id, 1)
        session.commit()
    except IntegrityError:
        # Concurrent like of the same product hit the unique constraint; the other row counts
        session.rollback()
        return True, _read_likes_count(session, product_id)
    return True, likes_count


def list_user_wishlist(session: Session, user: User) -> tuple[list[ProductCard], list[int]]:
    rows = session.execute(
        select(Product, Shop.slug, Shop.name)
        .join(Shop, Shop.id == Product.shop_id)
        .join(WishlistItem, WishlistItem.product_id == Product.id)
        .where(WishlistItem.user_id == user.id, Product.is_published.is_(True))
        .order_by(WishlistItem.created_at.desc(), WishlistItem.id.desc())
    ).all()
    cards = build_product_cards(session, rows)
    return cards, [card.product.id for card in cards]


def merge_guest_wishlist(
    session: Session, user: User, product_ids: Sequence[int]
) -> list[int]:
    """Adds guest (localStorage) favourites to the account; returns merged product ids."""
    candidates = list(dict.fromkeys(item for item in product_ids if item > 0))[
        :MAX_WISHLIST_MERGE_IDS
    ]
    existing_ids = set(
        session.scalars(
            select(WishlistItem.product_id).where(WishlistItem.user_id == user.id)
        ).all()
    )
    added_ids: list[int] = []
    if candidates:
        published_ids = set(
            session.scalars(
                select(Product.id).where(
                    Product.id.in_(candidates), Product.is_published.is_(True)
                )
            ).all()
        )
        added_ids = [
            item for item in candidates if item in published_ids and item not in existing_ids
        ]
    if added_ids:
        session.add_all(
            [WishlistItem(user_id=user.id, product_id=item) for item in added_ids]
        )
        # Likes are incremented once per really added row, so re-merging never inflates them
        session.execute(
            update(Product)
            .where(Product.id.in_(added_ids))
            .values(likes_count=Product.likes_count + 1)
        )
        session.commit()
    return _published_wishlist_ids(session, user.id)


def record_analytics_event(
    session: Session, product_id: int, event_type: AnalyticsEventType | str
) -> AnalyticsEvent:
    normalized = _normalize_event_type(event_type)
    _get_published_product(session, product_id)
    event = AnalyticsEvent(product_id=product_id, event_type=normalized.value)
    session.add(event)
    session.commit()
    session.refresh(event)
    return event


def _normalize_event_type(event_type: AnalyticsEventType | str) -> AnalyticsEventType:
    try:
        return AnalyticsEventType(event_type)
    except ValueError as exc:
        raise UnknownAnalyticsEventTypeError(str(event_type)) from exc


def _get_published_product(session: Session, product_id: int) -> Product:
    product = session.scalar(
        select(Product).where(Product.id == product_id, Product.is_published.is_(True))
    )
    if product is None:
        raise ProductNotFoundError()
    return product


def _adjust_likes_count(session: Session, product_id: int, delta: int) -> int:
    likes_count = session.scalar(
        update(Product)
        .where(Product.id == product_id)
        .values(likes_count=func.greatest(Product.likes_count + delta, 0))
        .returning(Product.likes_count)
    )
    if likes_count is None:
        raise ProductNotFoundError()
    return int(likes_count)


def _read_likes_count(session: Session, product_id: int) -> int:
    likes_count = session.scalar(select(Product.likes_count).where(Product.id == product_id))
    return int(likes_count or 0)


def _published_wishlist_ids(session: Session, user_id: int) -> list[int]:
    return list(
        session.scalars(
            select(WishlistItem.product_id)
            .join(Product, Product.id == WishlistItem.product_id)
            .where(WishlistItem.user_id == user_id, Product.is_published.is_(True))
            .order_by(WishlistItem.created_at.desc(), WishlistItem.id.desc())
        ).all()
    )
