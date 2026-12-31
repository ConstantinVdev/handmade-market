from typing import Annotated, NoReturn

from fastapi import APIRouter, Depends, HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.api.auth import get_current_user
from app.api.serializers import media_url
from app.core.db import get_db
from app.media.storage import StorageService, get_storage_service
from app.models.chat import ChatMessage
from app.models.user import User
from app.schemas.chat import (
    ChatMessageCreateRequest,
    ChatMessageListResponse,
    ChatMessageResponse,
    ChatThreadCreateRequest,
    ChatThreadListResponse,
    ChatThreadResponse,
)
from app.services import chat_service, product_service, shop_service

router = APIRouter(prefix="/api/chats", tags=["chats"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
MediaStorage = Annotated[StorageService, Depends(get_storage_service)]

CHAT_ERROR_RESPONSES: tuple[tuple[type[Exception], int, str], ...] = (
    (shop_service.ShopNotFoundError, status.HTTP_404_NOT_FOUND, "Shop not found"),
    (product_service.ProductNotFoundError, status.HTTP_404_NOT_FOUND, "Product not found"),
    (
        chat_service.OwnShopChatError,
        status.HTTP_403_FORBIDDEN,
        "You cannot chat with your own shop",
    ),
    (chat_service.ChatThreadNotFoundError, status.HTTP_404_NOT_FOUND, "Chat thread not found"),
    (chat_service.ChatMessageNotFoundError, status.HTTP_404_NOT_FOUND, "Chat message not found"),
    (
        chat_service.EmptyMessageError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Message text or attachment is required",
    ),
    (
        chat_service.MessageTooLongError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Message text is too long",
    ),
    (
        chat_service.ChatAttachmentRejectedError,
        status.HTTP_422_UNPROCESSABLE_CONTENT,
        "Attachment is not a valid JPEG, PNG or WebP picture",
    ),
)


def _raise_http_error(exc: Exception) -> NoReturn:
    for error_type, status_code, detail in CHAT_ERROR_RESPONSES:
        if isinstance(exc, error_type):
            raise HTTPException(status_code=status_code, detail=detail) from None
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None


def _message_response(message: ChatMessage) -> ChatMessageResponse:
    return ChatMessageResponse(
        id=message.id,
        thread_id=message.thread_id,
        sender_id=message.sender_id,
        body=message.body,
        attachment_url=media_url(message.attachment_path) if message.attachment_path else None,
        is_read=message.is_read,
        is_flagged=message.is_flagged,
        created_at=message.created_at,
    )


def _thread_response(view: chat_service.ChatThreadView) -> ChatThreadResponse:
    thread = view.thread
    return ChatThreadResponse(
        id=thread.id,
        shop_id=thread.shop_id,
        shop_slug=view.shop_slug,
        shop_name=view.shop_name,
        buyer_id=thread.buyer_id,
        buyer_email=view.buyer_email,
        counterpart_name=view.counterpart_name,
        product_id=thread.product_id,
        last_message_preview=view.last_message_preview,
        last_message_has_attachment=view.last_message_has_attachment,
        last_message_at=thread.last_message_at,
        unread_count=view.unread_count,
        created_at=thread.created_at,
    )


@router.post("/threads", response_model=ChatThreadResponse, status_code=status.HTTP_201_CREATED)
def create_or_open_thread(
    payload: ChatThreadCreateRequest, session: DbSession, current_user: CurrentUser
) -> ChatThreadResponse:
    try:
        thread = chat_service.open_or_get_thread(
            session, current_user, shop_slug=payload.shop_slug, product_id=payload.product_id
        )
        view = chat_service.get_thread_view(session, current_user, thread.id)
    except (shop_service.ShopError, product_service.ProductError, chat_service.ChatError) as exc:
        _raise_http_error(exc)
    return _thread_response(view)


@router.get("/threads", response_model=ChatThreadListResponse)
def read_threads(session: DbSession, current_user: CurrentUser) -> ChatThreadListResponse:
    inbox = chat_service.list_user_threads(session, current_user)
    return ChatThreadListResponse(
        threads=[_thread_response(view) for view in inbox.threads],
        total_unread=inbox.total_unread,
    )


@router.get("/threads/{thread_id}/messages", response_model=ChatMessageListResponse)
def read_thread_messages(
    thread_id: int, session: DbSession, current_user: CurrentUser
) -> ChatMessageListResponse:
    try:
        messages = chat_service.list_thread_messages(session, current_user, thread_id)
    except chat_service.ChatError as exc:
        _raise_http_error(exc)
    return ChatMessageListResponse(
        thread_id=thread_id, messages=[_message_response(message) for message in messages]
    )


@router.post(
    "/threads/{thread_id}/messages",
    response_model=ChatMessageResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_text_message(
    thread_id: int,
    payload: ChatMessageCreateRequest,
    session: DbSession,
    current_user: CurrentUser,
) -> ChatMessageResponse:
    try:
        message = chat_service.send_thread_message(
            session, current_user, thread_id, body=payload.body
        )
    except chat_service.ChatError as exc:
        _raise_http_error(exc)
    return _message_response(message)


@router.post(
    "/threads/{thread_id}/attachments",
    response_model=ChatMessageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_attachment_message(
    thread_id: int,
    file: UploadFile,
    session: DbSession,
    current_user: CurrentUser,
    storage: MediaStorage,
) -> ChatMessageResponse:
    raw_bytes = await file.read()
    try:
        message = chat_service.send_thread_message(
            session, current_user, thread_id, attachment_bytes=raw_bytes, storage=storage
        )
    except chat_service.ChatError as exc:
        _raise_http_error(exc)
    return _message_response(message)


@router.post("/messages/{message_id}/flag", response_model=ChatMessageResponse)
def flag_chat_message(
    message_id: int, session: DbSession, current_user: CurrentUser
) -> ChatMessageResponse:
    try:
        message = chat_service.flag_message(session, current_user, message_id)
    except chat_service.ChatError as exc:
        _raise_http_error(exc)
    return _message_response(message)
