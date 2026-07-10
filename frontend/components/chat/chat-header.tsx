"use client";

import { ArrowLeft, Phone, Video } from "lucide-react";
import { useRouter } from "next/navigation";

import { Avatar } from "@/components/ui/avatar";
import type { ConversationDetail } from "@/lib/types";
import { formatLastSeen } from "@/lib/utils";
import { useToast } from "@/providers/toast-provider";
import { useTypingUsers } from "@/providers/websocket-provider";

export function ChatHeader({
  conversation,
  onOpenDetails,
}: {
  conversation: ConversationDetail;
  onOpenDetails: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const typing = useTypingUsers(conversation.id);

  const isGroup = conversation.type === "group";

  const subtitle = () => {
    if (typing.length > 0) {
      return typing.length === 1 ? `${typing[0].display_name} is typing…` : "Several people are typing…";
    }
    if (isGroup) {
      return `${conversation.participants.length} member${conversation.participants.length === 1 ? "" : "s"}`;
    }
    return conversation.other_user ? formatLastSeen(conversation.other_user) : "";
  };

  const comingSoon = (feature: string) =>
    toast({ title: `${feature} calls`, body: "Coming soon — not implemented in this clone." });

  return (
    <header className="flex items-center gap-3 border-b border-line bg-app px-4 py-2.5">
      <button
        type="button"
        onClick={() => router.push("/")}
        aria-label="Back to chats"
        className="-ml-1 rounded-full p-1.5 text-secondary hover:bg-hover hover:text-primary md:hidden"
      >
        <ArrowLeft className="size-5" />
      </button>

      <button
        type="button"
        onClick={onOpenDetails}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1 py-1 text-left hover:bg-hover"
      >
        <Avatar
          src={conversation.avatar_url}
          name={conversation.name}
          size="md"
          online={conversation.other_user?.is_online}
        />
        <div className="min-w-0">
          <p className="truncate font-medium text-primary">{conversation.name}</p>
          <p className="truncate text-xs text-secondary">{subtitle()}</p>
        </div>
      </button>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => comingSoon("Voice")}
          aria-label="Start voice call"
          title="Voice call"
          className="rounded-full p-2 text-secondary hover:bg-hover hover:text-primary"
        >
          <Phone className="size-5" />
        </button>
        <button
          type="button"
          onClick={() => comingSoon("Video")}
          aria-label="Start video call"
          title="Video call"
          className="rounded-full p-2 text-secondary hover:bg-hover hover:text-primary"
        >
          <Video className="size-5" />
        </button>
      </div>
    </header>
  );
}
