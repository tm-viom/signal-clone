"use client";

import { Loader2, PenSquare, Search, Users, X } from "lucide-react";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";

import { ConversationListItem } from "@/components/conversations/conversation-list-item";
import { useConversations } from "@/hooks/use-conversations";
import { cn } from "@/lib/utils";
import { useCurrentUser } from "@/providers/auth-provider";

interface Props {
  onNewChat: () => void;
  onNewGroup: () => void;
  className?: string;
}

export function ConversationListPane({ onNewChat, onNewGroup, className }: Props) {
  const me = useCurrentUser();
  const { data: conversations, isLoading, isError } = useConversations();
  const params = useParams<{ conversationId?: string }>();
  const activeId = params.conversationId ? Number(params.conversationId) : null;

  const [search, setSearch] = useState("");

  const filtered = useMemo(() => {
    if (!conversations) return [];
    const needle = search.trim().toLowerCase();
    if (!needle) return conversations;
    return conversations.filter(
      (c) =>
        c.name.toLowerCase().includes(needle) ||
        c.other_user?.username.toLowerCase().includes(needle) ||
        c.last_message?.content.toLowerCase().includes(needle),
    );
  }, [conversations, search]);

  return (
    <aside
      data-testid="conversation-list"
      className={cn("flex-col border-r border-line bg-sidebar", className)}
    >
      <header className="flex items-center gap-2 px-4 pb-2 pt-4">
        <h1 className="flex-1 text-xl font-bold text-primary">Chats</h1>
        <button
          type="button"
          onClick={onNewGroup}
          aria-label="New group"
          title="New group"
          className="rounded-full p-2 text-secondary hover:bg-hover hover:text-primary"
        >
          <Users className="size-5" />
        </button>
        <button
          type="button"
          onClick={onNewChat}
          aria-label="New chat"
          title="New chat"
          className="rounded-full p-2 text-secondary hover:bg-hover hover:text-primary"
        >
          <PenSquare className="size-5" />
        </button>
      </header>

      <div className="px-4 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search"
            aria-label="Search conversations"
            className="w-full rounded-full bg-hover py-2 pl-9 pr-9 text-sm text-primary placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-signal"
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-tertiary hover:text-primary"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-5 animate-spin text-tertiary" />
          </div>
        ) : null}

        {isError ? (
          <p className="px-3 py-10 text-center text-sm text-secondary">
            Could not load your chats. Check that the API is running.
          </p>
        ) : null}

        {!isLoading && !isError && filtered.length === 0 ? (
          <p className="px-3 py-10 text-center text-sm text-secondary">
            {search ? `No chats matching “${search}”` : "No conversations yet. Start one!"}
          </p>
        ) : null}

        <div className="flex flex-col gap-0.5">
          {filtered.map((conversation) => (
            <ConversationListItem
              key={conversation.id}
              conversation={conversation}
              active={conversation.id === activeId}
              currentUserId={me.id}
            />
          ))}
        </div>
      </div>
    </aside>
  );
}
