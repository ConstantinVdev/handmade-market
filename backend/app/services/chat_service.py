from collections.abc import Sequence
from dataclasses import dataclass
from uuid import uuid4

from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.media.image_processor import ImageProcessingError, process_product_image
from app.media.storage import StorageService, get_storage_service
from app.models.chat import MAX_CHAT_MESSAGE_LENGTH, ChatMessage, ChatThread
from app.models.product import Product
from app.models.shop import Shop
from app.models.user import User
from app.services.product_service import ProductNotFoundError
from app.services.shop_service import ShopNotFoundError

CHAT_ATTACHMENT_DIR = "chat"
PREVIEW_MAX_LENGTH = 120


class ChatError(Exception):
    """Base class for buyer <-> master chat domain errors."""


class OwnShopChatError(ChatError):
    """A shop owner may not open a buyer conversation with their own shop."""


class ChatThreadNotFoundError(ChatError):
    """Thread is missing or the user is neither its buyer nor the shop owner."""


class ChatMessageNotFoundError(ChatError):
    pass


class EmptyMessageError(ChatError):
    pass


class MessageTooLongError(ChatError):
    pass


class ChatAttachmentRejectedError(ChatError):
    pass


@dataclass(frozen=True)
class ChatThreadView:
    thread: ChatThread
    shop_slug: str
    shop_name: str
    buyer_email: str
    counterpart_name: str
    last_message_preview: str | None
    last_message_has_attachment: bool
    unread_count: int


@dataclass(frozen=True)
class ChatInbox:
    threads: list[ChatThreadView]
    total_unread: int


def open_or_get_thread(
    session: Session, buyer: User, *, shop_slug: str, product_id: int | None = None
) -> ChatThread:
    shop = session.scalar(select(Shop).where(Shop.slug == shop_slug))
    if shop is None:
        raise ShopNotFoundError()
    if shop.user_id == buyer.id:
        raise OwnShopChatError()
    if product_id is not None:
        _require_shop_product(session, shop.id, product_id)

    thread = _find_thread(session, shop.id, buyer.id)
    if thread is None:
        thread = ChatThread(shop_id=shop.id, buyer_id=buyer.id, product_id=product_id)
        session.add(thread)
        try:
            session.commit()
        except IntegrityError as exc:
            # Lost a race on the unique (shop_id, buyer_id) pair; the winning thread is reused
            session.rollback()
            existing = _find_thread(session, shop.id, buyer.id)
            if existing is None:
                raise ChatError("Chat thread could not be created") from exc
            thread = existing
        else:
            session.refresh(thread)

    if product_id is not None and thread.product_id != product_id:
        thread.product_id = product_id
        session.commit()
        session.refresh(thread)
    return thread


def list_user_threads(session: Session, user: User) -> ChatInbox:
    rows = session.execute(
        select(ChatThread, Shop.slug, Shop.name, User.email)
        .join(Shop, Shop.id == ChatThread.shop_id)
        .join(User, User.id == ChatThread.buyer_id)
        .where(or_(ChatThread.buyer_id == user.id, Shop.user_id == user.id))
        .order_by(ChatThread.last_message_at.desc(), ChatThread.id.desc())
    ).all()
    if not rows:
        return ChatInbox(threads=[], total_unread=0)

    thread_ids = [thread.id for thread, *_ in rows]
    last_messages = _load_last_messages(session, thread_ids)
    unread_counts = _load_unread_counts(session, thread_ids, user.id)

    views: list[ChatThreadView] = []
    for thread, shop_slug, shop_name, buyer_email in rows:
        last_body, last_attachment = last_messages.get(thread.id, (None, None))
        views.append(
            _build_view(
                thread,
                shop_slug=shop_slug,
                shop_name=shop_name,
                buyer_email=buyer_email,
                viewer_id=user.id,
                last_body=last_body,
                last_attachment=last_attachment,
                unread_count=unread_counts.get(thread.id, 0),
            )
        )
    return ChatInbox(threads=views, total_unread=sum(view.unread_count for view in views))


def get_thread_view(session: Session, user: User, thread_id: int) -> ChatThreadView:
    row = session.execute(
        select(ChatThread, Shop.slug, Shop.name, Shop.user_id, User.email)
        .join(Shop, Shop.id == ChatThread.shop_id)
        .join(User, User.id == ChatThread.buyer_id)
        .where(ChatThread.id == thread_id)
    ).first()
    if row is None:
        raise ChatThreadNotFoundError()
    thread, shop_slug, shop_name, shop_owner_id, buyer_email = row
    if user.id != thread.buyer_id and user.id != shop_owner_id:
        raise ChatThreadNotFoundError()
    last_body, last_attachment = _load_last_messages(session, [thread.id]).get(
        thread.id, (None, None)
    )
    return _build_view(
        thread,
        shop_slug=shop_slug,
        shop_name=shop_name,
        buyer_email=buyer_email,
        viewer_id=user.id,
        last_body=last_body,
        last_attachment=last_attachment,
        unread_count=_load_unread_counts(session, [thread.id], user.id).get(thread.id, 0),
    )


def list_thread_messages(session: Session, user: User, thread_id: int) -> list[ChatMessage]:
    thread = _get_participant_thread(session, user, thread_id)
    # Opening a conversation acknowledges every incoming message of the counterpart
    session.execute(
        update(ChatMessage)
        .where(
            ChatMessage.thread_id == thread.id,
            ChatMessage.sender_id != user.id,
            ChatMessage.is_read.is_(False),
        )
        .values(is_read=True)
    )
    session.commit()
    return list(
        session.scalars(
            select(ChatMessage)
            .where(ChatMessage.thread_id == thread.id)
            .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
        ).all()
    )


