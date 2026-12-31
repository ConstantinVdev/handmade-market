from datetime import datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.operations import AuditLog, Payout, PayoutStatus, ReturnRequest, ReturnStatus
from app.models.order import (
    DEFAULT_COMMISSION_RATE,
    Order,
    OrderItem,
    PlatformSettings,
    SubOrder,
    SubOrderStatus,
)
from app.models.product import ProductVariant
from app.models.shop import Shop
from app.models.user import User
from app.services import shop_service
from app.services.variant_service import sync_product_from_variants

MONEY_PLACES = Decimal("0.01")
PERCENT = Decimal("100")
# EU distance-selling withdrawal period counted from delivery, shipment or payment
RETURN_WINDOW = timedelta(days=14)
RETURNABLE_STATUSES = frozenset(
    {
        SubOrderStatus.SHIPPED.value,
        SubOrderStatus.DELIVERED.value,
        SubOrderStatus.COMPLETED.value,
    }
)
PayoutAction = Literal["pay", "reject"]
ReturnAction = Literal["refund", "reject"]


class AdminOpsError(Exception):
    """Base class for superadmin panel and buyer return (RMA) domain errors."""


class ReturnWindowExpiredError(AdminOpsError):
    pass


class ReturnNotAllowedError(AdminOpsError):
    pass


class ReturnAlreadyExistsError(AdminOpsError):
    pass


class ReturnNotFoundError(AdminOpsError):
    pass


class PayoutNotFoundError(AdminOpsError):
    pass


class InvalidPayoutTransitionError(AdminOpsError):
    pass


def request_sub_order_return(
    session: Session,
    buyer: User,
    sub_order_id: int,
    *,
    reason: str,
    comment: str = "",
) -> ReturnRequest:
    """Buyer RMA request: validates ownership, status and the 14-day window; commits."""
    sub_order = session.scalar(
        select(SubOrder)
        .join(Order, Order.id == SubOrder.order_id)
        .where(SubOrder.id == sub_order_id, Order.buyer_id == buyer.id)
        .with_for_update(of=SubOrder)
    )
    if sub_order is None:
        raise ReturnNotFoundError(str(sub_order_id))
    if sub_order.status not in RETURNABLE_STATUSES:
        raise ReturnNotAllowedError(sub_order.status)
    existing_id = session.scalar(
        select(ReturnRequest.id).where(ReturnRequest.sub_order_id == sub_order.id)
    )
    if existing_id is not None:
        raise ReturnAlreadyExistsError(str(sub_order.id))

    started_at = _return_window_start(sub_order, session.get(Order, sub_order.order_id))
    if started_at is None:
        raise ReturnNotAllowedError("no shipment or payment timestamp")
    if datetime.now(timezone.utc) - started_at > RETURN_WINDOW:
        raise ReturnWindowExpiredError(str(sub_order.id))

    return_request = ReturnRequest(
        sub_order_id=sub_order.id,
        buyer_id=buyer.id,
        reason=reason.strip(),
        comment=comment.strip(),
        status=ReturnStatus.REQUESTED.value,
        refund_amount=_money(sub_order.subtotal_amount),
    )
    session.add(return_request)
    session.flush()
    sub_order.status = SubOrderStatus.RETURN_REQUESTED.value
    _record_audit(
        session,
        buyer,
        "return.requested",
        "return_request",
        str(return_request.id),
        {
            "sub_order_id": sub_order.id,
            "reason": return_request.reason,
            "refund_amount": str(return_request.refund_amount),
        },
    )
    session.commit()
    session.refresh(return_request)
    return return_request


def get_platform_settings(session: Session) -> PlatformSettings:
    return _platform_settings(session)


def update_platform_settings(
    session: Session, admin: User, default_commission_rate: Decimal
) -> PlatformSettings:
    settings = _platform_settings(session)
    rate = _commission_rate(default_commission_rate)
    previous = _money(settings.default_commission_rate)
    settings.default_commission_rate = rate
    _record_audit(
        session,
        admin,
        "platform_settings.commission_rate_updated",
        "platform_settings",
        str(settings.id),
        {"from": str(previous), "to": str(rate)},
    )
    session.commit()
    session.refresh(settings)
    return settings


def list_admin_shops(session: Session) -> list[Shop]:
    return list(session.scalars(select(Shop).order_by(Shop.id)))


def update_admin_shop(
    session: Session,
    admin: User,
    shop_id: int,
    *,
    is_verified: bool | None = None,
    custom_commission_rate: Decimal | None = None,
    clear_custom_commission: bool = False,
) -> Shop:
    shop = session.scalar(select(Shop).where(Shop.id == shop_id).with_for_update())
    if shop is None:
        raise shop_service.ShopNotFoundError(shop_id)

    if is_verified is not None and bool(is_verified) != shop.is_verified:
        shop.is_verified = bool(is_verified)
        _record_audit(
            session,
            admin,
            "shop.verified" if shop.is_verified else "shop.unverified",
            "shop",
            str(shop.id),
            {"is_verified": shop.is_verified},
        )

    if clear_custom_commission:
        if shop.custom_commission_rate is not None:
            _record_audit(
                session,
                admin,
                "shop.commission_rate_cleared",
                "shop",
                str(shop.id),
                {"from": str(_money(shop.custom_commission_rate)), "to": None},
            )
            shop.custom_commission_rate = None
    elif custom_commission_rate is not None:
        rate = _commission_rate(custom_commission_rate)
        previous = shop.custom_commission_rate
        if previous is None or _money(previous) != rate:
            shop.custom_commission_rate = rate
            _record_audit(
                session,
                admin,
                "shop.commission_rate_updated",
                "shop",
                str(shop.id),
                {
                    "from": str(_money(previous)) if previous is not None else None,
                    "to": str(rate),
                },
            )

    session.commit()
    session.refresh(shop)
    return shop


