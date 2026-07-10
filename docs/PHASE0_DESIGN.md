# Phase 0 — Design

## 1. Database Schema

### `users`
| column | type | notes |
|---|---|---|
| id | INTEGER PK | autoincrement |
| phone | TEXT UNIQUE NOT NULL | login identifier |
| username | TEXT UNIQUE NOT NULL | `@handle`, used in contact search |
| display_name | TEXT NOT NULL | |
| avatar_url | TEXT | DiceBear URL |
| about | TEXT | Signal's "about" line |
| last_seen | DATETIME | updated on WS disconnect |
| is_online | BOOLEAN DEFAULT 0 | derived; reset to 0 on boot |
| created_at | DATETIME NOT NULL | |

Indexes: `phone` (unique), `username` (unique).

### `conversations`
| column | type | notes |
|---|---|---|
| id | INTEGER PK | |
| type | TEXT NOT NULL | `direct` \| `group` (discriminator) |
| name | TEXT | NULL for direct — derived from the other participant |
| avatar_url | TEXT | group only |
| created_by | INTEGER FK users.id | |
| created_at | DATETIME NOT NULL | |
| last_message_at | DATETIME | denormalized, for list sort |

Index: `(last_message_at DESC)`.

**Why one table for both.** A direct chat is a group with exactly two members and no name. Splitting them would fork every query (list, send, receipts, WS fan-out) into two code paths. The discriminator costs one column; the alternative costs a duplicate of the entire messaging subsystem.

**Direct-chat uniqueness.** SQLite can't express "unique pair of participants" as a constraint over a join table. I'll add a `dm_key` column on `conversations`: `min(a,b):max(a,b)` for direct chats, NULL for groups, with a unique index. `create_direct` becomes an idempotent get-or-create.

### `conversation_participants`
| column | type | notes |
|---|---|---|
| id | INTEGER PK | |
| conversation_id | INTEGER FK NOT NULL | |
| user_id | INTEGER FK NOT NULL | |
| role | TEXT NOT NULL DEFAULT 'member' | `admin` \| `member` |
| joined_at | DATETIME NOT NULL | |
| last_read_message_id | INTEGER FK messages.id | drives unread count |
| left_at | DATETIME | soft-leave, so old messages keep a valid sender |

Indexes: unique `(conversation_id, user_id)`; `(user_id)` for "my conversations".

**Why `last_read_message_id` and not an unread counter.** A counter is a mutable aggregate that drifts the moment two devices race. A high-water-mark is idempotent: unread count is `COUNT(*) WHERE conversation_id = ? AND id > last_read_message_id AND sender_id != me`. Marking read twice is a no-op. It also gives group read receipts for free — a message is read by user U iff `U.last_read_message_id >= message.id`.

**Why soft-leave.** Hard-deleting a participant row orphans their historical messages and breaks the "Bob left" system message. `left_at` keeps history intact and excludes them from fan-out.

### `messages`
| column | type | notes |
|---|---|---|
| id | INTEGER PK | monotonic → doubles as the pagination cursor |
| conversation_id | INTEGER FK NOT NULL | |
| sender_id | INTEGER FK users.id | NULL for system messages |
| content | TEXT NOT NULL | |
| type | TEXT NOT NULL DEFAULT 'text' | `text` \| `system` |
| reply_to_id | INTEGER FK messages.id | self-FK, quoted replies |
| client_id | TEXT | UUID from the client; dedupes optimistic sends on reconnect |
| is_edited | BOOLEAN DEFAULT 0 | |
| is_deleted | BOOLEAN DEFAULT 0 | tombstone → "This message was deleted" |
| created_at | DATETIME NOT NULL | |

Indexes: `(conversation_id, id DESC)` — the hot path for history pagination and it subsumes `(conversation_id, created_at)` since `id` is monotonic; `(reply_to_id)`.

**Why paginate on `id`, not `created_at`.** Timestamps collide at low resolution and aren't guaranteed unique, so an offset-free cursor on `created_at` can skip or repeat rows. Autoincrement `id` is total-ordered and unique. Cursor = "give me 30 messages `WHERE id < ?` ordered `id DESC`".

**Why `client_id`.** Optimistic send + reconnect mid-flight = duplicate message. The client mints a UUID, the server treats `(conversation_id, client_id)` as an idempotency key, and the ack carries both ids so the client can reconcile its optimistic bubble.

