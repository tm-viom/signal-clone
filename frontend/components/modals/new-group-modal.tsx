"use client";

import { Check, Loader2, Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useCreateGroup, useUsers } from "@/hooks/use-conversations";
import type { User } from "@/lib/types";
import { cn } from "@/lib/utils";

export function NewGroupModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<User[]>([]);
  const [name, setName] = useState("");

  const { data: users, isLoading } = useUsers(search);
  const createGroup = useCreateGroup();
  const router = useRouter();

  function reset() {
    setSearch("");
    setSelected([]);
    setName("");
  }

  function toggle(user: User) {
    setSelected((prev) =>
      prev.some((u) => u.id === user.id) ? prev.filter((u) => u.id !== user.id) : [...prev, user],
    );
  }

  async function create() {
    const conversation = await createGroup.mutateAsync({
      name: name.trim(),
      member_ids: selected.map((u) => u.id),
      avatar_url: `https://api.dicebear.com/7.x/identicon/svg?seed=${encodeURIComponent(name.trim())}`,
    });
    onClose();
    reset();
    router.push(`/chat/${conversation.id}`);
  }

  const canCreate = name.trim().length > 0 && selected.length > 0 && !createGroup.isPending;

  return (
    <Modal
      open={open}
      onClose={() => {
        onClose();
        reset();
      }}
      title="New group"
      width="lg"
    >
      <div className="px-5 py-4">
        <Input
          name="group_name"
          label="Group name"
          placeholder="Weekend Trip"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoFocus
        />

        {selected.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {selected.map((user) => (
              <button
                key={user.id}
                type="button"
                onClick={() => toggle(user)}
                className="flex items-center gap-1.5 rounded-full bg-signal-muted py-1 pl-1 pr-2 text-sm text-primary hover:bg-hover"
              >
                <Avatar src={user.avatar_url} name={user.display_name} size="sm" />
                <span>{user.display_name.split(" ")[0]}</span>
                <X className="size-3.5 text-secondary" />
              </button>
            ))}
          </div>
        ) : null}

        <div className="relative my-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Add members"
            aria-label="Search contacts to add"
            className="w-full rounded-full bg-hover py-2.5 pl-9 pr-3 text-sm text-primary placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-signal"
          />
        </div>

        <div className="scroll-thin max-h-64 overflow-y-auto">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="size-5 animate-spin text-tertiary" />
            </div>
          ) : null}

          <div className="flex flex-col gap-0.5">
            {users?.map((user) => {
              const picked = selected.some((u) => u.id === user.id);
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggle(user)}
                  aria-pressed={picked}
                  className="flex items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-hover"
                >
                  <Avatar src={user.avatar_url} name={user.display_name} online={user.is_online} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-primary">{user.display_name}</p>
                    <p className="truncate text-sm text-secondary">@{user.username}</p>
                  </div>
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded-full border",
                      picked ? "border-signal bg-signal" : "border-line",
                    )}
                  >
                    {picked ? <Check className="size-3.5 text-white" /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {createGroup.isError ? (
          <p className="mt-2 text-sm text-red-500">Could not create the group. Try again.</p>
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <Button
            variant="ghost"
            onClick={() => {
              onClose();
              reset();
            }}
          >
            Cancel
          </Button>
          <Button onClick={() => void create()} disabled={!canCreate} loading={createGroup.isPending}>
            Create group
          </Button>
        </div>
      </div>
    </Modal>
  );
}
