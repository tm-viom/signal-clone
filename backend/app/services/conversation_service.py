from collections import defaultdict

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ConflictError, ForbiddenError, NotFoundError
from app.models import (
    Conversation,
    ConversationParticipant,
    ConversationType,
    Message,
    ParticipantRole,
    User,
)
from app.models.mixins import as_utc
from app.schemas.conversation import (
    ConversationDetail,
    ConversationListItem,
    CreateGroupRequest,
    ParticipantOut,
)
from app.services.message_service import user_public, serialize_messages, unread_count_expr


def direct_key(user_a: int, user_b: int) -> str:
    lo, hi = sorted((user_a, user_b))
    return f"{lo}:{hi}"


async def assert_participant(
    db: AsyncSession, conversation_id: int, user_id: int
) -> ConversationParticipant:
    participant = (
        await db.execute(
            select(ConversationParticipant).where(
                ConversationParticipant.conversation_id == conversation_id,
                ConversationParticipant.user_id == user_id,
                ConversationParticipant.left_at.is_(None),
            )
        )
    ).scalar_one_or_none()
    if participant is None:
        # 404 rather than 403: a non-participant should not learn the conversation exists.
        raise NotFoundError("Conversation not found")
    return participant


async def assert_admin(db: AsyncSession, conversation_id: int, user_id: int) -> ConversationParticipant:
    participant = await assert_participant(db, conversation_id, user_id)
    if participant.role != ParticipantRole.ADMIN:
        raise ForbiddenError("Only group admins can do that", code="NOT_ADMIN")
    return participant


async def _participants_by_conversation(
    db: AsyncSession, conversation_ids: list[int]
) -> dict[int, list[tuple[ConversationParticipant, User]]]:
    if not conversation_ids:
        return {}
    stmt = (
        select(ConversationParticipant, User)
        .join(User, User.id == ConversationParticipant.user_id)
        .where(
            ConversationParticipant.conversation_id.in_(conversation_ids),
            ConversationParticipant.left_at.is_(None),
        )
    )
    grouped: dict[int, list[tuple[ConversationParticipant, User]]] = defaultdict(list)
    for participant, user in (await db.execute(stmt)).all():
        grouped[participant.conversation_id].append((participant, user))
    return grouped


def _resolve_display(
    conversation: Conversation, members: list[tuple[ConversationParticipant, User]], viewer_id: int
) -> tuple[str, str | None, User | None]:
    """Direct chats have no stored name — they borrow the counterpart's identity."""
    if conversation.type == ConversationType.GROUP:
        return conversation.name or "Group", conversation.avatar_url, None

    other = next((u for _, u in members if u.id != viewer_id), None)
    if other is None:
        # Note to self / everyone else left.
        return "Note to Self", conversation.avatar_url, None
    return other.display_name, other.avatar_url, other


async def list_conversations(db: AsyncSession, viewer_id: int) -> list[ConversationListItem]:
    rows = (
        await db.execute(
            select(Conversation, ConversationParticipant, unread_count_expr(viewer_id).label("unread"))
            .join(
                ConversationParticipant,
                ConversationParticipant.conversation_id == Conversation.id,
            )
            .where(
                ConversationParticipant.user_id == viewer_id,
                ConversationParticipant.left_at.is_(None),
            )
            .order_by(
                func.coalesce(Conversation.last_message_at, Conversation.created_at).desc()
            )
        )
    ).all()

    conversations = [r[0] for r in rows]
    unread_by_id = {r[0].id: r[2] or 0 for r in rows}
    conversation_ids = [c.id for c in conversations]

    members = await _participants_by_conversation(db, conversation_ids)

    # Last message per conversation, in one query: the max id per conversation is
    # the newest, because ids are monotonic.
    last_messages: dict[int, Message] = {}
    if conversation_ids:
        newest_ids = (
            select(func.max(Message.id))
            .where(Message.conversation_id.in_(conversation_ids))
            .group_by(Message.conversation_id)
            .scalar_subquery()
        )
        newest = (
            (await db.execute(select(Message).where(Message.id.in_(newest_ids)))).scalars().all()
        )
        last_messages = {m.conversation_id: m for m in newest}

    serialized = await serialize_messages(db, list(last_messages.values()), viewer_id)
    last_out = {m.conversation_id: m for m in serialized}

    items: list[ConversationListItem] = []
    for conversation in conversations:
        member_rows = members.get(conversation.id, [])
        name, avatar, other = _resolve_display(conversation, member_rows, viewer_id)
        items.append(
            ConversationListItem(
                id=conversation.id,
                type=ConversationType(conversation.type),
                name=name,
                avatar_url=avatar,
                created_at=as_utc(conversation.created_at),
                last_message_at=as_utc(conversation.last_message_at),
                last_message=last_out.get(conversation.id),
                unread_count=unread_by_id.get(conversation.id, 0),
                other_user=user_public(other),
                participant_count=len(member_rows),
            )
        )
    return items


