from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator

from app.models.mixins import as_utc


def _to_utc(value: datetime) -> datetime:
    return as_utc(value)


# SQLite does not persist timezone offsets, so datetimes read back from the DB are
# naive. Coercing at the schema boundary means the API can never emit an ambiguous
# timestamp, regardless of which code path built the model.
UtcDatetime = Annotated[datetime, AfterValidator(_to_utc)]
