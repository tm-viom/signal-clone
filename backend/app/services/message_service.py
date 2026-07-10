from collections import defaultdict
from datetime import datetime

from sqlalchemy import case, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ForbiddenError, NotFoundError
from app.models import (
    Attachment,
    Conversation,
    ConversationParticipant,
    Message,
    MessageReceipt,
    MessageStatus,
    MessageType,
    Reaction,
    User,
)
from app.models.mixins import as_utc, utcnow
from app.schemas.message import (
    AttachmentOut,
    MessageOut,
    MessagePage,
    ReactionOut,
    ReplyPreview,
)
from app.schemas.user import UserPublic
from app.ws.manager import manager

DEFAULT_PAGE_SIZE = 30


def user_public(user: User | None) -> UserPublic | None:
    """Presence comes from the connection manager, never the DB column.

    Whether someone is online is a property of whether a socket is open right now.
    The `users.is_online` column is only a durable fallback across restarts; if the
    two ever disagree — a process crash, a half-open socket — the live map is right.
    Reading it from one place means the conversation list and the chat header can
    never contradict each other.
    """
    if user is None:
        return None
    return UserPublic(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        avatar_url=user.avatar_url,
        about=user.about,
        is_online=manager.is_online(user.id),
        last_seen=as_utc(user.last_seen),
    )


