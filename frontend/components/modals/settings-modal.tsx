"use client";

import { Bell, LogOut, Lock, Palette, User } from "lucide-react";
import { useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/auth-provider";
import { useTheme } from "@/providers/theme-provider";

type Section = "profile" | "privacy" | "notifications" | "appearance";

const SECTIONS = [
  { id: "profile", label: "Profile", icon: User },
  { id: "privacy", label: "Privacy", icon: Lock },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "appearance", label: "Appearance", icon: Palette },
] as const;

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [section, setSection] = useState<Section>("profile");

  return (
    <Modal open={open} onClose={onClose} title="Settings" width="xl">
      <div className="flex min-h-[26rem] flex-col sm:flex-row">
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-line p-2 sm:w-48 sm:flex-col sm:border-b-0 sm:border-r">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              aria-current={section === id ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors",
                section === id
                  ? "bg-active font-medium text-primary"
                  : "text-secondary hover:bg-hover hover:text-primary",
              )}
            >
              <Icon className="size-4" />
              {label}
            </button>
          ))}
        </nav>

        <div className="scroll-thin max-h-[70vh] flex-1 overflow-y-auto p-5">
          {section === "profile" ? <ProfileSection onClose={onClose} /> : null}
          {section === "privacy" ? <PrivacySection /> : null}
          {section === "notifications" ? <NotificationsSection /> : null}
          {section === "appearance" ? <AppearanceSection /> : null}
        </div>
      </div>
    </Modal>
  );
}

function ProfileSection({ onClose }: { onClose: () => void }) {
  const { user, setUser, signOut } = useAuth();
  const [displayName, setDisplayName] = useState(user?.display_name ?? "");
  const [about, setAbout] = useState(user?.about ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!user) return null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await api.auth.updateMe({ display_name: displayName.trim(), about });
      setUser(updated);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your profile");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div className="flex items-center gap-4">
        <Avatar src={user.avatar_url} name={user.display_name} size="xl" />
        <div>
          <p className="font-medium text-primary">{user.display_name}</p>
          <p className="text-sm text-secondary">@{user.username}</p>
          <p className="mt-0.5 font-mono text-xs text-tertiary">{user.phone}</p>
        </div>
      </div>

      <Input
        name="display_name"
        label="Display name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        required
      />
      <Input
        name="about"
        label="About"
        placeholder="Say something about yourself"
        value={about}
        onChange={(e) => setAbout(e.target.value)}
        error={error}
      />

      <div className="flex items-center gap-3">
        <Button type="submit" loading={saving}>
          Save changes
        </Button>
        {saved ? <span className="text-sm text-emerald-500">Saved</span> : null}
      </div>

      <div className="border-t border-line pt-4">
        <Button
          type="button"
          variant="ghost"
          className="text-red-500 hover:bg-red-500/10"
          onClick={() => {
            onClose();
            signOut();
          }}
        >
          <LogOut className="size-4" />
          Sign out
        </Button>
      </div>
    </form>
  );
}

/** Static placeholders — the assignment scopes these as non-functional. */
function Placeholder({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold text-primary">{title}</h3>
      <p className="mb-4 text-sm text-secondary">
        These settings are display-only in this clone.
      </p>
      <ul className="divide-y divide-line rounded-xl border border-line">
        {rows.map(([label, value]) => (
          <li key={label} className="flex items-center justify-between gap-4 px-4 py-3">
            <span className="text-sm text-primary">{label}</span>
            <span className="shrink-0 text-sm text-tertiary">{value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PrivacySection() {
  return (
    <Placeholder
      title="Privacy"
      rows={[
        ["Read receipts", "On"],
        ["Typing indicators", "On"],
        ["Disappearing messages", "Off"],
        ["Screen lock", "Off"],
      ]}
    />
  );
}

function NotificationsSection() {
  return (
    <Placeholder
      title="Notifications"
      rows={[
        ["Message notifications", "Enabled"],
        ["Show sender name", "Name and message"],
        ["Notification sound", "Note"],
        ["Mute all", "Off"],
      ]}
    />
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();

  return (
    <div>
      <h3 className="mb-1 text-lg font-semibold text-primary">Appearance</h3>
      <p className="mb-4 text-sm text-secondary">Signal is dark by default.</p>

      <div className="grid grid-cols-2 gap-3">
        {(["dark", "light"] as const).map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => setTheme(option)}
            aria-pressed={theme === option}
            className={cn(
              "rounded-xl border p-3 text-left transition-colors",
              theme === option ? "border-signal ring-2 ring-signal" : "border-line hover:bg-hover",
            )}
          >
            <div
              className={cn(
                "mb-2 flex h-16 items-end gap-1 rounded-lg p-2",
                option === "dark" ? "bg-[#1b1b1b]" : "bg-white",
              )}
            >
              <span className="h-3 w-8 rounded-full bg-[#3a76f0]" />
              <span
                className={cn(
                  "h-3 w-10 rounded-full",
                  option === "dark" ? "bg-[#303030]" : "bg-[#e9e9e9]",
                )}
              />
            </div>
            <span className="text-sm font-medium capitalize text-primary">{option}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
