from datetime import datetime
from decimal import Decimal
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.models.review import (
    MAX_REVIEW_COMMENT_LENGTH,
    MAX_REVIEW_RATING,
    MIN_REVIEW_RATING,
)

ReviewComment = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=MAX_REVIEW_COMMENT_LENGTH)
]
ReviewRating = Annotated[int, Field(ge=MIN_REVIEW_RATING, le=MAX_REVIEW_RATING)]


class ReviewCreateRequest(BaseModel):
    product_id: int = Field(gt=0)
    rating: ReviewRating
    comment: ReviewComment = ""


class ReviewResponse(BaseModel):
    id: int
    sub_order_id: int
    product_id: int
    rating: int
    comment: str
    author_label: str
    created_at: datetime


class ProductReviewsResponse(BaseModel):
    product_slug: str
    reviews: list[ReviewResponse]
    average_rating: Decimal
    reviews_count: int