async def _load_users(db: AsyncSession, user_ids: set[int]) -> dict[int, User]:
    if not user_ids:
        return {}
    rows = (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars().all()
    return {u.id: u for u in rows}


async def statuses_for(db: AsyncSession, message_ids: list[int]) -> dict[int, MessageStatus]:
    """Aggregate receipts into a single tick state per message.

    Signal shows the *weakest* state across recipients: the double check turns blue
    only once every recipient has read it. So we compare counts, not existence.
    """
    if not message_ids:
        return {}
    stmt = (
        select(
            MessageReceipt.message_id,
            func.count().label("total"),
            func.sum(case((MessageReceipt.delivered_at.isnot(None), 1), else_=0)).label("delivered"),
            func.sum(case((MessageReceipt.read_at.isnot(None), 1), else_=0)).label("read"),
        )
        .where(MessageReceipt.message_id.in_(message_ids))
        .group_by(MessageReceipt.message_id)
    )
    result: dict[int, MessageStatus] = {}
    for message_id, total, delivered, read in (await db.execute(stmt)).all():
        if total == 0:
            result[message_id] = MessageStatus.SENT
        elif read == total:
            result[message_id] = MessageStatus.READ
        elif delivered == total:
            result[message_id] = MessageStatus.DELIVERED
        else:
            result[message_id] = MessageStatus.SENT
    # A message to a conversation with no other active participants has no receipts
    # at all and never appears in the group-by; it is simply "sent".
    for mid in message_ids:
        result.setdefault(mid, MessageStatus.SENT)
    return result


async def _reactions_for(
    db: AsyncSession, message_ids: list[int], viewer_id: int
) -> dict[int, list[ReactionOut]]:
    if not message_ids:
        return {}
    rows = (
        (await db.execute(select(Reaction).where(Reaction.message_id.in_(message_ids))))
        .scalars()
        .all()
    )
    grouped: dict[int, dict[str, list[int]]] = defaultdict(lambda: defaultdict(list))
    for r in rows:
        grouped[r.message_id][r.emoji].append(r.user_id)
    return {
        message_id: [
            ReactionOut(
                emoji=emoji,
                count=len(user_ids),
                user_ids=user_ids,
                reacted_by_me=viewer_id in user_ids,
            )
            for emoji, user_ids in emojis.items()
        ]
        for message_id, emojis in grouped.items()
    }


async def _attachments_for(db: AsyncSession, message_ids: list[int]) -> dict[int, list[AttachmentOut]]:
    if not message_ids:
        return {}
    rows = (
        (await db.execute(select(Attachment).where(Attachment.message_id.in_(message_ids))))
        .scalars()
        .all()
    )
    grouped: dict[int, list[AttachmentOut]] = defaultdict(list)
    for a in rows:
        grouped[a.message_id].append(AttachmentOut.model_validate(a))
    return grouped


async def serialize_messages(
    db: AsyncSession, messages: list[Message], viewer_id: int
) -> list[MessageOut]:
    """Batch-hydrate messages. One query per relation, never per message."""
    if not messages:
        return []

    message_ids = [m.id for m in messages]
    reply_ids = {m.reply_to_id for m in messages if m.reply_to_id}

    replies: dict[int, Message] = {}
    if reply_ids:
        rows = (await db.execute(select(Message).where(Message.id.in_(reply_ids)))).scalars().all()
        replies = {m.id: m for m in rows}

    user_ids = {m.sender_id for m in messages if m.sender_id}
    user_ids |= {m.sender_id for m in replies.values() if m.sender_id}
    users = await _load_users(db, user_ids)

    own_ids = [m.id for m in messages if m.sender_id == viewer_id and m.type == MessageType.TEXT]
    statuses = await statuses_for(db, own_ids)
    reactions = await _reactions_for(db, message_ids, viewer_id)
    attachments = await _attachments_for(db, message_ids)

    out: list[MessageOut] = []
    for m in messages:
        reply = replies.get(m.reply_to_id) if m.reply_to_id else None
        out.append(
            MessageOut(
                id=m.id,
                conversation_id=m.conversation_id,
                sender=user_public(users.get(m.sender_id)) if m.sender_id else None,
                content="" if m.is_deleted else m.content,
                type=MessageType(m.type),
                created_at=as_utc(m.created_at),
                edited_at=as_utc(m.edited_at),
                is_edited=m.is_edited,
                is_deleted=m.is_deleted,
                client_id=m.client_id,
                reply_to=(
                    ReplyPreview(
                        id=reply.id,
                        content="" if reply.is_deleted else reply.content,
                        is_deleted=reply.is_deleted,
                        sender=user_public(users.get(reply.sender_id)) if reply.sender_id else None,
                    )
                    if reply
                    else None
                ),
                reactions=reactions.get(m.id, []),
                attachments=attachments.get(m.id, []),
                status=statuses.get(m.id),
            )
        )
    return out


async def list_messages(
    db: AsyncSession,
    conversation_id: int,
    viewer_id: int,
    cursor: int | None = None,
    limit: int = DEFAULT_PAGE_SIZE,
) -> MessagePage:
    """Newest-first page, walking backwards through history.

    Cursor is a message id, not an offset: an offset would skip or repeat rows as
    new messages arrive mid-scroll.
    """
    limit = max(1, min(limit, 100))
    stmt = select(Message).where(Message.conversation_id == conversation_id)
    if cursor is not None:
        stmt = stmt.where(Message.id < cursor)
    stmt = stmt.order_by(Message.id.desc()).limit(limit + 1)

    rows = list((await db.execute(stmt)).scalars().all())
    has_more = len(rows) > limit
    rows = rows[:limit]

    items = await serialize_messages(db, rows, viewer_id)
    return MessagePage(items=items, next_cursor=rows[-1].id if has_more and rows else None)


async def active_participant_ids(db: AsyncSession, conversation_id: int) -> list[int]:
    stmt = select(ConversationParticipant.user_id).where(
        ConversationParticipant.conversation_id == conversation_id,
        ConversationParticipant.left_at.is_(None),
    )
    return list((await db.execute(stmt)).scalars().all())


async def create_message(
    db: AsyncSession,
    *,
    conversation_id: int,
    sender_id: int | None,
    content: str,
    client_id: str | None = None,
    reply_to_id: int | None = None,
    message_type: MessageType = MessageType.TEXT,
) -> tuple[Message, bool]:
    """Persist a message and open a receipt row per recipient.

    Returns ``(message, created)``. ``created`` is False when ``client_id`` matched
    an existing row — an optimistic send that got retried after a reconnect.
    """
    if client_id:
        existing = (
            await db.execute(
                select(Message).where(
                    Message.conversation_id == conversation_id,
                    Message.client_id == client_id,
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            return existing, False

    if reply_to_id is not None:
        parent = await db.get(Message, reply_to_id)
        if parent is None or parent.conversation_id != conversation_id:
            raise NotFoundError("Replied-to message not found", code="REPLY_NOT_FOUND")

    message = Message(
        conversation_id=conversation_id,
        sender_id=sender_id,
        content=content,
        type=message_type.value,
        reply_to_id=reply_to_id,
        client_id=client_id,
    )
    db.add(message)
    await db.flush()  # assign message.id before we reference it in receipts

    if message_type == MessageType.TEXT and sender_id is not None:
        recipients = [uid for uid in await active_participant_ids(db, conversation_id) if uid != sender_id]
        db.add_all(
            [MessageReceipt(message_id=message.id, user_id=uid) for uid in recipients]
        )

    await db.execute(
        update(Conversation)
        .where(Conversation.id == conversation_id)
        .values(last_message_at=message.created_at or utcnow())
    )
    await db.commit()
    await db.refresh(message)
    return message, True


async def mark_delivered(db: AsyncSession, user_id: int, message_ids: list[int]) -> list[Message]:
    """Stamp delivered_at. Returns the messages whose state actually changed."""
    if not message_ids:
        return []
    stmt = select(MessageReceipt).where(
        MessageReceipt.user_id == user_id,
        MessageReceipt.message_id.in_(message_ids),
        MessageReceipt.delivered_at.is_(None),
    )
    receipts = list((await db.execute(stmt)).scalars().all())
    if not receipts:
        return []
    now = utcnow()
    for r in receipts:
        r.delivered_at = now
    await db.commit()

    changed_ids = [r.message_id for r in receipts]
    rows = (await db.execute(select(Message).where(Message.id.in_(changed_ids)))).scalars().all()
    return list(rows)


async def pending_delivery_messages(db: AsyncSession, user_id: int) -> list[Message]:
    """Everything addressed to this user that never got a delivered stamp.

    Called on WS connect: messages sent while they were offline flip to delivered
    the moment they come back.
    """
    stmt = (
        select(Message)
        .join(MessageReceipt, MessageReceipt.message_id == Message.id)
        .where(MessageReceipt.user_id == user_id, MessageReceipt.delivered_at.is_(None))
        .order_by(Message.id)
    )
    return list((await db.execute(stmt)).scalars().all())


async def mark_read(
    db: AsyncSession, user_id: int, conversation_id: int, last_read_message_id: int
) -> list[Message]:
    """Advance the read high-water-mark and stamp read_at on every receipt at or
    below it. Both writes happen together: the mark drives unread badges, the
    receipts drive per-message ticks.
    """
    participant = (
        await db.execute(
            select(ConversationParticipant).where(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if participant is None:
        raise ForbiddenError("Not a participant of this conversation")

    now = utcnow()
    # Never move the mark backwards — a stale tab must not un-read messages.
    if participant.last_read_message_id is None or last_read_message_id > participant.last_read_message_id:
        participant.last_read_message_id = last_read_message_id

    stmt = (
        select(MessageReceipt)
        .join(Message, Message.id == MessageReceipt.message_id)
        .where(
            MessageReceipt.user_id == user_id,
            Message.conversation_id == conversation_id,
            Message.id <= last_read_message_id,
            MessageReceipt.read_at.is_(None),
        )
    )
    receipts = list((await db.execute(stmt)).scalars().all())
    for r in receipts:
        r.read_at = now
        if r.delivered_at is None:
            # Reading implies delivery. Without this a message read on a device that
            # never received the live frame would sit at one tick forever.
            r.delivered_at = now

    await db.commit()

    if not receipts:
        return []
    changed_ids = [r.message_id for r in receipts]
    rows = (await db.execute(select(Message).where(Message.id.in_(changed_ids)))).scalars().all()
    return list(rows)


async def get_message_for_sender(db: AsyncSession, message_id: int, user_id: int) -> Message:
    message = await db.get(Message, message_id)
    if message is None or message.is_deleted:
        raise NotFoundError("Message not found")
    if message.sender_id != user_id:
        raise ForbiddenError("You can only modify your own messages")
    if message.type != MessageType.TEXT:
        raise ForbiddenError("System messages cannot be modified")
    return message


async def edit_message(db: AsyncSession, message_id: int, user_id: int, content: str) -> Message:
    message = await get_message_for_sender(db, message_id, user_id)
    message.content = content
    message.is_edited = True
    message.edited_at = utcnow()
    await db.commit()
    await db.refresh(message)
    return message


async def delete_message(db: AsyncSession, message_id: int, user_id: int) -> Message:
    message = await get_message_for_sender(db, message_id, user_id)
    # Tombstone rather than DELETE: replies point here via reply_to_id, and the
    # thread needs to render "This message was deleted" in place.
    message.is_deleted = True
    message.content = ""
    await db.commit()
    await db.refresh(message)
    return message


async def toggle_reaction(db: AsyncSession, message_id: int, user_id: int, emoji: str) -> Message:
    message = await db.get(Message, message_id)
    if message is None or message.is_deleted:
        raise NotFoundError("Message not found")

    existing = (
        await db.execute(
            select(Reaction).where(
                Reaction.message_id == message_id,
                Reaction.user_id == user_id,
                Reaction.emoji == emoji,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        await db.delete(existing)
    else:
        db.add(Reaction(message_id=message_id, user_id=user_id, emoji=emoji))
    await db.commit()
    return message


def unread_count_expr(user_id: int):
    """Count of messages after the reader's high-water-mark, excluding their own.

    ``coalesce(sender_id, 0)`` rather than a bare ``!=`` because system messages
    have a NULL sender, and ``NULL != 5`` is NULL, not true — group events would
    silently never count as unread.
    """
    return (
        select(func.count(Message.id))
        .where(
            Message.conversation_id == ConversationParticipant.conversation_id,
            Message.id > func.coalesce(ConversationParticipant.last_read_message_id, 0),
            func.coalesce(Message.sender_id, 0) != user_id,
            Message.is_deleted.is_(False),
        )
        .correlate(ConversationParticipant)
        .scalar_subquery()
    )


def latest_created_at(messages: list[Message]) -> datetime | None:
    return as_utc(max((m.created_at for m in messages), default=None))
