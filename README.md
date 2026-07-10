# Signal Clone

A real-time secure messaging platform that replicates Signal Messenger's desktop UI and
messaging semantics. Encryption is **simulated** — the focus is UX fidelity, real-time
correctness, and clean architecture.

Next.js 16 (App Router) · TypeScript · Tailwind v4 · FastAPI · SQLAlchemy (async) · SQLite · WebSockets

![Chat, dark mode](docs/screenshots/chat-dark.png)

<details>
<summary>More screenshots — light mode, groups, mobile</summary>

| | |
|---|---|
| ![Conversation list](docs/screenshots/conversation-list.png) | ![Group details](docs/screenshots/group-details.png) |
| ![Light mode](docs/screenshots/chat-light.png) | <img src="docs/screenshots/mobile-chat.png" alt="Mobile" width="320"> |

</details>

---

## Quick start

Two commands, two terminals. Requires **Python 3.11+** and **Node 20.9+**.

```bash
# Terminal 1 — backend on :8000
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt \
  && .venv/bin/alembic upgrade head && .venv/bin/python -m app.seed \
  && .venv/bin/uvicorn app.main:app --reload --port 8000
```

```bash
# Terminal 2 — frontend on :3000
cd frontend && npm install && npm run dev
```

Open <http://localhost:3000>. No `.env` files are needed for local development; the
defaults in `backend/app/core/config.py` and `frontend/lib/api.ts` already point at each
other. See `.env.example` in each directory for the knobs.

### Or with Docker

```bash
docker compose up --build
```

Runs migrations and the seed automatically. SQLite is kept on a named volume, so your
data survives `docker compose down`.

### Test accounts

Every seeded account signs in with the OTP **`123456`**. There is no SMS provider.

| Phone | Name | Notes |
|---|---|---|
| `+14155550101` | Alice Johnson | Best starting point — in every conversation, admin of *Design Team* |
| `+14155550102` | Bob Smith | 2 unread from Alice's side; use for two-window real-time testing |
| `+14155550103` | Carol Nguyen | |
| `+14155550104` | David Park | Admin of *Weekend Trip*, so Alice is a plain member there |
| `+14155550105` | Emma Wilson | |
| `+14155550106` | Frank Torres | |
| `+14155550107` | Grace Lee | |
| `+14155550108` | Henry Adams | |

The seed builds 4 direct chats, 2 groups, and 42 messages with staggered timestamps and
a deliberate mix of read states, so the app looks alive on first load — including one
message stuck at a single check and one at a grey double check.

**To see real-time working:** sign in as Alice in a normal window and Bob in an incognito
window, open the same chat, and type. You'll see typing indicators, live delivery, and
Alice's ticks turn blue the moment Bob's window has the conversation open.

`python -m app.seed` is idempotent — run it any time to reset to a known state.

---

## Architecture

```
┌──────────────────────────┐         ┌────────────────────────────┐
│  Next.js (App Router)    │  REST   │  FastAPI                   │
│                          │ ──────► │  routers/  (thin, no logic)│
│  lib/api.ts   (only fetch)│        │  services/ (all logic)     │
│  lib/ws.ts    (only socket)│  WS   │  models/   (SQLAlchemy)    │
│  lib/cache.ts (WS → cache)│ ◄────► │  ws/       (manager+events)│
│                          │         └─────────────┬──────────────┘
│  React Query owns        │                       │
│  all server state        │                  SQLite (async)
└──────────────────────────┘
```

Components never call `fetch` or touch a `WebSocket`. They go through hooks → `lib/api.ts`
and the `useWebSocket` context. On the backend, routers only validate and delegate;
business rules (admin checks, read receipts, idempotency) live in `services/`.

### The WebSocket message flow

Every write is **persisted first, then fanned out**. The database commit is the commit
point; the socket is best-effort. A dropped frame costs a tick, never a message.

```
Alice tab                 Server                      Bob's tabs (×N)
   │                        │                              │
   │── message:send ───────►│                              │
   │                        │ INSERT message               │
   │                        │ INSERT receipt per recipient │
   │◄── message:ack ────────│  (echoes client_id)          │
   │                        │──── message:new ────────────►│
   │                        │  socket accepted the frame   │
   │                        │ UPDATE receipt.delivered_at  │
   │◄── message:status ─────│  status=delivered            │
   │                        │                              │
   │                        │◄──── message:read ───────────│ Bob opens the chat
   │                        │ UPDATE receipt.read_at       │
   │                        │ UPDATE last_read_message_id  │
   │◄── message:status ─────│  status=read                 │
```

If Bob is offline, his receipt simply stays `delivered_at = NULL`. On his next connect the
server stamps every pending receipt and tells the original senders — so a message sent to
an offline user turns from one tick to two the moment they come back.