async def get_conversation_detail(
    db: AsyncSession, conversation_id: int, viewer_id: int
) -> ConversationDetail:
    me = await assert_participant(db, conversation_id, viewer_id)
    conversation = await db.get(Conversation, conversation_id)
    if conversation is None:
        raise NotFoundError("Conversation not found")

    member_rows = (await _participants_by_conversation(db, [conversation_id])).get(conversation_id, [])
    name, avatar, other = _resolve_display(conversation, member_rows, viewer_id)

    unread = (
        await db.execute(
            select(func.count(Message.id)).where(
                Message.conversation_id == conversation_id,
                Message.id > (me.last_read_message_id or 0),
                func.coalesce(Message.sender_id, 0) != viewer_id,
                Message.is_deleted.is_(False),
            )
        )
    ).scalar_one()

    return ConversationDetail(
        id=conversation.id,
        type=ConversationType(conversation.type),
        name=name,
        avatar_url=avatar,
        created_at=as_utc(conversation.created_at),
        last_message_at=as_utc(conversation.last_message_at),
        created_by=conversation.created_by,
        other_user=user_public(other),
        my_role=ParticipantRole(me.role),
        unread_count=unread,
        participants=[
            ParticipantOut(
                user=user_public(user),
                role=ParticipantRole(participant.role),
                joined_at=as_utc(participant.joined_at),
            )
            for participant, user in sorted(member_rows, key=lambda pu: pu[1].display_name.lower())
        ],
    )


async def create_direct(db: AsyncSession, viewer_id: int, other_user_id: int) -> tuple[Conversation, bool]:
    """Get-or-create. Returns ``(conversation, created)``."""
    if other_user_id == viewer_id:
        raise ConflictError("Cannot start a direct chat with yourself", code="SELF_CHAT")
    other = await db.get(User, other_user_id)
    if other is None:
        raise NotFoundError("User not found")

    key = direct_key(viewer_id, other_user_id)
    existing = (
        await db.execute(select(Conversation).where(Conversation.dm_key == key))
    ).scalar_one_or_none()
    if existing is not None:
        return existing, False

    conversation = Conversation(
        type=ConversationType.DIRECT.value, dm_key=key, created_by=viewer_id
    )
    db.add(conversation)
    try:
        await db.flush()
        db.add_all(
            [
                ConversationParticipant(conversation_id=conversation.id, user_id=viewer_id),
                ConversationParticipant(conversation_id=conversation.id, user_id=other_user_id),
            ]
        )
        await db.commit()
    except IntegrityError:
        # Two tabs raced on the same pair. The unique index on dm_key is the
        # arbiter; whoever lost re-reads the winner's row.
        await db.rollback()
        existing = (
            await db.execute(select(Conversation).where(Conversation.dm_key == key))
        ).scalar_one_or_none()
        if existing is None:
            raise
        return existing, False

    await db.refresh(conversation)
    return conversation, True


async def create_group(
    db: AsyncSession, viewer_id: int, payload: CreateGroupRequest
) -> Conversation:
    member_ids = {uid for uid in payload.member_ids if uid != viewer_id}
    if not member_ids:
        raise ConflictError("A group needs at least one other member", code="EMPTY_GROUP")

    found = (
        (await db.execute(select(User.id).where(User.id.in_(member_ids)))).scalars().all()
    )
    if len(set(found)) != len(member_ids):
        raise NotFoundError("One or more users do not exist")

    conversation = Conversation(
        type=ConversationType.GROUP.value,
        name=payload.name.strip(),
        avatar_url=payload.avatar_url,
        created_by=viewer_id,
    )
    db.add(conversation)
    await db.flush()

    db.add(
        ConversationParticipant(
            conversation_id=conversation.id,
            user_id=viewer_id,
            role=ParticipantRole.ADMIN.value,
        )
    )
    db.add_all(
        [
            ConversationParticipant(conversation_id=conversation.id, user_id=uid)
            for uid in member_ids
        ]
    )
    await db.commit()
    await db.refresh(conversation)
    return conversation
