from pydantic import BaseModel, Field, field_validator

from app.schemas.user import UserMe

PHONE_PATTERN = r"^\+?[0-9]{7,15}$"


class PhoneRequest(BaseModel):
    phone: str = Field(pattern=PHONE_PATTERN)


class OtpSent(BaseModel):
    otp_sent: bool = True
    # Mocked auth: the assignment fixes the OTP, so we surface it rather than
    # pretend an SMS went out.
    hint: str = "Use OTP 123456"


class VerifyOtpRequest(BaseModel):
    phone: str = Field(pattern=PHONE_PATTERN)
    otp: str = Field(min_length=6, max_length=6)


class RegistrationToken(BaseModel):
    registration_token: str


class CompleteRegistrationRequest(BaseModel):
    registration_token: str
    username: str = Field(min_length=3, max_length=32)
    display_name: str = Field(min_length=1, max_length=128)
    avatar_url: str | None = Field(default=None, max_length=1024)

    @field_validator("username")
    @classmethod
    def _slugish(cls, v: str) -> str:
        v = v.strip().lstrip("@").lower()
        if not all(c.isalnum() or c in "._" for c in v):
            raise ValueError("only letters, digits, dots and underscores")
        return v


class LoginRequest(BaseModel):
    phone: str = Field(pattern=PHONE_PATTERN)
    otp: str = Field(min_length=6, max_length=6)


class AuthResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserMe
