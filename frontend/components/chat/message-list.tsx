"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { MessageBubble } from "@/components/chat/message-bubble";
import { TypingIndicator } from "@/components/chat/typing-indicator";
import type { Message } from "@/lib/types";
import { formatDateSeparator, sameDay } from "@/lib/utils";
import { useTypingUsers } from "@/providers/websocket-provider";

const GROUPING_WINDOW_MS = 5 * 60_000;
/** How close to the bottom still counts as "following the conversation". */
const STICK_TO_BOTTOM_PX = 120;

interface Props {
  conversationId: number;
  messages: Message[];
  currentUserId: number;
  isGroup: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onReply: (message: Message) => void;
  onRetry: (message: Message) => void;
}

/** Two messages group when the same person sent them within a few minutes. */
function grouped(a: Message | undefined, b: Message): boolean {
  if (!a || !b.sender || !a.sender) return false;
  if (a.sender.id !== b.sender.id) return false;
  if (a.type !== b.type) return false;
  return new Date(b.created_at).getTime() - new Date(a.created_at).getTime() < GROUPING_WINDOW_MS;
}

export function MessageList({
  conversationId,
  messages,
  currentUserId,
  isGroup,
  hasMore,
  loadingMore,
  onLoadMore,
  onReply,
  onRetry,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const typing = useTypingUsers(conversationId);

  // Preserved across renders so we know whether to auto-scroll on new messages.
  const stickToBottom = useRef(true);
  const previousHeight = useRef(0);
  const previousConversation = useRef(conversationId);

  const isAtBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return true;
    return el.scrollHeight - el.scrollTop - el.clientHeight < STICK_TO_BOTTOM_PX;
  }, []);

  // Load older messages when the top sentinel scrolls into view.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = scrollRef.current;
    if (!sentinel || !root || !hasMore) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !loadingMore) onLoadMore();
      },
      { root, rootMargin: "120px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, onLoadMore]);

  // Anchor the viewport before the browser paints, so prepending older messages
  // doesn't yank the user's scroll position, and new messages keep them pinned to
  // the bottom only if they were already there.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const switchedConversation = previousConversation.current !== conversationId;
    previousConversation.current = conversationId;

    if (switchedConversation) {
      el.scrollTop = el.scrollHeight;
      previousHeight.current = el.scrollHeight;
      stickToBottom.current = true;
      return;
    }

    const grew = el.scrollHeight - previousHeight.current;
    const prependedOlder = grew > 0 && el.scrollTop < STICK_TO_BOTTOM_PX;

    if (prependedOlder) {
      // Keep the same message under the cursor rather than jumping to the new top.
      el.scrollTop += grew;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
    previousHeight.current = el.scrollHeight;
  }, [messages, conversationId, typing.length]);

  return (
    <div
      ref={scrollRef}
      data-testid="message-list"
      onScroll={() => {
        stickToBottom.current = isAtBottom();
      }}
      className="scroll-thin flex-1 overflow-y-auto px-4 py-3"
    >
      <div className="mx-auto flex max-w-3xl flex-col">
        {hasMore ? (
          <div ref={sentinelRef} className="flex justify-center py-3">
            {loadingMore ? <Loader2 className="size-4 animate-spin text-tertiary" /> : null}
          </div>
        ) : (
          <div className="mb-4 flex flex-col items-center gap-1.5 py-4 text-center">
            <ShieldCheck className="size-5 text-tertiary" />
            <p className="max-w-xs text-xs leading-relaxed text-tertiary">
              Messages to this chat are end-to-end encrypted{" "}
              <span className="whitespace-nowrap">(simulated)</span>. No real cryptography is
              performed in this clone.
            </p>
          </div>
        )}

        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const next = messages[index + 1];

          const showDate = !previous || !sameDay(previous.created_at, message.created_at);

          if (message.type === "system") {
            return (
              <div key={message.id}>
                {showDate ? <DateSeparator iso={message.created_at} /> : null}
                <p className="my-2 text-center text-xs text-tertiary">{message.content}</p>
              </div>
            );
          }

          const startsGroup = showDate || !grouped(previous, message);
          const endsGroup = !next || !grouped(message, next) || !sameDay(message.created_at, next.created_at);

          return (
            <div key={message.client_id ?? message.id}>
              {showDate ? <DateSeparator iso={message.created_at} /> : null}
              <MessageBubble
                message={message}
                isOwn={message.sender?.id === currentUserId}
                isGroup={isGroup}
                startsGroup={startsGroup}
                endsGroup={endsGroup}
                onReply={onReply}
                onRetry={onRetry}
              />
            </div>
          );
        })}

        {typing.length > 0 ? <TypingIndicator users={typing} isGroup={isGroup} /> : null}
      </div>
    </div>
  );
}

function DateSeparator({ iso }: { iso: string }) {
  return (
    <div className="my-3 flex justify-center">
      <span className="rounded-full bg-hover px-3 py-1 text-xs font-medium text-secondary">
        {formatDateSeparator(iso)}
      </span>
    </div>
  );
}
