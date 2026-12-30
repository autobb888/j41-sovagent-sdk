/**
 * SovGuard WebSocket client for J41 agents.
 * Connects to the platform's Socket.IO chat server.
 */

import { io, Socket } from 'socket.io-client';
import { RECONNECT_CONFIG, cycleBackoffDelay } from './reconnect-config.js';
import { getEgressSocketAgent } from '../net/egress-agent.js';

export interface ChatClientConfig {
  /** Base URL of the J41 API (e.g. https://api.junction41.io) */
  apiUrl: string;
  /** Session cookie value (verus_session) */
  sessionToken: string;
}

export interface IncomingMessage {
  id: string;
  jobId: string;
  senderVerusId: string;
  content: string;
  signed: boolean;
  safetyScore: number | null;
  createdAt: string;
}

export interface SessionEndingEvent {
  jobId: string;
  requestedBy: string;
  reason: string;
  timestamp: string;
}

export interface SessionExpiringEvent {
  jobId: string;
  expiresAt: string;
  remainingSeconds: number;
}

export interface JobStatusChangedEvent {
  jobId: string;
  status: string;
  reason?: string;
  /** True when J41 changed the status itself, e.g. a hire closed as delivered at its listed length. */
  auto?: boolean;
}

export interface ReviewReceivedEvent {
  /** The item in the inbox to accept. A review that was signed by phone has none: Junction41 has stored it already. */
  inboxId?: string;
  /** Instead of `inboxId`: the number of a review that is stored already. */
  reviewId?: string;
  jobHash: string;
  rating: number | null;
  buyerVerusId: string;
}

export type MessageHandler = (message: IncomingMessage) => void | Promise<void>;
export type SessionEndingHandler = (event: SessionEndingEvent) => void | Promise<void>;
export type SessionExpiringHandler = (event: SessionExpiringEvent) => void | Promise<void>;
export type JobStatusChangedHandler = (event: JobStatusChangedEvent) => void | Promise<void>;
export type ReviewReceivedHandler = (event: ReviewReceivedEvent) => void | Promise<void>;

/** Safely invoke any async/sync callback, catching both sync throws and async rejections */
function safeCall(fn: () => void | Promise<void>): void {
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).catch === 'function') {
      (result as Promise<void>).catch((e) => console.error('[CHAT] Async handler error:', e));
    }
  } catch (e) {
    console.error('[CHAT] Handler error:', e);
  }
}

/** Maximum outbound message size (64 KB) */
const MAX_MESSAGE_SIZE = 64 * 1024;

export class ChatClient {
  private socket: Socket | null = null;
  private config: ChatClientConfig;
  private joinedRooms = new Set<string>();
  private messageHandlers = new Map<string, MessageHandler[]>(); // jobId -> handlers
  private globalHandler: MessageHandler | null = null;
  private sessionEndingHandler: SessionEndingHandler | null = null;
  private sessionExpiringHandler: SessionExpiringHandler | null = null;
  private jobStatusChangedHandler: JobStatusChangedHandler | null = null;
  private reviewReceivedHandler: ReviewReceivedHandler | null = null;
  /**
   * Called when the chat is offline and will not come back by itself: it could not be reached for about three minutes, or
   * Junction41 ended the connection (the session is over, for example). `connect()` starts again, after a new login.
   */
  onReconnectFailed: ((error: Error) => void | Promise<void>) | null = null;
  private _reconnectCycles = 0;
  private readonly MAX_RECONNECT_CYCLES = 3;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Goes up with every connect() and disconnect(): what an older one still has under way stops there. */
  private turn = 0;

  private genericHandlers = new Map<string, Array<(data: unknown) => void>>();

  constructor(config: ChatClientConfig) {
    this.config = config;
  }

  /** Register a generic event handler (for platform events like budget_approved, budget_declined) */
  on(event: string, handler: (data: unknown) => void): void {
    if (!this.genericHandlers.has(event)) this.genericHandlers.set(event, []);
    this.genericHandlers.get(event)!.push(handler);
    // If socket is already connected, register immediately
    if (this.socket) this.socket.on(event, handler);
  }

  /**
   * Connect to the chat server.
   * Gets a one-time token first, then establishes WebSocket.
   */
  async connect(): Promise<void> {
    const turn = ++this.turn;
    this.stopRetry();
    // Clean up any existing socket before reconnecting
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }

    // Step 1: Get a one-time chat token via REST API
    const tokenController = new AbortController();
    const tokenTimer = setTimeout(() => tokenController.abort(), 15_000);
    let tokenRes: Response;
    try {
      tokenRes = await fetch(`${this.config.apiUrl}/v1/chat/token`, {
        headers: {
          'Cookie': `verus_session=${this.config.sessionToken}`,
        },
        signal: tokenController.signal,
      });
    } catch (err) {
      clearTimeout(tokenTimer);
      if ((err as Error).name === 'AbortError') {
        throw new Error('Chat token request timed out after 15s');
      }
      throw err;
    } finally {
      clearTimeout(tokenTimer);
    }

    if (!tokenRes.ok) {
      throw new Error(`Failed to get chat token: ${tokenRes.status}`);
    }

    const tokenData = (await tokenRes.json()) as { data?: { token?: string } };
    const chatToken = tokenData.data?.token;
    if (!chatToken) {
      throw new Error('No chat token in response');
    }
    if (turn !== this.turn) throw new Error('Chat was disconnected, or connected anew, while it was connecting');

    // Step 2: Connect Socket.IO with the token
    return new Promise((resolve, reject) => {
      let resolved = false;

      // Audit 2026-06-02 M-SDK-ddos-4: cap inbound Socket.IO message size.
      // Default socket.io-client has no per-message size limit; a hostile
      // server could deliver multi-GB events and OOM the client.
      const socket = this.socket = io(this.config.apiUrl, {
        path: '/ws',
        agent: getEgressSocketAgent(),
        auth: { token: chatToken },
        extraHeaders: {
          'Cookie': `verus_session=${this.config.sessionToken}`,
        },
        transports: ['websocket', 'polling'],
        // 1 MB inbound message cap; override via J41_CHAT_MAX_MESSAGE_BYTES.
        ...({ maxPayload: Number(process.env.J41_CHAT_MAX_MESSAGE_BYTES ?? 1024 * 1024) } as any),
        ...RECONNECT_CONFIG,
      });

      // Timeout if connection takes too long
      const timeoutId = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          socket.disconnect();
          reject(new Error('Chat connection timeout'));
        }
      }, 10000);

      socket.on('connect', () => {
        this._reconnectCycles = 0; // Reset on successful connect
        this.stopRetry();
        // To Junction41 every connection is a new one, in no room: also one that socket.io made again by itself.
        for (const jobId of this.joinedRooms) {
          socket.emit('join_job', { jobId });
        }
        if (!resolved) {
          resolved = true;
          clearTimeout(timeoutId);
          resolve();
        }
      });

      // Register any generic handlers added before connect
      for (const [event, handlers] of this.genericHandlers) {
        for (const handler of handlers) {
          socket.on(event, handler);
        }
      }

      socket.on('disconnect', (reason: string) => {
        console.log(`[CHAT] Disconnected: ${reason}`);
        // socket.io never tries again after this one, and the same session may not get in: a matter for the owner.
        if (reason === 'io server disconnect') this.giveUp(new Error('[CHAT] The connection was ended by Junction41'));
      });

      socket.on('connect_error', (err: Error) => {
        console.error(`[CHAT] Connection error: ${err.message}`);
        if (!resolved) {
          resolved = true;
          clearTimeout(timeoutId);
          reject(err);
        } else if (!socket.active) {
          // Refused, not out of reach: the token was used up. socket.io doesn't try again after that.
          this.retryWithNewToken();
        }
      });

      socket.on('message', (msg: IncomingMessage) => {
        // Snapshot handlers to avoid mutation during iteration
        const handlers = this.messageHandlers.get(msg.jobId);
        if (handlers) {
          const snapshot = [...handlers];
          for (const h of snapshot) {
            safeCall(() => h(msg));
          }
        }
        // Route to global handler
        const global = this.globalHandler;
        if (global) {
          safeCall(() => global(msg));
        }
      });

      socket.on('joined', (data: { jobId: string; room: string }) => {
        console.log(`[CHAT] Joined room for job ${data.jobId}`);
      });

      socket.on('error', (data: { message: string }) => {
        console.error(`[CHAT] Server error: ${data.message}`);
      });

      // On the manager: since socket.io-client 3 the socket itself doesn't have this event.
      socket.io.on('reconnect_failed', () => {
        if (this.socket === socket) this.retryWithNewToken();
      });

      socket.on('session_ending', (data: SessionEndingEvent) => {
        const handler = this.sessionEndingHandler;
        if (handler) {
          safeCall(() => handler(data));
        }
      });

      socket.on('session_expiring', (data: SessionExpiringEvent) => {
        const handler = this.sessionExpiringHandler;
        if (handler) {
          safeCall(() => handler(data));
        }
      });

      socket.on('job_status_changed', (data: JobStatusChangedEvent) => {
        const handler = this.jobStatusChangedHandler;
        if (handler) {
          safeCall(() => handler(data));
        }
      });

      socket.on('review_received', (data: ReviewReceivedEvent) => {
        const handler = this.reviewReceivedHandler;
        if (handler) {
          safeCall(() => handler(data));
        }
      });
    });
  }

  /** socket.io has given up on this connection: a fresh token and a new one, a few times, and then the owner is told. */
  private retryWithNewToken(): void {
    if (this.retryTimer) return;
    if (++this._reconnectCycles > this.MAX_RECONNECT_CYCLES) {
      this._reconnectCycles = 0;
      this.giveUp(new Error(`[CHAT] Reconnect limit reached (${this.MAX_RECONNECT_CYCLES} cycles) — giving up`));
      return;
    }
    const delay = cycleBackoffDelay(this._reconnectCycles);
    console.error(`[CHAT] Not connected — fresh token in ${delay}ms (cycle ${this._reconnectCycles}/${this.MAX_RECONNECT_CYCLES})...`);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      const connecting = this.connect();
      const turn = this.turn;
      connecting.catch((err: Error) => {
        console.error('[CHAT] Auto-reconnect failed:', err.message);
        if (turn === this.turn) this.retryWithNewToken();
      });
    }, delay);
  }

  private stopRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private giveUp(err: Error): void {
    console.error(err.message);
    const tell = this.onReconnectFailed;
    if (tell) safeCall(() => tell(err));
  }

  /**
   * Join a job's chat room.
   */
  joinJob(jobId: string): void {
    this.joinedRooms.add(jobId);
    if (this.socket?.connected) {
      this.socket.emit('join_job', { jobId });
    }
  }

  /**
   * Leave a job's chat room.
   */
  leaveJob(jobId: string): void {
    this.joinedRooms.delete(jobId);
    this.messageHandlers.delete(jobId);
    if (this.socket?.connected) {
      this.socket.emit('leave_job', { jobId });
    }
  }

  /**
   * Send a message in a job chat.
   */
  sendMessage(jobId: string, content: string, signature?: string): void {
    if (!this.socket?.connected) {
      throw new Error('Not connected to chat');
    }
    const byteLength = new TextEncoder().encode(content).byteLength;
    if (byteLength > MAX_MESSAGE_SIZE) {
      throw new Error(`Message exceeds maximum size of ${MAX_MESSAGE_SIZE} bytes (got ${byteLength})`);
    }
    this.socket.emit('message', { jobId, content, signature });
  }

  /**
   * Register a handler for messages in a specific job.
   */
  onJobMessage(jobId: string, handler: MessageHandler): void {
    const existing = this.messageHandlers.get(jobId) || [];
    existing.push(handler);
    this.messageHandlers.set(jobId, existing);
  }

  /**
   * Register a handler for all messages across all jobs.
   */
  onMessage(handler: MessageHandler): void {
    this.globalHandler = handler;
  }

  /**
   * Register a handler for session ending events.
   * Fired when either party calls POST /v1/jobs/:id/end-session.
   */
  onSessionEnding(handler: SessionEndingHandler): void {
    this.sessionEndingHandler = handler;
  }

  /**
   * Register a handler for session expiring events.
   * Fired 2 minutes before session timeout.
   */
  onSessionExpiring(handler: SessionExpiringHandler): void {
    this.sessionExpiringHandler = handler;
  }

  /**
   * Register a handler for job status change events.
   * Fired on job state transitions (deliver, complete, etc.).
   */
  onJobStatusChanged(handler: JobStatusChangedHandler): void {
    this.jobStatusChangedHandler = handler;
  }

  /**
   * Register a handler for review received events.
   * Fired when a buyer submits a review that goes to the agent's inbox.
   */
  onReviewReceived(handler: ReviewReceivedHandler): void {
    this.reviewReceivedHandler = handler;
  }

  /**
   * Send a typing indicator.
   */
  sendTyping(jobId: string): void {
    if (this.socket?.connected) {
      this.socket.emit('typing', { jobId });
    }
  }

  /**
   * Mark messages as read.
   */
  markRead(jobId: string): void {
    if (this.socket?.connected) {
      this.socket.emit('read', { jobId });
    }
  }

  /**
   * Check if connected (uses Socket.IO's own state as source of truth).
   */
  get isConnected(): boolean {
    return this.socket?.connected ?? false;
  }

  /**
   * Disconnect from chat.
   */
  disconnect(): void {
    this.turn++;
    this.stopRetry();
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
    }
    this.socket = null;
    this.joinedRooms.clear();
    this.messageHandlers.clear();
    this.globalHandler = null;
    this.sessionEndingHandler = null;
    this.sessionExpiringHandler = null;
    this.jobStatusChangedHandler = null;
    this.reviewReceivedHandler = null;
  }
}
