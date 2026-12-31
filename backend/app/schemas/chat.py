from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints

from app.models.chat import MAX_CHAT_MESSAGE_LENGTH
from app.schemas.shop import Slug

MessageBody = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=MAX_CHAT_MESSAGE_LENGTH)
]


class ChatThreadCreateRequest(BaseModel):
    shop_slug: Slug
    product_id: int | None = Field(default=None, gt=0)


class ChatThreadResponse(BaseModel):
    id: int
    shop_id: int
    shop_slug: str
    shop_name: str
    buyer_id: int
    buyer_email: str
    counterpart_name: str
    product_id: int | None
    last_message_preview: str | None
    last_message_has_attachment: bool
    last_message_at: datetime
    unread_count: int
    created_at: datetime


class ChatThreadListResponse(BaseModel):
    threads: list[ChatThreadResponse]
    total_unread: int


class ChatMessageCreateRequest(BaseModel):
    body: MessageBody = ""


class ChatMessageResponse(BaseModel):
    id: int
    thread_id: int
    sender_id: int
    body: str
    attachment_url: str | None
    is_read: bool
    is_flagged: bool
    created_at: datetime


class ChatMessageListResponse(BaseModel):
    thread_id: int
    messages: list[ChatMessageResponse]