### `message_receipts`
| column | type | notes |
|---|---|---|
| id | INTEGER PK | |
| message_id | INTEGER FK NOT NULL | |
| user_id | INTEGER FK NOT NULL | the *recipient*, never the sender |
| delivered_at | DATETIME | |
| read_at | DATETIME | |

Indexes: unique `(message_id, user_id)`; `(message_id)`.

**How the ticks work.** One row per recipient, created at send time with both timestamps NULL.
- **Sent** (single check): the message row exists. No receipt state needed.
- **Delivered** (double check): `delivered_at` set when that recipient's socket receives the frame — or on their next connect, if they were offline.
- **Read** (blue double check): `read_at` set when they open the conversation.

For a group, the bubble shows the *weakest* state across recipients: read only when every recipient has read. That matches Signal.

**Redundancy note.** `read_at` and `last_read_message_id` overlap. I'm keeping both deliberately: the participant high-water-mark is the cheap source of truth for unread badges (one row per conversation), while receipts give per-message granularity and the delivered state, which the high-water-mark cannot express. The read path writes both in one transaction.

### `reactions` (Phase 8, in schema now so no migration churn)
`id`, `message_id` FK, `user_id` FK, `emoji` TEXT, `created_at`. Unique `(message_id, user_id, emoji)`.

### `attachments` (Phase 8)
`id`, `message_id` FK, `url`, `mime_type`, `size_bytes`, `width`, `height`.

```mermaid
erDiagram
    users ||--o{ conversation_participants : "is in"
    users ||--o{ messages : sends
    users ||--o{ message_receipts : receives
    conversations ||--o{ conversation_participants : has
    conversations ||--o{ messages : contains
    messages ||--o{ message_receipts : tracked_by
    messages ||--o| messages : reply_to
    messages ||--o{ reactions : has
    messages ||--o{ attachments : has
```

---

## 2. API Surface

Base: `/api`. Auth: `Authorization: Bearer <jwt>`. Errors: `{"detail": {"code": "SLUG", "message": "human text"}}` with conventional status codes.

### Auth
| method | path | request | response |
|---|---|---|---|
| POST | `/auth/register/request-otp` | `{phone}` | `{otp_sent: true}` (OTP is always `123456`) |
| POST | `/auth/register/verify` | `{phone, otp}` | `{registration_token}` |
| POST | `/auth/register/complete` | `{registration_token, username, display_name, avatar_url}` | `{access_token, user}` |
| POST | `/auth/login` | `{phone, otp}` | `{access_token, user}` |
| POST | `/auth/logout` | — | `204` |
| GET | `/auth/me` | — | `User` |
| PATCH | `/auth/me` | `{display_name?, avatar_url?, about?}` | `User` |

### Conversations
| method | path | notes |
|---|---|---|
| GET | `/conversations` | sorted by `last_message_at DESC`; each item carries `last_message`, `unread_count`, and for direct chats the counterpart's `is_online`/`last_seen` |
| POST | `/conversations/direct` | `{user_id}` → get-or-create via `dm_key` |
| POST | `/conversations/group` | `{name, avatar_url?, member_ids[]}` → creator becomes `admin` |
| GET | `/conversations/{id}` | full detail incl. participants |
| POST | `/conversations/{id}/read` | `{last_read_message_id}` → sets high-water-mark + backfills `read_at` receipts |

### Messages
| method | path | notes |
|---|---|---|
| GET | `/conversations/{id}/messages?cursor={id}&limit=30` | `{items[], next_cursor}`, newest-first |
| POST | `/conversations/{id}/messages` | `{content, client_id, reply_to_id?}` — REST twin of the WS send, so the app degrades without a socket |
| PATCH | `/messages/{id}` | edit (sender only) |
| DELETE | `/messages/{id}` | tombstone (sender only) |

### Contacts
`GET /users?search=` (search by username/display_name/phone, excludes self) · `GET /users/{id}`

### Groups
`GET /conversations/{id}/members` · `POST /conversations/{id}/members` `{user_ids[]}` (admin) · `DELETE /conversations/{id}/members/{user_id}` (admin) · `POST /conversations/{id}/leave`

Each mutation writes a `type=system` message and broadcasts it. Admin checks live in the service layer, not the router.

### WebSocket — `/ws?token=<jwt>`

Envelope both ways: `{"type": "...", "payload": {...}}`

**client → server**
| type | payload |
|---|---|
| `message:send` | `{conversation_id, content, client_id, reply_to_id?}` |
| `message:read` | `{conversation_id, last_read_message_id}` |
| `typing:start` / `typing:stop` | `{conversation_id}` |
| `ping` | `{}` (heartbeat; server replies `pong`) |

