FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

EXPOSE 8000

# Migrate, seed only a fresh database, then serve.
#
# `--if-empty` matters wherever the DB is on a persistent volume: an unconditional seed
# would wipe real conversations on every restart.
#
# `${PORT:-8000}` because Render/Railway/Fly inject the port to bind; a hardcoded 8000
# fails their health check. Compose and local runs fall back to 8000.
#
# Exactly one worker: the WebSocket connection manager is in-memory, so a second worker
# would hold a different set of sockets and silently fail to fan messages out to half
# your users. See the README's scaling note.
CMD ["sh", "-c", "alembic upgrade head && python -m app.seed --if-empty && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1"]
