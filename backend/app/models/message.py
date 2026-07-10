from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.mixins import utcnow


class MessageType(StrEnum):
    TEXT = "text"
    SYSTEM = "system"


class MessageStatus(StrEnum):
    """Derived, never stored. Computed by aggregating receipts."""

    SENDING = "sending"  # client-side only, before the server acks
    SENT = "sent"
    DELIVERED = "delivered"
    READ = "read"


class Message(Base):
    __tablename__ = "messages"

    id: Mapped[int] = mapped_column(primary_key=True)
    conversation_id: Mapped[int] = mapped_column(
        ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False
    )
    # NULL for system messages ("Alice added Bob"), which have no human sender.
    sender_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    content: Mapped[str] = mapped_column(Text, nullable=False)
    type: Mapped[str] = mapped_column(String(16), default=MessageType.TEXT.value, nullable=False)

    reply_to_id: Mapped[int | None] = mapped_column(
        ForeignKey("messages.id", ondelete="SET NULL"), nullable=True
    )

    # Client-minted UUID. An optimistic send that reconnects mid-flight would
    # otherwise persist twice; this is the idempotency key, and the ack echoes it
    # so the client can reconcile its provisional bubble.
    client_id: Mapped[str | None] = mapped_column(String(64), nullable=True)

    is_edited: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    edited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        # The hot path: history pagination. Subsumes (conversation_id, created_at)
        # because id is monotonic, and unlike created_at it is guaranteed unique —
        # which is what makes it a safe cursor.
        Index("ix_messages_conversation_id_id", "conversation_id", id.desc()),
        Index("ix_messages_reply_to_id", "reply_to_id"),
        UniqueConstraint("conversation_id", "client_id", name="uq_messages_conversation_client_id"),
    )


class MessageReceipt(Base):
    """One row per *recipient* (never the sender) per message.

    This is what drives the tick states:
      sent      — the message row exists; no receipt state needed
      delivered — delivered_at set on every recipient
      read      — read_at set on every recipient
    """

    __tablename__ = "message_receipts"

    id: Mapped[int] = mapped_column(primary_key=True)
    message_id: Mapped[int] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    __table_args__ = (
        UniqueConstraint("message_id", "user_id", name="uq_receipt_message_user"),
        Index("ix_receipts_message_id", "message_id"),
        Index("ix_receipts_user_undelivered", "user_id", "delivered_at"),
    )


class Reaction(Base):
    __tablename__ = "reactions"

    id: Mapped[int] = mapped_column(primary_key=True)
    message_id: Mapped[int] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    emoji: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    __table_args__ = (
        UniqueConstraint("message_id", "user_id", "emoji", name="uq_reaction_message_user_emoji"),
        Index("ix_reactions_message_id", "message_id"),
    )


class Attachment(Base):
    __tablename__ = "attachments"

    id: Mapped[int] = mapped_column(primary_key=True)
    message_id: Mapped[int] = mapped_column(
        ForeignKey("messages.id", ondelete="CASCADE"), nullable=False
    )
    url: Mapped[str] = mapped_column(Text, nullable=False)
    mime_type: Mapped[str] = mapped_column(String(128), nullable=False)
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)

    __table_args__ = (Index("ix_attachments_message_id", "message_id"),)
