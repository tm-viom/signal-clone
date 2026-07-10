"use client";

import { Loader2, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Modal } from "@/components/ui/modal";
import { useCreateDirect, useUsers } from "@/hooks/use-conversations";

export function NewChatModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const { data: users, isLoading } = useUsers(search);
  const createDirect = useCreateDirect();
  const router = useRouter();

  async function startChat(userId: number) {
    // Idempotent on the server: an existing DM with this person is returned as-is.
    const conversation = await createDirect.mutateAsync(userId);
    onClose();
    setSearch("");
    router.push(`/chat/${conversation.id}`);
  }

  return (
    <Modal open={open} onClose={onClose} title="New chat">
      <div className="px-5 py-4">
        <div className="relative mb-3">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-tertiary" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or username"
            aria-label="Search contacts"
            className="w-full rounded-full bg-hover py-2.5 pl-9 pr-3 text-sm text-primary placeholder:text-tertiary focus:outline-none focus:ring-2 focus:ring-signal"
          />
        </div>

        <div className="scroll-thin max-h-80 overflow-y-auto">
          {isLoading ? (
            <div className="flex justify-center py-8">
              <Loader2 className="size-5 animate-spin text-tertiary" />
            </div>
          ) : null}

          {users?.length === 0 ? (
            <p className="py-8 text-center text-sm text-secondary">No contacts found.</p>
          ) : null}

          <div className="flex flex-col gap-0.5">
            {users?.map((user) => (
              <button
                key={user.id}
                type="button"
                disabled={createDirect.isPending}
                onClick={() => void startChat(user.id)}
                className="flex items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-hover disabled:opacity-50"
              >
                <Avatar src={user.avatar_url} name={user.display_name} online={user.is_online} />
                <div className="min-w-0">
                  <p className="truncate font-medium text-primary">{user.display_name}</p>
                  <p className="truncate text-sm text-secondary">@{user.username}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        {createDirect.isError ? (
          <p className="mt-2 text-sm text-red-500">Could not start that chat. Try again.</p>
        ) : null}
      </div>
    </Modal>
  );
}
