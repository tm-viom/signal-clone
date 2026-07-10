import { SignalLogo } from "@/components/ui/signal-logo";

/** Auth pages skip the app chrome entirely — no nav rail, no socket. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-app px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-4 text-center">
          <SignalLogo className="size-16" />
          <div>
            <h1 className="text-2xl font-semibold text-primary">Signal</h1>
            <p className="mt-1 text-sm text-secondary">Speak freely.</p>
          </div>
        </div>
        {children}
      </div>

      <p className="mt-10 max-w-sm text-center text-xs text-tertiary">
        🔒 Messages are end-to-end encrypted (simulated). This is a portfolio clone, not the
        real Signal.
      </p>
    </main>
  );
}
