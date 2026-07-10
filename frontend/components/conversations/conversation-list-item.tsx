"use client";

import Link from "next/link";

import { MessageStatusTicks } from "@/components/chat/message-status-ticks";
import { Avatar } from "@/components/ui/avatar";
import type { Conversation } from "@/lib/types";
import { cn, formatConversationTimestamp, truncate } from "@/lib/utils";
import { useTypingUsers } from "@/providers/websocket-provider";

interface Props {
  conversation: Conversation;
  active: boolean;
  currentUserId: number;
}

export function ConversationListItem({ conversation, active, currentUserId }: Props) {
  const typing = useTypingUsers(conversation.id);
  const { last_message: last, unread_count: unread } = conversation;

  const sentByMe = last?.sender?.id === currentUserId;
  const showTicks = Boolean(sentByMe && last && last.type === "text" && !last.is_deleted);

  return (
    <Link
      href={`/chat/${conversation.id}`}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors",
        active ? "bg-active" : "hover:bg-hover",
      )}
    >
      <Avatar
        src={conversation.avatar_url}
        name={conversation.name}
        size="lg"
        online={conversation.other_user?.is_online}
      />

      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate font-medium text-primary">{conversation.name}</span>
          {last?.created_at ? (
            <span
              className={cn(
                "shrink-0 text-xs",
                unread > 0 ? "font-medium text-signal" : "text-tertiary",
              )}
            >
              {formatConversationTimestamp(last.created_at)}
            </span>
          ) : null}
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1">
            {typing.length > 0 ? (
              <span className="truncate text-sm italic text-signal">
                {typing.length === 1 ? `${typing[0].display_name} is typing…` : "several people are typing…"}
              </span>
            ) : (
              <>
                {showTicks && last ? <MessageStatusTicks status={last.status} muted /> : null}
                <span className="truncate text-sm text-secondary">{preview(conversation, sentByMe)}</span>
              </>
            )}
          </div>

          {unread > 0 ? (
            <span
              aria-label={`${unread} unread messages`}
              className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-signal px-1.5 text-xs font-medium text-white"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          ) : null}
        </div>
      </div>
    </Link>
  );
}

function preview(conversation: Conversation, sentByMe: boolean): string {
  const last = conversation.last_message;
  if (!last) return "No messages yet";
  if (last.is_deleted) return "This message was deleted";
  if (last.type === "system") return last.content;

  // Group rows name the speaker; a DM's speaker is obvious from the row itself.
  const prefix =
    conversation.type === "group" && last.sender
      ? `${sentByMe ? "You" : last.sender.display_name.split(" ")[0]}: `
      : "";

  return truncate(`${prefix}${last.content}`, 60);
}
