from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.order import Order, OrderItem, SubOrder, SubOrderStatus
from app.models.review import MAX_REVIEW_RATING, MIN_REVIEW_RATING, Review
from app.models.user import User
from app.services.product_service import get_public_product_by_slug

# Only a delivered parcel may be reviewed (Verified Purchase)
REVIEWABLE_SUB_ORDER_STATUSES = frozenset(
    {SubOrderStatus.DELIVERED.value, SubOrderStatus.COMPLETED.value}
)
RATING_QUANT = Decimal("0.1")


class ReviewError(Exception):
    """Base class for verified purchase review errors."""


class ReviewSubOrderNotFoundError(ReviewError):
    """Sub-order is missing or belongs to another buyer."""


class ReviewNotAllowedError(ReviewError):
    """Sub-order is not delivered yet, so it cannot be reviewed."""


class ReviewProductNotInOrderError(ReviewError):
    """The product is not part of the reviewed sub-order."""


class ReviewAlreadyExistsError(ReviewError):
    """This buyer already reviewed the product for this sub-order."""


class InvalidRatingError(ReviewError):
    """Rating is outside the 1..5 range."""


@dataclass(frozen=True)
class ReviewView:
    review: Review
    author_label: str


@dataclass(frozen=True)
class ProductReviews:
    reviews: list[ReviewView]
    average_rating: Decimal
    reviews_count: int


def create_verified_review(
    session: Session,
    buyer: User,
    *,
    sub_order_id: int,
    product_id: int,
    rating: int,
    comment: str = "",
) -> Review:
    if rating < MIN_REVIEW_RATING or rating > MAX_REVIEW_RATING:
        raise InvalidRatingError(rating)

    row = session.execute(
        select(SubOrder, Order.buyer_id)
        .join(Order, Order.id == SubOrder.order_id)
        .where(SubOrder.id == sub_order_id)
    ).first()
    if row is None:
        raise ReviewSubOrderNotFoundError(sub_order_id)
    sub_order, order_buyer_id = row
    if order_buyer_id != buyer.id:
        raise ReviewSubOrderNotFoundError(sub_order_id)
    if sub_order.status not in REVIEWABLE_SUB_ORDER_STATUSES:
        raise ReviewNotAllowedError(sub_order.status)

    product_in_order = session.scalar(
        select(OrderItem.id).where(
            OrderItem.sub_order_id == sub_order.id, OrderItem.product_id == product_id
        )
    )
    if product_in_order is None:
        raise ReviewProductNotInOrderError(product_id)

    existing = session.scalar(
        select(Review.id).where(
            Review.sub_order_id == sub_order.id, Review.product_id == product_id
        )
    )
    if existing is not None:
        raise ReviewAlreadyExistsError(product_id)

    review = Review(
        sub_order_id=sub_order.id,
        product_id=product_id,
        buyer_id=buyer.id,
        shop_id=sub_order.shop_id,
        rating=rating,
        comment=comment.strip(),
    )
    session.add(review)
    try:
        session.commit()
    except IntegrityError as exc:
        # Losing the unique (sub_order_id, product_id) race means a duplicate review
        session.rollback()
        raise ReviewAlreadyExistsError(product_id) from exc
    session.refresh(review)
    return review


def list_product_reviews(session: Session, slug: str) -> ProductReviews:
    card = get_public_product_by_slug(session, slug)
    rows = session.execute(
        select(Review, User.email)
        .join(User, User.id == Review.buyer_id)
        .where(Review.product_id == card.product.id)
        .order_by(Review.created_at.desc(), Review.id.desc())
    ).all()
    reviews = [ReviewView(review=review, author_label=mask_email(email)) for review, email in rows]
    return ProductReviews(
        reviews=reviews,
        average_rating=_average_rating(session, card.product.id),
        reviews_count=len(reviews),
    )


def _average_rating(session: Session, product_id: int) -> Decimal:
    value = session.scalar(
        select(func.avg(Review.rating)).where(Review.product_id == product_id)
    )
    if value is None:
        return Decimal("0.0")
    return Decimal(value).quantize(RATING_QUANT, rounding=ROUND_HALF_UP)


def mask_email(email: str) -> str:
    # Public review author labels never expose the full address
    local, _, domain = email.partition("@")
    if not local or not domain:
        return "***"
    return f"{local[0]}***@{domain}"
