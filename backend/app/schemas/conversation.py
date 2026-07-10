from pydantic import BaseModel, Field

from app.schemas.types import UtcDatetime

from app.models import ConversationType, ParticipantRole
from app.schemas.message import MessageOut
from app.schemas.user import UserPublic


class ParticipantOut(BaseModel):
    user: UserPublic
    role: ParticipantRole
    joined_at: UtcDatetime


class ConversationBase(BaseModel):
    id: int
    type: ConversationType
    # For direct chats these are resolved from the counterpart, so the client never
    # has to special-case "what do I title this row".
    name: str
    avatar_url: str | None = None
    created_at: UtcDatetime
    last_message_at: UtcDatetime | None = None


class ConversationListItem(ConversationBase):
    last_message: MessageOut | None = None
    unread_count: int = 0
    # Present only for type=direct — powers the online dot and "last seen" line.
    other_user: UserPublic | None = None
    participant_count: int = 2


class ConversationDetail(ConversationBase):
    created_by: int | None = None
    participants: list[ParticipantOut] = Field(default_factory=list)
    other_user: UserPublic | None = None
    my_role: ParticipantRole = ParticipantRole.MEMBER
    unread_count: int = 0


class CreateDirectRequest(BaseModel):
    user_id: int


class CreateGroupRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    avatar_url: str | None = Field(default=None, max_length=1024)
    member_ids: list[int] = Field(min_length=1)


class UpdateGroupRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    avatar_url: str | None = Field(default=None, max_length=1024)


class AddMembersRequest(BaseModel):
    user_ids: list[int] = Field(min_length=1)
