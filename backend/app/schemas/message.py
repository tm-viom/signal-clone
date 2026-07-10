from pydantic import BaseModel, ConfigDict, Field

from app.schemas.types import UtcDatetime

from app.models import MessageStatus, MessageType
from app.schemas.user import UserPublic


class ReplyPreview(BaseModel):
    """Just enough of the quoted message to render the strip above a bubble."""

    id: int
    content: str
    is_deleted: bool
    sender: UserPublic | None = None


class ReactionOut(BaseModel):
    emoji: str
    count: int
    user_ids: list[int]
    reacted_by_me: bool


class AttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    url: str
    mime_type: str
    size_bytes: int
    width: int | None = None
    height: int | None = None


class MessageOut(BaseModel):
    id: int
    conversation_id: int
    sender: UserPublic | None = None
    content: str
    type: MessageType
    created_at: UtcDatetime
    is_edited: bool = False
    is_deleted: bool = False
    edited_at: UtcDatetime | None = None
    client_id: str | None = None
    reply_to: ReplyPreview | None = None
    reactions: list[ReactionOut] = Field(default_factory=list)
    attachments: list[AttachmentOut] = Field(default_factory=list)
    # Only meaningful on messages the requesting user sent. Aggregated across all
    # recipients: 'read' only once every recipient has read it, matching Signal.
    status: MessageStatus | None = None


class MessageCreate(BaseModel):
    content: str = Field(min_length=1, max_length=4096)
    client_id: str | None = Field(default=None, max_length=64)
    reply_to_id: int | None = None


class MessageUpdate(BaseModel):
    content: str = Field(min_length=1, max_length=4096)


class MessagePage(BaseModel):
    """Newest-first page. ``next_cursor`` is the id to pass back for older messages."""

    items: list[MessageOut]
    next_cursor: int | None = None


class ReactionToggle(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


class MarkReadRequest(BaseModel):
    last_read_message_id: int
