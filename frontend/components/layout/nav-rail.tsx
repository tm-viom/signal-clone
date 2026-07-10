"use client";

import { CircleDashed, Laptop, MessageSquare, Moon, Settings, Sun } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { useTheme } from "@/providers/theme-provider";
import { useWebSocket } from "@/providers/websocket-provider";

const LINKS = [
  { href: "/", label: "Chats", icon: MessageSquare, match: (p: string) => p === "/" || p.startsWith("/chat") },
  { href: "/stories", label: "Stories", icon: CircleDashed, match: (p: string) => p === "/stories" },
  { href: "/devices", label: "Linked devices", icon: Laptop, match: (p: string) => p === "/devices" },
] as const;

export function NavRail({
  onOpenSettings,
  className,
}: {
  onOpenSettings: () => void;
  className?: string;
}) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { status } = useWebSocket();

  return (
    <nav
      aria-label="Primary"
      className={cn(
        "flex w-16 shrink-0 flex-col items-center gap-1 border-r border-line bg-rail py-3",
        className,
      )}
    >
      <button
        type="button"
        onClick={onOpenSettings}
        aria-label="Profile and settings"
        className="mb-3 rounded-full ring-offset-2 ring-offset-rail focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
      >
        <Avatar src={user?.avatar_url} name={user?.display_name ?? "Me"} size="md" />
      </button>

      {LINKS.map(({ href, label, icon: Icon, match }) => {
        const active = match(pathname);
        return (
          <Link
            key={href}
            href={href}
            aria-label={label}
            aria-current={active ? "page" : undefined}
            title={label}
            className={cn(
              "relative flex size-11 items-center justify-center rounded-lg transition-colors",
              active ? "bg-active text-primary" : "text-secondary hover:bg-hover hover:text-primary",
            )}
          >
            <Icon className="size-5" />
          </Link>
        );
      })}

      <div className="mt-auto flex flex-col items-center gap-1">
        <ConnectionDot status={status} />

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          title="Toggle theme"
          className="flex size-11 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-primary"
        >
          {theme === "dark" ? <Sun className="size-5" /> : <Moon className="size-5" />}
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          title="Settings"
          className="flex size-11 items-center justify-center rounded-lg text-secondary hover:bg-hover hover:text-primary"
        >
          <Settings className="size-5" />
        </button>
      </div>
    </nav>
  );
}

/** Honest about the socket. A silently-dead connection is the worst chat-app bug. */
function ConnectionDot({ status }: { status: "connecting" | "open" | "closed" }) {
  if (status === "open") return null;

  return (
    <div
      title={status === "connecting" ? "Connecting…" : "Reconnecting…"}
      className="mb-1 flex size-11 items-center justify-center"
    >
      <span
        className={cn(
          "size-2 rounded-full",
          status === "connecting" ? "animate-pulse bg-amber-400" : "bg-red-500",
        )}
      />
      <span className="sr-only">
        {status === "connecting" ? "Connecting to server" : "Disconnected, retrying"}
      </span>
    </div>
  );
}
