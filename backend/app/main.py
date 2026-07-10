import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.core.db import AsyncSessionLocal
from app.core.errors import register_exception_handlers
from app.routers import auth, conversations, messages, users
from app.services import user_service
from app.ws import router as ws_router

logging.basicConfig(level=logging.INFO)


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Presence is really a property of the in-memory connection manager. A restart
    # kills every socket, so any is_online=True left in the DB is a lie.
    async with AsyncSessionLocal() as db:
        await user_service.reset_all_presence(db)
    yield


app = FastAPI(title="Signal Clone API", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

register_exception_handlers(app)

app.include_router(auth.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(conversations.router, prefix="/api")
app.include_router(messages.router, prefix="/api")
# The WS endpoint sits outside /api: it is not a REST resource.
app.include_router(ws_router.router)


@app.get("/health", tags=["meta"])
async def health() -> dict[str, str]:
    return {"status": "ok"}
