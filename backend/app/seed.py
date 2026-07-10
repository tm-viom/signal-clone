"""Idempotent seed: `python -m app.seed`.

Wipes the conversational tables and rebuilds a deterministic world, so running it
twice leaves the database in exactly the same state. Users get stable ids because
we insert them in a fixed order into freshly-reset tables.

The point is that the app looks *alive* on first load: staggered timestamps, unread
badges on some threads, a mix of single/double/blue ticks, and two groups.
"""

import asyncio
import sys
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select

from app.core.db import AsyncSessionLocal
from app.models import (
    Conversation,
    ConversationParticipant,
    ConversationType,
    Message,
    MessageReceipt,
    MessageType,
    ParticipantRole,
    Reaction,
    User,
)
from app.services.conversation_service import direct_key

# Every seeded account logs in with this phone + OTP 123456.
USERS = [
    ("+14155550101", "alice", "Alice Johnson", "Signal is the best."),
    ("+14155550102", "bob", "Bob Smith", "Coffee enthusiast ☕"),
    ("+14155550103", "carol", "Carol Nguyen", "Designer. Cat person."),
    ("+14155550104", "david", "David Park", "Mountains > beaches"),
    ("+14155550105", "emma", "Emma Wilson", "Building things."),
    ("+14155550106", "frank", "Frank Torres", None),
    ("+14155550107", "grace", "Grace Lee", "Runner 🏃‍♀️"),
    ("+14155550108", "henry", "Henry Adams", "Ask me about bread."),
]


def avatar_for(username: str) -> str:
    return f"https://api.dicebear.com/7.x/avataaars/svg?seed={username}"


NOW = datetime(2026, 7, 10, 18, 0, 0, tzinfo=UTC)


def ago(hours: float) -> datetime:
    return NOW - timedelta(hours=hours)


async def _wipe(db) -> None:
    # Children before parents: FKs are enforced (PRAGMA foreign_keys=ON).
    # Ids restart at 1 on their own — these are plain INTEGER PRIMARY KEY rowid
    # aliases, not AUTOINCREMENT, so no sequence table to reset.
    for model in (Reaction, MessageReceipt, ConversationParticipant, Message, Conversation, User):
        await db.execute(delete(model))
    await db.commit()


async def _make_users(db) -> dict[str, User]:
    users: dict[str, User] = {}
    for phone, username, display_name, about in USERS:
        user = User(
            phone=phone,
            username=username,
            display_name=display_name,
            about=about,
            avatar_url=avatar_for(username),
            is_online=False,
            last_seen=ago(0.5),
        )
        db.add(user)
        users[username] = user
    await db.commit()
    for user in users.values():
        await db.refresh(user)
    return users


async def _make_conversation(
    db,
    *,
    conv_type: ConversationType,
    members: list[User],
    name: str | None = None,
    admin: User | None = None,
    created_at: datetime,
) -> Conversation:
    dm = None
    if conv_type == ConversationType.DIRECT:
        dm = direct_key(members[0].id, members[1].id)

    conversation = Conversation(
        type=conv_type.value,
        name=name,
        dm_key=dm,
        avatar_url=(
            f"https://api.dicebear.com/7.x/identicon/svg?seed={name}" if name else None
        ),
        created_by=(admin or members[0]).id,
        created_at=created_at,
    )
    db.add(conversation)
    await db.flush()

    for member in members:
        db.add(
            ConversationParticipant(
                conversation_id=conversation.id,
                user_id=member.id,
                role=(
                    ParticipantRole.ADMIN.value
                    if admin is not None and member.id == admin.id
                    else ParticipantRole.MEMBER.value
                ),
                joined_at=created_at,
            )
        )
    await db.commit()
    await db.refresh(conversation)
    return conversation


async def _add_messages(
    db,
    conversation: Conversation,
    members: list[User],
    script: list[tuple[str | None, str, float]],
) -> list[Message]:
    """script entries are (username | None for system, content, hours_ago)."""
    by_name = {u.username: u for u in members}
    created: list[Message] = []

    for username, content, hours in script:
        sender = by_name[username] if username else None
        message = Message(
            conversation_id=conversation.id,
            sender_id=sender.id if sender else None,
            content=content,
            type=MessageType.TEXT.value if sender else MessageType.SYSTEM.value,
            created_at=ago(hours),
        )
        db.add(message)
        await db.flush()
        created.append(message)

        if sender is not None:
            for member in members:
                if member.id != sender.id:
                    db.add(MessageReceipt(message_id=message.id, user_id=member.id))

    conversation.last_message_at = created[-1].created_at
    await db.commit()
    return created


