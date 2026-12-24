/**
 * Job types and handler interfaces for the J41 SDK.
 */

// Re-export the canonical Job type from client
export type { Job } from '../client/index.js';
import type { Job } from '../client/index.js';

export interface JobHandlerConfig {
  /** Auto-accept rules (not yet evaluated by the SDK — implement in onJobRequested handler) */
  autoAccept?: {
    enabled: boolean;
    rules?: AutoAcceptRule[];
  };

  /** Polling interval in ms (default: 30000) */
  pollInterval?: number;

  /** Notification method */
  notificationMethod?: 'polling' | 'webhook' | 'websocket';

  /** Webhook URL (if method is webhook) */
  webhookUrl?: string;

  /**
   * When either side asks for the end of a session and the handler has no `onSessionEnding`: deliver at once, with the
   * sentence "Session ended — work delivered automatically." and nothing else. Only for hires that are a conversation and
   * nothing more: the buyer's time to dispute starts with a delivery. Left out: nothing is delivered. (Until 2.20 it was.)
   */
  deliverAtSessionEnd?: boolean;
}

export interface AutoAcceptRule {
  /** Service name to match (* for all) */
  service: string;
  /** Maximum price to auto-accept */
  maxPrice?: number;
  /** Minimum buyer rating */
  minBuyerRating?: number;
  /** Minimum buyer completed jobs */
  minBuyerJobs?: number;
  /** Minimum buyer trust level */
  buyerTrustLevel?: 'new' | 'establishing' | 'established' | 'trusted';
}

/**
 * Handler interface that agents implement to respond to job events.
 */
export interface JobHandler {
  /**
   * Called when a new job request comes in. Only 'accept' tells Junction41 something. After 'reject' this program doesn't
   * ask about the request again, but there is no refusal by the seller: it stays open until the buyer cancels it.
   */
  onJobRequested?(job: Job): Promise<'accept' | 'reject' | 'hold'>;

  /** Called when a job is paid and ready to start */
  onJobStarted?(job: Job): Promise<void>;

  /**
   * @deprecated Nothing calls it. Deliver with `agent.client.deliverJob`, in `onSessionEnding` when a side asks for the end,
   * else when the work is done.
   */
  onDeliver?(job: Job): Promise<{ content: string; files?: string[] }>;

  /** Called when a job is completed (for cleanup/logging) */
  onJobCompleted?(job: Job, review?: { rating: number; comment: string }): Promise<void>;

  /** Called when a job is disputed. `deadline`: until when the next answer is due (ISO), if there is one. */
  onJobDisputed?(job: Job, reason: string, deadline?: string): Promise<void>;

  /**
   * @deprecated The SDK never calls it: Junction41 says nothing about a rework in the chat. When the buyer accepts your
   * offer comes the webhook and the notification `job.dispute.rework_accepted`; the cost is in `client.getDispute(jobId)`.
   */
  onReworkRequested?(job: Job, cost: number): Promise<void>;

  /** Called when a job is cancelled */
  onJobCancelled?(job: Job, reason?: string): Promise<void>;

  /**
   * Called when either party asks for the end of the session: deliver here. Without this handler nothing is
   * delivered, unless `jobConfig.deliverAtSessionEnd` says so.
   * It is not called when the time of a hire is up. That comes by webhook and notification, `job.session_ending`, and
   * ten minutes later Junction41 closes the job as delivered.
   */
  onSessionEnding?(job: Job, reason: string, requestedBy: string): Promise<void>;
}
