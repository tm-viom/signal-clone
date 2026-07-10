from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import User
from app.schemas.user import UserPublic
from app.services import user_service
from app.services.message_service import user_public

router = APIRouter(prefix="/users", tags=["users"])


@router.get("", response_model=list[UserPublic])
async def list_users(
    search: str | None = Query(default=None, max_length=64),
    me: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[UserPublic]:
    users = await user_service.search_users(db, me.id, search)
    return [user_public(u) for u in users]


@router.get("/{user_id}", response_model=UserPublic)
async def get_user(
    user_id: int,
    _: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserPublic:
    return user_public(await user_service.get_user(db, user_id))
