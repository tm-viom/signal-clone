"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { tokenStore } from "@/lib/api";
import {
  applyIncomingMessage,
  applyPresence,
  clearUnread,
  queryKeys,
  reconcileAck,
  removeConversation,
  replaceMessage,
  setMessageStatus,
  upsertConversation,
  upsertMessage,
} from "@/lib/cache";
import type { ClientEvent, ServerEvent, TypingPayload } from "@/lib/types";
import { SignalSocket, type SocketStatus } from "@/lib/ws";
import { useAuth } from "./auth-provider";
import { useToast } from "./toast-provider";

/** conversation_id -> the users currently typing in it. */
type TypingMap = Record<number, TypingPayload[]>;

interface WebSocketContextValue {
  status: SocketStatus;
  typing: TypingMap;
  send: (event: ClientEvent) => boolean;
  sendTyping: (conversationId: number, isTyping: boolean) => void;
  markRead: (conversationId: number, lastReadMessageId: number) => void;
}

const WebSocketContext = createContext<WebSocketContextValue | null>(null);

/** A typist who goes silent without a stop frame must not hang forever. */
const TYPING_TIMEOUT_MS = 6000;

function activeConversationId(pathname: string): number | null {
  const match = /^\/chat\/(\d+)/.exec(pathname);
  return match ? Number(match[1]) : null;
}

export function WebSocketProvider({ children }: { children: React.ReactNode }) {
  const { user, signOut } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const router = useRouter();
  const pathname = usePathname();

  const [status, setStatus] = useState<SocketStatus>("connecting");
  const [typing, setTyping] = useState<TypingMap>({});

  const socketRef = useRef<SignalSocket | null>(null);
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Read inside the event handler without making the socket depend on the route —
  // re-creating the connection on every navigation would be a disaster. Synced in an
  // effect rather than during render; socket frames only ever arrive after paint.
  const activeIdRef = useRef<number | null>(null);
  useEffect(() => {
    activeIdRef.current = activeConversationId(pathname);
  }, [pathname]);

  const clearTyping = useCallback((conversationId: number, userId: number) => {
    setTyping((prev) => {
      const list = prev[conversationId];
      if (!list) return prev;
      const next = list.filter((t) => t.user_id !== userId);
      if (next.length === list.length) return prev;
      return { ...prev, [conversationId]: next };
    });
  }, []);

  const handleEvent = useCallback(
    (event: ServerEvent) => {
      if (!user) return;

      switch (event.type) {
        case "message:new": {
          const message = event.payload;
          const isActive = activeIdRef.current === message.conversation_id;

          upsertMessage(queryClient, message);
          applyIncomingMessage(queryClient, message, { isActive, myUserId: user.id });

          // A message ends any typing indicator from its sender.
          if (message.sender) clearTyping(message.conversation_id, message.sender.id);

          const fromSomeoneElse = message.sender && message.sender.id !== user.id;
          if (fromSomeoneElse && !isActive && message.type === "text") {
            toast({
              title: message.sender!.display_name,
              body: message.content,
              avatarUrl: message.sender!.avatar_url,
              onClick: () => router.push(`/chat/${message.conversation_id}`),
            });
          }
          break;
        }

        case "message:ack": {
          const { conversation_id, client_id, message_id, created_at } = event.payload;
          if (client_id) reconcileAck(queryClient, conversation_id, client_id, message_id, created_at);
          break;
        }

        case "message:status":
          setMessageStatus(
            queryClient,
            event.payload.conversation_id,
            event.payload.message_id,
            event.payload.status,
          );
          break;

        case "message:updated":
          replaceMessage(queryClient, event.payload);
          break;

        case "typing:start": {
          const { conversation_id, user_id } = event.payload;
          setTyping((prev) => {
            const list = prev[conversation_id] ?? [];
            if (list.some((t) => t.user_id === user_id)) return prev;
            return { ...prev, [conversation_id]: [...list, event.payload] };
          });

          const key = `${conversation_id}:${user_id}`;
          const existing = typingTimers.current.get(key);
          if (existing) clearTimeout(existing);
          typingTimers.current.set(
            key,
            setTimeout(() => clearTyping(conversation_id, user_id), TYPING_TIMEOUT_MS),
          );
          break;
        }

        case "typing:stop":
          clearTyping(event.payload.conversation_id, event.payload.user_id);
          break;

        case "presence:update":
          applyPresence(queryClient, event.payload);
          break;

        case "conversation:new":
        case "conversation:updated":
          upsertConversation(queryClient, event.payload);
          // Membership changed, so the thread may have gained system messages we
          // can't synthesize locally. This is the one case worth a refetch.
          void queryClient.invalidateQueries({
            queryKey: queryKeys.messages(event.payload.id),
          });
          break;

        case "conversation:removed": {
          const { conversation_id } = event.payload;
          removeConversation(queryClient, conversation_id);
          if (activeIdRef.current === conversation_id) router.replace("/");
          break;
        }

        case "error":
          console.warn("[ws] server error:", event.payload.code, event.payload.message);
          break;

        case "pong":
          break;
      }
    },
    [user, queryClient, toast, router, clearTyping],
  );

  // Keep the handler current without resubscribing the socket on every render.
  // Declared before the connect effect below so it is always in sync first.
  const handlerRef = useRef(handleEvent);
  useEffect(() => {
    handlerRef.current = handleEvent;
  }, [handleEvent]);

  useEffect(() => {
    const token = tokenStore.get();
    if (!user || !token) return;

    const socket = new SignalSocket(token, {
      onEvent: (event) => handlerRef.current(event),
      onStatus: setStatus,
      onAuthFailure: signOut,
    });
    socketRef.current = socket;
    socket.connect();

    const timers = typingTimers.current;
    return () => {
      socket.close();
      socketRef.current = null;
      timers.forEach(clearTimeout);
      timers.clear();
    };
    // Deliberately keyed on the user id alone: a new socket per render, or per route
    // change, would drop every in-flight frame.
  }, [user?.id, signOut]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback((event: ClientEvent) => socketRef.current?.send(event) ?? false, []);

  const sendTyping = useCallback(
    (conversationId: number, isTyping: boolean) => {
      send({
        type: isTyping ? "typing:start" : "typing:stop",
        payload: { conversation_id: conversationId },
      });
    },
    [send],
  );

  const markRead = useCallback(
    (conversationId: number, lastReadMessageId: number) => {
      clearUnread(queryClient, conversationId);
      send({
        type: "message:read",
        payload: { conversation_id: conversationId, last_read_message_id: lastReadMessageId },
      });
    },
    [send, queryClient],
  );

  const value = useMemo(
    () => ({ status, typing, send, sendTyping, markRead }),
    [status, typing, send, sendTyping, markRead],
  );

  return <WebSocketContext.Provider value={value}>{children}</WebSocketContext.Provider>;
}

export function useWebSocket(): WebSocketContextValue {
  const ctx = useContext(WebSocketContext);
  if (!ctx) throw new Error("useWebSocket must be used inside WebSocketProvider");
  return ctx;
}

/** Who is typing in this conversation, excluding me. */
export function useTypingUsers(conversationId: number | null): TypingPayload[] {
  const { typing } = useWebSocket();
  if (conversationId === null) return [];
  return typing[conversationId] ?? [];
}
