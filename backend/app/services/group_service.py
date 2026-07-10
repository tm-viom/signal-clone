"""Group membership. Every mutation is admin-gated *here*, not in the router, and
every mutation leaves a persisted system message behind so the thread reads like
Signal's ("Alice added Bob", "Bob left the group").
"""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, NotFoundError
from app.models import (
    Conversation,
    ConversationParticipant,
    ConversationType,
    Message,
    MessageType,
    ParticipantRole,
    User,
)
from app.models.mixins import utcnow
from app.schemas.conversation import UpdateGroupRequest
from app.services import conversation_service
from app.services.message_service import create_message


async def _assert_group(db: AsyncSession, conversation_id: int) -> Conversation:
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None:
        raise NotFoundError("Conversation not found")
    if conversation.type != ConversationType.GROUP:
        raise ConflictError("Not a group conversation", code="NOT_A_GROUP")
    return conversation


async def _system_message(db: AsyncSession, conversation_id: int, text: str) -> Message:
    message, _ = await create_message(
        db,
        conversation_id=conversation_id,
        sender_id=None,
        content=text,
        message_type=MessageType.SYSTEM,
    )
    return message


async def add_members(
    db: AsyncSession, conversation_id: int, actor: User, user_ids: list[int]
) -> tuple[list[User], list[Message]]:
    await _assert_group(db, conversation_id)
    await conversation_service.assert_admin(db, conversation_id, actor.id)

    users = list(
        (await db.execute(select(User).where(User.id.in_(set(user_ids))))).scalars().all()
    )
    if len(users) != len(set(user_ids)):
        raise NotFoundError("One or more users do not exist")

    existing = {
        p.user_id: p
        for p in (
            await db.execute(
                select(ConversationParticipant).where(
                    ConversationParticipant.conversation_id == conversation_id
                )
            )
        )
        .scalars()
        .all()
    }

    added: list[User] = []
    for user in users:
        participant = existing.get(user.id)
        if participant is None:
            db.add(ConversationParticipant(conversation_id=conversation_id, user_id=user.id))
            added.append(user)
        elif participant.left_at is not None:
            # Re-joining someone who left: revive the row so their history stays put.
            participant.left_at = None
            participant.joined_at = utcnow()
            participant.role = ParticipantRole.MEMBER.value
            added.append(user)

    if not added:
        raise ConflictError("Those users are already members", code="ALREADY_MEMBER")

    await db.commit()

    messages = [
        await _system_message(db, conversation_id, f"{actor.display_name} added {user.display_name}")
        for user in added
    ]
    return added, messages


async def remove_member(
    db: AsyncSession, conversation_id: int, actor: User, user_id: int
) -> Message:
    await _assert_group(db, conversation_id)
    await conversation_service.assert_admin(db, conversation_id, actor.id)

    if user_id == actor.id:
        raise ConflictError("Use leave to remove yourself", code="USE_LEAVE")

    participant = await conversation_service.assert_participant(db, conversation_id, user_id)
    target = await db.get(User, user_id)
    if target is None:
        raise NotFoundError("User not found")

    participant.left_at = utcnow()
    await db.commit()

    return await _system_message(
        db, conversation_id, f"{actor.display_name} removed {target.display_name}"
    )


async def leave_group(db: AsyncSession, conversation_id: int, actor: User) -> Message:
    await _assert_group(db, conversation_id)
    participant = await conversation_service.assert_participant(db, conversation_id, actor.id)

    remaining = (
        await db.execute(
            select(ConversationParticipant).where(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.left_at.is_(None),
                ConversationParticipant.user_id != actor.id,
            )
        )
    ).scalars().all()

    participant.left_at = utcnow()

    # Don't strand a group with no admin: promote the longest-serving member.
    if participant.role == ParticipantRole.ADMIN and remaining:
        if not any(p.role == ParticipantRole.ADMIN for p in remaining):
            heir = min(remaining, key=lambda p: p.joined_at)
            heir.role = ParticipantRole.ADMIN.value

    await db.commit()
    return await _system_message(db, conversation_id, f"{actor.display_name} left the group")


async def update_group(
    db: AsyncSession, conversation_id: int, actor: User, payload: UpdateGroupRequest
) -> tuple[Conversation, Message | None]:
    conversation = await _assert_group(db, conversation_id)
    await conversation_service.assert_admin(db, conversation_id, actor.id)

    renamed = False
    if payload.name is not None and payload.name.strip() != conversation.name:
        conversation.name = payload.name.strip()
        renamed = True
    if payload.avatar_url is not None:
        conversation.avatar_url = payload.avatar_url

    await db.commit()
    await db.refresh(conversation)

    message = (
        await _system_message(
            db, conversation_id, f"{actor.display_name} changed the group name to “{conversation.name}”"
        )
        if renamed
        else None
    )
    return conversation, message


async def list_members(db: AsyncSession, conversation_id: int, viewer_id: int):
    await conversation_service.assert_participant(db, conversation_id, viewer_id)
    detail = await conversation_service.get_conversation_detail(db, conversation_id, viewer_id)
    return detail.participants
