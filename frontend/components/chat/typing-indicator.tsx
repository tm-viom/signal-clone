"use client";

import type { TypingPayload } from "@/lib/types";

export function TypingIndicator({ users, isGroup }: { users: TypingPayload[]; isGroup: boolean }) {
  if (users.length === 0) return null;

  const label = !isGroup
    ? `${users[0].display_name} is typing…`
    : users.length === 1
      ? `${users[0].display_name} is typing…`
      : users.length === 2
        ? `${users[0].display_name} and ${users[1].display_name} are typing…`
        : "Several people are typing…";

  return (
    <div className="mb-2 flex items-center gap-2" aria-live="polite">
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-bubble-in px-3.5 py-3">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="typing-dot size-1.5 rounded-full bg-secondary"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
      <span className="text-xs text-tertiary">{label}</span>
    </div>
  );
}
