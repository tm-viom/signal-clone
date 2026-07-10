"use client";

import { Check, CheckCheck, Clock, TriangleAlert } from "lucide-react";

import type { MessageStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Signal's tick vocabulary:
 *   clock        — queued locally, not yet acknowledged
 *   single check — the server has it
 *   double check — every recipient's device has it
 *   blue double  — every recipient has read it
 */
export function MessageStatusTicks({
  status,
  failed,
  muted,
}: {
  status: MessageStatus | null;
  failed?: boolean;
  muted?: boolean;
}) {
  if (failed) {
    return (
      <TriangleAlert
        aria-label="Failed to send"
        className="size-3.5 shrink-0 text-red-400"
      />
    );
  }
  if (!status) return null;

  // On a conversation row the ticks sit against the panel, not a blue bubble.
  const base = muted ? "text-tertiary" : "text-white/70";

  switch (status) {
    case "sending":
      return <Clock aria-label="Sending" className={cn("size-3.5 shrink-0", base)} />;
    case "sent":
      return <Check aria-label="Sent" className={cn("size-3.5 shrink-0", base)} />;
    case "delivered":
      return <CheckCheck aria-label="Delivered" className={cn("size-3.5 shrink-0", base)} />;
    case "read":
      return (
        <CheckCheck
          aria-label="Read"
          className={cn("size-3.5 shrink-0", muted ? "text-signal" : "text-white")}
        />
      );
  }
}
