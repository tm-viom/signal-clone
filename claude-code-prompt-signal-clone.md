# Claude Code Prompt — Signal Clone (SDE Fullstack Assignment)

Copy everything below the line into Claude Code. Run it from an empty project folder.

---

You are acting as a senior fullstack engineer pairing with me on a take-home assignment. We're building a functional Signal Messenger clone. I need you to work methodically — plan first, then build in phases, verifying each phase works before moving on. Do not dump the whole app in one pass.

## Project Overview

Build a real-time secure messaging platform that visually and functionally replicates Signal Messenger. Encryption is mocked/simulated — the focus is UX fidelity, real-time messaging, and clean architecture.

**Stack (non-negotiable, per assignment spec):**
- Frontend: Next.js 14+ (App Router) with TypeScript, Tailwind CSS
- Backend: Python FastAPI
- Database: SQLite via SQLAlchemy (async), Alembic for migrations
- Real-time: WebSockets (native FastAPI WebSocket support)
- Repo structure: monorepo with `frontend/` and `backend/` at root

## Phase 0 — Planning (do this first, wait for my approval)

Before writing any code:
1. Propose the full database schema as an ERD-style writeup: tables, columns, types, indexes, foreign keys, and the reasoning behind each design decision (e.g., how you model conversation participants so 1:1 and group chats share one model, how message status is tracked per-recipient).
2. Propose the REST + WebSocket API surface: every endpoint with method, path, request/response shape, and every WebSocket event type (client→server and server→client) with payload schemas.
3. Propose the frontend route structure and component tree at a high level.

Show me all three. I'll approve or adjust before you build.

**Schema requirements to design around:**
- Users: phone/username, display name, avatar, last_seen, created_at
- Conversations: unified model for direct + group (type discriminator), group metadata (name, avatar, created_by)
- ConversationParticipants: join table with role (admin/member), joined_at, last_read_message_id (this drives unread counts and read receipts)
- Messages: sender, conversation, content, type (text/system), reply_to_id (self-FK for quoted replies), created_at, edited/deleted flags
- MessageReceipts: per-recipient delivery/read status (message_id, user_id, delivered_at, read_at) — this is how the single/double check works
- Add indexes on the hot paths: messages by (conversation_id, created_at), receipts by message_id

## Phase 1 — Backend Foundation

- FastAPI project with clean layering: `routers/`, `services/`, `models/`, `schemas/` (Pydantic), `core/` (config, db, security)
- Mocked auth: register with phone/username + fixed OTP (`123456`), JWT access tokens, login/logout, `GET /me`
- CORS configured for the frontend origin
- Alembic migration for the full schema
- Seed script: create 6–8 users with realistic names/avatars (use DiceBear or ui-avatars URLs), several 1:1 conversations, 2 groups, and 30–50 messages with staggered timestamps and mixed read states — the app must look alive on first load
- Write the seed script so it's idempotent (`python -m app.seed`)

Verify: run the server, hit the endpoints with curl or httpie, show me the output.

## Phase 2 — REST API

- Conversations: list (sorted by last activity, with last-message preview + unread count computed via last_read_message_id), create direct, create group
- Messages: paginated history (cursor-based on message id/timestamp, not offset), send (also available over WS)
- Contacts: list users, search users, add contact
- Groups: get members, add member, remove member (admin-only, enforce in service layer), leave group
- Consistent error responses; Pydantic schemas for everything; no business logic in routers

## Phase 3 — WebSocket Layer

