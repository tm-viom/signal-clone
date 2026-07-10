import asyncio
import logging
from collections import defaultdict
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger(__name__)


class ConnectionManager:
    """user_id -> the set of that user's live sockets.

    A set, not a single socket: Signal users keep several tabs open, and every one
    of them must receive the fan-out. Presence is derived from set membership, so
    closing one tab does not take the user offline.

    In-memory by design. Scaling past one process would need Redis pub/sub, which
    the assignment's SQLite footprint does not justify.
    """

    def __init__(self) -> None:
        self._connections: dict[int, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, user_id: int, websocket: WebSocket) -> bool:
        """Returns True if this is the user's *first* socket (they just came online)."""
        async with self._lock:
            was_offline = not self._connections[user_id]
            self._connections[user_id].add(websocket)
            return was_offline

    async def disconnect(self, user_id: int, websocket: WebSocket) -> bool:
        """Returns True if this was the user's *last* socket (they just went offline)."""
        async with self._lock:
            sockets = self._connections.get(user_id)
            if not sockets:
                return False
            sockets.discard(websocket)
            if not sockets:
                del self._connections[user_id]
                return True
            return False

    def is_online(self, user_id: int) -> bool:
        return bool(self._connections.get(user_id))

    def online_users(self) -> set[int]:
        return set(self._connections.keys())

    async def send_to_user(
        self, user_id: int, payload: dict[str, Any], *, exclude: WebSocket | None = None
    ) -> bool:
        """Fan out to every socket this user has. Returns True if at least one
        socket accepted the frame — that is what "delivered" means.
        """
        sockets = list(self._connections.get(user_id, ()))
        targets = [ws for ws in sockets if ws is not exclude]
        if not targets:
            return False

        results = await asyncio.gather(
            *(ws.send_json(payload) for ws in targets), return_exceptions=True
        )

        delivered = False
        for result in results:
            if isinstance(result, Exception):
                # A socket that died between our membership check and this send is
                # NOT evicted here. Eviction is the endpoint's job: its finally-block
                # owns the connect/disconnect pairing that presence depends on, and a
                # failed send always makes the peer's receive loop raise anyway.
                # Reaping here would make that finally-block a no-op and strand the
                # user as permanently "online".
                logger.debug("send failed for user %s: %r", user_id, result)
            else:
                delivered = True
        return delivered

    async def broadcast(
        self,
        user_ids: list[int],
        payload: dict[str, Any],
        *,
        exclude_user: int | None = None,
    ) -> set[int]:
        """Send to many users. Returns the set of users who actually received it."""
        targets = [uid for uid in user_ids if uid != exclude_user]
        if not targets:
            return set()
        results = await asyncio.gather(*(self.send_to_user(uid, payload) for uid in targets))
        return {uid for uid, ok in zip(targets, results, strict=True) if ok}


manager = ConnectionManager()
