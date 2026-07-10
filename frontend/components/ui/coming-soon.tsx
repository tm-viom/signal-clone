import type { LucideIcon } from "lucide-react";

export function ComingSoon({
  icon: Icon,
  title,
  description,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-app px-6 text-center">
      <div className="flex size-20 items-center justify-center rounded-full bg-hover">
        <Icon className="size-9 text-signal" />
      </div>
      <div>
        <h2 className="text-xl font-semibold text-primary">{title}</h2>
        <p className="mt-1 max-w-sm text-sm text-secondary">{description}</p>
      </div>
      <span className="rounded-full bg-signal-muted px-3 py-1 text-xs font-medium text-signal">
        Coming soon
      </span>
    </div>
  );
}
