from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_db
from app.core.errors import UnauthorizedError
from app.models import User

TokenType = Literal["access", "registration"]

_bearer = HTTPBearer(auto_error=False)


def create_token(subject: str, token_type: TokenType, expires_minutes: int) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": subject,
        "type": token_type,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=expires_minutes)).timestamp()),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def create_access_token(user_id: int) -> str:
    return create_token(str(user_id), "access", settings.access_token_expire_minutes)


def create_registration_token(phone: str) -> str:
    return create_token(phone, "registration", settings.registration_token_expire_minutes)


def decode_token(token: str, expected_type: TokenType) -> dict[str, Any]:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
    except JWTError as exc:
        raise UnauthorizedError("Invalid or expired token", code="INVALID_TOKEN") from exc
    if payload.get("type") != expected_type:
        raise UnauthorizedError("Wrong token type", code="INVALID_TOKEN")
    return payload


async def get_user_from_access_token(token: str, db: AsyncSession) -> User:
    payload = decode_token(token, "access")
    user = await db.get(User, int(payload["sub"]))
    if user is None:
        raise UnauthorizedError("User no longer exists", code="INVALID_TOKEN")
    return user


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: AsyncSession = Depends(get_db),
) -> User:
    if credentials is None:
        raise UnauthorizedError("Missing bearer token", code="MISSING_TOKEN")
    return await get_user_from_access_token(credentials.credentials, db)