def send_thread_message(
    session: Session,
    user: User,
    thread_id: int,
    *,
    body: str = "",
    attachment_bytes: bytes | None = None,
    storage: StorageService | None = None,
) -> ChatMessage:
    thread = _get_participant_thread(session, user, thread_id)
    normalized_body = body.strip()
    if len(normalized_body) > MAX_CHAT_MESSAGE_LENGTH:
        raise MessageTooLongError()
    if not normalized_body and attachment_bytes is None:
        raise EmptyMessageError()

    attachment_path = _store_attachment(thread.id, attachment_bytes, storage)
    message = ChatMessage(
        thread_id=thread.id,
        sender_id=user.id,
        body=normalized_body,
        attachment_path=attachment_path,
    )
    session.add(message)
    try:
        session.flush()
        session.refresh(message)
        thread.last_message_at = message.created_at
        session.commit()
    except Exception:
        session.rollback()
        if attachment_path is not None:
            _resolve_storage(storage).delete_file(attachment_path)
        raise
    session.refresh(message)
    return message


def flag_message(session: Session, user: User, message_id: int) -> ChatMessage:
    message = session.get(ChatMessage, message_id)
    if message is None:
        raise ChatMessageNotFoundError()
    try:
        _get_participant_thread(session, user, message.thread_id)
    except ChatThreadNotFoundError:
        raise ChatMessageNotFoundError() from None
    if not message.is_flagged:
        message.is_flagged = True
        session.commit()
        session.refresh(message)
    return message


def _build_view(
    thread: ChatThread,
    *,
    shop_slug: str,
    shop_name: str,
    buyer_email: str,
    viewer_id: int,
    last_body: str | None,
    last_attachment: str | None,
    unread_count: int,
) -> ChatThreadView:
    return ChatThreadView(
        thread=thread,
        shop_slug=shop_slug,
        shop_name=shop_name,
        buyer_email=buyer_email,
        counterpart_name=shop_name if thread.buyer_id == viewer_id else buyer_email,
        last_message_preview=_build_preview(last_body),
        last_message_has_attachment=bool(last_attachment),
        unread_count=unread_count,
    )


def _find_thread(session: Session, shop_id: int, buyer_id: int) -> ChatThread | None:
    return session.scalar(
        select(ChatThread).where(ChatThread.shop_id == shop_id, ChatThread.buyer_id == buyer_id)
    )


def _require_shop_product(session: Session, shop_id: int, product_id: int) -> None:
    found_id = session.scalar(
        select(Product.id).where(Product.id == product_id, Product.shop_id == shop_id)
    )
    if found_id is None:
        raise ProductNotFoundError()


def _get_participant_thread(session: Session, user: User, thread_id: int) -> ChatThread:
    row = session.execute(
        select(ChatThread, Shop.user_id)
        .join(Shop, Shop.id == ChatThread.shop_id)
        .where(ChatThread.id == thread_id)
    ).first()
    if row is None:
        raise ChatThreadNotFoundError()
    thread, shop_owner_id = row
    if user.id != thread.buyer_id and user.id != shop_owner_id:
        raise ChatThreadNotFoundError()
    return thread


def _load_last_messages(
    session: Session, thread_ids: Sequence[int]
) -> dict[int, tuple[str, str | None]]:
    ranked = (
        select(
            ChatMessage.thread_id.label("thread_id"),
            ChatMessage.body.label("body"),
            ChatMessage.attachment_path.label("attachment_path"),
            func.row_number()
            .over(
                partition_by=ChatMessage.thread_id,
                order_by=(ChatMessage.created_at.desc(), ChatMessage.id.desc()),
            )
            .label("position"),
        )
        .where(ChatMessage.thread_id.in_(thread_ids))
        .subquery()
    )
    rows = session.execute(
        select(ranked.c.thread_id, ranked.c.body, ranked.c.attachment_path).where(
            ranked.c.position == 1
        )
    ).all()
    return {row.thread_id: (row.body, row.attachment_path) for row in rows}


def _load_unread_counts(
    session: Session, thread_ids: Sequence[int], reader_id: int
) -> dict[int, int]:
    rows = session.execute(
        select(ChatMessage.thread_id, func.count())
        .where(
            ChatMessage.thread_id.in_(thread_ids),
            ChatMessage.sender_id != reader_id,
            ChatMessage.is_read.is_(False),
        )
        .group_by(ChatMessage.thread_id)
    ).all()
    return {thread_id: int(count) for thread_id, count in rows}


def _build_preview(body: str | None) -> str | None:
    if not body:
        return None
    normalized = " ".join(body.split())
    if len(normalized) <= PREVIEW_MAX_LENGTH:
        return normalized
    return f"{normalized[:PREVIEW_MAX_LENGTH].rstrip()}…"


def _resolve_storage(storage: StorageService | None) -> StorageService:
    return storage if storage is not None else get_storage_service()


def _store_attachment(
    thread_id: int, attachment_bytes: bytes | None, storage: StorageService | None
) -> str | None:
    if attachment_bytes is None:
        return None
    try:
        processed = process_product_image(attachment_bytes)
    except ImageProcessingError as exc:
        raise ChatAttachmentRejectedError(str(exc)) from exc
    relative_path = f"{CHAT_ATTACHMENT_DIR}/{thread_id}/{uuid4().hex}.webp"
    return _resolve_storage(storage).save_bytes(processed.full_bytes, relative_path)