### WebSocket events

Single endpoint: `GET /ws?token=<jwt>`. Envelope both ways: `{"type": ..., "payload": {...}}`.

| Direction | Event | Purpose |
|---|---|---|
| → | `message:send` | Send. Carries `client_id` (idempotency key). |
| → | `message:read` | Advance the read high-water-mark. |
| → | `typing:start` / `typing:stop` | Ephemeral, never persisted. |
| → | `ping` | Heartbeat; server replies `pong`. |
| ← | `message:new` | A message for a conversation you're in. |
| ← | `message:ack` | Reconciles your optimistic bubble by `client_id`. |
| ← | `message:status` | `sent` → `delivered` → `read`. |
| ← | `message:updated` | Edit, delete, or reaction re-render. |
| ← | `typing:start` / `typing:stop` | Someone else is typing. |
| ← | `presence:update` | Online/offline + `last_seen`. |
| ← | `conversation:new` / `:updated` / `:removed` | A thread appeared, changed, or you left it. |
| ← | `error` | `{code, message}`. Never closes the socket. |

---

## Database schema

```mermaid
erDiagram
    users ||--o{ conversation_participants : "is in"
    users ||--o{ messages : sends
    users ||--o{ message_receipts : receives
    conversations ||--o{ conversation_participants : has
    conversations ||--o{ messages : contains
    messages ||--o{ message_receipts : "tracked by"
    messages ||--o| messages : reply_to
    messages ||--o{ reactions : has
    messages ||--o{ attachments : has

    users {
        int id PK
        string phone UK
        string username UK
        string display_name
        string avatar_url
        string about
        bool is_online
        datetime last_seen
        datetime created_at
    }
    conversations {
        int id PK
        string type "direct | group"
        string name "NULL for direct"
        string avatar_url
        string dm_key UK "min:max user id, NULL for groups"
        int created_by FK
        datetime created_at
        datetime last_message_at
    }
    conversation_participants {
        int id PK
        int conversation_id FK
        int user_id FK
        string role "admin | member"
        datetime joined_at
        int last_read_message_id FK
        datetime left_at "soft leave"
    }
    messages {
        int id PK
        int conversation_id FK
        int sender_id FK "NULL for system"
        string content
        string type "text | system"
        int reply_to_id FK "self"
        string client_id "idempotency key"
        bool is_edited
        bool is_deleted
        datetime created_at
        datetime edited_at
    }
    message_receipts {
        int id PK
        int message_id FK
        int user_id FK "the recipient"
        datetime delivered_at
        datetime read_at
    }
```

**Indexes on the hot paths:** `messages(conversation_id, id DESC)` for history pagination,
`message_receipts(message_id)` and `(user_id, delivered_at)` for tick aggregation and the
offline backlog, `conversations(last_message_at DESC)` for the sorted list.

### Why the schema looks like this

**One `conversations` table for DMs and groups.** A direct chat is a group of exactly two
with no name. Splitting them would fork every query — list, send, receipts, WS fan-out —
into two code paths. The discriminator costs one column; the alternative costs a duplicate
of the entire messaging subsystem.

**`dm_key` instead of a constraint.** SQLite can't express "unique pair of participants"
over a join table. Denormalizing the pair into `min(a,b):max(a,b)` with a unique index
makes `POST /conversations/direct` an idempotent get-or-create, and lets two racing tabs
resolve to the same row via the integrity error rather than creating two DMs.

**`last_read_message_id`, not an unread counter.** A counter is a mutable aggregate that
drifts the moment two devices race. A high-water-mark is idempotent: marking read twice is
a no-op, and the unread count is a `COUNT(*) WHERE id > mark AND sender_id != me`.

**`message_receipts` alongside it, deliberately.** The high-water-mark cannot express
*delivered*, nor per-message granularity. Receipts can. The read path writes both in one
transaction. For a group, a message shows the **weakest** state across recipients — the
double check turns blue only once *everyone* has read it, matching Signal.

**Cursor on `id`, not `created_at`.** Timestamps collide at SQLite's resolution and aren't
unique, so a `created_at` cursor can silently skip or repeat rows mid-scroll. Autoincrement
ids are total-ordered and unique.

**`client_id` (not in the original spec).** An optimistic send that reconnects mid-flight
would otherwise persist twice. The client mints a UUID; the server treats
`(conversation_id, client_id)` as an idempotency key and echoes it in the ack so the client
can reconcile its provisional bubble.

**Soft leave (`left_at`).** Hard-deleting a participant would orphan their historical
messages and break the "Bob left the group" system message.

---

## API

