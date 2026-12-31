from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.core.db import get_db
from app.models.review import Review
from app.models.user import User
from app.schemas.review import (
    ProductReviewsResponse,
    ReviewCreateRequest,
    ReviewResponse,
)
from app.services import invoice_service, product_service, review_service

router = APIRouter(prefix="/api", tags=["reviews"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]

REVIEW_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (
        review_service.ReviewSubOrderNotFoundError,
        status.HTTP_404_NOT_FOUND,
        "Sub order not found",
    ),
    (
        review_service.ReviewNotAllowedError,
        status.HTTP_409_CONFLICT,
        "Sub order cannot be reviewed in its current state",
    ),
    (
        review_service.ReviewProductNotInOrderError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Product is not part of this sub order",
    ),
    (
        review_service.ReviewAlreadyExistsError,
        status.HTTP_409_CONFLICT,
        "Review already exists",
    ),
    (
        review_service.InvalidRatingError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Rating must be between 1 and 5",
    ),
    (product_service.ProductNotFoundError, status.HTTP_404_NOT_FOUND, "Product not found"),
)

INVOICE_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (invoice_service.InvoiceNotFoundError, status.HTTP_404_NOT_FOUND, "Order not found"),
    (
        invoice_service.InvoiceNotAvailableError,
        status.HTTP_409_CONFLICT,
        "Order is not paid yet",
    ),
)


def _raise_http_error(
    exc: Exception, mapping: tuple[tuple[type[Exception], int, str], ...]
) -> NoReturn:
    for error_type, status_code, detail in mapping:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


def _review_response(review: Review, author_label: str) -> ReviewResponse:
    return ReviewResponse(
        id=review.id,
        sub_order_id=review.sub_order_id,
        product_id=review.product_id,
        rating=review.rating,
        comment=review.comment,
        author_label=author_label,
        created_at=review.created_at,
    )


@router.post(
    "/orders/sub-orders/{sub_order_id}/reviews",
    response_model=ReviewResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_sub_order_review(
    sub_order_id: int,
    payload: ReviewCreateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> ReviewResponse:
    try:
        review = review_service.create_verified_review(
            session,
            current_user,
            sub_order_id=sub_order_id,
            product_id=payload.product_id,
            rating=payload.rating,
            comment=payload.comment,
        )
    except (review_service.ReviewError, product_service.ProductError) as exc:
        _raise_http_error(exc, REVIEW_ERROR_RESPONSES)
    return _review_response(review, review_service.mask_email(current_user.email))


@router.get("/products/{slug}/reviews", response_model=ProductReviewsResponse)
def read_product_reviews(slug: str, session: DbSession) -> ProductReviewsResponse:
    try:
        reviews = review_service.list_product_reviews(session, slug)
    except product_service.ProductError as exc:
        _raise_http_error(exc, REVIEW_ERROR_RESPONSES)
    return ProductReviewsResponse(
        product_slug=slug,
        reviews=[
            _review_response(view.review, view.author_label) for view in reviews.reviews
        ],
        average_rating=reviews.average_rating,
        reviews_count=reviews.reviews_count,
    )


@router.get("/orders/{order_id}/invoice.pdf")
def read_order_invoice(
    order_id: int, session: DbSession, current_user: CurrentUser
) -> Response:
    try:
        filename, pdf_bytes = invoice_service.build_order_invoice_pdf(
            session, current_user, order_id
        )
    except invoice_service.InvoiceError as exc:
        _raise_http_error(exc, INVOICE_ERROR_RESPONSES)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
