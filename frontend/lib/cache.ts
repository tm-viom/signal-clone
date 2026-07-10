/**
 * WebSocket events mutate React Query's caches in place rather than invalidating.
 *
 * Invalidating would refetch a 30-message page on every inbound frame — absurd when
 * the frame already carries the whole message. Invalidation is reserved for events we
 * genuinely cannot merge locally (a conversation whose membership changed).
 */

import type { InfiniteData, QueryClient } from "@tanstack/react-query";

import type {
  Conversation,
  ConversationDetail,
  Message,
  MessagePage,
  MessageStatus,
  PresencePayload,
  User,
} from "./types";

export const queryKeys = {
  conversations: ["conversations"] as const,
  conversation: (id: number) => ["conversation", id] as const,
  messages: (id: number) => ["messages", id] as const,
  users: (search: string) => ["users", search] as const,
};

type MessageCache = InfiniteData<MessagePage> | undefined;

/** Ranks tick states so a late-arriving frame can never walk a bubble backwards. */
const STATUS_RANK: Record<MessageStatus, number> = {
  sending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

export function isNewerStatus(next: MessageStatus, current: MessageStatus | null): boolean {
  if (!current) return true;
  return STATUS_RANK[next] > STATUS_RANK[current];
}

function matches(a: Message, b: Message): boolean {
  // client_id first: an optimistic bubble has a placeholder id, and this is the only
  // handle that survives the round-trip.
  if (a.client_id && b.client_id && a.client_id === b.client_id) return true;
  return a.id > 0 && a.id === b.id;
}

/** Insert a message, or replace the optimistic bubble it corresponds to. */
export function upsertMessage(qc: QueryClient, message: Message): void {
  qc.setQueryData<MessageCache>(queryKeys.messages(message.conversation_id), (cache) => {
    if (!cache) return cache;

    let replaced = false;
    const pages = cache.pages.map((page) => {
      const items = page.items.map((existing) => {
        if (!matches(existing, message)) return existing;
        replaced = true;
        // Preserve a status we already advanced past (an ack can land after the
        // recipient's delivery receipt on a fast local server).
        const status = isNewerStatus(message.status ?? "sent", existing.status)
          ? message.status
          : existing.status;
        return { ...message, status };
      });
      return { ...page, items };
    });

    if (replaced) return { ...cache, pages };

    // Newest-first ordering: page 0 holds the newest messages.
    const [first, ...rest] = pages;
    if (!first) return cache;
    return { ...cache, pages: [{ ...first, items: [message, ...first.items] }, ...rest] };
  });
}

export function setMessageStatus(
  qc: QueryClient,
  conversationId: number,
  messageId: number,
  status: MessageStatus,
): void {
  qc.setQueryData<MessageCache>(queryKeys.messages(conversationId), (cache) => {
    if (!cache) return cache;
    return {
      ...cache,
      pages: cache.pages.map((page) => ({
        ...page,
        items: page.items.map((m) =>
          m.id === messageId && isNewerStatus(status, m.status) ? { ...m, status } : m,
        ),
      })),
    };
  });

  // The conversation row shows the last message's ticks too.
  qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) =>
    list?.map((c) =>
      c.id === conversationId && c.last_message?.id === messageId
        ? { ...c, last_message: { ...c.last_message, status } }
        : c,
    ),
  );
}

/** Swap an optimistic bubble's placeholder id for the real one from the ack. */
export function reconcileAck(
  qc: QueryClient,
  conversationId: number,
  clientId: string,
  messageId: number,
  createdAt: string,
): void {
  qc.setQueryData<MessageCache>(queryKeys.messages(conversationId), (cache) => {
    if (!cache) return cache;
    return {
      ...cache,
      pages: cache.pages.map((page) => ({
        ...page,
        items: page.items.map((m) =>
          m.client_id === clientId
            ? {
                ...m,
                id: messageId,
                created_at: createdAt,
                failed: false,
                status: isNewerStatus("sent", m.status) ? "sent" : m.status,
              }
            : m,
        ),
      })),
    };
  });
}

export function markMessageFailed(qc: QueryClient, conversationId: number, clientId: string): void {
  qc.setQueryData<MessageCache>(queryKeys.messages(conversationId), (cache) => {
    if (!cache) return cache;
    return {
      ...cache,
      pages: cache.pages.map((page) => ({
        ...page,
        items: page.items.map((m) => (m.client_id === clientId ? { ...m, failed: true } : m)),
      })),
    };
  });
}

