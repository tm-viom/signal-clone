"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/lib/api";
import { queryKeys, upsertConversation } from "@/lib/cache";
import type { Conversation, ConversationDetail, User } from "@/lib/types";

export function useConversations() {
  return useQuery<Conversation[]>({
    queryKey: queryKeys.conversations,
    queryFn: api.conversations.list,
  });
}

export function useConversation(id: number | null) {
  return useQuery<ConversationDetail>({
    queryKey: queryKeys.conversation(id ?? 0),
    queryFn: () => api.conversations.get(id!),
    enabled: id !== null,
  });
}

export function useUsers(search: string) {
  return useQuery<User[]>({
    queryKey: queryKeys.users(search),
    queryFn: () => api.users.list(search || undefined),
    // Contacts change rarely; a stale list is fine while typing a search.
    staleTime: 60_000,
  });
}

export function useCreateDirect() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => api.conversations.createDirect(userId),
    onSuccess: (detail) => upsertConversation(queryClient, detail),
  });
}

export function useCreateGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; member_ids: number[]; avatar_url?: string | null }) =>
      api.conversations.createGroup(input),
    onSuccess: (detail) => upsertConversation(queryClient, detail),
  });
}

export function useAddMembers(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userIds: number[]) => api.conversations.addMembers(conversationId, userIds),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(conversationId) });
    },
  });
}

export function useRemoveMember(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => api.conversations.removeMember(conversationId, userId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversation(conversationId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(conversationId) });
    },
  });
}

export function useLeaveGroup(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.conversations.leave(conversationId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.conversations });
    },
  });
}

export function useUpdateGroup(conversationId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name?: string; avatar_url?: string }) =>
      api.conversations.updateGroup(conversationId, input),
    onSuccess: (detail) => upsertConversation(queryClient, detail),
  });
}
