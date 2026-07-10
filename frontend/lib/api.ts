/**
 * The one place that speaks HTTP. Components never call fetch directly — they go
 * through hooks, which go through here.
 */

import type {
  ApiErrorBody,
  AuthResponse,
  Conversation,
  ConversationDetail,
  Me,
  Message,
  MessagePage,
  Participant,
  User,
} from "./types";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
export const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8000/ws";

const TOKEN_KEY = "signal.token";

/**
 * Token lives in localStorage rather than an httpOnly cookie.
 *
 * Reason: `new WebSocket()` cannot set request headers, so the JWT has to travel in
 * the socket's query string — an httpOnly cookie can't serve that path across
 * origins. Given the backend is a separate origin and this app's encryption is
 * explicitly simulated, localStorage is the honest choice. It is NOT XSS-proof; a
 * production Signal would terminate the socket behind a same-origin proxy and use a
 * cookie.
 */
export const tokenStore = {
  get(): string | null {
    if (typeof window === "undefined") return null;
    return window.localStorage.getItem(TOKEN_KEY);
  },
  set(token: string): void {
    window.localStorage.setItem(TOKEN_KEY, token);
  },
  clear(): void {
    window.localStorage.removeItem(TOKEN_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Fired when the server rejects our token, so the auth provider can log out. */
export const UNAUTHORIZED_EVENT = "signal:unauthorized";

async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: boolean } = {},
): Promise<T> {
  const { method = "GET", body, auth = true } = options;

  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) {
    const token = tokenStore.get();
    if (token) headers.authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_URL}/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const data: unknown = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const detail = (data as ApiErrorBody | null)?.detail;
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(UNAUTHORIZED_EVENT));
    }
    throw new ApiError(
      response.status,
      detail?.code ?? "UNKNOWN",
      detail?.message ?? "Something went wrong",
    );
  }

  return data as T;
}

export const api = {
  auth: {
    requestOtp: (phone: string) =>
      request<{ otp_sent: boolean; hint: string }>("/auth/register/request-otp", {
        method: "POST",
        body: { phone },
        auth: false,
      }),

    verifyOtp: (phone: string, otp: string) =>
      request<{ registration_token: string }>("/auth/register/verify", {
        method: "POST",
        body: { phone, otp },
        auth: false,
      }),

    completeRegistration: (input: {
      registration_token: string;
      username: string;
      display_name: string;
      avatar_url?: string | null;
    }) =>
      request<AuthResponse>("/auth/register/complete", {
        method: "POST",
        body: input,
        auth: false,
      }),

    login: (phone: string, otp: string) =>
      request<AuthResponse>("/auth/login", { method: "POST", body: { phone, otp }, auth: false }),

    logout: () => request<void>("/auth/logout", { method: "POST" }),

    me: () => request<Me>("/auth/me"),

    updateMe: (input: { display_name?: string; avatar_url?: string; about?: string }) =>
      request<Me>("/auth/me", { method: "PATCH", body: input }),
  },

  users: {
    list: (search?: string) =>
      request<User[]>(`/users${search ? `?search=${encodeURIComponent(search)}` : ""}`),
    get: (id: number) => request<User>(`/users/${id}`),
  },

  conversations: {
    list: () => request<Conversation[]>("/conversations"),

    get: (id: number) => request<ConversationDetail>(`/conversations/${id}`),

    createDirect: (userId: number) =>
      request<ConversationDetail>("/conversations/direct", {
        method: "POST",
        body: { user_id: userId },
      }),

    createGroup: (input: { name: string; member_ids: number[]; avatar_url?: string | null }) =>
      request<ConversationDetail>("/conversations/group", { method: "POST", body: input }),

    updateGroup: (id: number, input: { name?: string; avatar_url?: string }) =>
      request<ConversationDetail>(`/conversations/${id}`, { method: "PATCH", body: input }),

    messages: (id: number, cursor?: number | null, limit = 30) => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (cursor) params.set("cursor", String(cursor));
      return request<MessagePage>(`/conversations/${id}/messages?${params}`);
    },

    sendMessage: (
      id: number,
      input: { content: string; client_id: string; reply_to_id?: number | null },
    ) => request<Message>(`/conversations/${id}/messages`, { method: "POST", body: input }),

    markRead: (id: number, lastReadMessageId: number) =>
      request<void>(`/conversations/${id}/read`, {
        method: "POST",
        body: { last_read_message_id: lastReadMessageId },
      }),

    members: (id: number) => request<Participant[]>(`/conversations/${id}/members`),

    addMembers: (id: number, userIds: number[]) =>
      request<Participant[]>(`/conversations/${id}/members`, {
        method: "POST",
        body: { user_ids: userIds },
      }),

    removeMember: (id: number, userId: number) =>
      request<Participant[]>(`/conversations/${id}/members/${userId}`, { method: "DELETE" }),

    leave: (id: number) => request<void>(`/conversations/${id}/leave`, { method: "POST" }),
  },

  messages: {
    edit: (id: number, content: string) =>
      request<Message>(`/messages/${id}`, { method: "PATCH", body: { content } }),

    remove: (id: number) => request<Message>(`/messages/${id}`, { method: "DELETE" }),

    react: (id: number, emoji: string) =>
      request<Message>(`/messages/${id}/reactions`, { method: "POST", body: { emoji } }),
  },
};
