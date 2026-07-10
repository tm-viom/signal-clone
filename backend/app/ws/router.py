import logging
from typing import Any

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect

from app.core.db import AsyncSessionLocal
from app.core.errors import AppError
from app.core.security import get_user_from_access_token
from app.models import MessageType
from app.models.mixins import as_utc
from app.services import conversation_service, message_service, user_service
from app.ws import events
from app.ws.manager import manager

logger = logging.getLogger(__name__)
router = APIRouter()

# Browsers cannot set headers on `new WebSocket()`, so the JWT rides in the query
# string. Documented tradeoff — see the README's "what's mocked vs real".
WS_POLICY_VIOLATION = 1008


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str | None = Query(default=None)) -> None:
    if not token:
        await websocket.close(code=WS_POLICY_VIOLATION, reason="Missing token")
        return

    async with AsyncSessionLocal() as db:
        try:
            user = await get_user_from_access_token(token, db)
        except AppError:
            await websocket.close(code=WS_POLICY_VIOLATION, reason="Invalid token")
            return

        await websocket.accept()
        came_online = await manager.connect(user.id, websocket)

        try:
            if came_online:
                refreshed = await user_service.set_presence(db, user.id, True)
                if refreshed is not None:
                    await events.fanout_presence(db, refreshed)

            # Anything that arrived while they were offline is delivered now.
            await events.fanout_delivery_backlog(db, user.id)

            while True:
                raw = await websocket.receive_json()
                await _handle(db, websocket, user.id, raw)

        except WebSocketDisconnect:
            pass
        except RuntimeError as exc:
            # Starlette turns a send on a dead socket into a state transition, after
            # which receive_json raises RuntimeError rather than WebSocketDisconnect.
            # That is an ordinary disconnect, not a fault.
            if "not connected" not in str(exc).lower():
                logger.exception("websocket error for user %s", user.id)
        except Exception:
            logger.exception("websocket error for user %s", user.id)
        finally:
            went_offline = await manager.disconnect(user.id, websocket)
            if went_offline:
                try:
                    refreshed = await user_service.set_presence(db, user.id, False)
                    if refreshed is not None:
                        await events.fanout_presence(db, refreshed)
                except Exception:
                    logger.exception("failed to clear presence for user %s", user.id)


async def _send_error(websocket: WebSocket, code: str, message: str) -> None:
    await websocket.send_json(events.envelope(events.ERROR, {"code": code, "message": message}))


async def _handle(db, websocket: WebSocket, user_id: int, raw: Any) -> None:
    if not isinstance(raw, dict):
        await _send_error(websocket, "BAD_FRAME", "Expected a JSON object")
        return

    event_type = raw.get("type")
    payload = raw.get("payload") or {}
    if not isinstance(payload, dict):
        await _send_error(websocket, "BAD_FRAME", "payload must be an object")
        return

    try:
        match event_type:
            case events.C_PING:
                await websocket.send_json(events.envelope("pong", {}))

            case events.C_MESSAGE_SEND:
                await _handle_send(db, websocket, user_id, payload)

            case events.C_MESSAGE_READ:
                await _handle_read(db, user_id, payload)

            case events.C_TYPING_START | events.C_TYPING_STOP:
                conversation_id = int(payload["conversation_id"])
                await conversation_service.assert_participant(db, conversation_id, user_id)
                user = await user_service.get_user(db, user_id)
                await events.fanout_typing(
                    db, conversation_id, user, is_typing=event_type == events.C_TYPING_START
                )

            case _:
                await _send_error(websocket, "UNKNOWN_EVENT", f"Unknown event: {event_type!r}")

    except AppError as exc:
        await _send_error(websocket, exc.code, exc.message)
    except (KeyError, TypeError, ValueError) as exc:
        await _send_error(websocket, "BAD_PAYLOAD", str(exc))


async def _handle_send(db, websocket: WebSocket, user_id: int, payload: dict[str, Any]) -> None:
    conversation_id = int(payload["conversation_id"])
    content = str(payload["content"]).strip()
    if not content:
        await _send_error(websocket, "EMPTY_MESSAGE", "Message content cannot be empty")
        return

    await conversation_service.assert_participant(db, conversation_id, user_id)

    message, created = await message_service.create_message(
        db,
        conversation_id=conversation_id,
        sender_id=user_id,
        content=content,
        client_id=payload.get("client_id"),
        reply_to_id=payload.get("reply_to_id"),
        message_type=MessageType.TEXT,
    )

    # Ack the originating socket first so the optimistic bubble settles even if the
    # fan-out below is slow. `created=False` means this was a retry of a send that
    # already landed — the ack is still correct, we just skip re-broadcasting.
    await websocket.send_json(
        events.envelope(
            events.MESSAGE_ACK,
            {
                "client_id": message.client_id,
                "message_id": message.id,
                "conversation_id": conversation_id,
                "created_at": as_utc(message.created_at).isoformat(),
            },
        )
    )

    if created:
        await events.fanout_new_message(db, message)


async def _handle_read(db, user_id: int, payload: dict[str, Any]) -> None:
    conversation_id = int(payload["conversation_id"])
    last_read_message_id = int(payload["last_read_message_id"])

    await conversation_service.assert_participant(db, conversation_id, user_id)
    changed = await message_service.mark_read(db, user_id, conversation_id, last_read_message_id)
    await events.fanout_read_receipts(db, user_id, changed)
