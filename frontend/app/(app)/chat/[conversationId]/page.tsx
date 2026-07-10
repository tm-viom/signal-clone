"use client";

import { Loader2 } from "lucide-react";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ChatHeader } from "@/components/chat/chat-header";
import { Composer } from "@/components/chat/composer";
import { MessageList } from "@/components/chat/message-list";
import { GroupDetailsPanel } from "@/components/modals/group-details-panel";
import { useConversation } from "@/hooks/use-conversations";
import {
  toReplyPreview,
  useMessages,
  useRetryMessage,
  useSendMessage,
} from "@/hooks/use-messages";
import type { Message } from "@/lib/types";
import { useCurrentUser } from "@/providers/auth-provider";
import { useWebSocket } from "@/providers/websocket-provider";

export default function ChatPage() {
  const params = useParams<{ conversationId: string }>();
  const conversationId = Number(params.conversationId);

  const me = useCurrentUser();
  const { markRead } = useWebSocket();

  const { data: conversation, isLoading, isError } = useConversation(conversationId);
  const { messages, hasNextPage, isFetchingNextPage, fetchNextPage } = useMessages(conversationId);

  const sendMessage = useSendMessage(conversationId, me);
  const retryMessage = useRetryMessage(conversationId, me);

  // Per-conversation UI state is *derived* against the current conversation rather
  // than reset in an effect — navigating away can't leave a stale reply draft
  // pointing at a message from another thread.
  const [reply, setReply] = useState<{ conversationId: number; message: Message } | null>(null);
  const [detailsFor, setDetailsFor] = useState<number | null>(null);

  const replyTo = reply?.conversationId === conversationId ? reply.message : null;
  const showDetails = detailsFor === conversationId;

  // The newest *persisted* message id — optimistic bubbles have negative ids and
  // marking them read would send a nonsense high-water-mark to the server.
  const newestId = useMemo(() => {
    let newest = 0;
    for (const message of messages) if (message.id > newest) newest = message.id;
    return newest;
  }, [messages]);

  // Opening a conversation (or receiving in it while it's open) marks it read —
  // but only while the tab is actually visible.
  useEffect(() => {
    if (!newestId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    markRead(conversationId, newestId);
  }, [conversationId, newestId, markRead]);

  const handleSend = useCallback(
    (content: string) => {
      sendMessage(content, replyTo ? toReplyPreview(replyTo) : null);
      setReply(null);
    },
    [sendMessage, replyTo],
  );

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center bg-app">
        <Loader2 className="size-6 animate-spin text-signal" />
      </div>
    );
  }

  if (isError || !conversation) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 bg-app px-6 text-center">
        <p className="font-medium text-primary">Conversation unavailable</p>
        <p className="text-sm text-secondary">
          It may have been deleted, or you are no longer a member.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col bg-app">
        <ChatHeader conversation={conversation} onOpenDetails={() => setDetailsFor(conversationId)} />

        <MessageList
          conversationId={conversationId}
          messages={messages}
          currentUserId={me.id}
          isGroup={conversation.type === "group"}
          hasMore={Boolean(hasNextPage)}
          loadingMore={isFetchingNextPage}
          onLoadMore={() => void fetchNextPage()}
          onReply={(message) => setReply({ conversationId, message })}
          onRetry={retryMessage}
        />

        <Composer
          conversationId={conversationId}
          replyTo={replyTo}
          onCancelReply={() => setReply(null)}
          onSend={handleSend}
        />
      </div>

      <GroupDetailsPanel
        conversation={conversation}
        open={showDetails}
        onClose={() => setDetailsFor(null)}
      />
    </div>
  );
}
