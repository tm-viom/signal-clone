import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Calendar days between two dates, ignoring clock time. */
function dayDelta(a: Date, b: Date): number {
  return Math.round((startOfDay(b) - startOfDay(a)) / DAY);
}

/** The right-hand timestamp on a conversation row. Signal keeps these very terse. */
export function formatConversationTimestamp(iso: string): string {
  const date = new Date(iso);
  const delta = dayDelta(date, new Date());

  if (delta === 0) {
    return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  if (delta === 1) return "Yesterday";
  if (delta < 7) return date.toLocaleDateString(undefined, { weekday: "short" });
  return date.toLocaleDateString(undefined, { month: "numeric", day: "numeric", year: "2-digit" });
}

/** The timestamp inside a message bubble. */
export function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** The sticky separator between days in the thread. */
export function formatDateSeparator(iso: string): string {
  const date = new Date(iso);
  const delta = dayDelta(date, new Date());

  if (delta === 0) return "Today";
  if (delta === 1) return "Yesterday";
  if (delta < 7) return date.toLocaleDateString(undefined, { weekday: "long" });
  return date.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}),
  });
}

export function formatLastSeen(user: { is_online: boolean; last_seen: string | null }): string {
  if (user.is_online) return "Online";
  if (!user.last_seen) return "Offline";

  const then = new Date(user.last_seen).getTime();
  const elapsed = Date.now() - then;

  if (elapsed < MINUTE) return "Last seen just now";
  if (elapsed < HOUR) return `Last seen ${Math.floor(elapsed / MINUTE)}m ago`;
  if (elapsed < DAY) return `Last seen ${Math.floor(elapsed / HOUR)}h ago`;
  return `Last seen ${formatConversationTimestamp(user.last_seen)}`;
}

export function sameDay(a: string, b: string): boolean {
  return dayDelta(new Date(a), new Date(b)) === 0;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

/** Signal tints each group member's name. Hashing the id keeps it stable per user. */
const SENDER_COLORS = [
  "#5c8ef8", // blue
  "#e4a33f", // amber
  "#4fbf7c", // green
  "#e0657e", // rose
  "#a97bea", // violet
  "#3fbcc4", // teal
  "#e8804f", // orange
  "#8f9be0", // periwinkle
] as const;

export function senderColor(userId: number): string {
  return SENDER_COLORS[userId % SENDER_COLORS.length];
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** crypto.randomUUID needs a secure context; fall back for plain-http LAN testing. */
export function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
