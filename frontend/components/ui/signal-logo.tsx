import { cn } from "@/lib/utils";

/** Signal's speech-bubble glyph, traced as a simple rounded chat bubble. */
export function SignalLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" aria-hidden className={cn("size-12", className)}>
      <circle cx="24" cy="24" r="24" className="fill-signal" />
      <path
        d="M24 11c-7.18 0-13 4.92-13 11 0 3.4 1.82 6.44 4.68 8.45.24.17.36.46.3.75l-.9 4.02a.6.6 0 0 0 .84.67l4.6-2.1c.2-.1.44-.11.66-.05 1.2.32 2.48.5 3.82.5 7.18 0 13-4.93 13-11S31.18 11 24 11Z"
        fill="white"
      />
    </svg>
  );
}
