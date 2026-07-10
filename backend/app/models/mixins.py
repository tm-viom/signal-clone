from datetime import UTC, datetime


def utcnow() -> datetime:
    return datetime.now(UTC)


def as_utc(value: datetime | None) -> datetime | None:
    """SQLite round-trips DateTime(timezone=True) as naive in some drivers.

    Anything read back from the DB goes through here before it hits a Pydantic
    schema, so the API never emits an ambiguous naive timestamp.
    """
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)
