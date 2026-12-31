from typing import Annotated

from pydantic import BaseModel, Field

from app.models.wishlist import AnalyticsEventType
from app.schemas.product import ProductPublicResponse

WishlistProductId = Annotated[int, Field(gt=0)]


class WishlistLikeResponse(BaseModel):
    liked: bool
    likes_count: int


class WishlistResponse(BaseModel):
    items: list[ProductPublicResponse]
    product_ids: list[int]


class WishlistMergeRequest(BaseModel):
    product_ids: list[WishlistProductId] = Field(default_factory=list)


class WishlistMergeResponse(BaseModel):
    product_ids: list[int]


class AnalyticsEventRequest(BaseModel):
    product_id: WishlistProductId
    event_type: AnalyticsEventType