**server → client**
| type | payload |
|---|---|
| `message:new` | full `Message` + `client_id` echo |
| `message:ack` | `{client_id, message_id, created_at}` — reconciles the optimistic bubble |
| `message:status` | `{message_id, conversation_id, status: sent\|delivered\|read, user_id}` |
| `typing:start` / `typing:stop` | `{conversation_id, user_id, display_name}` |
| `presence:update` | `{user_id, is_online, last_seen}` |
| `conversation:new` | full `Conversation` |
| `conversation:updated` | membership/metadata change |
| `error` | `{code, message}` |

**Ordering guarantee:** persist → then fan out. The DB write is the commit point; the socket is best-effort.

**Offline delivery:** on connect, the server finds every receipt for this user where `delivered_at IS NULL`, stamps them, and emits a `message:status` batch to each original sender.

```
Alice tab                 Server                    Bob tabs (×2)
   │  message:send ────────▶│
   │                        │ INSERT message
   │                        │ INSERT receipts (bob: null,null)
   │  ◀──── message:ack ────│
   │                        │──── message:new ────────▶│ │
   │                        │◀─── (socket delivered) ──│ │
   │                        │ UPDATE receipt.delivered_at
   │  ◀── message:status ───│  (delivered)
   │                        │◀── message:read ─────────│  Bob opens chat
   │  ◀── message:status ───│  (read)
```

---

## 3. Frontend Structure

```
app/
  (auth)/login/page.tsx
  (auth)/register/page.tsx          # phone → OTP → profile, one route, stepper state
  (app)/layout.tsx                  # AuthGuard + WebSocketProvider + nav rail
  (app)/page.tsx                    # empty state: Signal logo + tagline
  (app)/chat/[conversationId]/page.tsx
  (app)/stories/page.tsx            # "Coming Soon"
  layout.tsx                        # QueryProvider, ThemeProvider, Toaster
```

Route groups let the auth pages skip the app chrome entirely, and `(app)/layout.tsx` is the single place the socket connects — one connection per session, not per page.

```
components/
  layout/    NavRail  ConversationListPane  ChatPane  EmptyState
  chat/      MessageList  MessageBubble  MessageStatusTicks  DateSeparator
             Composer  TypingIndicator  ReplyPreview  EncryptionNotice
  conversations/  ConversationListItem  UnreadBadge  SearchBar
  modals/    NewChatModal  NewGroupModal  GroupDetailsPanel  SettingsModal
  ui/        Avatar  Button  Input  Modal  Toast   (shadcn-style primitives)

lib/
  api.ts        typed fetch client, one function per endpoint
  ws.ts         socket lifecycle: connect, exp-backoff reconnect, heartbeat
  types.ts      generated-by-hand mirrors of the Pydantic schemas

hooks/
  useWebSocket.ts   context consumer; components never touch the raw socket
  useConversations.ts  useMessages.ts   React Query wrappers
  useTyping.ts      client-side debounce, 3s stop timeout
```

**State.** React Query owns server state. WS events don't invalidate — they surgically update caches (`setQueryData`), because refetching a 30-message page on every keystroke-driven typing event would be absurd. Invalidation is the fallback for events I can't merge locally (e.g. `conversation:updated`). Optimistic sends use `onMutate` to insert a bubble with `status: 'sending'`, and the `message:ack` handler swaps it by `client_id`.

**Token storage.** `localStorage`. Justification: the WS handshake needs the token in a query param (browsers can't set headers on `new WebSocket()`), which an httpOnly cookie can't provide without a same-site cookie-auth path on the socket. Given the backend is a separate origin and encryption here is explicitly simulated, `localStorage` is the honest, simple choice — and I'll say so in a comment rather than pretend it's XSS-proof.

**Visual fidelity.** Dark-first via Tailwind `class` strategy. Signal blue `#3A76F0` for own bubbles and accents, sidebar `#1B1B1B`/`#2E3A4E` family, Inter, `lucide-react` icons, three-column shell.

---

## Open questions for you

1. **Message edit/delete** isn't in the assignment's phase list but the schema calls for `is_edited`/`is_deleted`. Build the endpoints (cheap) or leave the columns unused?
2. **Dark mode** is Phase 8 bonus item 1, but Signal is dark-first and retrofitting is more work than starting there. I'd build dark-first in Phase 4. Object?
3. **Group read receipts**: weakest-state-across-recipients (Signal's behavior) as described, or a simpler any-recipient-read? I've designed for the former.
