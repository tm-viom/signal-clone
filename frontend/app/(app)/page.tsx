import { SignalLogo } from "@/components/ui/signal-logo";

/** Signal shows its logo and a tagline when no chat is selected. */
export default function EmptyStatePage() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 bg-app px-6 text-center">
      <SignalLogo className="size-24 opacity-90" />
      <div>
        <h2 className="text-2xl font-semibold text-primary">Signal</h2>
        <p className="mt-1 text-secondary">Select a chat to start messaging.</p>
      </div>
      <p className="max-w-sm text-sm text-tertiary">
        🔒 Your messages are end-to-end encrypted (simulated).
      </p>
    </div>
  );
}
