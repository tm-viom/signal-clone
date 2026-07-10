"use client";

import { Send, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import type { Message } from "@/lib/types";
import { cn, truncate } from "@/lib/utils";
import { useWebSocket } from "@/providers/websocket-provider";

/** Stop-typing fires this long after the last keystroke. */
const TYPING_IDLE_MS = 2500;
const MAX_ROWS_PX = 160;

interface Props {
  conversationId: number;
  replyTo: Message | null;
  onCancelReply: () => void;
  onSend: (content: string) => void;
}

export function Composer({ conversationId, replyTo, onCancelReply, onSend }: Props) {
  const [value, setValue] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { sendTyping } = useWebSocket();

  const typingRef = useRef(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTyping = useCallback(() => {
    if (!typingRef.current) return;
    typingRef.current = false;
    sendTyping(conversationId, false);
  }, [conversationId, sendTyping]);

  // Debounced on both edges: one start frame per burst, one stop frame when the
  // keyboard goes quiet. Emitting per keystroke would flood the socket.
  const noteTyping = useCallback(() => {
    if (!typingRef.current) {
      typingRef.current = true;
      sendTyping(conversationId, true);
    }
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
  }, [conversationId, sendTyping, stopTyping]);

  // Switching conversations must not leave a stale "is typing…" in the old one.
  useEffect(() => {
    return () => {
      if (idleTimer.current) clearTimeout(idleTimer.current);
      stopTyping();
    };
  }, [conversationId, stopTyping]);

  useEffect(() => {
    if (replyTo) textareaRef.current?.focus();
  }, [replyTo]);

  const autoGrow = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_ROWS_PX)}px`;
  }, []);

  function submit() {
    const trimmed = value.trim();
    if (!trimmed) return;

    onSend(trimmed);
    setValue("");
    stopTyping();
    if (idleTimer.current) clearTimeout(idleTimer.current);

    requestAnimationFrame(() => {
      if (textareaRef.current) textareaRef.current.style.height = "auto";
      textareaRef.current?.focus();
    });
  }

  return (
    <div className="border-t border-line bg-app px-4 py-3">
      <div className="mx-auto max-w-3xl">
        {replyTo ? (
          <div className="mb-2 flex items-start gap-2 rounded-lg border-l-4 border-signal bg-hover px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-signal">
                Replying to {replyTo.sender?.display_name ?? "Unknown"}
              </p>
              <p className="truncate text-sm text-secondary">
                {replyTo.is_deleted ? "This message was deleted" : truncate(replyTo.content, 80)}
              </p>
            </div>
            <button
              type="button"
              onClick={onCancelReply}
              aria-label="Cancel reply"
              className="rounded-full p-1 text-tertiary hover:bg-active hover:text-primary"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : null}

        <div className="flex items-end gap-2">
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            placeholder="Message"
            aria-label="Message"
            onChange={(e) => {
              setValue(e.target.value);
              autoGrow();
              if (e.target.value.trim()) noteTyping();
              else stopTyping();
            }}
            onKeyDown={(e) => {
              // Enter sends; Shift+Enter is a newline. IME composition must not send.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            onBlur={stopTyping}
            className={cn(
              "scroll-thin max-h-40 flex-1 resize-none rounded-2xl bg-composer px-4 py-2.5",
              "text-sm text-primary placeholder:text-tertiary",
              "focus:outline-none focus:ring-2 focus:ring-signal",
            )}
          />
          <button
            type="button"
            onClick={submit}
            disabled={!value.trim()}
            aria-label="Send message"
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-full transition-colors",
              value.trim()
                ? "bg-signal text-white hover:bg-signal-hover"
                : "cursor-not-allowed bg-hover text-tertiary",
            )}
          >
            <Send className="size-[18px]" />
          </button>
        </div>
      </div>
    </div>
  );
}
