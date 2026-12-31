from datetime import UTC, datetime

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.models.chat import ChatMessage
from app.models.device_token import DeviceToken
from app.models.oauth_account import OAuthAccount
from app.models.order import Order, OrderItem, SubOrder
from app.models.refresh_token import RefreshToken
from app.models.review import Review
from app.models.shop import Shop
from app.models.user import User

ANONYMIZED_EMAIL_TEMPLATE = "deleted_{user_id}@anonymized.local"
ANONYMIZED_SHIPPING_ADDRESS: dict[str, object] = {"anonymized": True}


def export_user_gdpr_data(session: Session, user: User) -> dict[str, object]:
    """Art. 15 GDPR export: profile, linked providers, shop, orders, reviews and own chat messages."""
    shop = session.scalar(select(Shop).where(Shop.user_id == user.id))
    return {
        "exported_at": _iso(datetime.now(UTC)),
        "profile": _profile_payload(user),
        "oauth_accounts": _oauth_payload(session, user),
        "shop": _shop_payload(shop),
        "orders": _orders_payload(session, user),
        "reviews": _reviews_payload(session, user),
        "chat_messages": _chat_payload(session, user),
    }


def anonymize_user_account(session: Session, user: User) -> User:
    """Erases personal identifiers while keeping the financial order records required by law."""
    now = datetime.now(UTC)
    user.email = ANONYMIZED_EMAIL_TEMPLATE.format(user_id=user.id)
    user.hashed_password = None
    user.is_active = False
    user.marketing_opt_in = False
    session.execute(delete(OAuthAccount).where(OAuthAccount.user_id == user.id))
    session.execute(delete(DeviceToken).where(DeviceToken.user_id == user.id))
    session.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    session.execute(
        update(Order)
        .where(Order.buyer_id == user.id)
        .values(shipping_address=ANONYMIZED_SHIPPING_ADDRESS)
    )
    session.commit()
    session.refresh(user)
    return user


def _profile_payload(user: User) -> dict[str, object]:
    return {
        "id": user.id,
        "email": user.email,
        "role": str(user.role),
        "is_active": user.is_active,
        "marketing_opt_in": user.marketing_opt_in,
        "gdpr_accepted_at": _iso(user.gdpr_accepted_at),
        "created_at": _iso(user.created_at),
    }


def _oauth_payload(session: Session, user: User) -> list[dict[str, object]]:
    accounts = session.scalars(
        select(OAuthAccount).where(OAuthAccount.user_id == user.id).order_by(OAuthAccount.id)
    )
    return [
        {"provider": account.provider, "linked_at": _iso(account.created_at)}
        for account in accounts
    ]


def _shop_payload(shop: Shop | None) -> dict[str, object] | None:
    if shop is None:
        return None
    return {
        "slug": shop.slug,
        "name": shop.name,
        "bio": shop.bio,
        "legal_name": shop.legal_name,
        "legal_address": shop.legal_address,
        "vat_id": shop.vat_id,
        "return_policy": shop.return_policy,
        "is_verified": shop.is_verified,
        "created_at": _iso(shop.created_at),
    }


def _orders_payload(session: Session, user: User) -> list[dict[str, object]]:
    orders = list(
        session.scalars(
            select(Order)
            .where(Order.buyer_id == user.id)
            .order_by(Order.created_at.desc(), Order.id.desc())
        )
    )
    if not orders:
        return []

    sub_orders = list(
        session.scalars(
            select(SubOrder)
            .where(SubOrder.order_id.in_([order.id for order in orders]))
            .order_by(SubOrder.id)
        )
    )
    sub_orders_by_order: dict[int, list[SubOrder]] = {}
    for sub_order in sub_orders:
        sub_orders_by_order.setdefault(sub_order.order_id, []).append(sub_order)

    items_by_sub_order: dict[int, list[OrderItem]] = {}
    if sub_orders:
        items = session.scalars(
            select(OrderItem)
            .where(OrderItem.sub_order_id.in_([sub.id for sub in sub_orders]))
            .order_by(OrderItem.id)
        )
        for item in items:
            items_by_sub_order.setdefault(item.sub_order_id, []).append(item)

    return [
        {
            "order_number": order.order_number,
            "status": order.status,
            "currency": order.currency,
            "total_amount": str(order.total_amount),
            "payment_provider": order.payment_provider,
            "shipping_address": order.shipping_address,
            "created_at": _iso(order.created_at),
            "paid_at": _iso(order.paid_at),
            "sub_orders": [
                {
                    "status": sub_order.status,
                    "subtotal_amount": str(sub_order.subtotal_amount),
                    "commission_amount": str(sub_order.commission_amount),
                    "master_payout_amount": str(sub_order.master_payout_amount),
                    "tracking_carrier": sub_order.tracking_carrier,
                    "tracking_number": sub_order.tracking_number,
                    "items": [
                        {
                            "product_id": item.product_id,
                            "sku": item.sku_snapshot,
                            "title": item.title_snapshot,
                            "variant": item.variant_snapshot,
                            "quantity": item.quantity,
                            "unit_price": str(item.unit_price),
                            "line_total": str(item.line_total),
                        }
                        for item in items_by_sub_order.get(sub_order.id, [])
                    ],
                }
                for sub_order in sub_orders_by_order.get(order.id, [])
            ],
        }
        for order in orders
    ]


def _reviews_payload(session: Session, user: User) -> list[dict[str, object]]:
    reviews = session.scalars(
        select(Review)
        .where(Review.buyer_id == user.id)
        .order_by(Review.created_at.desc(), Review.id.desc())
    )
    return [
        {
            "product_id": review.product_id,
            "rating": review.rating,
            "comment": review.comment,
            "created_at": _iso(review.created_at),
        }
        for review in reviews
    ]


def _chat_payload(session: Session, user: User) -> list[dict[str, object]]:
    messages = session.scalars(
        select(ChatMessage)
        .where(ChatMessage.sender_id == user.id)
        .order_by(ChatMessage.created_at, ChatMessage.id)
    )
    return [
        {
            "thread_id": message.thread_id,
            "body": message.body,
            "has_attachment": message.attachment_path is not None,
            "created_at": _iso(message.created_at),
        }
        for message in messages
    ]


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None

