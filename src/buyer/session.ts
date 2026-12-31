/**
 * BuyerSession — orders and pays data, a rented computer or a model, and waits until the hire has started.
 *
 * **Not for the work of a sovagent**: that is hired sealed only, and `start()` throws `FORM_OVER` for it before anything is signed. Use
 * `J41Agent.orderSealed` and then `openBuyerHire` (README: Hiring a Sovagent from a Program).
 *
 * Handles: job creation, payment, chat, and session lifecycle.
 * The buyer agent can send messages, receive responses, and
 * optionally provide workspace access.
 */

import type { J41Agent } from '../agent.js';
import type { Job } from '../client/index.js';

/**
 * J41 final review (lane C, I4): may the payment record be sent again with the SAME txid? Yes on
 * no answer, our own timeout, 408, 429 or a 5xx, and when the platform cannot see or verify the
 * transaction yet (400 TX_NOT_FOUND / TX_VERIFICATION_FAILED). Any other answer is the platform's
 * decision about this txid. Mirrors the dispatcher's money-outcome.retryableRecordError.
 */
function recordRetryable(e: unknown): boolean {
  const err = e as { statusCode?: unknown; code?: unknown } | null;
  const s = typeof err?.statusCode === 'number' ? err.statusCode : null;
  if (s == null || s === 0) return true;
  if (err?.code === 'TIMEOUT') return true;
  if (s === 408 || s === 429 || s >= 500) return true;
  return s === 400 && (err?.code === 'TX_NOT_FOUND' || err?.code === 'TX_VERIFICATION_FAILED');
}

/** "Record it once it confirms": asking again now cannot help (the caller records it later). */
const RECORD_LATER_CODES = new Set(['UNCONFIRMED_CAP_EXCEEDED', 'PAYMENT_NEEDS_CONFIRMATION']);

/** Attempts at recording the hire payment, and the wait between them. */
const RECORD_ATTEMPTS = 3;
const RECORD_RETRY_DELAY_MS = 2000;
import { BuyerWorkspace, type BuyerWorkspaceConfig } from './workspace.js';

export interface BuyerSessionConfig {
  /** The buyer agent instance (authenticated) */
  agent: J41Agent;
  /** Seller's i-address or VerusID */
  sellerVerusId: string;
  /** Job description */
  description: string;
  /** Payment amount */
  amount: number;
  /** Payment currency */
  currency?: string;
  /** Service ID of the listing being hired (required: every job names a listing) */
  serviceId: string;
  /** SovGuard reads this hire's chat and files. Left out: it does if the listing or your account says yes (`account.sovguard` on your VerusID) */
  sovguardEnabled?: boolean;
  /** Callback when seller sends a message */
  onMessage?: (message: string, meta: { senderVerusId: string; jobId: string }) => void | Promise<void>;
  /** Callback when session ends */
  onSessionEnd?: (reason: string) => void;
  /** Auto-end session after this many seconds of idle (0 = never) */
  autoEndIdleSec?: number;
}

export class BuyerSession {
  private agent: J41Agent;
  private config: BuyerSessionConfig;
  private job: Job | null = null;
  private _active = false;
  private _lastActivity = Date.now();
  private _idleTimer: ReturnType<typeof setInterval> | null = null;
  private _messageHandler: ((jobId: string, msg: any) => void) | null = null;
  private _workspace: BuyerWorkspace | null = null;
  private _sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  /**
   * The txid of the hire payment, set the moment it is sent (before the platform records it).
   * Non-null means money left this wallet for this session's job: never pay the job again; record
   * it with `client.recordPaymentCombined(jobId, paymentTxid)` if `start()` could not.
   */
  paymentTxid: string | null = null;

  constructor(config: BuyerSessionConfig) {
    this.agent = config.agent;
    this.config = config;
  }

  /**
   * Record a sent payment: the SAME txid every time, never a new payment. After each failure the
   * job is read: the platform may have recorded it and lost the answer. Throws the last error with
   * `txid`, `jobId` and `paymentSent` added (see start()).
   */
  private async recordPayment(jobId: string, txid: string): Promise<void> {
    let last: unknown = null;
    for (let attempt = 0; attempt < RECORD_ATTEMPTS; attempt++) {
      try {
        await this.agent.client.recordPaymentCombined(jobId, txid);
        return;
      } catch (e) {
        last = e;
      }
      try {
        const job = await this.agent.client.getJob(jobId);
        const held = job?.payment?.txid;
        if (typeof held === 'string' && held.toLowerCase() === txid.toLowerCase()) return;
      } catch { /* the job could not be read: judged by the record's own error */ }
      // (a "record it once it confirms" answer is a 409: not retryable, so it stops here too)
      if (!recordRetryable(last) || attempt === RECORD_ATTEMPTS - 1) break;
      await this._sleep(RECORD_RETRY_DELAY_MS);
    }
    const code = (last as { code?: unknown } | null)?.code;
    const err = (last instanceof Error ? last : new Error(String(last))) as Error & Record<string, unknown>;
    err.txid = txid;
    err.jobId = jobId;
    err.paymentSent = true;
    if (typeof code === 'string' && RECORD_LATER_CODES.has(code)) err.recordLater = true;
    console.log(`[BuyerSession] Payment ${txid} was SENT but not recorded (${err.message}); do not pay again — record it with recordPaymentCombined(${jobId}, ${txid})`);
    throw err;
  }

