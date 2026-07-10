"""Event names and the fan-out helpers that build + send them.

Invariant everywhere below: **persist first, then fan out.** The database commit is
the commit point; the socket is best-effort. A dropped frame costs a tick, never a
message.
"""

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Conversation, ConversationParticipant, Message, MessageType, User
from app.models.mixins import as_utc
from app.services import conversation_service, message_service
from app.ws.manager import manager

# server -> client
MESSAGE_NEW = "message:new"
MESSAGE_ACK = "message:ack"
MESSAGE_STATUS = "message:status"
MESSAGE_UPDATED = "message:updated"
MESSAGE_REACTION = "message:reaction"
TYPING_START = "typing:start"
TYPING_STOP = "typing:stop"
PRESENCE_UPDATE = "presence:update"
CONVERSATION_NEW = "conversation:new"
CONVERSATION_UPDATED = "conversation:updated"
CONVERSATION_REMOVED = "conversation:removed"
ERROR = "error"

# client -> server
C_MESSAGE_SEND = "message:send"
C_MESSAGE_READ = "message:read"
C_TYPING_START = "typing:start"
C_TYPING_STOP = "typing:stop"
C_PING = "ping"


def envelope(event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
    return {"type": event_type, "payload": payload}


def _jsonable(model) -> dict[str, Any]:
    return model.model_dump(mode="json")


async def related_user_ids(db: AsyncSession, user_id: int) -> list[int]:
    """Everyone who shares at least one conversation with this user — i.e. exactly
    the people entitled to see their presence.
    """
    my_conversations = select(ConversationParticipant.conversation_id).where(
        ConversationParticipant.user_id == user_id,
        ConversationParticipant.left_at.is_(None),
    )
    stmt = (
        select(ConversationParticipant.user_id)
        .where(
            ConversationParticipant.conversation_id.in_(my_conversations),
            ConversationParticipant.user_id != user_id,
            ConversationParticipant.left_at.is_(None),
        )
        .distinct()
    )
    return list((await db.execute(stmt)).scalars().all())


async def aggregate_status_payload(db: AsyncSession, message: Message) -> dict[str, Any]:
    statuses = await message_service.statuses_for(db, [message.id])
    return {
        "message_id": message.id,
        "conversation_id": message.conversation_id,
        "status": statuses[message.id].value,
    }


async def emit_status_to_sender(db: AsyncSession, message: Message) -> None:
    if message.sender_id is None:
        return
    await manager.send_to_user(
        message.sender_id, envelope(MESSAGE_STATUS, await aggregate_status_payload(db, message))
    )


async def fanout_new_message(db: AsyncSession, message: Message) -> None:
    """Deliver a persisted message, then reconcile delivery receipts.

    A recipient whose socket accepted the frame is *delivered* right now. One whose
    socket is absent stays undelivered until they reconnect, where
    ``pending_delivery_messages`` catches them up.
    """
    participants = await message_service.active_participant_ids(db, message.conversation_id)

    # Serialize once from the sender's perspective (they are the only one for whom
    # `status` is meaningful), then blank that field for everyone else. A brand-new
    # message has no reactions, so nothing else here is viewer-dependent.
    viewer_id = message.sender_id or 0
    [sender_view] = await message_service.serialize_messages(db, [message], viewer_id)
    recipient_view = sender_view.model_copy(update={"status": None})

    recipient_ids = [uid for uid in participants if uid != message.sender_id]
    received = await manager.broadcast(
        recipient_ids, envelope(MESSAGE_NEW, _jsonable(recipient_view))
    )

    # The sender's other tabs need the message too, but not their own echo.
    if message.sender_id is not None:
        await manager.send_to_user(message.sender_id, envelope(MESSAGE_NEW, _jsonable(sender_view)))

    if message.type != MessageType.TEXT or message.sender_id is None:
        return

    changed = False
    for user_id in received:
        if await message_service.mark_delivered(db, user_id, [message.id]):
            changed = True
    if changed:
        await emit_status_to_sender(db, message)


async def fanout_read_receipts(db: AsyncSession, reader_id: int, messages: list[Message]) -> None:
    """Tell each original sender that their message just turned blue."""
    by_sender: dict[int, list[Message]] = {}
    for message in messages:
        if message.sender_id is not None and message.sender_id != reader_id:
            by_sender.setdefault(message.sender_id, []).append(message)

    for sender_id, sender_messages in by_sender.items():
        if not manager.is_online(sender_id):
            continue
        for message in sender_messages:
            await manager.send_to_user(
                sender_id, envelope(MESSAGE_STATUS, await aggregate_status_payload(db, message))
            )


async def fanout_delivery_backlog(db: AsyncSession, user_id: int) -> None:
    """On connect: stamp everything that was waiting, then tell the senders."""
    pending = await message_service.pending_delivery_messages(db, user_id)
    if not pending:
        return
    changed = await message_service.mark_delivered(db, user_id, [m.id for m in pending])
    for message in changed:
        await emit_status_to_sender(db, message)


async def fanout_conversation(
    db: AsyncSession, conversation: Conversation, *, event: str = CONVERSATION_NEW
) -> None:
    """A new/changed conversation must materialize live for every member. Each one
    gets it rendered from their own perspective — a DM's title is the *other* person.
    """
    participants = await message_service.active_participant_ids(db, conversation.id)
    for user_id in participants:
        if not manager.is_online(user_id):
            continue
        detail = await conversation_service.get_conversation_detail(db, conversation.id, user_id)
        await manager.send_to_user(user_id, envelope(event, _jsonable(detail)))


async def fanout_system_message(db: AsyncSession, message: Message) -> None:
    await fanout_new_message(db, message)


async def notify_removed(db: AsyncSession, conversation_id: int, user_id: int) -> None:
    """Someone who left or was removed is no longer an active participant, so the
    ordinary fan-out skips them. They still need to watch the row disappear.
    """
    await manager.send_to_user(
        user_id, envelope(CONVERSATION_REMOVED, {"conversation_id": conversation_id})
    )


async def fanout_typing(
    db: AsyncSession, conversation_id: int, user: User, *, is_typing: bool
) -> None:
    """Ephemeral — never persisted, never queued for offline users."""
    participants = await message_service.active_participant_ids(db, conversation_id)
    await manager.broadcast(
        participants,
        envelope(
            TYPING_START if is_typing else TYPING_STOP,
            {
                "conversation_id": conversation_id,
                "user_id": user.id,
                "display_name": user.display_name,
            },
        ),
        exclude_user=user.id,
    )


async def fanout_presence(db: AsyncSession, user: User) -> None:
    payload = {
        "user_id": user.id,
        "is_online": user.is_online,
        "last_seen": as_utc(user.last_seen).isoformat() if user.last_seen else None,
    }
    await manager.broadcast(await related_user_ids(db, user.id), envelope(PRESENCE_UPDATE, payload))


async def fanout_message_update(db: AsyncSession, message: Message) -> None:
    """Edits, deletes and reactions all re-render the same bubble."""
    participants = await message_service.active_participant_ids(db, message.conversation_id)
    for user_id in participants:
        if not manager.is_online(user_id):
            continue
        [view] = await message_service.serialize_messages(db, [message], user_id)
        await manager.send_to_user(user_id, envelope(MESSAGE_UPDATED, _jsonable(view)))
