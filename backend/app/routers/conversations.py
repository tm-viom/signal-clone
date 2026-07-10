from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.errors import NotFoundError
from app.core.security import get_current_user
from app.models import Conversation, User
from app.schemas.conversation import (
    AddMembersRequest,
    ConversationDetail,
    ConversationListItem,
    CreateDirectRequest,
    CreateGroupRequest,
    ParticipantOut,
    UpdateGroupRequest,
)
from app.schemas.message import MarkReadRequest, MessageCreate, MessageOut, MessagePage
from app.services import conversation_service, group_service, message_service
from app.ws import events

router = APIRouter(prefix="/conversations", tags=["conversations"])


@router.get("", response_model=list[ConversationListItem])
async def list_conversations(
    me: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)
) -> list[ConversationListItem]:
    return await conversation_service.list_conversations(db, me.id)


@router.post("/direct", response_model=ConversationDetail)
async def create_direct(
    payload: CreateDirectRequest,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ConversationDetail:
    conversation, created = await conversation_service.create_direct(db, me.id, payload.user_id)
    if created:
        await events.fanout_conversation(db, conversation)
    return await conversation_service.get_conversation_detail(db, conversation.id, me.id)


@router.post("/group", response_model=ConversationDetail, status_code=status.HTTP_201_CREATED)
async def create_group(
    payload: CreateGroupRequest,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ConversationDetail:
    conversation = await conversation_service.create_group(db, me.id, payload)
    await events.fanout_conversation(db, conversation)
    return await conversation_service.get_conversation_detail(db, conversation.id, me.id)


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(
    conversation_id: int,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ConversationDetail:
    return await conversation_service.get_conversation_detail(db, conversation_id, me.id)


@router.patch("/{conversation_id}", response_model=ConversationDetail)
async def update_group(
    conversation_id: int,
    payload: UpdateGroupRequest,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ConversationDetail:
    conversation, system_message = await group_service.update_group(db, conversation_id, me, payload)
    if system_message is not None:
        await events.fanout_system_message(db, system_message)
    await events.fanout_conversation(db, conversation, event=events.CONVERSATION_UPDATED)
    return await conversation_service.get_conversation_detail(db, conversation_id, me.id)


@router.get("/{conversation_id}/messages", response_model=MessagePage)
async def list_messages(
    conversation_id: int,
    cursor: int | None = Query(default=None, ge=1),
    limit: int = Query(default=message_service.DEFAULT_PAGE_SIZE, ge=1, le=100),
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessagePage:
    await conversation_service.assert_participant(db, conversation_id, me.id)
    return await message_service.list_messages(db, conversation_id, me.id, cursor, limit)


@router.post(
    "/{conversation_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED
)
async def send_message(
    conversation_id: int,
    payload: MessageCreate,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    """REST twin of the `message:send` WS event, so the app degrades gracefully when
    the socket is down. Same service call, same fan-out.
    """
    await conversation_service.assert_participant(db, conversation_id, me.id)
    message, created = await message_service.create_message(
        db,
        conversation_id=conversation_id,
        sender_id=me.id,
        content=payload.content,
        client_id=payload.client_id,
        reply_to_id=payload.reply_to_id,
    )
    if created:
        await events.fanout_new_message(db, message)
    [out] = await message_service.serialize_messages(db, [message], me.id)
    return out


@router.post("/{conversation_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_read(
    conversation_id: int,
    payload: MarkReadRequest,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    await conversation_service.assert_participant(db, conversation_id, me.id)
    changed = await message_service.mark_read(
        db, me.id, conversation_id, payload.last_read_message_id
    )
    await events.fanout_read_receipts(db, me.id, changed)


@router.get("/{conversation_id}/members", response_model=list[ParticipantOut])
async def list_members(
    conversation_id: int,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ParticipantOut]:
    return await group_service.list_members(db, conversation_id, me.id)


@router.post("/{conversation_id}/members", response_model=list[ParticipantOut])
async def add_members(
    conversation_id: int,
    payload: AddMembersRequest,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ParticipantOut]:
    _, system_messages = await group_service.add_members(db, conversation_id, me, payload.user_ids)
    # New members must see the conversation materialize without a refresh, so the
    # conversation event goes out before the system messages that reference it.
    await events.fanout_conversation(db, await _conversation_row(db, conversation_id))
    for message in system_messages:
        await events.fanout_system_message(db, message)
    detail = await conversation_service.get_conversation_detail(db, conversation_id, me.id)
    return detail.participants


@router.delete("/{conversation_id}/members/{user_id}", response_model=list[ParticipantOut])
async def remove_member(
    conversation_id: int,
    user_id: int,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ParticipantOut]:
    system_message = await group_service.remove_member(db, conversation_id, me, user_id)
    await events.fanout_system_message(db, system_message)
    await events.notify_removed(db, conversation_id, user_id)
    detail = await conversation_service.get_conversation_detail(db, conversation_id, me.id)
    await events.fanout_conversation(
        db, await _conversation_row(db, conversation_id), event=events.CONVERSATION_UPDATED
    )
    return detail.participants


@router.post("/{conversation_id}/leave", status_code=status.HTTP_204_NO_CONTENT)
async def leave_group(
    conversation_id: int,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> None:
    system_message = await group_service.leave_group(db, conversation_id, me)
    await events.fanout_system_message(db, system_message)
    await events.fanout_conversation(
        db, await _conversation_row(db, conversation_id), event=events.CONVERSATION_UPDATED
    )
    # The leaver's own tabs are no longer in the fan-out set; tell them directly.
    await events.notify_removed(db, conversation_id, me.id)


async def _conversation_row(db: AsyncSession, conversation_id: int) -> Conversation:
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None:
        raise NotFoundError("Conversation not found")
    return conversation
