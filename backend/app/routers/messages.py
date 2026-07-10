from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.errors import NotFoundError
from app.core.security import get_current_user
from app.models import Message, User
from app.schemas.message import MessageOut, MessageUpdate, ReactionToggle
from app.services import conversation_service, message_service
from app.ws import events

router = APIRouter(prefix="/messages", tags=["messages"])


async def _rendered(db: AsyncSession, message, viewer_id: int) -> MessageOut:
    [out] = await message_service.serialize_messages(db, [message], viewer_id)
    return out


@router.patch("/{message_id}", response_model=MessageOut)
async def edit_message(
    message_id: int,
    payload: MessageUpdate,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    message = await message_service.edit_message(db, message_id, me.id, payload.content)
    await events.fanout_message_update(db, message)
    return await _rendered(db, message, me.id)


@router.delete("/{message_id}", response_model=MessageOut)
async def delete_message(
    message_id: int,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    message = await message_service.delete_message(db, message_id, me.id)
    await events.fanout_message_update(db, message)
    return await _rendered(db, message, me.id)


@router.post("/{message_id}/reactions", response_model=MessageOut)
async def toggle_reaction(
    message_id: int,
    payload: ReactionToggle,
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageOut:
    """Idempotent toggle: reacting with an emoji you already used removes it."""
    existing = await db.get(Message, message_id)
    if existing is None or existing.is_deleted:
        raise NotFoundError("Message not found")
    # You may only react inside a conversation you belong to.
    await conversation_service.assert_participant(db, existing.conversation_id, me.id)

    message = await message_service.toggle_reaction(db, message_id, me.id, payload.emoji)
    await events.fanout_message_update(db, message)
    return await _rendered(db, message, me.id)