export function removeMessage(qc: QueryClient, conversationId: number, clientId: string): void {
  qc.setQueryData<MessageCache>(queryKeys.messages(conversationId), (cache) => {
    if (!cache) return cache;
    return {
      ...cache,
      pages: cache.pages.map((page) => ({
        ...page,
        items: page.items.filter((m) => m.client_id !== clientId),
      })),
    };
  });
}

/** Re-render an edited/deleted/reacted bubble in place. */
export function replaceMessage(qc: QueryClient, message: Message): void {
  qc.setQueryData<MessageCache>(queryKeys.messages(message.conversation_id), (cache) => {
    if (!cache) return cache;
    return {
      ...cache,
      pages: cache.pages.map((page) => ({
        ...page,
        items: page.items.map((m) => (m.id === message.id ? { ...message } : m)),
      })),
    };
  });
}

/**
 * Bump a conversation to the top with a new preview, and increment unread unless the
 * user is looking at it right now.
 */
export function applyIncomingMessage(
  qc: QueryClient,
  message: Message,
  opts: { isActive: boolean; myUserId: number },
): void {
  const fromMe = message.sender?.id === opts.myUserId;

  qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) => {
    if (!list) return list;

    const index = list.findIndex((c) => c.id === message.conversation_id);
    if (index === -1) return list; // conversation:new will bring it in.

    const target = list[index];
    const isReplacement = target.last_message?.client_id
      ? target.last_message.client_id === message.client_id
      : target.last_message?.id === message.id;

    const updated: Conversation = {
      ...target,
      last_message: message,
      last_message_at: message.created_at,
      unread_count:
        fromMe || opts.isActive || isReplacement
          ? target.unread_count
          : target.unread_count + 1,
    };

    const rest = list.filter((_, i) => i !== index);
    return [updated, ...rest];
  });
}

export function clearUnread(qc: QueryClient, conversationId: number): void {
  qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) =>
    list?.map((c) => (c.id === conversationId ? { ...c, unread_count: 0 } : c)),
  );
}

function toListItem(detail: ConversationDetail, existing?: Conversation): Conversation {
  return {
    id: detail.id,
    type: detail.type,
    name: detail.name,
    avatar_url: detail.avatar_url,
    created_at: detail.created_at,
    last_message_at: detail.last_message_at,
    last_message: existing?.last_message ?? null,
    unread_count: detail.unread_count,
    other_user: detail.other_user,
    participant_count: detail.participants.length,
  };
}

export function upsertConversation(qc: QueryClient, detail: ConversationDetail): void {
  qc.setQueryData<ConversationDetail>(queryKeys.conversation(detail.id), detail);

  qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) => {
    if (!list) return list;
    const existing = list.find((c) => c.id === detail.id);
    const item = toListItem(detail, existing);
    if (!existing) return [item, ...list];
    return list.map((c) => (c.id === detail.id ? item : c));
  });
}

export function removeConversation(qc: QueryClient, conversationId: number): void {
  qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) =>
    list?.filter((c) => c.id !== conversationId),
  );
  qc.removeQueries({ queryKey: queryKeys.conversation(conversationId) });
  qc.removeQueries({ queryKey: queryKeys.messages(conversationId) });
}

/** Presence touches a user wherever they appear: DM rows, group member lists, headers. */
export function applyPresence(qc: QueryClient, presence: PresencePayload): void {
  const patch = (user: User): User =>
    user.id === presence.user_id
      ? { ...user, is_online: presence.is_online, last_seen: presence.last_seen }
      : user;

  qc.setQueryData<Conversation[]>(queryKeys.conversations, (list) =>
    list?.map((c) => (c.other_user ? { ...c, other_user: patch(c.other_user) } : c)),
  );

  qc.setQueriesData<ConversationDetail>({ queryKey: ["conversation"] }, (detail) => {
    if (!detail) return detail;
    return {
      ...detail,
      other_user: detail.other_user ? patch(detail.other_user) : null,
      participants: detail.participants.map((p) => ({ ...p, user: patch(p.user) })),
    };
  });
}
