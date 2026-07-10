from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import User
from app.schemas.auth import (
    AuthResponse,
    CompleteRegistrationRequest,
    LoginRequest,
    OtpSent,
    PhoneRequest,
    RegistrationToken,
    VerifyOtpRequest,
)
from app.schemas.user import UserMe, UserUpdate
from app.services import auth_service

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register/request-otp", response_model=OtpSent)
async def request_otp(_: PhoneRequest) -> OtpSent:
    # No SMS provider exists here; the OTP is fixed by the spec. We still model the
    # round-trip so the client flow matches the real thing.
    return OtpSent()


@router.post("/register/verify", response_model=RegistrationToken)
async def verify_registration_otp(
    payload: VerifyOtpRequest, db: AsyncSession = Depends(get_db)
) -> RegistrationToken:
    token = await auth_service.start_registration(db, payload.phone, payload.otp)
    return RegistrationToken(registration_token=token)


@router.post("/register/complete", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
async def complete_registration(
    payload: CompleteRegistrationRequest, db: AsyncSession = Depends(get_db)
) -> AuthResponse:
    user, token = await auth_service.complete_registration(db, payload)
    return AuthResponse(access_token=token, user=UserMe.model_validate(user))


@router.post("/login", response_model=AuthResponse)
async def login(payload: LoginRequest, db: AsyncSession = Depends(get_db)) -> AuthResponse:
    user, token = await auth_service.login(db, payload.phone, payload.otp)
    return AuthResponse(access_token=token, user=UserMe.model_validate(user))


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(_: User = Depends(get_current_user)) -> None:
    # JWTs are stateless: logout is the client dropping the token. A denylist would
    # need shared storage we deliberately don't have.
    return None


@router.get("/me", response_model=UserMe)
async def me(user: User = Depends(get_current_user)) -> UserMe:
    return UserMe.model_validate(user)


@router.patch("/me", response_model=UserMe)
async def update_me(
    payload: UserUpdate,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> UserMe:
    updated = await auth_service.update_profile(db, user, payload)
    return UserMe.model_validate(updated)
