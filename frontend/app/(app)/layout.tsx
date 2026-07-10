"use client";

import { Loader2 } from "lucide-react";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { ConversationListPane } from "@/components/layout/conversation-list-pane";
import { NavRail } from "@/components/layout/nav-rail";
import { NewChatModal } from "@/components/modals/new-chat-modal";
import { NewGroupModal } from "@/components/modals/new-group-modal";
import { SettingsModal } from "@/components/modals/settings-modal";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { WebSocketProvider } from "@/providers/websocket-provider";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const pathname = usePathname();

  const [showNewChat, setShowNewChat] = useState(false);
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  if (loading || !user) {
    return (
      <div className="flex h-screen items-center justify-center bg-app">
        <Loader2 className="size-6 animate-spin text-signal" />
      </div>
    );
  }

  // On mobile the list and the chat are two screens, not two columns.
  const chatOpen = pathname.startsWith("/chat/");

  return (
    // One socket per session: mounted here, above every route, so navigating between
    // conversations never tears the connection down.
    <WebSocketProvider>
      <div className="flex h-screen overflow-hidden bg-app">
        <NavRail
          onOpenSettings={() => setShowSettings(true)}
          className={cn(chatOpen && "hidden md:flex")}
        />

        <ConversationListPane
          onNewChat={() => setShowNewChat(true)}
          onNewGroup={() => setShowNewGroup(true)}
          className={cn(chatOpen ? "hidden md:flex" : "flex w-full md:w-80 lg:w-96")}
        />

        <section className={cn("min-w-0 flex-1", chatOpen ? "flex" : "hidden md:flex")}>
          {children}
        </section>
      </div>

      <NewChatModal open={showNewChat} onClose={() => setShowNewChat(false)} />
      <NewGroupModal open={showNewGroup} onClose={() => setShowNewGroup(false)} />
      <SettingsModal open={showSettings} onClose={() => setShowSettings(false)} />
    </WebSocketProvider>
  );
}
