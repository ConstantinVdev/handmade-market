from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.api.serializers import card_to_public
from app.core.db import get_db
from app.models.user import User
from app.schemas.wishlist import (
    AnalyticsEventRequest,
    WishlistLikeResponse,
    WishlistMergeRequest,
    WishlistMergeResponse,
    WishlistResponse,
)
from app.services import product_service, wishlist_service

likes_router = APIRouter(prefix="/api/products", tags=["wishlist"])
wishlist_router = APIRouter(prefix="/api/wishlist", tags=["wishlist"])
analytics_router = APIRouter(prefix="/api/analytics", tags=["analytics"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def _product_not_found() -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Product not found")


@likes_router.post("/{product_id}/like", response_model=WishlistLikeResponse)
def toggle_product_like(
    product_id: int, session: DbSession, current_user: CurrentUser
) -> WishlistLikeResponse:
    try:
        liked, likes_count = wishlist_service.toggle_wishlist_item(
            session, current_user, product_id
        )
    except product_service.ProductNotFoundError:
        raise _product_not_found() from None
    return WishlistLikeResponse(liked=liked, likes_count=likes_count)


@wishlist_router.get("", response_model=WishlistResponse)
def read_wishlist(session: DbSession, current_user: CurrentUser) -> WishlistResponse:
    cards, product_ids = wishlist_service.list_user_wishlist(session, current_user)
    return WishlistResponse(
        items=[card_to_public(card) for card in cards], product_ids=product_ids
    )


@wishlist_router.post("/merge", response_model=WishlistMergeResponse)
def merge_wishlist(
    payload: WishlistMergeRequest, session: DbSession, current_user: CurrentUser
) -> WishlistMergeResponse:
    product_ids = wishlist_service.merge_guest_wishlist(
        session, current_user, payload.product_ids
    )
    return WishlistMergeResponse(product_ids=product_ids)


@analytics_router.post("/events", status_code=status.HTTP_204_NO_CONTENT)
def record_analytics_event(payload: AnalyticsEventRequest, session: DbSession) -> Response:
    try:
        wishlist_service.record_analytics_event(
            session, payload.product_id, payload.event_type
        )
    except product_service.ProductNotFoundError:
        raise _product_not_found() from None
    except wishlist_service.UnknownAnalyticsEventTypeError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Unsupported analytics event type",
        ) from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
