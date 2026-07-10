/**
 * Socket lifecycle only: connect, heartbeat, exponential-backoff reconnect.
 * It knows nothing about React or caches — the provider layers that on top.
 */

import { WS_URL } from "./api";
import type { ClientEvent, ServerEvent } from "./types";

export type SocketStatus = "connecting" | "open" | "closed";

const HEARTBEAT_MS = 25_000;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 15_000;

/** The server closes with 1008 when the token is bad. Retrying that is pointless. */
const POLICY_VIOLATION = 1008;

interface SocketHandlers {
  onEvent: (event: ServerEvent) => void;
  onStatus: (status: SocketStatus) => void;
  onAuthFailure: () => void;
}

export class SignalSocket {
  private ws: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private closedByUs = false;

  constructor(
    private readonly token: string,
    private readonly handlers: SocketHandlers,
  ) {}

  connect(): void {
    this.closedByUs = false;
    this.clearReconnect();
    this.handlers.onStatus("connecting");

    const ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(this.token)}`);
    this.ws = ws;

    ws.onopen = () => {
      this.attempts = 0;
      this.handlers.onStatus("open");
      this.startHeartbeat();
    };

    ws.onmessage = (event: MessageEvent<string>) => {
      let frame: ServerEvent;
      try {
        frame = JSON.parse(event.data) as ServerEvent;
      } catch {
        return; // A malformed frame is not worth tearing the socket down for.
      }
      if (frame.type === "pong") return;
      this.handlers.onEvent(frame);
    };

    ws.onclose = (event: CloseEvent) => {
      this.stopHeartbeat();
      this.handlers.onStatus("closed");

      if (event.code === POLICY_VIOLATION) {
        this.handlers.onAuthFailure();
        return;
      }
      if (!this.closedByUs) this.scheduleReconnect();
    };

    // An error is always followed by a close; let onclose own the retry.
    ws.onerror = () => {};
  }

  send(event: ClientEvent): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(event));
    return true;
  }

  close(): void {
    this.closedByUs = true;
    this.clearReconnect();
    this.stopHeartbeat();
    this.ws?.close();
    this.ws = null;
  }

  private scheduleReconnect(): void {
    // Exponential backoff with jitter, so a server restart doesn't get a thundering
    // herd of every open tab reconnecting on the same tick.
    const delay = Math.min(BASE_BACKOFF_MS * 2 ** this.attempts, MAX_BACKOFF_MS);
    const jittered = delay * (0.5 + Math.random() * 0.5);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => this.connect(), jittered);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    // Keeps intermediaries from reaping an idle socket, and surfaces a half-open
    // connection as a close event rather than silence.
    this.heartbeat = setInterval(() => this.send({ type: "ping", payload: {} }), HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }
}
