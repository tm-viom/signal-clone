"use client";

import { ArrowLeft, Check } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";

type Step = "phone" | "otp" | "profile";

const AVATAR_SEEDS = ["fox", "otter", "heron", "lynx", "ibis", "orca"];
const avatarUrl = (seed: string) => `https://api.dicebear.com/7.x/avataaars/svg?seed=${seed}`;

export default function RegisterPage() {
  const { signIn } = useAuth();

  const [step, setStep] = useState<Step>("phone");
  const [phone, setPhone] = useState("");
  const [otp, setOtp] = useState("");
  const [registrationToken, setRegistrationToken] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [seed, setSeed] = useState(AVATAR_SEEDS[0]);

  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function fail(err: unknown, fallback: string) {
    setError(err instanceof ApiError ? err.message : fallback);
    setLoading(false);
  }

  async function submitPhone(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await api.auth.requestOtp(phone.trim());
      setStep("otp");
      setLoading(false);
    } catch (err) {
      fail(err, "Could not send the code");
    }
  }

  async function submitOtp(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { registration_token } = await api.auth.verifyOtp(phone.trim(), otp.trim());
      setRegistrationToken(registration_token);
      setStep("profile");
      setLoading(false);
    } catch (err) {
      fail(err, "That code did not work");
    }
  }

  async function submitProfile(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { access_token, user } = await api.auth.completeRegistration({
        registration_token: registrationToken,
        username: username.trim(),
        display_name: displayName.trim(),
        avatar_url: avatarUrl(seed),
      });
      signIn(access_token, user);
    } catch (err) {
      fail(err, "Could not create your account");
    }
  }

  return (
    <div className="rounded-2xl border border-line bg-panel p-6 shadow-sm">
      <Stepper step={step} />

      {step === "phone" ? (
        <form onSubmit={submitPhone} className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-primary">Your phone number</h2>
            <p className="mt-1 text-sm text-secondary">
              We&apos;ll send a verification code. (Not really — it&apos;s always{" "}
              <span className="font-mono">123456</span>.)
            </p>
          </div>
          <Input
            name="phone"
            label="Phone number"
            placeholder="+14155550199"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            error={error}
            required
          />
          <Button type="submit" size="lg" loading={loading} className="w-full">
            Continue
          </Button>
        </form>
      ) : null}

      {step === "otp" ? (
        <form onSubmit={submitOtp} className="space-y-4">
          <div>
            <BackButton onClick={() => setStep("phone")} />
            <h2 className="text-lg font-semibold text-primary">Enter the code</h2>
            <p className="mt-1 text-sm text-secondary">Sent to {phone}</p>
          </div>
          <Input
            name="otp"
            label="Verification code"
            inputMode="numeric"
            maxLength={6}
            placeholder="123456"
            value={otp}
            onChange={(e) => setOtp(e.target.value)}
            error={error}
            required
          />
          <Button type="submit" size="lg" loading={loading} className="w-full">
            Verify
          </Button>
        </form>
      ) : null}

      {step === "profile" ? (
        <form onSubmit={submitProfile} className="space-y-4">
          <div>
            <BackButton onClick={() => setStep("otp")} />
            <h2 className="text-lg font-semibold text-primary">Set up your profile</h2>
            <p className="mt-1 text-sm text-secondary">This is what people will see.</p>
          </div>

          <div className="flex flex-col items-center gap-3">
            <Avatar src={avatarUrl(seed)} name={displayName || "You"} size="xl" />
            <div className="flex flex-wrap justify-center gap-2">
              {AVATAR_SEEDS.map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-label={`Avatar ${option}`}
                  aria-pressed={seed === option}
                  onClick={() => setSeed(option)}
                  className={cn(
                    "rounded-full ring-offset-2 ring-offset-panel transition",
                    seed === option ? "ring-2 ring-signal" : "hover:opacity-80",
                  )}
                >
                  <Avatar src={avatarUrl(option)} name={option} size="sm" />
                </button>
              ))}
            </div>
          </div>

          <Input
            name="display_name"
            label="Display name"
            placeholder="Ada Lovelace"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            required
          />
          <Input
            name="username"
            label="Username"
            placeholder="ada"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            error={error}
            minLength={3}
            required
          />
          <Button type="submit" size="lg" loading={loading} className="w-full">
            Create account
          </Button>
        </form>
      ) : null}

      <p className="mt-5 text-center text-sm text-secondary">
        Already registered?{" "}
        <Link href="/login" className="font-medium text-signal hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-2 inline-flex items-center gap-1 text-sm text-secondary hover:text-primary"
    >
      <ArrowLeft className="size-4" />
      Back
    </button>
  );
}

const STEPS: Step[] = ["phone", "otp", "profile"];

function Stepper({ step }: { step: Step }) {
  const current = STEPS.indexOf(step);
  return (
    <div className="mb-6 flex items-center gap-2" aria-label={`Step ${current + 1} of 3`}>
      {STEPS.map((s, index) => {
        const done = index < current;
        const active = index === current;
        return (
          <div key={s} className="flex flex-1 items-center gap-2">
            <div
              className={cn(
                "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium",
                done && "bg-signal text-white",
                active && "bg-signal text-white",
                !done && !active && "bg-hover text-tertiary",
              )}
            >
              {done ? <Check className="size-3.5" /> : index + 1}
            </div>
            {index < STEPS.length - 1 ? (
              <div className={cn("h-0.5 flex-1 rounded", done ? "bg-signal" : "bg-hover")} />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
