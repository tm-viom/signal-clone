/** Hand-mirrored from the backend's Pydantic schemas. Kept in one file so a drift
 *  between client and server shows up as a single diff. */

export type ConversationType = "direct" | "group";
export type ParticipantRole = "admin" | "member";
export type MessageType = "text" | "system";

/** `sending` is client-only: it exists between the optimistic render and the ack. */
export type MessageStatus = "sending" | "sent" | "delivered" | "read";

export interface User {
  id: number;
  username: string;
  display_name: string;
  avatar_url: string | null;
  about: string | null;
  is_online: boolean;
  last_seen: string | null;
}

export interface Me extends User {
  phone: string;
  created_at: string;
}

export interface ReplyPreview {
  id: number;
  content: string;
  is_deleted: boolean;
  sender: User | null;
}

export interface Reaction {
  emoji: string;
  count: number;
  user_ids: number[];
  reacted_by_me: boolean;
}

export interface Attachment {
  id: number;
  url: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
}

export interface Message {
  id: number;
  conversation_id: number;
  sender: User | null;
  content: string;
  type: MessageType;
  created_at: string;
  is_edited: boolean;
  is_deleted: boolean;
  edited_at: string | null;
  client_id: string | null;
  reply_to: ReplyPreview | null;
  reactions: Reaction[];
  attachments: Attachment[];
  status: MessageStatus | null;
  /** Client-side only: set on an optimistic bubble whose send failed. */
  failed?: boolean;
}

export interface MessagePage {
  items: Message[];
  next_cursor: number | null;
}

export interface Participant {
  user: User;
  role: ParticipantRole;
  joined_at: string;
}

interface ConversationBase {
  id: number;
  type: ConversationType;
  name: string;
  avatar_url: string | null;
  created_at: string;
  last_message_at: string | null;
}

export interface Conversation extends ConversationBase {
  last_message: Message | null;
  unread_count: number;
  other_user: User | null;
  participant_count: number;
}

export interface ConversationDetail extends ConversationBase {
  created_by: number | null;
  participants: Participant[];
  other_user: User | null;
  my_role: ParticipantRole;
  unread_count: number;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: Me;
}

export interface ApiErrorBody {
  detail: { code: string; message: string };
}

// ── WebSocket frames ────────────────────────────────────────────────────────────

export interface MessageAckPayload {
  client_id: string | null;
  message_id: number;
  conversation_id: number;
  created_at: string;
}

export interface MessageStatusPayload {
  message_id: number;
  conversation_id: number;
  status: Exclude<MessageStatus, "sending">;
}

export interface TypingPayload {
  conversation_id: number;
  user_id: number;
  display_name: string;
}

export interface PresencePayload {
  user_id: number;
  is_online: boolean;
  last_seen: string | null;
}

export interface ConversationRemovedPayload {
  conversation_id: number;
}

export interface WsErrorPayload {
  code: string;
  message: string;
}

/** Discriminated union of everything the server can push at us. */
export type ServerEvent =
  | { type: "message:new"; payload: Message }
  | { type: "message:ack"; payload: MessageAckPayload }
  | { type: "message:status"; payload: MessageStatusPayload }
  | { type: "message:updated"; payload: Message }
  | { type: "typing:start"; payload: TypingPayload }
  | { type: "typing:stop"; payload: TypingPayload }
  | { type: "presence:update"; payload: PresencePayload }
  | { type: "conversation:new"; payload: ConversationDetail }
  | { type: "conversation:updated"; payload: ConversationDetail }
  | { type: "conversation:removed"; payload: ConversationRemovedPayload }
  | { type: "error"; payload: WsErrorPayload }
  | { type: "pong"; payload: Record<string, never> };

export type ClientEvent =
  | {
      type: "message:send";
      payload: {
        conversation_id: number;
        content: string;
        client_id: string;
        reply_to_id?: number | null;
      };
    }
  | { type: "message:read"; payload: { conversation_id: number; last_read_message_id: number } }
  | { type: "typing:start"; payload: { conversation_id: number } }
  | { type: "typing:stop"; payload: { conversation_id: number } }
  | { type: "ping"; payload: Record<string, never> };