Base `/api`. Bearer JWT. Errors are always `{"detail": {"code": "SLUG", "message": "..."}}`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register/request-otp` | Start registration (OTP is always `123456`) |
| POST | `/auth/register/verify` | Exchange OTP for a short-lived registration token |
| POST | `/auth/register/complete` | Create the account, return an access token |
| POST | `/auth/login` | Phone + OTP → access token |
| POST | `/auth/logout` | Client-side token drop (JWTs are stateless) |
| GET / PATCH | `/auth/me` | Read / update own profile |
| GET | `/users?search=` | Contact search by name, username, or phone |
| GET | `/users/{id}` | One user |
| GET | `/conversations` | Sorted by recency, with last-message preview + unread count |
| POST | `/conversations/direct` | Get-or-create a DM |
| POST | `/conversations/group` | Create a group (creator becomes admin) |
| GET | `/conversations/{id}` | Detail + participants + roles |
| PATCH | `/conversations/{id}` | Rename group (admin) |
| GET | `/conversations/{id}/messages?cursor=&limit=` | Cursor-paginated history, newest first |
| POST | `/conversations/{id}/messages` | Send (REST twin of the WS event) |
| POST | `/conversations/{id}/read` | Advance the read high-water-mark |
| GET | `/conversations/{id}/members` | Members with roles |
| POST | `/conversations/{id}/members` | Add members (**admin only**) |
| DELETE | `/conversations/{id}/members/{user_id}` | Remove member (**admin only**) |
| POST | `/conversations/{id}/leave` | Leave a group |
| PATCH | `/messages/{id}` | Edit own message |
| DELETE | `/messages/{id}` | Delete own message (tombstone) |
| POST | `/messages/{id}/reactions` | Toggle an emoji reaction |

Interactive docs at <http://localhost:8000/docs>.

A non-participant asking for a conversation gets **404, not 403** — they should not learn
that it exists.

---

## Frontend notes

**React Query owns server state; the socket patches its caches.** WebSocket events call
`setQueryData` surgically rather than invalidating. Refetching a 30-message page on every
inbound frame would be absurd when the frame already carries the whole message.
Invalidation is reserved for `conversation:new`/`:updated`, where membership changed and
system messages can't be synthesized locally.

**Optimistic sends.** A bubble renders immediately with a clock icon and a negative
placeholder id. The `message:ack` swaps in the real id by `client_id`. If the socket is
down, the REST twin is used with the *same* `client_id`, so the two paths can never
double-post. A failed send gets a "Failed to send · Retry" affordance.

**Status never walks backwards.** Frames can arrive out of order, so ticks are ranked
(`sending < sent < delivered < read`) and a stale frame is ignored.

**Token in `localStorage`, not an httpOnly cookie.** `new WebSocket()` cannot set request
headers, so the JWT has to travel in the socket's query string — a cookie can't serve that
path across origins. Given the backend is a separate origin and the encryption here is
explicitly simulated, `localStorage` is the honest choice. It is **not** XSS-proof; a
production Signal would terminate the socket behind a same-origin proxy and use a cookie.

**Dark-first.** Signal is dark by default, so with no stored preference we go dark and
deliberately ignore `prefers-color-scheme`. A blocking inline script sets the class before
first paint, so there's no white flash.

---

## What's real vs. mocked

| Real | Mocked / simulated |
|---|---|
| Real-time messaging over WebSockets | **Encryption.** No cryptography is performed anywhere. The "🔒 end-to-end encrypted" notices are UI only. |
| Per-recipient delivery & read receipts | **OTP.** Always `123456`; no SMS provider. |
| Offline delivery backlog on reconnect | **Voice/video calls.** Buttons show a "Coming soon" toast. |
| Presence, typing indicators, unread counts | **Stories & Linked devices.** Placeholder screens. |
| Groups with admin-enforced membership | **Privacy / Notifications settings.** Static display-only panels. |
| Cursor pagination, optimistic sends, reactions, replies | **Attachments.** Table and schema exist; no upload endpoint or UI. |
| JWT auth, message edit/delete | |

## Assumptions

- **A single backend process.** The WebSocket connection manager is an in-memory
  `user_id → set[socket]` map. Two workers would each hold half the sockets and silently
  fail to fan out. Horizontal scaling needs Redis pub/sub — out of scope for a SQLite app,
  and the Dockerfile pins `--workers 1` for exactly this reason.
- **Presence is a runtime property, not a database column.** Whether someone is online is
  whether a socket is open right now. `users.is_online` is only a durable fallback, cleared
  on startup; if the two ever disagree, the live map wins. Reading it from one place is why
  the conversation list and the chat header can never contradict each other.
- **Logout is client-side.** JWTs are stateless; a revocation denylist would need shared
  storage this app deliberately doesn't have.
- Group read receipts use the weakest state across recipients (Signal's behaviour).
- Removing yourself from a group is `POST /leave`, not `DELETE /members/{me}`.
- The last admin to leave a group promotes the longest-serving member, so a group is never
  stranded without one.

---

## Verification

The app is driven end-to-end rather than merely typechecked. Both suites run against a
live server and a freshly seeded database.

```bash
# 1. Reset to a known state, with the backend and frontend already running
cd backend && .venv/bin/python -m app.seed

