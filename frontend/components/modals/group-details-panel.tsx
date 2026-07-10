"use client";

import { LogOut, Search, UserMinus, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  useAddMembers,
  useLeaveGroup,
  useRemoveMember,
  useUsers,
} from "@/hooks/use-conversations";
import type { ConversationDetail } from "@/lib/types";
import { cn, formatLastSeen } from "@/lib/utils";
import { useCurrentUser } from "@/providers/auth-provider";

interface Props {
  conversation: ConversationDetail;
  open: boolean;
  onClose: () => void;
}

export function GroupDetailsPanel({ conversation, open, onClose }: Props) {
  const me = useCurrentUser();
  const router = useRouter();

  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");

  const { data: users } = useUsers(search);
  const addMembers = useAddMembers(conversation.id);
  const removeMember = useRemoveMember(conversation.id);
  const leaveGroup = useLeaveGroup(conversation.id);

  if (!open) return null;

  const isGroup = conversation.type === "group";
  const isAdmin = conversation.my_role === "admin";
  const memberIds = new Set(conversation.participants.map((p) => p.user.id));
  const candidates = users?.filter((u) => !memberIds.has(u.id)) ?? [];

  async function leave() {
    await leaveGroup.mutateAsync();
    onClose();
    router.push("/");
  }

  return (
    <aside className="scroll-thin flex w-80 shrink-0 flex-col overflow-y-auto border-l border-line bg-sidebar">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="font-semibold text-primary">{isGroup ? "Group info" : "Contact info"}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="rounded-full p-1.5 text-secondary hover:bg-hover hover:text-primary"
        >
          <X className="size-5" />
        </button>
      </header>

      <div className="flex flex-col items-center gap-2 border-b border-line px-4 py-6 text-center">
        <Avatar src={conversation.avatar_url} name={conversation.name} size="xl" />
        <h3 className="mt-1 text-lg font-semibold text-primary">{conversation.name}</h3>
        {isGroup ? (
          <p className="text-sm text-secondary">{conversation.participants.length} members</p>
        ) : conversation.other_user ? (
          <>
            <p className="text-sm text-secondary">@{conversation.other_user.username}</p>
            <p className="text-xs text-tertiary">{formatLastSeen(conversation.other_user)}</p>
            {conversation.other_user.about ? (
              <p className="mt-2 text-sm text-secondary">{conversation.other_user.about}</p>
            ) : null}
          </>
        ) : null}
      </div>

      {!isGroup ? (
        <p className="px-4 py-6 text-center text-xs text-tertiary">
          🔒 Messages are end-to-end encrypted (simulated).
        </p>
      ) : (
        <div className="flex-1 px-2 py-3">
          <div className="mb-2 flex items-center justify-between px-2">
            <h4 className="text-xs font-medium uppercase tracking-wide text-tertiary">Members</h4>
            {isAdmin ? (
              <button
                type="button"
                onClick={() => setAdding((v) => !v)}
                className="flex items-center gap-1 rounded px-1.5 py-1 text-xs text-signal hover:bg-hover"
              >
                <UserPlus className="size-3.5" />
                Add
              </button>
            ) : null}
          </div>

          {adding ? (
            <div className="mb-3 rounded-lg border border-line bg-panel p-2">
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" />
                <input
                  autoFocus
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search people"
                  aria-label="Search people to add"
                  className="w-full rounded-full bg-hover py-1.5 pl-8 pr-2 text-sm text-primary placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-signal"
                />
              </div>
              <div className="scroll-thin max-h-40 overflow-y-auto">
                {candidates.length === 0 ? (
                  <p className="py-3 text-center text-xs text-tertiary">Everyone is already here.</p>
                ) : null}
                {candidates.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    disabled={addMembers.isPending}
                    onClick={() =>
                      addMembers.mutate([user.id], {
                        onSuccess: () => {
                          setAdding(false);
                          setSearch("");
                        },
                      })
                    }
                    className="flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left hover:bg-hover disabled:opacity-50"
                  >
                    <Avatar src={user.avatar_url} name={user.display_name} size="sm" />
                    <span className="truncate text-sm text-primary">{user.display_name}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <ul className="flex flex-col gap-0.5">
            {conversation.participants.map(({ user, role }) => {
              const isMe = user.id === me.id;
              return (
                <li
                  key={user.id}
                  className="group flex items-center gap-2.5 rounded-lg px-2 py-2 hover:bg-hover"
                >
                  <Avatar
                    src={user.avatar_url}
                    name={user.display_name}
                    size="sm"
                    online={user.is_online}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-primary">
                      {isMe ? "You" : user.display_name}
                    </p>
                    <p className="truncate text-xs text-tertiary">@{user.username}</p>
                  </div>

                  {role === "admin" ? (
                    <span className="rounded-full bg-signal-muted px-1.5 py-0.5 text-[10px] font-medium text-signal">
                      Admin
                    </span>
                  ) : null}

                  {isAdmin && !isMe ? (
                    <button
                      type="button"
                      aria-label={`Remove ${user.display_name}`}
                      disabled={removeMember.isPending}
                      onClick={() => removeMember.mutate(user.id)}
                      className={cn(
                        "rounded-full p-1 text-tertiary opacity-0 transition-opacity",
                        "hover:bg-active hover:text-red-500 group-hover:opacity-100",
                      )}
                    >
                      <UserMinus className="size-4" />
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>

          <div className="mt-4 border-t border-line px-2 pt-4">
            <Button
              variant="ghost"
              onClick={() => void leave()}
              loading={leaveGroup.isPending}
              className="w-full justify-start text-red-500 hover:bg-red-500/10"
            >
              <LogOut className="size-4" />
              Leave group
            </Button>
          </div>
        </div>
      )}
    </aside>
  );
}
