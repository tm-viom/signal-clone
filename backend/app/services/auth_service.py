from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.errors import ConflictError, NotFoundError, UnauthorizedError
from app.core.security import create_access_token, create_registration_token, decode_token
from app.models import User
from app.schemas.auth import CompleteRegistrationRequest
from app.schemas.user import UserUpdate


def _default_avatar(seed: str) -> str:
    return f"https://api.dicebear.com/7.x/initials/svg?seed={seed}"


async def get_by_phone(db: AsyncSession, phone: str) -> User | None:
    return (await db.execute(select(User).where(User.phone == phone))).scalar_one_or_none()


def verify_otp(otp: str) -> None:
    """Mocked. The assignment fixes the OTP; there is no SMS provider."""
    if otp != settings.mock_otp:
        raise UnauthorizedError("Incorrect OTP", code="INVALID_OTP")


async def start_registration(db: AsyncSession, phone: str, otp: str) -> str:
    verify_otp(otp)
    if await get_by_phone(db, phone) is not None:
        raise ConflictError("That phone is already registered — log in instead", code="PHONE_TAKEN")
    return create_registration_token(phone)


async def complete_registration(db: AsyncSession, payload: CompleteRegistrationRequest) -> tuple[User, str]:
    claims = decode_token(payload.registration_token, "registration")
    phone = claims["sub"]

    if await get_by_phone(db, phone) is not None:
        raise ConflictError("That phone is already registered", code="PHONE_TAKEN")

    user = User(
        phone=phone,
        username=payload.username,
        display_name=payload.display_name.strip(),
        avatar_url=payload.avatar_url or _default_avatar(payload.display_name),
    )
    db.add(user)
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        raise ConflictError("That username is taken", code="USERNAME_TAKEN") from exc

    await db.refresh(user)
    return user, create_access_token(user.id)


async def login(db: AsyncSession, phone: str, otp: str) -> tuple[User, str]:
    verify_otp(otp)
    user = await get_by_phone(db, phone)
    if user is None:
        raise NotFoundError("No account for that phone — register first", code="NOT_REGISTERED")
    return user, create_access_token(user.id)


async def update_profile(db: AsyncSession, user: User, payload: UserUpdate) -> User:
    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
    if payload.avatar_url is not None:
        user.avatar_url = payload.avatar_url
    if payload.about is not None:
        user.about = payload.about
    await db.commit()
    await db.refresh(user)
    return user
