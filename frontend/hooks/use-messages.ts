"use client";

import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { api } from "@/lib/api";
import {
  applyIncomingMessage,
  markMessageFailed,
  queryKeys,
  removeMessage,
  replaceMessage,
  upsertMessage,
} from "@/lib/cache";
import type { Me, Message, MessagePage, ReplyPreview } from "@/lib/types";
import { uuid } from "@/lib/utils";
import { useWebSocket } from "@/providers/websocket-provider";

const PAGE_SIZE = 30;

/**
 * History, newest-first per page, walking backwards through the cursor.
 * Callers render `messages` (ascending) — the reversal happens once, here.
 */
export function useMessages(conversationId: number | null) {
  const query = useInfiniteQuery<MessagePage>({
    queryKey: queryKeys.messages(conversationId ?? 0),
    queryFn: ({ pageParam }) =>
      api.conversations.messages(conversationId!, pageParam as number | null, PAGE_SIZE),
    initialPageParam: null,
    getNextPageParam: (lastPage) => lastPage.next_cursor,
    enabled: conversationId !== null,
    // The socket keeps this fresh; refetching would clobber optimistic bubbles.
    staleTime: Infinity,
  });

  // Pages are newest-first and each page is newest-first, so a flat reverse yields
  // strict ascending order for rendering.
  const messages = query.data ? [...query.data.pages.flatMap((p) => p.items)].reverse() : [];

  return { ...query, messages };
}

/** Placeholder ids are negative so they can never collide with a real server id. */
function optimisticMessage(
  conversationId: number,
  content: string,
  clientId: string,
  me: Me,
  replyTo: ReplyPreview | null,
): Message {
  return {
    id: -Date.now(),
    conversation_id: conversationId,
    sender: me,
    content,
    type: "text",
    created_at: new Date().toISOString(),
    is_edited: false,
    is_deleted: false,
    edited_at: null,
    client_id: clientId,
    reply_to: replyTo,
    reactions: [],
    attachments: [],
    status: "sending",
  };
}

/** The quoted-message strip needs exactly these fields — nothing wider. */
export function toReplyPreview(message: Message): ReplyPreview {
  return {
    id: message.id,
    content: message.content,
    is_deleted: message.is_deleted,
    sender: message.sender,
  };
}

export function useSendMessage(conversationId: number, me: Me) {
  const queryClient = useQueryClient();
  const { send } = useWebSocket();

  return useCallback(
    (content: string, replyTo: ReplyPreview | null = null) => {
      const trimmed = content.trim();
      if (!trimmed) return;

      const clientId = uuid();
      const optimistic = optimisticMessage(conversationId, trimmed, clientId, me, replyTo);

      // Render immediately, at "sending". The ack (or the REST response) reconciles it
      // by client_id — which is also the server's idempotency key, so a retry after a
      // reconnect cannot double-post.
      upsertMessage(queryClient, optimistic);
      applyIncomingMessage(queryClient, optimistic, { isActive: true, myUserId: me.id });

      const sent = send({
        type: "message:send",
        payload: {
          conversation_id: conversationId,
          content: trimmed,
          client_id: clientId,
          reply_to_id: replyTo?.id ?? null,
        },
      });

      if (sent) return;

      // Socket is down. The REST twin takes the same client_id, so when the socket
      // comes back and replays nothing, we still end up with exactly one message.
      api.conversations
        .sendMessage(conversationId, {
          content: trimmed,
          client_id: clientId,
          reply_to_id: replyTo?.id ?? null,
        })
        .then((message) => upsertMessage(queryClient, message))
        .catch(() => markMessageFailed(queryClient, conversationId, clientId));
    },
    [conversationId, me, queryClient, send],
  );
}

export function useRetryMessage(conversationId: number, me: Me) {
  const queryClient = useQueryClient();
  const sendMessage = useSendMessage(conversationId, me);

  return useCallback(
    (message: Message) => {
      // Drop the failed bubble first; the resend mints a fresh client_id.
      if (message.client_id) removeMessage(queryClient, conversationId, message.client_id);
      sendMessage(message.content, message.reply_to);
    },
    [conversationId, queryClient, sendMessage],
  );
}

export function useEditMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, content }: { id: number; content: string }) => api.messages.edit(id, content),
    onSuccess: (message) => replaceMessage(queryClient, message),
  });
}

export function useDeleteMessage() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.messages.remove(id),
    onSuccess: (message) => replaceMessage(queryClient, message),
  });
}

export function useToggleReaction() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, emoji }: { id: number; emoji: string }) => api.messages.react(id, emoji),
    onSuccess: (message) => replaceMessage(queryClient, message),
  });
}