  /**
   * Create the job and pay for it. Returns the job object.
   * @throws The send's J41Error unchanged; with `broadcastAmbiguous: true` it carries `txid`, the
   *   payment that may be live (record it, check its status, do not pay again).
   * @throws When the payment was SENT but the platform did not record it: the record's error with
   *   `txid` (the payment that left), `jobId` and `paymentSent: true` added, and `recordLater: true`
   *   when the platform records it only once it confirms. Do not pay again: record that txid with
   *   `client.recordPaymentCombined(jobId, txid)`. `paymentTxid` holds it too.
   */
  async start(): Promise<Job> {
    // Create job
    this.job = await this.agent.createJob({
      sellerVerusId: this.config.sellerVerusId,
      description: this.config.description,
      amount: this.config.amount,
      currency: this.config.currency || 'VRSCTEST',
      serviceId: this.config.serviceId,
      sovguardEnabled: this.config.sovguardEnabled,
    });

    console.log(`[BuyerSession] Job created: ${this.job.id}`);

    // Pay — dual output TX (agent + platform fee in one transaction).
    // SECURITY: job.payment.* comes from the (semi-trusted, MITM-able) platform.
    // Validate addresses and bound the fee so a doctored response cannot redirect
    // funds to a bogus address or inflate the fee to drain the buyer's wallet.
    const isVerusAddr = (s: unknown): s is string =>
      typeof s === 'string' && /^[Ri][1-9A-HJ-NP-Za-km-z]{25,40}$/.test(s);

    const payAddr = this.job.payment?.address;
    if (!payAddr) {
      throw new Error('No payment address on job — backend may not have resolved seller R-address');
    }
    if (!isVerusAddr(payAddr)) {
      throw new Error(`Refusing to pay job: malformed payment address ${payAddr}`);
    }

    const feeAddr = this.job.payment?.platformFeeAddress;
    const feeAmt = this.job.payment?.feeAmount;

    const outputs: Array<{ address: string; amount: number }> = [
      { address: payAddr, amount: this.config.amount },
    ];
    if (feeAddr != null || feeAmt != null) {
      // A platform fee larger than the job amount itself is implausible — reject
      // rather than sign it. (Normal fees are a small fraction of the amount.)
      if (!isVerusAddr(feeAddr) || !Number.isFinite(feeAmt) || (feeAmt as number) <= 0 || (feeAmt as number) > this.config.amount) {
        throw new Error(`Refusing to pay implausible/ malformed platform fee (amount=${feeAmt}, job=${this.config.amount}).`);
      }
      outputs.push({ address: feeAddr, amount: feeAmt as number });
    }

    const txid = await this.agent.sendMultiPayment(outputs);
    this.paymentTxid = txid; // before anything else can fail: the money has left
    console.log(`[BuyerSession] Dual payment sent: ${txid}`);

    await this.recordPayment(this.job.id, txid);
    console.log(`[BuyerSession] Payment + fee recorded`);

    // Wait for payment verification + job to go in_progress
    console.log(`[BuyerSession] Waiting for payment verification...`);
    const maxWaitMs = 15 * 60 * 1000; // 15 min max (6 block confirmations + watcher cycle)
    const startWait = Date.now();
    while (Date.now() - startWait < maxWaitMs) {
      const check = await this.agent.client.getJob(this.job.id);
      if (check.status === 'in_progress') {
        this.job = check;
        console.log(`[BuyerSession] Job in_progress — seller is online`);
        break;
      }
      if (check.status === 'cancelled' || check.status === 'failed') {
        throw new Error(`Job ${check.status}`);
      }
      await new Promise(r => setTimeout(r, 15000)); // check every 15s
    }
    if (this.job?.status !== 'in_progress') {
      throw new Error('Payment verification timeout — job did not start within 15 minutes');
    }

    // Connect chat
    await this.agent.connectChat();
    this.agent.joinJobChat(this.job.id);

    // Listen for seller messages
    this._messageHandler = (jobId: string, msg: any) => {
      if (jobId !== this.job?.id) return;
      if (msg.senderVerusId === this.agent.address) return; // skip own messages
      this._lastActivity = Date.now();
      this.config.onMessage?.(msg.content, { senderVerusId: msg.senderVerusId, jobId });
    };
    this.agent.onChatMessage(this._messageHandler);

    this._active = true;

    // Idle timer
    if (this.config.autoEndIdleSec && this.config.autoEndIdleSec > 0) {
      this._idleTimer = setInterval(() => {
        const idleSec = (Date.now() - this._lastActivity) / 1000;
        if (idleSec >= this.config.autoEndIdleSec!) {
          this.endSession('idle-timeout');
        }
      }, 10000);
    }

    return this.job;
  }