async def _apply_read_state(
    db,
    conversation: Conversation,
    members: list[User],
    messages: list[Message],
    *,
    read_through: dict[str, int],
    undelivered_tail: int = 0,
) -> None:
    """`read_through[username] = index` — the last message index that user has read.

    `undelivered_tail` leaves the final N messages without a delivered stamp for the
    recipients, which is what renders as a single check on the sender's side.
    """
    delivered_cutoff = len(messages) - 1 - undelivered_tail

    for member in members:
        idx = read_through.get(member.username, -1)

        participant = (
            await db.execute(
                select(ConversationParticipant).where(
                    ConversationParticipant.conversation_id == conversation.id,
                    ConversationParticipant.user_id == member.id,
                )
            )
        ).scalar_one()
        participant.last_read_message_id = messages[idx].id if idx >= 0 else None

        receipts = (
            await db.execute(
                select(MessageReceipt)
                .join(Message, Message.id == MessageReceipt.message_id)
                .where(
                    MessageReceipt.user_id == member.id,
                    Message.conversation_id == conversation.id,
                )
                .order_by(Message.id)
            )
        ).scalars().all()

        message_index = {m.id: i for i, m in enumerate(messages)}
        for receipt in receipts:
            i = message_index[receipt.message_id]
            if i <= delivered_cutoff:
                receipt.delivered_at = messages[i].created_at + timedelta(seconds=2)
            if i <= idx:
                receipt.read_at = messages[i].created_at + timedelta(minutes=1)

    await db.commit()


