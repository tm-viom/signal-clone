"use client";

import { X } from "lucide-react";
import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

import { cn, uuid } from "@/lib/utils";

export interface Toast {
  id: string;
  title: string;
  body?: string;
  avatarUrl?: string | null;
  onClick?: () => void;
}

interface ToastContextValue {
  toast: (t: Omit<Toast, "id">) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const DURATION_MS = 4500;
const MAX_VISIBLE = 3;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const toast = useCallback(
    (t: Omit<Toast, "id">) => {
      const id = uuid();
      setToasts((prev) => [...prev.slice(-(MAX_VISIBLE - 1)), { ...t, id }]);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), DURATION_MS),
      );
    },
    [dismiss],
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={cn(
              "animate-in-up pointer-events-auto flex items-start gap-3 rounded-xl border border-line",
              "bg-panel p-3 shadow-lg shadow-black/20",
              t.onClick && "cursor-pointer hover:bg-hover",
            )}
            onClick={() => {
              t.onClick?.();
              dismiss(t.id);
            }}
          >
            {t.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- DiceBear SVGs, no optimization to gain
              <img src={t.avatarUrl} alt="" className="size-9 shrink-0 rounded-full" />
            ) : null}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-primary">{t.title}</p>
              {t.body ? <p className="truncate text-sm text-secondary">{t.body}</p> : null}
            </div>
            <button
              type="button"
              aria-label="Dismiss notification"
              className="shrink-0 rounded p-1 text-tertiary hover:bg-hover hover:text-primary"
              onClick={(e) => {
                e.stopPropagation();
                dismiss(t.id);
              }}
            >
              <X className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
