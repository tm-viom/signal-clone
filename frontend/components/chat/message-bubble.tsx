"use client";

import { MoreVertical, Reply, SmilePlus } from "lucide-react";
import { useState } from "react";

import { MessageStatusTicks } from "@/components/chat/message-status-ticks";
import { Avatar } from "@/components/ui/avatar";
import { useDeleteMessage, useToggleReaction } from "@/hooks/use-messages";
import type { Message } from "@/lib/types";
import { cn, formatMessageTime, senderColor } from "@/lib/utils";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

interface Props {
  message: Message;
  isOwn: boolean;
  isGroup: boolean;
  /** First of a run from the same sender — only then do we show the avatar/name. */
  startsGroup: boolean;
  /** Last of a run — only then do we show the tail and the timestamp. */
  endsGroup: boolean;
  onReply: (message: Message) => void;
  onRetry: (message: Message) => void;
}

export function MessageBubble({
  message,
  isOwn,
  isGroup,
  startsGroup,
  endsGroup,
  onReply,
  onRetry,
}: Props) {
  const [showReactions, setShowReactions] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const toggleReaction = useToggleReaction();
  const deleteMessage = useDeleteMessage();

  const optimistic = message.id < 0;

  return (
    <div
      className={cn(
        "group flex w-full items-end gap-2",
        isOwn ? "justify-end" : "justify-start",
        endsGroup ? "mb-2" : "mb-0.5",
      )}
    >
      {/* Reserve the avatar column in groups so a run of messages stays aligned. */}
      {!isOwn && isGroup ? (
        <div className="w-8 shrink-0">
          {endsGroup ? (
            <Avatar src={message.sender?.avatar_url} name={message.sender?.display_name ?? "?"} size="sm" />
          ) : null}
        </div>
      ) : null}

      <div className={cn("flex max-w-[75%] flex-col", isOwn ? "items-end" : "items-start")}>
        {isGroup && !isOwn && startsGroup && message.sender ? (
          <span
            className="mb-0.5 px-1 text-xs font-medium"
            style={{ color: senderColor(message.sender.id) }}
          >
            {message.sender.display_name}
          </span>
        ) : null}

        <div className="relative">
          {/* Hover actions float outside the bubble, mirrored for own messages.
              Absolutely positioned: an in-flow `opacity-0` row would still occupy
              width, squeezing every bubble and leaving a phantom gap beside it. */}
          {!message.is_deleted && !optimistic ? (
            <div
              className={cn(
                "absolute top-1/2 z-10 flex -translate-y-1/2 items-center gap-0.5",
                "opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100",
                isOwn ? "right-full mr-1" : "left-full ml-1",
              )}
            >
              <button
                type="button"
                aria-label="React"
                onClick={() => setShowReactions((v) => !v)}
                className="rounded-full p-1.5 text-tertiary hover:bg-hover hover:text-primary"
              >
                <SmilePlus className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Reply"
                onClick={() => onReply(message)}
                className="rounded-full p-1.5 text-tertiary hover:bg-hover hover:text-primary"
              >
                <Reply className="size-4" />
              </button>
              {isOwn ? (
                <button
                  type="button"
                  aria-label="More actions"
                  onClick={() => setShowMenu((v) => !v)}
                  className="rounded-full p-1.5 text-tertiary hover:bg-hover hover:text-primary"
                >
                  <MoreVertical className="size-4" />
                </button>
              ) : null}
            </div>
          ) : null}

          <div
            className={cn(
              "relative rounded-2xl px-3 py-2",
              isOwn
                ? "bg-bubble-out text-bubble-out-text"
                : "bg-bubble-in text-bubble-in-text",
              // Signal squares off the corner nearest the tail on the last of a run.
              endsGroup && (isOwn ? "rounded-br-md" : "rounded-bl-md"),
              optimistic && "opacity-70",
              message.failed && "ring-1 ring-red-500",
            )}
          >
            {message.reply_to ? (
              <div
                className={cn(
                  "mb-1.5 rounded-lg border-l-4 px-2 py-1 text-xs",
                  isOwn ? "border-white/70 bg-black/10" : "border-signal bg-black/5 dark:bg-white/5",
                )}
              >
                <p className={cn("font-medium", isOwn ? "text-white/90" : "text-signal")}>
                  {message.reply_to.sender?.display_name ?? "Unknown"}
                </p>
                <p className={cn("truncate", isOwn ? "text-white/70" : "text-secondary")}>
                  {message.reply_to.is_deleted ? "This message was deleted" : message.reply_to.content}
                </p>
              </div>
            ) : null}

            {message.is_deleted ? (
              <p className={cn("text-sm italic", isOwn ? "text-white/70" : "text-tertiary")}>
                This message was deleted
              </p>
            ) : (
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                {message.content}
              </p>
            )}

            <div
              className={cn(
                "mt-0.5 flex items-center justify-end gap-1",
                isOwn ? "text-white/70" : "text-tertiary",
              )}
            >
              {message.is_edited ? <span className="text-[10px]">edited</span> : null}
              <span className="text-[10px]">{formatMessageTime(message.created_at)}</span>
              {isOwn ? <MessageStatusTicks status={message.status} failed={message.failed} /> : null}
            </div>

            {showReactions ? (
              <div
                className="absolute -top-11 left-1/2 z-10 flex -translate-x-1/2 gap-0.5 rounded-full border border-line bg-panel p-1 shadow-lg"
                onMouseLeave={() => setShowReactions(false)}
              >
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => {
                      toggleReaction.mutate({ id: message.id, emoji });
                      setShowReactions(false);
                    }}
                    className="rounded-full px-1.5 py-0.5 text-lg transition-transform hover:scale-125"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            ) : null}

            {showMenu ? (
              <div
                className="absolute -top-10 right-0 z-10 flex gap-1 rounded-lg border border-line bg-panel p-1 shadow-lg"
                onMouseLeave={() => setShowMenu(false)}
              >
                <button
                  type="button"
                  onClick={() => {
                    deleteMessage.mutate(message.id);
                    setShowMenu(false);
                  }}
                  className="rounded px-2 py-1 text-xs text-red-500 hover:bg-hover"
                >
                  Delete
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {message.reactions.length > 0 ? (
          <div className={cn("-mt-1 flex gap-1", isOwn ? "mr-1 justify-end" : "ml-1")}>
            {message.reactions.map((reaction) => (
              <button
                key={reaction.emoji}
                type="button"
                onClick={() => toggleReaction.mutate({ id: message.id, emoji: reaction.emoji })}
                className={cn(
                  "flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs",
                  reaction.reacted_by_me
                    ? "border-signal bg-signal-muted"
                    : "border-line bg-panel hover:bg-hover",
                )}
              >
                <span>{reaction.emoji}</span>
                {reaction.count > 1 ? <span className="text-primary">{reaction.count}</span> : null}
              </button>
            ))}
          </div>
        ) : null}

        {message.failed ? (
          <button
            type="button"
            onClick={() => onRetry(message)}
            className="mt-0.5 px-1 text-xs text-red-400 hover:underline"
          >
            Failed to send · Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}