async def seed() -> None:
    async with AsyncSessionLocal() as db:
        await _wipe(db)
        u = await _make_users(db)

        # ── Direct: Alice ↔ Bob. Bob's last two are unread by Alice (badge = 2).
        alice_bob = await _make_conversation(
            db,
            conv_type=ConversationType.DIRECT,
            members=[u["alice"], u["bob"]],
            created_at=ago(72),
        )
        msgs = await _add_messages(
            db,
            alice_bob,
            [u["alice"], u["bob"]],
            [
                ("alice", "Hey Bob! Did you get a chance to look at the deck?", 26),
                ("bob", "Morning! Yeah, went through it last night.", 25.5),
                ("bob", "The third slide needs work but the rest is solid.", 25.4),
                ("alice", "Which part of slide 3?", 25.0),
                ("bob", "The revenue projection chart — the axis labels are unreadable.", 24.8),
                ("alice", "Ah good catch. I'll bump the font size.", 24.5),
                ("alice", "Pushed a new version just now.", 3.2),
                ("bob", "Much better 👌", 2.1),
                ("bob", "Are we still on for the 3pm sync tomorrow?", 1.4),
            ],
        )
        await _apply_read_state(
            db,
            alice_bob,
            [u["alice"], u["bob"]],
            msgs,
            # Alice has read through index 6 (her own push), so Bob's last two are unread.
            read_through={"alice": 6, "bob": 6},
        )

        # ── Direct: Alice ↔ Carol. Alice's newest is delivered but not read (double grey).
        alice_carol = await _make_conversation(
            db,
            conv_type=ConversationType.DIRECT,
            members=[u["alice"], u["carol"]],
            created_at=ago(50),
        )
        msgs = await _add_messages(
            db,
            alice_carol,
            [u["alice"], u["carol"]],
            [
                ("carol", "Do you have the brand guidelines PDF?", 20),
                ("alice", "Sending it over in a sec.", 19.8),
                ("carol", "You're a lifesaver 🙏", 19.5),
                ("alice", "Let me know if the type scale looks off on your screen.", 5.0),
            ],
        )
        await _apply_read_state(
            db, alice_carol, [u["alice"], u["carol"]], msgs, read_through={"alice": 3, "carol": 2}
        )

        # ── Direct: Alice ↔ David. Last message is sent-but-not-delivered (single check).
        alice_david = await _make_conversation(
            db,
            conv_type=ConversationType.DIRECT,
            members=[u["alice"], u["david"]],
            created_at=ago(40),
        )
        msgs = await _add_messages(
            db,
            alice_david,
            [u["alice"], u["david"]],
            [
                ("david", "Trail run Saturday? Forecast looks clear.", 30),
                ("alice", "I'm in. What time?", 29.5),
                ("david", "7am at the trailhead.", 29.2),
                ("alice", "See you there ☀️", 0.6),
            ],
        )
        await _apply_read_state(
            db,
            alice_david,
            [u["alice"], u["david"]],
            msgs,
            read_through={"alice": 3, "david": 2},
            undelivered_tail=1,
        )

        # ── Direct: Bob ↔ David (Alice is not a participant; proves isolation).
        bob_david = await _make_conversation(
            db,
            conv_type=ConversationType.DIRECT,
            members=[u["bob"], u["david"]],
            created_at=ago(35),
        )
        msgs = await _add_messages(
            db,
            bob_david,
            [u["bob"], u["david"]],
            [
                ("bob", "Did Alice mention the offsite dates?", 8),
                ("david", "Second week of August I think.", 7.5),
            ],
        )
        await _apply_read_state(
            db, bob_david, [u["bob"], u["david"]], msgs, read_through={"bob": 1, "david": 1}
        )

        # ── Group: Design Team.
        design = [u["alice"], u["bob"], u["carol"], u["emma"]]
        design_team = await _make_conversation(
            db,
            conv_type=ConversationType.GROUP,
            members=design,
            name="Design Team",
            admin=u["alice"],
            created_at=ago(96),
        )
        msgs = await _add_messages(
            db,
            design_team,
            design,
            [
                (None, "Alice Johnson created the group", 96),
                ("alice", "Welcome everyone! Using this for design reviews.", 95.8),
                ("carol", "The new icon set is in Figma, page 4.", 48),
                ("emma", "These look great. Are we shipping the outlined variant?", 47.5),
                ("carol", "Outlined for nav, filled for actions.", 47.2),
                ("bob", "Works for me.", 46.9),
                ("emma", "One nit: the spacing on the toolbar feels tight.", 12.0),
                ("carol", "Agreed, I'll bump it to 12px.", 11.5),
                ("alice", "Ship it 🚀", 4.0),
                ("emma", "Anyone free to review the empty states today?", 0.9),
            ],
        )
        await _apply_read_state(
            db,
            design_team,
            design,
            msgs,
            # Alice hasn't read Emma's last message → unread badge of 1.
            read_through={"alice": 8, "bob": 9, "carol": 9, "emma": 9},
        )

        # ── Group: Weekend Trip. Alice is a plain member here, David is admin.
        trip = [u["david"], u["alice"], u["frank"], u["grace"], u["henry"]]
        weekend = await _make_conversation(
            db,
            conv_type=ConversationType.GROUP,
            members=trip,
            name="Weekend Trip 🏔️",
            admin=u["david"],
            created_at=ago(120),
        )
        msgs = await _add_messages(
            db,
            weekend,
            trip,
            [
                (None, "David Park created the group", 120),
                ("david", "Cabin is booked for the 22nd–24th.", 119.5),
                ("grace", "How many beds?", 100),
                ("david", "Six. Plus a couch.", 99.8),
                ("frank", "I'll bring the firewood and the griddle.", 98),
                ("henry", "I'm on bread duty, obviously.", 97.5),
                ("grace", "Henry's sourdough alone is worth the drive.", 97.2),
                ("alice", "Can someone grab coffee on the way up?", 30),
                ("frank", "Already on my list ☕", 29.5),
                ("david", "Carpool leaves Friday 4pm sharp.", 26),
                ("henry", "Sharp meaning 4:20, historically.", 25.8),
                ("grace", "😂", 25.7),
                ("david", "Dropping a packing list tonight.", 2.5),
            ],
        )
        await _apply_read_state(
            db,
            weekend,
            trip,
            msgs,
            read_through={"david": 12, "alice": 11, "frank": 12, "grace": 12, "henry": 12},
        )

        # A couple of reactions so the bubbles aren't bare.
        db.add(Reaction(message_id=msgs[5].id, user_id=u["grace"].id, emoji="😍"))
        db.add(Reaction(message_id=msgs[5].id, user_id=u["alice"].id, emoji="😍"))
        db.add(Reaction(message_id=msgs[11].id, user_id=u["david"].id, emoji="👍"))
        await db.commit()

        total_messages = (
            await db.execute(select(Message.id))
        ).scalars().all()

        print("Seeded.")
        print(f"  users:         {len(USERS)}")
        print("  conversations: 4 direct, 2 group")
        print(f"  messages:      {len(total_messages)}")
        print("\nLog in with any phone below and OTP 123456:")
        for phone, username, display_name, _ in USERS:
            print(f"  {phone}  {display_name:<16} @{username}")


async def seed_if_empty() -> None:
    """Used by the Docker entrypoint, where the database lives on a persistent volume.

    Seeding unconditionally there would wipe real conversations on every container
    restart — idempotent means "same result", not "safe to run over live data".
    """
    async with AsyncSessionLocal() as db:
        count = (await db.execute(select(func.count(User.id)))).scalar_one()
    if count:
        print(f"Database already has {count} users; skipping seed.")
        return
    await seed()


if __name__ == "__main__":
    if "--if-empty" in sys.argv:
        asyncio.run(seed_if_empty())
    else:
        asyncio.run(seed())
