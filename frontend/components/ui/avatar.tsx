"use client";

import { useState } from "react";

import { cn, initials } from "@/lib/utils";

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: "sm" | "md" | "lg" | "xl";
  online?: boolean;
  className?: string;
}

const SIZES = {
  sm: "size-8 text-xs",
  md: "size-10 text-sm",
  lg: "size-12 text-base",
  xl: "size-20 text-2xl",
} as const;

const DOT = {
  sm: "size-2 border-2",
  md: "size-2.5 border-2",
  lg: "size-3 border-2",
  xl: "size-4 border-4",
} as const;

export function Avatar({ src, name, size = "md", online, className }: AvatarProps) {
  const [broken, setBroken] = useState(false);

  return (
    <div className={cn("relative shrink-0", className)}>
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element -- remote DiceBear SVGs; next/image adds no value
        <img
          src={src}
          alt=""
          onError={() => setBroken(true)}
          className={cn("rounded-full bg-hover object-cover", SIZES[size])}
        />
      ) : (
        <div
          aria-hidden
          className={cn(
            "flex items-center justify-center rounded-full bg-signal font-medium text-white",
            SIZES[size],
          )}
        >
          {initials(name)}
        </div>
      )}

      {online ? (
        <span
          aria-label="Online"
          className={cn(
            "absolute bottom-0 right-0 rounded-full border-panel bg-emerald-500",
            DOT[size],
          )}
        />
      ) : null}
    </div>
  );
}