def list_admin_payouts(session: Session) -> list[Payout]:
    return list(
        session.scalars(select(Payout).order_by(Payout.created_at.desc(), Payout.id.desc()))
    )


def resolve_payout(
    session: Session,
    admin: User,
    payout_id: int,
    *,
    action: PayoutAction,
    reference: str | None = None,
    note: str | None = None,
) -> Payout:
    payout = session.scalar(select(Payout).where(Payout.id == payout_id).with_for_update())
    if payout is None:
        raise PayoutNotFoundError(payout_id)
    if payout.status != PayoutStatus.REQUESTED.value:
        raise InvalidPayoutTransitionError(f"{payout.status} -> {action}")

    payout.note = _clean(note) if note is not None else payout.note
    if action == "pay":
        payout.status = PayoutStatus.PAID.value
        payout.reference = _clean(reference)
        payout.paid_at = datetime.now(timezone.utc)
        audit_action = "payout.marked_paid"
    else:
        payout.status = PayoutStatus.REJECTED.value
        audit_action = "payout.rejected"
    _record_audit(
        session,
        admin,
        audit_action,
        "payout",
        str(payout.id),
        {
            "shop_id": payout.shop_id,
            "amount": str(_money(payout.amount)),
            "reference": payout.reference,
            "note": payout.note,
        },
    )
    session.commit()
    session.refresh(payout)
    return payout


def list_admin_returns(session: Session) -> list[ReturnRequest]:
    return list(
        session.scalars(
            select(ReturnRequest).order_by(ReturnRequest.created_at.desc(), ReturnRequest.id.desc())
        )
    )


def resolve_return_request(
    session: Session,
    admin: User,
    return_id: int,
    *,
    action: ReturnAction,
    restock_items: bool = False,
) -> ReturnRequest:
    return_request = session.scalar(
        select(ReturnRequest).where(ReturnRequest.id == return_id).with_for_update()
    )
    if return_request is None:
        raise ReturnNotFoundError(str(return_id))
    if return_request.status != ReturnStatus.REQUESTED.value:
        raise ReturnNotAllowedError(return_request.status)

    sub_order = session.scalar(
        select(SubOrder).where(SubOrder.id == return_request.sub_order_id).with_for_update()
    )
    return_request.resolved_at = datetime.now(timezone.utc)
    if action == "refund":
        return_request.status = ReturnStatus.REFUNDED.value
        return_request.restock_items = bool(restock_items)
        if sub_order is not None:
            sub_order.status = SubOrderStatus.REFUNDED.value
        if restock_items:
            _restock_sub_order(session, return_request.sub_order_id)
        audit_action = "return.refunded"
    else:
        return_request.status = ReturnStatus.REJECTED.value
        return_request.restock_items = False
        if sub_order is not None:
            sub_order.status = SubOrderStatus.DELIVERED.value
        audit_action = "return.rejected"
    _record_audit(
        session,
        admin,
        audit_action,
        "return_request",
        str(return_request.id),
        {
            "sub_order_id": return_request.sub_order_id,
            "refund_amount": str(_money(return_request.refund_amount)),
            "restock_items": return_request.restock_items,
        },
    )
    session.commit()
    session.refresh(return_request)
    return return_request


def list_audit_logs(session: Session, limit: int = 50) -> list[AuditLog]:
    return list(
        session.scalars(
            select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit)
        )
    )


def _platform_settings(session: Session) -> PlatformSettings:
    """Lazily boots the singleton settings row so admin reads never fail."""
    settings = session.get(PlatformSettings, 1)
    if settings is None:
        settings = PlatformSettings(id=1, default_commission_rate=DEFAULT_COMMISSION_RATE)
        session.add(settings)
        session.commit()
        session.refresh(settings)
    return settings


def _record_audit(
    session: Session,
    actor: User | None,
    action: str,
    target_type: str,
    target_id: str,
    details: dict[str, object],
) -> None:
    session.add(
        AuditLog(
            actor_id=actor.id if actor is not None else None,
            action=action,
            target_type=target_type,
            target_id=target_id,
            details=details,
        )
    )
    session.flush()


def _return_window_start(sub_order: SubOrder, order: Order | None) -> datetime | None:
    reference = (
        sub_order.delivered_at
        or sub_order.shipped_at
        or (order.paid_at if order is not None else None)
    )
    if reference is not None and reference.tzinfo is None:
        return reference.replace(tzinfo=timezone.utc)
    return reference


def _restock_sub_order(session: Session, sub_order_id: int) -> None:
    demand: dict[int, int] = {}
    for item in session.scalars(select(OrderItem).where(OrderItem.sub_order_id == sub_order_id)):
        if item.variant_id is not None:
            demand[item.variant_id] = demand.get(item.variant_id, 0) + item.quantity
    if not demand:
        return
    variants = session.scalars(
        select(ProductVariant)
        .where(ProductVariant.id.in_(sorted(demand)))
        .order_by(ProductVariant.id)
        .with_for_update()
    )
    touched: set[int] = set()
    for variant in variants:
        variant.stock += demand.get(variant.id, 0)
        touched.add(variant.product_id)
    for product_id in sorted(touched):
        sync_product_from_variants(session, product_id)


def _commission_rate(value: Decimal) -> Decimal:
    rate = _money(value)
    if rate < 0 or rate > PERCENT:
        raise AdminOpsError(f"commission rate out of range: {rate}")
    return rate


def _clean(value: str | None) -> str | None:
    if value is None:
        return None
    text = value.strip()
    return text or None


def _money(value: Decimal | int) -> Decimal:
    return Decimal(value).quantize(MONEY_PLACES, rounding=ROUND_HALF_UP)