# 2. Backend: 39 assertions (REST + WebSocket)
cd backend && .venv/bin/python scripts/verify_backend.py

# 3. Frontend: 47 assertions in two real browser sessions
cd backend && .venv/bin/python -m app.seed     # re-seed first; the backend suite mutates data
cd frontend && npx playwright install chromium && npm run test:e2e
```

- **`backend/scripts/verify_backend.py`** — REST authorization (a non-participant cannot
  read, post to, or react in a foreign conversation), admin enforcement, DM get-or-create
  idempotency, `client_id` de-duplication, and the full WebSocket lifecycle: ack, delivery,
  read receipts, typing, presence on connect *and* disconnect, error frames that don't kill
  the socket, and the offline delivery backlog.
- **`frontend/e2e/verify-ui.mjs`** — two concurrent Playwright sessions (Alice and Bob):
  live message delivery, typing indicators, ticks turning blue while the recipient is
  viewing, toasts for inactive conversations, group admin controls, replies quoting the
  right parent, reactions, theme persistence, search, the mobile two-screen layout, and the
  registration flow. Console and page errors are asserted to be zero. Screenshots land in
  `frontend/e2e/output/`.

Both suites assume nobody else is signed in. A stray browser tab logged in as a seeded user
keeps that user *online*, which legitimately changes presence and delivery assertions.

This is not decoration — it caught two real bugs. The connection manager was evicting dead
sockets on a failed send, which made the endpoint's cleanup a no-op and stranded users as
permanently "online"; and the message hover-action row was `opacity-0` but still in flow,
silently squeezing every bubble.

---

## Deployment

### Backend — Render / Railway / Fly

```
Build:  pip install -r requirements.txt
Start:  alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1
```

Set `JWT_SECRET` and `CORS_ORIGINS` (a JSON array containing your exact Vercel origin).

**The SQLite caveat.** Render and Railway give you an ephemeral filesystem: the container's
disk is wiped on every deploy and on most restarts, taking `signal.db` with it. Two ways out:

1. **Attach a persistent disk** (Render Disks, Railway Volumes) mounted at e.g. `/data`, and
   set `DATABASE_URL=sqlite+aiosqlite:////data/signal.db` (note the four slashes — three for
   the URL, one for the absolute path). This is what `docker-compose.yml` does with a named
   volume. It works, but it pins you to one instance forever, since SQLite is a local file.
2. **Switch to Postgres** — the honest production answer. Add `asyncpg`, set
   `DATABASE_URL=postgresql+asyncpg://…`, and run `alembic upgrade head`. Nothing else
   changes: every query is written in SQLAlchemy Core/ORM with no raw SQL and no SQLite
   dialect features. The only SQLite-specific code is the `PRAGMA foreign_keys=ON` listener
   in `core/db.py`, which is a no-op elsewhere.

Either way, keep `--workers 1` until the connection manager is moved to Redis pub/sub.
WebSocket support must be enabled on the host (it is, on all three).

### Frontend — Vercel

Set the root directory to `frontend/` and add:

```
NEXT_PUBLIC_API_URL=https://<your-backend>
NEXT_PUBLIC_WS_URL=wss://<your-backend>/ws
```

Both are inlined into the client bundle at build time, so changing them requires a redeploy,
not just a restart. Use `wss://` — a browser on an HTTPS page refuses to open a plaintext
`ws://` socket.

---

## Project layout

```
backend/
  app/
    core/        config, db (async engine + PRAGMAs), security (JWT), errors
    models/      SQLAlchemy models
    schemas/     Pydantic request/response shapes
    services/    all business logic
    routers/     thin HTTP layer
    ws/          connection manager, event fan-out, /ws endpoint
    seed.py      idempotent demo data
  alembic/       migrations
  scripts/       verify_backend.py — end-to-end REST + WebSocket assertions

frontend/
  app/
    (auth)/      login, register — no app chrome, no socket
    (app)/       nav rail + conversation list + chat pane; the socket mounts here
  components/    layout, chat, conversations, modals, ui primitives
  hooks/         React Query wrappers
  lib/           api client, socket, cache updates, types, utils
  providers/     auth, theme, query, toast, websocket
  e2e/           verify-ui.mjs — two-browser Playwright suite
```

`docs/PHASE0_DESIGN.md` holds the original design document — schema, API surface, and
component tree — written before any code.
