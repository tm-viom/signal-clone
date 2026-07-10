"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/providers/auth-provider";

const SEED_ACCOUNTS = [
  { phone: "+14155550101", name: "Alice Johnson" },
  { phone: "+14155550102", name: "Bob Smith" },
  { phone: "+14155550104", name: "David Park" },
];

export default function LoginPage() {
  const { signIn } = useAuth();
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("123456");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { access_token, user } = await api.auth.login(phone.trim(), otp.trim());
      signIn(access_token, user);
      // The AuthProvider's redirect effect takes it from here.
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not sign in");
      setLoading(false);
    }
  }

  return (
    <div className="rounded-2xl border border-line bg-panel p-6 shadow-sm">
      <h2 className="mb-1 text-lg font-semibold text-primary">Sign in</h2>
      <p className="mb-5 text-sm text-secondary">Enter your phone number and verification code.</p>

      <form onSubmit={onSubmit} className="space-y-4">
        <Input
          name="phone"
          label="Phone number"
          placeholder="+14155550101"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
        <Input
          name="otp"
          label="Verification code"
          inputMode="numeric"
          maxLength={6}
          value={otp}
          onChange={(e) => setOtp(e.target.value)}
          error={error}
          required
        />
        <Button type="submit" size="lg" loading={loading} className="w-full">
          Sign in
        </Button>
      </form>

      <p className="mt-5 text-center text-sm text-secondary">
        New here?{" "}
        <Link href="/register" className="font-medium text-signal hover:underline">
          Create an account
        </Link>
      </p>

      <div className="mt-6 rounded-lg border border-line bg-app p-3">
        <p className="mb-2 text-xs font-medium uppercase tracking-wide text-tertiary">
          Demo accounts · OTP 123456
        </p>
        <div className="flex flex-col gap-1">
          {SEED_ACCOUNTS.map((account) => (
            <button
              key={account.phone}
              type="button"
              onClick={() => {
                setPhone(account.phone);
                setOtp("123456");
              }}
              className="flex items-center justify-between rounded px-2 py-1 text-left text-sm text-secondary hover:bg-hover hover:text-primary"
            >
              <span>{account.name}</span>
              <span className="font-mono text-xs text-tertiary">{account.phone}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