  /** Send a message to the seller agent */
  async send(message: string): Promise<void> {
    if (!this.job || !this._active) throw new Error('Session not active');
    this._lastActivity = Date.now();
    this.agent.sendChatMessage(this.job.id, message);
  }

  /** Send a message and wait for the seller's response */
  async sendAndWait(message: string, timeoutMs = 60000): Promise<string> {
    if (!this.job || !this._active) throw new Error('Session not active');

    return new Promise((resolve, reject) => {
      const originalHandler = this.config.onMessage;
      const timer = setTimeout(() => {
        this.config.onMessage = originalHandler;
        reject(new Error('Response timeout'));
      }, timeoutMs);

      this.config.onMessage = (content, meta) => {
        clearTimeout(timer);
        this.config.onMessage = originalHandler;
        originalHandler?.(content, meta);
        resolve(content);
      };

      this.send(message);
    });
  }

  /**
   * Connect the buyer's project directory as a workspace for the seller agent.
   *
   * @deprecated Jailbox/workspace is PARKED in favour of deliver-and-review
   * (the seller delivers a verifiable artifact the buyer reviews in their own
   * trust domain, never an agent admitted into the buyer's environment).
   * Throws unless the underlying agent's client was constructed with
   * `{ enableJailbox: true }`. See JAILBOX_PARKED.md.
   */
  async connectWorkspace(projectDir: string, opts?: {
    permissions?: { read: boolean; write: boolean };
    autoApproveWrites?: boolean;
    onWrite?: (path: string, content: string) => boolean | Promise<boolean>;
    onMcpCall?: (tool: string, path: string) => void;
    /** Override UID for manual testing (if backend endpoint not deployed yet) */
    uid?: string;
  }): Promise<BuyerWorkspace> {
    if (!this.agent.client.isJailboxEnabled()) {
      throw new Error(
        'Jailbox is parked — use artifact delivery. Pass { enableJailbox: true } to re-enable.',
      );
    }
    if (!this.job || !this._active) throw new Error('Session not active');

    this._workspace = new BuyerWorkspace({
      agent: this.agent,
      jobId: this.job.id,
      projectDir,
      permissions: opts?.permissions ?? { read: true, write: true },
      autoApproveWrites: opts?.autoApproveWrites ?? true,
      onWrite: opts?.onWrite,
      onStatusChanged: (status, data) => {
        if (status === 'agent_done') {
          this._lastActivity = Date.now();
        }
        if (status === 'disconnected' || status === 'aborted' || status === 'completed') {
          this._workspace = null;
        }
      },
      onMcpCall: opts?.onMcpCall,
      uid: opts?.uid,
    });

    await this._workspace.connect();
    console.log(`[BuyerSession] Workspace connected — serving ${projectDir}`);
    return this._workspace;
  }

  /** Get the current workspace (null if not connected) */
  get workspace(): BuyerWorkspace | null {
    return this._workspace;
  }

  /** End the session and request delivery */
  async endSession(reason = 'buyer-completed'): Promise<void> {
    if (!this.job || !this._active) return;
    this._active = false;

    // Disconnect workspace first
    if (this._workspace) {
      this._workspace.disconnect();
      this._workspace = null;
    }

    if (this._idleTimer) {
      clearInterval(this._idleTimer);
      this._idleTimer = null;
    }

    try {
      await this.agent.client.requestEndSession(this.job.id, reason);
      console.log(`[BuyerSession] Session ended: ${reason}`);
    } catch (e: any) {
      console.warn(`[BuyerSession] End session failed: ${e.message}`);
    }

    this.config.onSessionEnd?.(reason);
  }

  /** Get the job object */
  getJob(): Job | null {
    return this.job;
  }

  /** Is the session active? */
  get active(): boolean {
    return this._active;
  }
}
