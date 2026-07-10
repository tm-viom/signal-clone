"use client";

import { X } from "lucide-react";
import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  className?: string;
  /** Settings uses a wide two-pane body; the default suits forms. */
  width?: "md" | "lg" | "xl";
}

const WIDTHS = { md: "max-w-md", lg: "max-w-lg", xl: "max-w-3xl" } as const;

export function Modal({ open, onClose, title, children, className, width = "md" }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);

    // Prevent the chat list behind the modal from scrolling under the overlay.
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    panelRef.current?.focus();

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center p-4"
      style={{ background: "var(--overlay)" }}
      onMouseDown={(e) => {
        // Only a click that both starts and ends on the backdrop should dismiss —
        // otherwise a text selection dragged out of the panel closes the modal.
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "animate-in-up w-full rounded-2xl border border-line bg-panel shadow-2xl outline-none",
          WIDTHS[width],
          className,
        )}
      >
        {title ? (
          <header className="flex items-center justify-between border-b border-line px-5 py-4">
            <h2 className="text-lg font-semibold text-primary">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-full p-1.5 text-secondary hover:bg-hover hover:text-primary"
            >
              <X className="size-5" />
            </button>
          </header>
        ) : null}
        {children}
      </div>
    </div>
  );
}
