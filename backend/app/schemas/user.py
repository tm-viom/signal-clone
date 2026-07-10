from pydantic import BaseModel, ConfigDict, Field

from app.schemas.types import UtcDatetime


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    display_name: str
    avatar_url: str | None = None
    about: str | None = None
    is_online: bool = False
    last_seen: UtcDatetime | None = None


class UserMe(UserPublic):
    phone: str
    created_at: UtcDatetime


class UserUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=128)
    avatar_url: str | None = Field(default=None, max_length=1024)
    about: str | None = Field(default=None, max_length=256)