- Single WS endpoint `/ws?token=...` authenticated via JWT
- In-memory connection manager: user_id → set of connections (support multiple tabs)
- Events to implement:
  - `message:new` (broadcast to conversation participants, persist first, then fan out)
  - `message:status` (sent → delivered → read transitions; delivered fires when a recipient's socket receives it, read fires when they open the conversation)
  - `typing:start` / `typing:stop` (ephemeral, don't persist, debounce client-side)
  - `presence:update` (online/offline on connect/disconnect, update last_seen)
  - `conversation:new` (so a new group/DM appears live for other members)
- Handle reconnection gracefully; messages sent while offline should show as delivered on next connect

## Phase 4 — Frontend Shell + Auth

Before styling anything, study Signal Desktop's actual UI: the dark navy/near-black sidebar (#2E3A4E-ish tones in dark mode), the signature Signal blue (#3A76F0) for accents and own-message bubbles, rounded message bubbles, the three-column feel (nav rail + conversation list + chat pane). Match spacing, typography (Inter or system stack), and iconography (lucide-react) closely. This is explicitly graded on visual fidelity — generic chat UI is a fail.

- Auth pages: registration flow (phone → OTP → profile setup with display name + avatar picker), login
- Auth context + token persistence (httpOnly cookie or localStorage — pick one, justify it in a comment)
- Protected route wrapper; redirect logic
- App layout: left conversation list pane + right chat pane, empty state when no chat selected (Signal shows its logo + tagline)

## Phase 5 — Core Messaging UI

- Conversation list: avatar, name, last message preview (truncated), relative timestamp, unread badge (Signal blue pill), sorted by recency, live-updating via WS
- Chat pane: header (name, avatar, online/last-seen), message list with date separators ("Today", "Yesterday"), grouped consecutive messages from same sender, own messages right-aligned in blue, others left-aligned in gray
- Message status ticks: single check (sent), double check (delivered), filled/blue double check (read) — bottom-right of own bubbles next to timestamp
- Composer: auto-growing textarea, Enter to send / Shift+Enter for newline, emits typing events
- Typing indicator ("Alice is typing…") in chat pane and conversation list
- Optimistic sends: render immediately with "sending" state (clock icon), reconcile on server ack
- Infinite scroll upward for message history using the cursor pagination

## Phase 6 — Groups + Contacts

- New chat flow: modal with contact search, pick a user → opens/creates DM
- New group flow: multi-select members, set group name → creates group, appears live for all members
- Group chat pane: sender names above bubbles (colored per-user like Signal), group header opens a details panel
- Group details panel: member list with roles, add member (search), remove member (admin only), leave group
- System messages in the thread ("Alice added Bob", "Bob left") persisted as type=system

## Phase 7 — Signal Polish + Placeholders

- Settings modal with sidebar sections: Profile (editable), Privacy / Notifications / Appearance as static placeholder panels
- Voice/video call buttons in chat header → "Coming Soon" toast
- Stories tab and Linked Devices → "Coming Soon" placeholder screens
- Search bar filtering conversations + contacts
- Toast notifications for new messages in non-active conversations
- A subtle "🔒 Messages are end-to-end encrypted (simulated)" banner/notice in chats — sells the Signal feel without real crypto

## Phase 8 — Bonus (only after core is solid, in this order)

1. Dark mode (Signal is dark-first — arguably do this early via Tailwind dark class strategy)
2. Message reactions (emoji picker on hover, reaction pills under bubbles, WS event)
3. Reply-to/quoted messages (uses the reply_to_id already in schema)
4. Responsive layout: on mobile, conversation list and chat pane become two screens with back navigation
5. Image attachments (multipart upload endpoint, local file storage, thumbnail in bubble)

## Phase 9 — README + Deploy Prep

Write a thorough README covering: setup (backend + frontend, one command each), tech stack with justifications, architecture overview (include a simple ASCII/mermaid diagram of the WS flow), full database schema with a mermaid ER diagram, API overview table, seeded test accounts with credentials, assumptions made, and what's mocked vs. real. Add a `docker-compose.yml` if it simplifies local setup. Prepare for deployment: backend on Render/Railway (note SQLite persistence caveats and how you handled them), frontend on Vercel with env-based API/WS URLs.

## Engineering Standards (apply throughout)

- TypeScript strict mode; no `any` unless justified with a comment
- All API calls in a typed client layer (`lib/api.ts`), all WS logic in one hook/provider (`useWebSocket` + context) — components never touch fetch/WS directly
- React Query (TanStack) for server state, with WS events invalidating/updating caches — don't hand-roll a message store unless you explain why
- Backend: routers thin, services own business logic, no raw SQL in routers
- Meaningful commits per phase (I'll be pushing to GitHub as we go)
- After each phase, list what was built, how to verify it manually, and any tradeoffs made — then STOP and wait for me to confirm before the next phase

Start with Phase 0 now.
