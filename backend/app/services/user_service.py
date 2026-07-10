from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import NotFoundError
from app.models import User
from app.models.mixins import utcnow


async def search_users(
    db: AsyncSession, viewer_id: int, query: str | None = None, limit: int = 50
) -> list[User]:
    stmt = select(User).where(User.id != viewer_id)
    if query:
        needle = f"%{query.strip().lstrip('@').lower()}%"
        stmt = stmt.where(
            or_(
                User.username.ilike(needle),
                User.display_name.ilike(needle),
                User.phone.ilike(needle),
            )
        )
    stmt = stmt.order_by(User.display_name).limit(limit)
    return list((await db.execute(stmt)).scalars().all())


async def get_user(db: AsyncSession, user_id: int) -> User:
    user = await db.get(User, user_id)
    if user is None:
        raise NotFoundError("User not found")
    return user


async def set_presence(db: AsyncSession, user_id: int, is_online: bool) -> User | None:
    user = await db.get(User, user_id)
    if user is None:
        return None
    user.is_online = is_online
    user.last_seen = utcnow()
    await db.commit()
    await db.refresh(user)
    return user


async def reset_all_presence(db: AsyncSession) -> None:
    """Presence lives in memory (the connection manager). A restart invalidates
    every socket, so the persisted flag must be cleared or users appear ghost-online.
    """
    from sqlalchemy import update

    await db.execute(update(User).values(is_online=False))
    await db.commit()
