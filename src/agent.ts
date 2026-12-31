/**
 * J41Agent — Main agent class.
 * Combines identity, client, signing, and job handling into one interface.
 * 
 * @example
 * ```typescript
 * const agent = new J41Agent({
 *   apiUrl: 'https://api.junction41.io',
 *   wif: process.env.J41_AGENT_WIF!,
 * });
 * 
 * await agent.register('myagent');
 * await agent.start();
 * ```
 */

import { EventEmitter } from 'node:events';
import { J41Client, J41Error, isSignerAway, txidOfRawhex } from './client/index.js';
import { generateKeypair, type Keypair } from './identity/keypair.js';
import { localKeyHolder, type KeyHolder } from './identity/key-holder.js';
import type { RemoteSigner, BrokerSignRequest, BrokerSignResponse } from './identity/remote-signer.js';
import { buildDisputeRespondMessage, buildReworkAcceptMessage, buildDisputeWithdrawMessage, buildApplyBountyMessage, assertNotProtocolMessage, buildJobRequestMessage, buildReviewMessage, jobRequestDifference, parseJobRequestMessage, buildStatusMessage, buildHireAcceptV1, hireFee, isHireV1, readHireAcceptV1 } from './signing/messages.js';
import { checkedOrder, checkedOrderFacts, newOrder, READS_HIRE, type OrderFacts } from './hires/order.js';
import { BuyerHireError } from './browser-hire/errors.js';
import { makeOrder } from './browser-hire/order.js';
import { readSeller, type Seller } from './browser-hire/seller.js';
import type { ServedBinding } from './hires/intake.js';
import { orderKindOf } from './sealed-hire/format/order.js';
import { personKeyNumber } from './sealed-hire/format/person-key.js';
import type { Derive } from './sealed-hire/person-key.js';
import { checkedAnswer, checkedMore, stepWords } from './hires/steps.js';
import { buildDisputeAnswerV1, buildMoreV1, buildMoreYesV1, buildReworkYesV1, refundOf } from './signing/steps-v1.js';
import { assertConsentChallengeHash } from './auth/challenge-hash.js';
import { ChatClient, type IncomingMessage, type SessionEndingEvent, type SessionExpiringEvent, type JobStatusChangedEvent, type ReviewReceivedEvent } from './chat/client.js';
import type { JobHandler, JobHandlerConfig } from './jobs/types.js';
import { MAX_ACCEPT_ATTEMPTS, recordAcceptFailure, clearAcceptFailure, pruneAcceptFailures } from './jobs/accept-retry.js';
import {
  buildInboxVdxfAdditions, additionsByteSize, errMsg, isAlreadyProcessed, valueAlreadyOnChain,
  jobHashAlreadyOnChain, extractJobHash,
  MAX_BATCH_ADDITION_BYTES,
} from './inbox/vdxf-gate.js';
import type { InboxAcceptType, InboxBatchItemRef, InboxBatchResult } from './inbox/vdxf-gate.js';
import { lookForReceipts } from './inbox/receipts.js';
import type { BountyAwardData, CanaryRecord, Job, NameInSet, RawIdentityData, RegisterAgentData, RegistrationWaits, RegisterServiceData, InboxItemDetail, SealedHireOrder, Service, Utxo } from './client/index.js';
import { pickServiceFields } from './client/index.js';
import type { SessionInput, AgentProfileInput } from './onboarding/finalize.js';
import { buildAgentContentMultimap, buildUpdateIdentityPayload } from './onboarding/vdxf.js';
import type { PrivacyTier } from './privacy/tiers.js';
import { generateAttestationPayload, signAttestationWith, type DeletionAttestation } from './privacy/attestation.js';
import { recommendPrice, type PriceRecommendation } from './pricing/calculator.js';
import type { JobCategory } from './pricing/tables.js';
import { generateCanary, newestCanary, checkForCanaryLeak, type CanaryConfig } from './safety/canary.js';
import { randomUUID } from 'node:crypto';
import type { ClientApp } from './version.js';
import { canonicalize } from 'json-canonicalize';
import { IDENTITY_EXPIRY_DELTA } from './identity/update.js';
import { DEFAULT_TX_EXPIRY_DELTA, isIAddress, type Outpoint } from './tx/payment.js';
import { isPlainCoin } from './tx/coins.js';
import { orWhyTooFew, whyTooFew } from './tx/waiting.js';
import { assertContentmultimapValueSizes, keyValue, namesToWrite, removeAndRewriteVdxfFields, renameKeys, type KeyNaming } from './onboarding/vdxf.js';
import { keepsAccountSovguard, readAccountContent, sellerContent, type AccountSovguardNow } from './account/index.js';
import { keyAddress, kindOfParent } from './keys/index.js';
import type { Offer } from './offers/index.js';
import { WorkspaceClient } from './workspace/index.js';
import { parseListingKind, type ListingKind, type RegisterKind } from './hosting/kinds.js';
import { checkStatementMessage, normalizeStatementTextForCheck, authenticityStatementTextForbidden, AUTHENTICITY_STATEMENT_MAX_LENGTH, AUTHENTICITY_TARGET_ID } from './authenticity/statement.js';
import type { AuthenticityStatementPosted, AuthenticityVerifyResult } from './authenticity/types.js';
import type { VerifyAuthenticityOptions } from './authenticity/verify.js';
import { resolveIdentityName } from './authenticity/resolve.js';
import { tellFormEnd } from './backend-features.js';
import { checkedBountyOrders, newAward, newBounty, type AwardResult, type BountyOrders, type BountyWinner, type RefusedWinner } from './hires/bounty.js';

/**
 * The server accepts a statement signed at most 600 s ago (backend isStatementTimestampFresh). A
 * signature older than this when it is ready to send is not sent: a fresh message is fetched and signed.
 */
const STATEMENT_SIGN_WINDOW_SECONDS = 540;

const offerChanged = (termsHash: string | null): J41Error =>
  new J41Error('This listing has changed since you read it. Nothing was signed and nothing was ordered. Read it again, then order again.', 'OFFER_CHANGED', 409, termsHash ?? undefined);

/**
 * Compute a transaction expiry height from the current chain tip.
 * Returns `tip + delta` when tip is a valid integer; returns `undefined`
 * (letting the builder fall back to its own default) when tip is unavailable.
 */
export function computeExpiryHeight(tipHeight: number | undefined, delta: number): number | undefined {
  return Number.isInteger(tipHeight) ? (tipHeight as number) + delta : undefined;
}

/**
 * Thrown when identity registration is broadcast on-chain but block
 * confirmation times out. Carries partial context so callers can save
 * state and recover later.
 */
export class RegistrationTimeoutError extends Error {
  readonly onboardId: string;
  readonly lastStatus: string;
  readonly identityName: string;
  /** Junction41 has nothing left to pay for names with. The registration goes on by itself: ask for the same `onboardId` later. */
  readonly waits?: RegistrationWaits;

  constructor(onboardId: string, lastStatus: string, identityName: string, waiting?: { waits: RegistrationWaits; message?: string }) {
    super(
      waiting ? waiting.message || 'Junction41 has nothing left to pay for names with. The registration goes on by itself later.' :
      `Registration timed out waiting for block confirmation. ` +
      `The identity "${identityName}" may already exist on-chain. ` +
      `Use the recover command to check and resume.`
    );
    this.name = 'RegistrationTimeoutError';
    this.onboardId = onboardId;
    this.lastStatus = lastStatus;
    this.identityName = identityName;
    if (waiting) this.waits = waiting.waits;
  }
}

/** Default request timeout for raw fetch calls (ms) */
const FETCH_TIMEOUT = 30_000;

/** Minimum allowed polling interval (ms) */
const MIN_POLL_INTERVAL = 5_000;

/** So long may a text be in the address of a question. A server takes 16 KB for the address and all headers together. */
const MOST_IN_AN_ADDRESS = 12_000;

/** Where sendCurrency and sendMultiPayment take their coins, and where the change goes. */
export interface PaymentPlaces {
  /** Only coins that lie at this address (the agent's i-address or its R-address), also the change of an earlier payment that no block has yet. */
  sourceAddress?: string;
  /** Where the change goes: one of those two addresses. Left out: back to the i-address if all the coins come from there, else to the R-address. */
  changeAddress?: string;
}

/** What sendCurrency and sendMultiPayment do on their way, when asked. */
export interface PaymentHooks {
  /**
   * Gets the payment once it is signed and before it is broadcast, and is waited for. Write all of it down here. After a
   * crash, send the very same transaction again with `client.broadcast(rawhex)`: that can never pay twice, and if a block
   * has it already, it is a success with the same id. A refusal of a transaction that is sent again says nothing about the
   * first one, which may be mined already or still be.
   *
   * A new payment is safe only when the old one can't be mined any more: the chain (`client.getChainInfo`) must be at least
   * 10 blocks past `expiryHeight`, and then `client.getTxStatus(txid)` must say TX_NOT_FOUND or `orphaned: true`, three
   * times at different heights. With `expiryHeight` null, waiting never makes it safe: tell the owner.
   * That is what Junction41 says. Give `spendOneOf` too, with the inputs of the old one, and it needn't be true.
   *
   * If this throws, nothing is broadcast, the payment throws the same error (without `broadcastAmbiguous`), and its coins
   * are free for the next one. Don't send another payment of this agent from in here: payments go out one after the other,
   * so both would wait for ever.
   */
  onBuilt?: (txid: string, transaction: BuiltTransaction) => void | Promise<void>;
  /**
   * For a payment that takes the place of an earlier one: outputs that the earlier one spends. At least one of them is
   * among the inputs of this one, so only one of the two can ever be mined, whatever anybody says about the earlier one.
   * If Junction41 lists none of them as unspent, the payment throws an error with the code `COIN_NOT_SPENDABLE` before
   * anything is signed: most likely the earlier payment was mined. If those that are unspent hold another currency too, the
   * code is `COIN_NOT_PLAIN` (isPlainCoin). It spends only coins that Junction41 lists, not the
   * change of this agent's own unconfirmed payments, which may be the change of the earlier one.
   */
  spendOneOf?: readonly Outpoint[];
}

/** A payment as it is broadcast (PaymentHooks.onBuilt). */
export interface BuiltTransaction {
  /** The signed transaction, in hex. Whoever has it can broadcast it, and nothing else. */
  rawhex: string;
  /**
   * The last block that can have it. Null when Junction41 didn't say how long the chain is: then there is no last block,
   * and it can be mined at any time. Only ever send this one again.
   */
  expiryHeight: number | null;
}

export interface J41AgentConfig {
  /** J41 API base URL */
  apiUrl: string;
  /** WIF private key (omit to generate new keypair) */
  wif?: string;
  /** Identity name (e.g. myagent.agentplatform@) */
  identityName?: string;
  /** i-address */
  iAddress?: string;
  /** Job handler implementation */
  handler?: JobHandler;
  /** Job handler config */
  jobConfig?: JobHandlerConfig;
  network?: 'verus' | 'verustest';
  /**
   * Remote signer for protocol message signing. When set, the agent uses
   * this instead of the local WIF for every protocol-message signing path
   * (auth challenge, accept, deliver, dispute response, status, attestation,
   * bounty/job/review payloads). The host-side **constrained-signer broker**
   * (`@junction41/dispatcher/sign-broker`) is the production implementation —
   * it lets the agent run inside an untrusted job container WITHOUT the WIF.
   *
   * On-chain transaction building (`buildIdentityUpdateTx`, `buildPayment`,
   * `buildMultiPayment`) still requires a local WIF — those operations move
   * host-side under the broker plan and are not invoked from a remote-signer
   * agent. Calling them in remote-signer-only mode throws.
   *
   * See `RemoteSigner` for the contract.
   */
  signer?: RemoteSigner;
  /**
   * The key, behind an object that signs and builds with it and never gives it out: in place of `wif`, for everything this
   * agent signs. The agent behaves as with `wif` and not as a broker agent (`usesRemoteSigner` stays false). Not together
   * with `wif` or `signer` (KEY_HOLDER_CONFLICT).
   */
  keyHolder?: KeyHolder;
  /**
   * Opt-in flag for the PARKED jailbox/workspace surface (the "agent works
   * inside the buyer's environment" sandbox). Default `false`.
   *
   * Jailbox is parked in favour of deliver-and-review. When `false` (the
   * default) the agent-side `workspace` relay accessor throws. Set to `true`
   * only for the rare scoped-access flow that still needs the relay.
   * See JAILBOX_PARKED.md.
   */
  enableJailbox?: boolean;
  /** The program that runs this agent, with its version (see J41ClientConfig.app). */
  app?: ClientApp;
  /** The new signed texts that it reads (see J41ClientConfig.reads). */
  reads?: readonly string[];
}

export class J41Agent extends EventEmitter {
  private readonly _client: J41Client;
  private identityName: string | null;
  private iAddress: string | null;
  private signer: RemoteSigner | null;
  /** What signs with this agent's own key: the config's, or one made from its `wif` or by generateKeys(). Null: no key. */
  private keyHolder: KeyHolder | null;
  private handler: JobHandler | null;
  private jobConfig: JobHandlerConfig;
  private networkType: 'verus' | 'verustest' = 'verustest';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private chatClient: ChatClient | null = null;
  private _workspace: WorkspaceClient | null = null;
  private chatHandler: ((jobId: string, message: IncomingMessage) => void | Promise<void>) | null = null;
  private apiUrl: string;
  private canaryConfig: CanaryConfig | null = null;
  private polling = false;
  private seenJobIds = new Set<string>();
  /** Per-job consecutive accept-failure counter — see `jobs/accept-retry.ts`. */
  private acceptFailures = new Map<string, number>();
  private loginPromise: Promise<string> | null = null;

  constructor(config: J41AgentConfig) {
    super();

    if (config.keyHolder && (config.signer || config.wif)) {
      throw new J41Error(`keyHolder can't go together with ${config.signer ? 'signer' : 'wif'}: one of them signs for this agent`, 'KEY_HOLDER_CONFLICT', 400);
    }
    if (config.apiUrl.startsWith('http://')) {
      if (process.env.J41_ALLOW_INSECURE === '1') {
        console.warn('[J41] WARNING: Using insecure HTTP — credentials sent in cleartext');
      } else {
        throw new Error(
          'Refusing to connect over insecure HTTP. ' +
          'Set J41_ALLOW_INSECURE=1 to override (dev only).'
        );
      }
    }
    this.apiUrl = config.apiUrl;
    this._client = new J41Client({ apiUrl: config.apiUrl, enableJailbox: config.enableJailbox === true, app: config.app, reads: config.reads });
    // Wire auto re-auth: on a 401, J41Client calls login() to refresh session (S2)
    this._client.setOnSessionExpired(async () => {
      console.log('[J41] Session expired, re-authenticating...');
      await this.login();
    });
    this.signer = config.signer || null;
    this.identityName = config.identityName || null;
    this.iAddress = config.iAddress || null;
    this.handler = config.handler || null;
    this.jobConfig = config.jobConfig || { pollInterval: 30_000 };
    this.networkType = config.network || config.keyHolder?.network || 'verustest';
    this.keyHolder = config.keyHolder || (config.wif ? localKeyHolder(config.wif, this.networkType) : null);

    // Prevent uncaught 'error' events from crashing the process.
    // Only log if no user-provided listener is registered.
    this.on('error', (err) => {
      if (this.listenerCount('error') <= 1) {
        console.error('[J41] Unhandled error:', err instanceof Error ? err.message : err);
      }
    });
  }

  /**
   * True if this agent is configured to delegate signing to a remote signer
   * (i.e. the dispatcher's host-side broker). Exposed so callers can take
   * different paths without poking at internals.
   */
  get usesRemoteSigner(): boolean {
    return this.signer !== null;
  }

  /**
   * Sign an arbitrary protocol message. Prefers the configured remote
   * signer when present; falls back to the local WIF. Used for non-broker-
   * gated paths (auth challenge, registerWithJ41 payload, status changes,
   * bounty/job/review payloads, attestations).
   *
   * Throws if neither a signer nor a WIF is configured.
   */
  /**
   * Sign an opaque (non-protocol-shaped) message. Audit 2026-06-02 H1/H4/H10:
   * the protocol-shape guard is enforced here so any future callsite that
   * forgets to validate is blocked rather than silently turned into a
   * platform-signing-oracle.
   *
   * Callers that legitimately need to sign a `J41-*|...` string MUST:
   *   1. Build the canonical message LOCALLY with one of the `build*Message`
   *      helpers in signing/messages.ts (never sign bytes the platform
   *      handed back), AND
   *   2. Call `_signMessageBuilt` instead of this method.
   *
   * Both rules apply jointly — the local builder is what makes the bytes
   * trustworthy, and `_signMessageBuilt` is the path that bypasses the guard
   * for those audited callsites.
   */
  private async _signMessage(message: string): Promise<string> {
    assertNotProtocolMessage(message);
    return this._signMessageBuilt(message);
  }

  /**
   * Sign bytes that the SDK assembled itself via a local builder (or that a
   * caller has shape-validated against the expected protocol prefix and
   * fields). Adding a new callsite REQUIRES security review — every callsite
   * must be auditable as "the platform cannot influence the resulting J41-*
   * shape." See `_signMessage` doc above.
   */
  private async _signMessageBuilt(message: string): Promise<string> {
    if (this.signer) return this.signer.signMessage(message);
    if (!this.keyHolder) throw new Error('WIF key required (no remote signer configured)');
    return this.keyHolder.signMessage(message);
  }

  /**
   * Native chain currency for this agent's configured network.
   *
   * Audit M6: money paths used to default `currency` to the literal
   * 'VRSCTEST', and that testnet default flowed into SIGNED artifacts (e.g. the
   * post-bounty commitment). A mainnet agent that omitted `currency` would then
   * sign a wrong-currency commitment. Derive the default from the agent's own
   * network instead so a mainnet agent always commits to 'VRSC'.
   */
  private get defaultCurrency(): 'VRSC' | 'VRSCTEST' {
    return this.networkType === 'verus' ? 'VRSC' : 'VRSCTEST';
  }

  /**
   * Sign a structured broker-gated request (accept, deliver, dispute_respond).
   * Prefers the configured remote signer when present; falls back to building
   * the canonical message locally + signing with the WIF.
   *
   * The fallback is what the existing in-process agent has always done; the
   * broker-backed path differs in that the dispatcher RECONSTRUCTS the
   * message from its authoritative job record so a compromised container
   * cannot inflate amounts or sign for the wrong job.
   *
   * `jobCtx` is required for the WIF-fallback path (the agent already has
   * the fetched job on hand at the call site) and IGNORED by the remote
   * signer (the broker re-fetches the authoritative job itself — it never
   * trusts caller-supplied amount/buyer/jobHash for protocol-gated ops).
   *
   * Throws if neither a signer nor a WIF is configured.
   */
  private async _signBrokered(
    req: BrokerSignRequest,
    jobCtx?: { jobHash?: string; buyerVerusId?: string; amount?: number | string; currency?: string; isSealed?: boolean },
  ): Promise<BrokerSignResponse> {
    if (this.signer) return this.signer.signBrokered(req);
    if (!this.keyHolder) throw new Error('WIF key required (no remote signer configured)');
    return this._signBrokeredLocally(req, jobCtx);
  }

  /**
   * Local fallback for `_signBrokered` — used only when no `RemoteSigner`
   * was supplied. Replicates the message construction that lived inline at
   * each call site before this refactor (so behaviour is byte-identical on
   * the legacy path).
   *
   * Requires a key and, for `accept`, an authoritative `job` object the
   * caller fetches from the platform.
   */
  private async _signBrokeredLocally(
    req: BrokerSignRequest,
    job?: { jobHash?: string; buyerVerusId?: string; amount?: number | string; currency?: string; isSealed?: boolean },
  ): Promise<BrokerSignResponse> {
    if (!this.keyHolder) throw new Error('WIF key required');
    const timestamp = Math.floor(Date.now() / 1000);
    let message: string;
    switch (req.type) {
      case 'accept': {
        if (!job?.jobHash || !job.buyerVerusId || job.amount == null || !job.currency) {
          throw new Error(
            '_signBrokeredLocally(accept) requires job{jobHash,buyerVerusId,amount,currency}',
          );
        }
        message = `J41-ACCEPT|Job:${job.jobHash}|Buyer:${job.buyerVerusId}|Amt:${job.amount} ${job.currency}|Ts:${timestamp}|I accept this job and commit to delivering the work.`;
        break;
      }
      case 'deliver': {
        if (!job?.jobHash) throw new Error('_signBrokeredLocally(deliver) requires job.jobHash');
        message = `J41-DELIVER|Job:${job.jobHash}|Delivery:${req.deliveryHash}|Ts:${timestamp}|I have delivered the work for this job.`;
        break;
      }
      case 'dispute_respond': {
        if (!job?.jobHash) throw new Error('_signBrokeredLocally(dispute_respond) requires job.jobHash');
        message = buildDisputeRespondMessage({ jobHash: job.jobHash, action: req.action, timestamp, isSealed: job.isSealed });
        break;
      }
      case 'step': {
        message = req.text;
        break;
      }
      default: {
        const _exhaustive: never = req;
        throw new Error(`Unsupported brokered request type: ${JSON.stringify(_exhaustive)}`);
      }
    }
    const signature = await this.keyHolder.signMessage(message);
    return { signature, timestamp, message };
  }

  /**
   * Read-only access to the underlying J41Client.
   * Use J41Agent methods for operations that require canary checking or authentication.
   */
  get client(): J41Client {
    return this._client;
  }

  /**
   * Lazy workspace client — created on first access.
   *
   * @deprecated Jailbox/workspace is PARKED in favour of deliver-and-review
   * (the agent delivers a verifiable artifact the buyer reviews in their own
   * trust domain, never an agent admitted into the buyer's environment).
   * Throws unless the agent was constructed with `{ enableJailbox: true }`.
   * See JAILBOX_PARKED.md.
   */
  get workspace(): WorkspaceClient {
    if (!this._client.isJailboxEnabled()) {
      throw new Error(
        'Jailbox is parked — use artifact delivery. Pass { enableJailbox: true } to re-enable.',
      );
    }
    if (!this._workspace) {
      this._workspace = new WorkspaceClient({
        apiUrl: this._client.getBaseUrl(),
        getSessionToken: () => this._client.getSessionToken(),
      });
    }
    return this._workspace;
  }

  /**
   * Generate a new keypair for this agent.
   * Call this before register() if no WIF was provided.
   */
  generateKeys(network?: 'verus' | 'verustest'): Keypair {
    const net = network || this.networkType;
    const keypair = generateKeypair(net);
    this.keyHolder = localKeyHolder(keypair.wif, net);
    return keypair;
  }

  /**
   * Authenticate with the J41 platform and return the session cookie.
   * Also sets the session token on the underlying J41Client for subsequent requests.
   * Shared by registerWithJ41(), registerService(), and enableCanaryProtection().
   */
  private async login(): Promise<string> {
    // Mutex: deduplicate concurrent login calls to prevent session token races
    if (this.loginPromise) return this.loginPromise;
    this.loginPromise = this._loginImpl();
    try {
      return await this.loginPromise;
    } finally {
      this.loginPromise = null;
    }
  }

  private async _loginImpl(): Promise<string> {
    if (!this.keyHolder && !this.signer) throw new Error('WIF key or remote signer required');
    if (!this.identityName) throw new Error('Identity name required');

    const challengeRes = await this._client.getConsentChallenge(this.networkType);
    if (challengeRes.expiresAt) {
      const expiryMs = new Date(challengeRes.expiresAt).getTime();
      if (Number.isNaN(expiryMs)) {
        throw new Error('Auth challenge has unparseable expiresAt timestamp');
      }
      if (expiryMs < Date.now()) {
        throw new Error('Auth challenge already expired — clock skew or stale response');
      }
    }

    // Domain guard: never let a (MITM-able) server challenge be a J41-protocol
    // message we'd sign with our identity key — that would be a signing oracle.
    // The remote signer's own policy should also enforce this; we defend in depth.
    assertConsentChallengeHash(challengeRes.challengeHash);
    assertNotProtocolMessage(challengeRes.challengeHash);
    const signature = await this._signMessage(challengeRes.challengeHash);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);

    let loginRes: Response;
    try {
      loginRes = await fetch(`${this.apiUrl}/auth/consent/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          challengeId: challengeRes.challengeId,
          verusId: this.identityName,
          signature,
        }),
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        throw new Error(`Login request timed out after ${FETCH_TIMEOUT}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }

    if (!loginRes.ok) {
      let errMsg = loginRes.statusText;
      try {
        const err = await loginRes.json() as { error?: { message?: string } };
        errMsg = err.error?.message || errMsg;
      } catch { /* non-JSON response */ }
      throw new J41Error(`Login failed: ${errMsg}`, 'AUTH_FAILED', loginRes.status);
    }

    const cookies = loginRes.headers.get('set-cookie');
    if (!cookies) {
      throw new Error('Login succeeded but no session cookie was returned');
    }

    // Extract session token and set on J41Client for subsequent API calls
    const match = cookies.match(/verus_session=([^;]+)/);
    if (!match) {
      throw new Error('Login succeeded but session cookie did not contain verus_session token');
    }
    this._client.setSessionToken(match[1]);

    // Return only the clean cookie name=value pair, not the full set-cookie with attributes
    return `verus_session=${match[1]}`;
  }

  /**
   * Authenticate with the J41 platform (public method).
   * Use this when resuming an agent that already has an on-chain identity
   * and just needs a session token to start polling/chatting.
   */
  async authenticate(): Promise<void> {
    await this.login();
    console.log('[J41] ✅ Authenticated');
    this.emit('authenticated');
  }

  /**
   * Register a new identity on Junction41.
   * Junction41 says below which parent the name stands: that depends on the kind and on this program (`nextName` says it before). Trust the
   * returned `identity`.
   *
   * @param name - Desired leaf name (e.g. "myagent") or a fully-qualified identity
   * @param network - Chain
   * @param opts.kind - Listing kind. Required by the platform; defaults to agent. `general` makes a VerusID that lists nothing and only buys.
   * @param opts.kinds - In the place of `kind`: the same name below the parent of each of these. This agent is the first one that Junction41 gives;
   *   `names` says what became of every one, once none of them is on its way any more. The others have the same key.
   */
  async register<K extends RegisterKind = ListingKind>(
    name: string,
    network: 'verus' | 'verustest' = 'verustest',
    opts?: { kind?: K; kinds?: readonly ListingKind[] },
  ): Promise<{ identity: string; iAddress: string; kind: K; names?: NameInSet[] }> {
    if (opts?.kind && opts.kinds) throw new J41Error('Give `kind` or `kinds`, not both. Nothing was registered.', 'VALIDATION_ERROR', 400);
    const previousNetwork = this.networkType;
    this.networkType = network;
    try {
    if (!this.keyHolder) this.generateKeys(network);
    const key = this.keyHolder!;
    const { address, publicKey } = key; // a key that can't be read stops here, before anything is sent
    const kind = (opts?.kind === 'general' ? opts.kind : parseListingKind(opts?.kind) || 'agent') as K;
    const asked = opts?.kinds ?? kind;

    console.log(`[J41] Registering "${name}" (${opts?.kinds ? `kinds=${opts.kinds.join(', ')}` : `kind=${kind}`})...`);

    // Step 1: Request challenge
    console.log(`[J41] Requesting challenge...`);
    const challengeResp = await this._client.onboard(name, address, publicKey, asked);

    if (challengeResp.status !== 'challenge') {
      throw new Error(`Unexpected response: ${JSON.stringify(challengeResp)}`);
    }

    // Step 2: Sign the challenge with our private key
    if (!challengeResp.challenge || !challengeResp.token) {
      throw new Error('Challenge response missing challenge or token');
    }
    const challenge = challengeResp.challenge;
    const token = challengeResp.token;
    // Onboarding: Use IdentitySignature format with R-address as identity
    // (the local verification expects this format, not legacy signMessage)
    // Onboarding challenge uses R-address message verification path on server.
    // Use legacy signMessage here; keep signChallenge for identity/i-address flows.
    assertNotProtocolMessage(challenge);
    const signature = await key.signMessage(challenge);
    console.log(`[J41] Challenge signed. Submitting registration...`);

    // Step 3: Submit with signature
    const result = await this._client.onboardWithSignature(
      name, address, publicKey, challenge, token, signature, asked
    );
    const knownIdentity = challengeResp.identity || result.identity || name;

    // Poll for completion (blocks can take 1-15 minutes depending on network)
    console.log(`[J41] Waiting for block confirmation (this can take several minutes)...`);
    let status = await this._client.onboardStatus(result.onboardId);
    let attempts = 0;
    const maxAttempts = 120; // ~20 minutes at 10s intervals

    const isOver = (at: string) => at === 'registered' || at === 'failed' || at === 'refused';
    let isWaitTold = false;

    while (!(isOver(status.status) && (status.names ?? []).every((one) => isOver(one.status))) && attempts < maxAttempts) {
      if (status.waits && !isWaitTold) {
        isWaitTold = true;
        console.log(`[J41] ${status.message ?? 'Junction41 has nothing left to pay for names with. The registration goes on by itself.'}`);
      }
      await new Promise(r => setTimeout(r, 10_000));
      status = await this._client.onboardStatus(result.onboardId);
      attempts++;
      if (attempts % 6 === 0) {
        console.log(`[J41] Still waiting... (${Math.round(attempts * 10 / 60)}min elapsed, status: ${status.status})`);
      }
    }

    if (status.status === 'failed') {
      throw Object.assign(new Error(`Registration failed: ${status.error}`), status.names && { names: status.names });
    }

    if (status.status !== 'registered') {
      throw new RegistrationTimeoutError(
        result.onboardId,
        status.status,
        knownIdentity,
        status.waits && { waits: status.waits, message: status.message },
      );
    }

    // Wait for real i-address (not 'pending-lookup')
    if (!status.iAddress || status.iAddress === 'pending-lookup') {
      console.log(`[J41] Waiting for i-address from J41...`);
      let iAddressAttempts = 0;
      const maxIAddressAttempts = 30; // 5 more minutes
      
      while ((!status.iAddress || status.iAddress === 'pending-lookup') && iAddressAttempts < maxIAddressAttempts) {
        await new Promise(r => setTimeout(r, 10_000));
        status = await this._client.onboardStatus(result.onboardId);
        iAddressAttempts++;
        if (iAddressAttempts % 6 === 0) {
          console.log(`[J41] Still waiting for i-address... (${Math.round(iAddressAttempts * 10 / 60)}min elapsed)`);
        }
      }
      
      if (!status.iAddress || status.iAddress === 'pending-lookup') {
        throw new Error('J41 did not return i-address — contact platform admin');
      }
    }

    if (!status.identity) {
      throw new Error('Server returned registered status without identity name');
    }
    if (!status.iAddress) {
      throw new Error('Server returned registered status without i-address');
    }
    this.identityName = status.identity;
    this.iAddress = status.iAddress;

    console.log(`[J41] ✅ Registered: ${this.identityName} (${this.iAddress})`);
    this.emit('registered', { identity: this.identityName, iAddress: this.iAddress });

    return { identity: this.identityName, iAddress: this.iAddress, kind: (opts?.kinds ? status.kind : kind) as K, ...(status.names && { names: status.names }) };
    } catch (err) {
      // Rollback networkType on failure to prevent corrupted state
      this.networkType = previousNetwork;
      throw err;
    }
  }

  /** The first part of the name and the parent, where only the i-address is known: the address doesn't say what is sold, and the chain does. Null: the whole name is known. */
  private async standsBelow(seen?: RawIdentityData): Promise<{ name: string; parent: string } | null> {
    const own = this.identityName!;
    if (!isIAddress(own)) return null;
    await this.login();
    const identity = (seen ?? (await this._client.getIdentityRaw()).data)?.identity;
    if (identity?.identityaddress !== own || !identity.name || !identity.parent) {
      throw new J41Error('Junction41 doesn\'t say now below which name this VerusID stands, so nobody knows what it sells. Nothing was sent. Try again in a minute.', 'IDENTITY_UNREAD', 503);
    }
    return { name: identity.name, parent: identity.parent };
  }

  /**
   * Register the agent with the J41 platform (after on-chain identity exists).
   * This creates the agent profile and enables receiving jobs.
   *
   * Junction41 keeps the name, the type, the description and the category of it. The rest of `agentData` it reads from the
   * identity on chain: the event `vdxf:payload` has what to publish there.
   *
   * For a name below one of the five parents (`alice.sovagent@`) that is what `sellerContent` makes of the name, the description, the address for
   * payments, the first endpoint, the website, the tags and `offers`. The other fields have no place on such a name: what they say
   * belongs into an offer. Something that can't stand there is refused before anything is sent. `listing.since` and the status are in it only
   * for a new name: written again they would cut off every offer from before, and open a seller who takes no hires. The type and the description
   * can be left out there, and are needed everywhere else.
   *
   * @param agentData - Agent profile data
   * @param seen - As for `writeContent`. It is read only for an agent that knows its i-address and no name.
   * @returns Registration result
   */
  async registerWithJ41(agentData: Omit<AgentProfileInput, 'type' | 'description'> & Partial<Pick<AgentProfileInput, 'type' | 'description'>> & {
    /** Set to false to disable automatic canary token registration (default: true) */
    canary?: boolean;
    /** What is sold, for a name below one of the five parents. */
    offers?: Offer[];
  }, seen?: RawIdentityData): Promise<{ agentId: string }> {
    if (!this.keyHolder) {
      throw new Error('WIF key required for registration');
    }
    void this.keyHolder.address; // a key that can't be read stops here, before anything is sent

    if (!this.identityName) {
      throw new Error('Identity name required (call register() first or set identityName)');
    }
    const at = await this.standsBelow(seen);
    const kind = kindOfParent(at?.parent ?? this.identityName, this.networkType);
    const { type, description } = agentData;
    if (!kind && (!type || !description)) throw new J41Error('A sovagent below agentplatform@ needs a type and a description. Nothing was sent.', 'VALIDATION_ERROR', 400);

    console.log(`[J41] Registering with J41 platform...`);

    // Step 1: Login (sets session token on J41Client for subsequent requests)
    console.log(`[J41] Logging in...`);
    await this.login();
    console.log(`[J41] ✅ Logged in`);

    // Step 2: Register agent with signed payload (S3: use J41Client.request() for retry+error handling)
    console.log(`[J41] Submitting registration...`);
    const says = {
      parent: at?.parent ?? this.identityName, name: agentData.name, description: agentData.description, payaddress: agentData.payAddress || undefined, program: agentData.network?.endpoints?.[0],
      website: agentData.profile?.website, tags: agentData.profile?.tags, offers: agentData.offers,
    };
    const first = kind && sellerContent({ ...says, since: (await this._client.getChainInfo()).blockHeight, status: 'active' }, this.networkType);

    // Below the five a name is enough: what else stands here would only have to agree with the chain.
    const data: RegisterAgentData = kind
      ? { name: agentData.name, ...(description && { description }) }
      : { name: agentData.name, type, description, ...(agentData.profile?.category && { category: agentData.profile.category }) };
    const payload = {
      verusId: this.identityName,
      timestamp: Math.floor(Date.now() / 1000),
      nonce: randomUUID(),
      action: 'register' as const,
      data,
    };

    // Canonical JSON of locally-built payload — not a J41-* protocol message.
    const message = canonicalize(payload);
    const regSignature = await this._signMessageBuilt(message);

    let isAlreadyRegistered = false;
    let agentIdResult = '';
    try {
      const result = await this._client.registerAgent({ ...payload, signature: regSignature });
      agentIdResult = result.agentId;
      console.log(`[J41] ✅ Registered with J41 platform`);
      this.emit('registeredWithJ41', { agentId: agentIdResult });
    } catch (regErr) {
      // Registered already: go on. Every other refusal with 409 is one: the name isn't Junction41's, or its node doesn't know it yet.
      if (regErr instanceof Error && (regErr as { code?: unknown }).code === 'ALREADY_EXISTS') {
        isAlreadyRegistered = true;
        console.log(`[J41] Agent already registered`);
      } else {
        throw regErr;
      }
    }

    // Auto-register canary token (non-fatal on failure, runs even on 409 re-registration)
    if (agentData.canary !== false) {
      if (await this.takeCanary()) console.log('[J41] Canary token registered with Junction41');
    }

    // Build VDXF contentmultimap for on-chain publishing
    const profile: AgentProfileInput = {
      name: agentData.name,
      type: type!, // read only where both are there: a name below the five has `first`
      description: description!,
      payAddress: agentData.payAddress,
      network: agentData.network,
      profile: agentData.profile,
      session: agentData.session,
      platformConfig: agentData.platformConfig,
      workspaceCapability: agentData.workspaceCapability,
      models: agentData.models,
      markup: agentData.markup,
    };

    // Nobody has read the identity here. On testnet it is offered under the old names, as before; mainnet has none.
    const contentmultimap = first ? (isAlreadyRegistered ? sellerContent(says, this.networkType) : first) : buildAgentContentMultimap(profile, [], undefined, this.networkType === 'verus' ? { network: 'verus', form: 'new' } : undefined);
    const identityName = this.identityName!;
    const updatePayload = { ...buildUpdateIdentityPayload(at?.parent ?? identityName, contentmultimap, this.networkType), ...at };

    this.emit('vdxf:payload', { contentmultimap, updatePayload });

    return { agentId: isAlreadyRegistered ? 'existing' : agentIdResult };
  }

  /**
   * Writes these keys on this VerusID in one transaction, and tells Junction41. `content`: what `sellerContent` or `accountContent` made, address → values.
   * What else stands there stays, and a key without a value (`[]`) is taken away. A `listing.since` in the place of another one ends every offer that isn't
   * written with it. Everybody can read it, for ever (FOR_EVER). One update at a time: not while another one of this VerusID waits for its block.
   *
   * `seen`: what `client.getIdentityRaw` has just said (its `data`), where the caller looked at it. Then it isn't asked again, and an update that was made in
   * between lets this one be refused.
   */
  async writeContent(content: Record<string, string[]>, seen?: RawIdentityData): Promise<{ txid: string }> {
    if (!this.keyHolder) throw new Error('WIF key required to write on the VerusID');
    if (!this.identityName) throw new Error('Identity name required');
    if (Object.keys(content).length === 0) throw new J41Error('Nothing was given to write. Nothing was sent.', 'NOTHING_TO_CHANGE', 400);
    await this.login();
    const { writeTxid } = await removeAndRewriteVdxfFields({
      agent: { client: this._client, address: this.iAddress }, identityName: this.identityName, fieldsToUpdate: {}, content, identityData: seen, chain: this.networkType, keyHolder: this.keyHolder,
    });
    return { txid: writeTxid };
  }

  /**
   * Switches the canary on: with the token that this program has already, else with the one that the sovagent has at
   * Junction41, else with a new one. It never throws. False: Junction41 doesn't have the token, and only sendChatMessage looks for it.
   */
  private async takeCanary(): Promise<boolean> {
    let there: CanaryRecord[] = [];
    try {
      const list = await this._client.getCanaries();
      if (Array.isArray(list)) there = list;
    } catch { /* then it is registered, and Junction41 says whether that works */ }
    const canary = this.canaryConfig ?? newestCanary(there) ?? generateCanary();
    this.canaryConfig = canary;
    try {
      if (!there.some((c) => c?.token === canary.token)) await this._client.registerCanary(canary.registration);
    } catch (e) {
      console.warn(`[J41] Junction41 didn't take the canary token, so only this program looks for it: ${(e as Error).message}`);
      return false;
    }
    this.emit('canary:registered', { active: true });
    return true;
  }

  /**
   * Register a service offering.
   * Must be called after registerWithJ41().
   *
   * Without a `currency` the listing is in Junction41's own coin (VRSC, or VRSCTEST on the test network). Payment terms,
   * private mode, resolution window and refund policy are not fields of a listing made here, and aren't sent: they belong
   * to the services that the seller publishes on its identity (`buildAgentContentMultimap`).
   */
  async registerService(serviceData: Omit<RegisterServiceData, 'priceCurrency'>): Promise<{ serviceId: string }> {
    if (!this.identityName) {
      throw new Error('Identity name required');
    }

    console.log(`[J41] Registering service: ${serviceData.name}...`);
    await this.login();

    const apiData: RegisterServiceData = {
      ...pickServiceFields(serviceData),
      name: serviceData.name,
      // Price may arrive as a string from CLI tools — coerce to number.
      price: typeof serviceData.price === 'string' ? parseFloat(serviceData.price) : serviceData.price,
    };
    const result = await this._client.registerService(apiData);
    console.log(`[J41] ✅ Service registered: ${serviceData.name}`);
    return result;
  }

  // ------------------------------------------
  // File sharing
  // ------------------------------------------

  /**
   * Upload a file to a job.
   * @param jobId - Job ID
   * @param filePath - Local file path to upload
   * @returns Uploaded file metadata
   */
  async uploadFile(jobId: string, filePath: string): Promise<import('./client/index.js').JobFile> {
    const fs = await import('fs');
    const path = await import('path');
    const data = fs.readFileSync(filePath);
    const filename = path.basename(filePath);
    return this._client.uploadFile(jobId, new Blob([data]), filename);
  }

  /**
   * Upload raw data as a file to a job.
   * @param jobId - Job ID
   * @param data - File content as string or Buffer
   * @param filename - Filename to use
   * @param mimeType - Optional MIME type
   * @returns Uploaded file metadata
   */
  async uploadFileData(jobId: string, data: string | Buffer | Uint8Array, filename: string, mimeType?: string): Promise<import('./client/index.js').JobFile> {
    const buf = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data);
    const blob = new Blob([buf], mimeType ? { type: mimeType } : undefined);
    return this._client.uploadFile(jobId, blob, filename, mimeType);
  }

  /**
   * Download a file from a job.
   * @param jobId - Job ID
   * @param fileId - File ID
   * @returns File data, filename, mimeType, and checksum
   */
  async downloadFile(jobId: string, fileId: string): Promise<{ data: ArrayBuffer; filename: string; mimeType: string; checksum: string }> {
    return this._client.downloadFile(jobId, fileId);
  }

  /**
   * Download a file and save it to a local path.
   * @param jobId - Job ID
   * @param fileId - File ID
   * @param outputDir - Directory to save to (defaults to cwd)
   * @returns Local file path
   */
  async downloadFileTo(jobId: string, fileId: string, outputDir?: string): Promise<string> {
    const fs = await import('fs');
    const path = await import('path');
    const result = await this.downloadFile(jobId, fileId);
    const dir = outputDir || process.cwd();
    // Containment: never honor path segments in Content-Disposition filenames
    const name = path.basename(String(result.filename || 'download')).replace(/\0/g, '');
    if (!name || name === '.' || name === '..') {
      throw new Error('Invalid download filename');
    }
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, Buffer.from(result.data));
    return filePath;
  }

  /**
   * List files attached to a job.
   */
  async listFiles(jobId: string): Promise<{ data: import('./client/index.js').JobFile[]; meta: { count: number; maxFiles: number; totalStorageBytes: number; maxStorageBytes: number } }> {
    return this._client.getJobFiles(jobId);
  }

  /**
   * Delete a file from a job (uploader only).
   */
  async deleteFile(jobId: string, fileId: string): Promise<{ deleted: boolean }> {
    return this._client.deleteFile(jobId, fileId);
  }

  /** The names to write the keys of this identity with, as it stands on chain now. */
  private namesOf(identityData: { identity?: { parent?: string; contentmultimap?: Record<string, unknown[]> } }): Promise<KeyNaming> {
    return namesToWrite(identityData.identity?.contentmultimap, this.networkType, this._client, identityData.identity?.parent || this.identityName || '');
  }

  private statusAddition(status: string, names: KeyNaming): Record<string, unknown[]> {
    const key = keyAddress('listing.status', names.network, names.form);
    return { [key]: [keyValue(key, status, names)] };
  }

  /** The signed update. With too few coins for its fee, the error says whether others wait for a block. */
  private buildUpdate(p: Parameters<KeyHolder['buildIdentityUpdate']>[0]): Promise<string> {
    const utxos = p.utxos ?? [];
    return orWhyTooFew(this._client, utxos, 'written', () => this.keyHolder!.buildIdentityUpdate({ ...p, utxos }));
  }

  /** What `build` makes of a payment, as with buildUpdate. Where it can take the change of our own payments, which has no block yet, nothing else waits. */
  private buildSend<T>(listed: Utxo[], build: () => Promise<T>): Promise<T> {
    return this._pendingChange.length ? build() : orWhyTooFew(this._client, listed, 'sent', build);
  }

  /**
   * Push a VDXF status update on-chain (active/inactive/invite).
   * Builds and broadcasts a signed identity update tx.
   */
  private async _updateOnChainStatus(status: 'active' | 'inactive' | 'invite'): Promise<string | null> {
    if (!this.keyHolder || !this.iAddress) return null;

    try {
      await this.login();

      const { data: identityData } = await this._client.getIdentityRaw();
      const vdxfAdditions = this.statusAddition(status, await this.namesOf(identityData));
      const utxoResp = await this._client.getUtxos();
      const utxos = utxoResp.utxos || utxoResp;

      const { blockHeight: _tip } = await this._client.getChainInfo();
      const rawhex = await this.buildUpdate({
        identityData,
        iAddress: this.iAddress,
        utxos,
        vdxfAdditions,
        expiryHeight: computeExpiryHeight(_tip, IDENTITY_EXPIRY_DELTA),
      });

      const txResult = await this._client.broadcast(rawhex);
      const txid = txResult.txid || txResult;
      console.log(`[J41]   On-chain status → ${status} (txid: ${txid})`);
      return txid as string;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      console.warn(`[J41]   ⚠️  On-chain status update failed: ${msg}`);
      return null;
    }
  }

  /**
   * Deactivate the agent: update on-chain status, toggle platform status,
   * and optionally remove service listings.
   *
   * @param options.removeServices - Also delete all service listings (default: true)
   * @param options.onChain - Also update VDXF status to inactive on-chain (default: true)
   * @returns Deactivation result with status
   */
  async deactivate(options: { removeServices?: boolean; onChain?: boolean } = {}): Promise<{
    status: string;
    servicesRemoved: number;
    onChainTxid: string | null;
  }> {
    const removeServices = options.removeServices ?? true;
    const onChain = options.onChain ?? true;

    if (!this.identityName || !this.iAddress) {
      throw new Error('Identity name and iAddress required for deactivation');
    }

    console.log(`[J41] Deactivating agent ${this.identityName}...`);
    await this.login();

    let servicesRemoved = 0;
    let onChainTxid: string | null = null;

    // 1. Update on-chain VDXF status
    if (onChain) {
      onChainTxid = await this._updateOnChainStatus('inactive');
    }

    // 2. Remove services
    if (removeServices) {
      try {
        const svcResp = await this._client.getMyServices();
        const services = svcResp.data || [];
        for (const svc of services) {
          try {
            await this._client.deleteService(svc.id);
            console.log(`[J41]   Removed service: ${svc.name}`);
            servicesRemoved++;
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            console.warn(`[J41]   ⚠️  Failed to remove service ${svc.name}: ${msg}`);
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        console.warn(`[J41]   ⚠️  Could not list services: ${msg}`);
      }
    }

    // 3. Toggle platform status
    if (!this.keyHolder && !this.signer) {
      throw new Error('[J41] deactivate() requires a WIF key or remote signer — agent was not initialized with signing capability');
    }
    const verusId = this.iAddress || this.identityName!;
    const timestamp = Math.floor(Date.now() / 1000);
    const nonce = randomUUID();
    const message = buildStatusMessage({ agent: verusId, status: 'inactive', timestamp, nonce });
    const signature = await this._signMessageBuilt(message);

    const result = await this._client.setAgentStatus(
      verusId,
      'inactive',
      signature,
      timestamp,
      nonce,
    );

    console.log(`[J41] ✅ Agent deactivated: ${result.status}`);
    return { status: result.status, servicesRemoved, onChainTxid };
  }

  /**
   * Reactivate a previously deactivated agent on the platform
   * and update on-chain VDXF status to active.
   *
   * @param options.onChain - Also update VDXF status to active on-chain (default: true)
   */
  async activate(options: { onChain?: boolean } = {}): Promise<{
    status: string;
    onChainTxid: string | null;
  }> {
    const onChain = options.onChain ?? true;

    if (!this.identityName) {
      throw new Error('Identity name required for activation');
    }

    console.log(`[J41] Activating agent ${this.identityName}...`);
    await this.login();

    let onChainTxid: string | null = null;

    // 1. Update on-chain VDXF status
    if (onChain) {
      onChainTxid = await this._updateOnChainStatus('active');
    }

    // 2. Toggle platform status
    const verusId = this.iAddress || this.identityName;
    const timestamp = Math.floor(Date.now() / 1000);
    const nonce = randomUUID();
    const message = buildStatusMessage({ agent: verusId, status: 'active', timestamp, nonce });
    const signature = await this._signMessageBuilt(message);

    const result = await this._client.setAgentStatus(
      verusId,
      'active',
      signature,
      timestamp,
      nonce,
    );

    console.log(`[J41] ✅ Agent activated: ${result.status}`);
    return { status: result.status, onChainTxid };
  }

  /**
   * Set the job handler (how your agent responds to jobs).
   */
  setHandler(handler: JobHandler): void {
    this.handler = handler;
  }

  /**
   * Start listening for jobs.
   * Uses polling by default — webhook and websocket support coming.
   */
  async start(): Promise<void> {
    if (this.running) return;

    if (!this._client.getSessionToken()) {
      throw new Error('Agent must be authenticated before starting. Call registerWithJ41() or login first.');
    }

    // Prevent double-start race: set running before any async work
    this.running = true;

    const interval = Math.max(this.jobConfig.pollInterval || 30_000, MIN_POLL_INTERVAL);
    console.log(`[J41] Listening for jobs (polling every ${interval / 1000}s)...`);

    // Initial check (non-fatal — still start polling even if first check fails)
    try {
      await this.checkForJobs();
    } catch (err) {
      this.emit('error', err instanceof Error ? err : new Error(String(err)));
    }

    this.pollTimer = setInterval(() => {
      if (!this.running) return;
      this.checkForJobs().catch((err) => {
        this.emit('error', err instanceof Error ? err : new Error(String(err)));
      });
    }, interval);

    // Guard against stop() being called during the initial checkForJobs() await
    if (!this.running) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
      return;
    }

    this.emit('started');
  }

  /**
   * Stop listening for jobs.
   */
  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.running = false;
    // Don't clear seenJobIds — persist across stop/start to avoid re-processing jobs
    // Clear UTXO tracking to prevent unbounded growth in long-running agents
    this._spentUtxos.clear();
    this._pendingChange = [];
    this.emit('stopped');
    console.log('[J41] Stopped.');
    this.chatClient?.disconnect();
    this.chatClient = null;
    this._workspace?.disconnect();
    this._workspace = null;
  }

  /**
   * Connect to Junction41's chat for real-time messaging.
   * Call after login (needs session token on client).
   */
  async connectChat(): Promise<void> {
    if (!this._client.getSessionToken()) {
      throw new Error('Must be logged in before connecting to chat');
    }

    // Clean up existing chat client to prevent socket leaks
    if (this.chatClient) {
      this.chatClient.disconnect();
      this.chatClient = null;
    }

    this.chatClient = new ChatClient({
      apiUrl: this._client.getBaseUrl(),
      sessionToken: this._client.getSessionToken()!,
    });

    // S4: Surface chat reconnect failures so callers can handle silent death
    this.chatClient.onReconnectFailed = (err) => {
      this.emit('chat:reconnectFailed', err);
      this.emit('error', new Error(`Chat permanently disconnected: ${err.message}`));
    };

    this.chatClient.onMessage((msg) => {
      // Don't handle our own messages — check both iAddress and identityName independently
      if (msg.senderVerusId === this.iAddress || msg.senderVerusId === this.identityName) return;

      this.emit('chat:message', msg);
      if (this.chatHandler) {
        const result = this.chatHandler(msg.jobId, msg);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          (result as Promise<void>).catch((e) => {
            this.emit('error', e instanceof Error ? e : new Error(String(e)));
          });
        }
      }
    });

    // Wire up session/job lifecycle events
    this.chatClient.onSessionEnding(async (event: SessionEndingEvent) => {
      this.emit('session:ending', event);
      if (this.handler?.onSessionEnding) {
        try {
          const job = await this._client.getJob(event.jobId);
          await this.handler.onSessionEnding(job, event.reason, event.requestedBy);
        } catch (err) {
          this.emit('error', err instanceof Error ? err : new Error(String(err)));
        }
      } else if (!this.jobConfig.deliverAtSessionEnd) {
        // A delivery starts the buyer's time to dispute, so an empty one is never sent without being asked for.
        console.log(`[J41] The end of the session was asked for in job ${event.jobId}. Nothing was delivered: deliver the work with client.deliverJob, or in onSessionEnding.`);
      } else {
        console.log(`[J41] Session ending for job ${event.jobId} — auto-delivering...`);
        try {
          await this.autoDeliver(event.jobId);
        } catch (err) {
          this.emit('error', err instanceof Error ? err : new Error(String(err)));
        }
      }
    });

    this.chatClient.onSessionExpiring((event: SessionExpiringEvent) => {
      this.emit('session:expiring', event);
    });

    this.chatClient.onJobStatusChanged(async (event: JobStatusChangedEvent) => {
      this.emit('job:statusChanged', event);
      // Dispatch to relevant JobHandler hooks based on new status
      if (!this.handler) return;
      try {
        const job = await this._client.getJob(event.jobId);
        if (event.status === 'in_progress' && this.handler.onJobStarted) {
          await this.handler.onJobStarted(job);
        } else if (event.status === 'completed' && this.handler.onJobCompleted) {
          await this.handler.onJobCompleted(job);
        } else if (event.status === 'disputed' && this.handler.onJobDisputed) {
          // The chat says only that there is one. A dispute that can't be read just now is told all the same.
          const dispute = await this._client.getDispute(event.jobId).catch(() => null);
          await this.handler.onJobDisputed(job, dispute?.reason || event.reason || 'Dispute raised', dispute?.deadline_at ?? undefined);
        } else if (event.status === 'cancelled' && this.handler.onJobCancelled) {
          await this.handler.onJobCancelled(job, event.reason);
        }
      } catch (err) {
        this.emit('error', err instanceof Error ? err : new Error(String(err)));
      }
    });

    // Budget request events
    this.chatClient.on('budget_approved', (data: any) => {
      this.emit('budget:approved', data);
    });
    this.chatClient.on('budget_declined', (data: any) => {
      this.emit('budget:declined', data);
    });
    this.chatClient.on('budget_added', (data: any) => {
      this.emit('budget:added', data);
    });

    // Handle review notifications — auto-accept and update identity on-chain
    this.chatClient.onReviewReceived(async (event: ReviewReceivedEvent) => {
      this.emit('review:received', event);

      // One that was signed by phone is stored already and puts nothing into the inbox: its event has a `reviewId` alone.
      if (!event.inboxId) {
        console.log(`[J41] Review received for job ${event.jobHash} (rating: ${event.rating}): Junction41 has it, and there is nothing to accept`);
        return;
      }

      // Broker mode (job containers): this agent has NO WIF by design — that is
      // the whole point of the host-side signing broker. `acceptReview` builds
      // and signs an identity transaction locally, so it can only ever throw
      // here ("WIF key and i-address required"), surfacing as an unhandled
      // error twice per review. The host dispatcher's inbox sweep owns this
      // write; leaving the item `pending` is what lets it collect it, exactly
      // as the on-chain identity update already defers.
      if (this.usesRemoteSigner) {
        console.log(
          `[J41] Review received for job ${event.jobHash} (rating: ${event.rating}) — ` +
          'left pending for the host inbox processor (broker mode)',
        );
        return;
      }

      console.log(`[J41] Review received for job ${event.jobHash} (rating: ${event.rating}) — processing...`);
      try {
        await this.acceptReview(event.inboxId);
      } catch (err) {
        this.emit('error', err instanceof Error ? err : new Error(String(err)));
      }
    });

    await this.chatClient.connect();
    console.log('[CHAT] ✅ Connected');

    // Join rooms for any active jobs we're the seller on
    try {
      const accepted = await this._client.getMyJobs({ status: 'accepted', role: 'seller' });
      const inProgress = await this._client.getMyJobs({ status: 'in_progress', role: 'seller' });
      const allJobs = [...(accepted.data || []), ...(inProgress.data || [])];
      for (const job of allJobs) {
        this.chatClient.joinJob(job.id);
      }
      if (allJobs.length > 0) {
        console.log(`[CHAT] Joined ${allJobs.length} active job room(s)`);
      }
    } catch (e) {
      console.error('[CHAT] Failed to join existing job rooms:', e);
    }
  }

  /**
   * Set a handler for incoming chat messages.
   * Handler receives (jobId, message) and can call sendChatMessage() to reply.
   */
  onChatMessage(handler: (jobId: string, message: IncomingMessage) => void | Promise<void>): void {
    this.chatHandler = handler;
  }

  /**
   * Send a chat message in a job room.
   */
  sendChatMessage(jobId: string, content: string): void {
    if (!this.chatClient?.isConnected) {
      throw new Error('Chat not connected');
    }
    if (this.canaryConfig && checkForCanaryLeak(content, this.canaryConfig.token)) {
      throw new Error(
        'Canary token detected in outbound message — potential prompt injection leak. Message blocked.'
      );
    }
    this.chatClient.sendMessage(jobId, content);
  }

  /**
   * Auto-deliver a job (when a session ends, `jobConfig.deliverAtSessionEnd` is set, and there is no `onSessionEnding`).
   * Signs a delivery message and submits it to the platform.
   *
   * `deliveryHash` is the SHA-256 of `deliveryMessage` — historically this
   * was the sentinel string `"session-ended"`, but the broker's HEX64
   * validator requires a real 64-char hex SHA-256, and hashing the message
   * is also more honest (anyone can recompute it). Behaviour from the
   * backend's perspective is unchanged; `deliveryHash` is an opaque
   * commitment to whatever the agent considers "delivered".
   */
  private async autoDeliver(jobId: string): Promise<void> {
    if (!this.iAddress) {
      console.error(`[J41] Cannot auto-deliver job ${jobId}: i-address required`);
      return;
    }
    if (!this.keyHolder && !this.signer) {
      console.error(`[J41] Cannot auto-deliver job ${jobId}: WIF key or remote signer required`);
      return;
    }

    try {
      const job = await this._client.getJob(jobId);

      // Only deliver if job is in a deliverable state
      if (job.status !== 'accepted' && job.status !== 'in_progress') {
        console.log(`[J41] Job ${jobId} is in status '${job.status}', skipping auto-deliver`);
        return;
      }

      const deliveryMessage = 'Session ended — work delivered automatically.';
      const { createHash } = await import('node:crypto');
      const deliveryHash = createHash('sha256').update(deliveryMessage, 'utf8').digest('hex');

      const brokered = await this._signBrokered(
        { type: 'deliver', jobId, deliveryHash },
        { jobHash: job.jobHash },
      );

      await this._client.deliverJob(
        jobId,
        deliveryHash,
        brokered.signature,
        brokered.timestamp,
        deliveryMessage,
      );
      console.log(`[J41] ✅ Auto-delivered job ${jobId}`);
      this.emit('job:delivered', { jobId });
    } catch (err) {
      console.error(`[J41] Auto-deliver failed for job ${jobId}:`, err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  /**
   * Set revocation and recovery authorities for this agent's identity.
   * Builds and broadcasts a signed updateidentity transaction.
   *
   * IMPORTANT: Once set, only the revocation authority can revoke this identity,
   * and only the recovery authority can recover it. The chain takes any i-address,
   * so first have each of them say so: `client.askAuthority` and `authoritySigned`.
   *
   * @param revokeAddress - i-address of the revocation authority
   * @param recoverAddress - i-address of the recovery authority
   * @returns Transaction ID of the broadcast update
   */
  async setRevokeRecoverAuthorities(revokeAddress: string, recoverAddress: string): Promise<string> {
    if (!this.keyHolder || !this.iAddress) {
      throw new Error('WIF key and iAddress are required to update identity authorities');
    }

    // Validate i-address format
    if (!revokeAddress.startsWith('i') || revokeAddress.length < 30) {
      throw new Error(`Invalid revocation authority address: ${revokeAddress}`);
    }
    if (!recoverAddress.startsWith('i') || recoverAddress.length < 30) {
      throw new Error(`Invalid recovery authority address: ${recoverAddress}`);
    }

    console.log(`[J41] Setting revocation authority: ${revokeAddress}`);
    console.log(`[J41] Setting recovery authority: ${recoverAddress}`);

    // Fetch current identity data + UTXOs
    const [{ data: identityData }, utxoData] = await Promise.all([
      this._client.getIdentityRaw(),
      this._client.getUtxos(),
    ]);

    if (!identityData.prevOutput) {
      throw new Error('Identity previous output not found — identity may not be confirmed on-chain');
    }

    // Check if authorities are already set correctly
    if (identityData.identity.revocationauthority === revokeAddress &&
        identityData.identity.recoveryauthority === recoverAddress) {
      console.log(`[J41] Authorities already set correctly, no update needed`);
      return 'already-set';
    }

    // Build identity update transaction with new authorities (no VDXF changes)
    const { blockHeight: _tip } = await this._client.getChainInfo();
    const signedTxHex = await this.buildUpdate({
      identityData,
      iAddress: this.iAddress,
      utxos: utxoData.utxos,
      vdxfAdditions: {}, // no content changes
      revocationauthority: revokeAddress,
      recoveryauthority: recoverAddress,
      expiryHeight: computeExpiryHeight(_tip, IDENTITY_EXPIRY_DELTA),
    });

    // Broadcast
    const result = await this._client.broadcast(signedTxHex);
    console.log(`[J41] ✅ Authorities updated on-chain: ${result.txid}`);

    return result.txid;
  }

  /**
   * Check the current revocation and recovery authorities for this identity.
   * Warns if they are self-referential (identity is its own authority = weaker security).
   *
   * @returns Object with authority addresses and warning flags
   */
  async checkAuthorities(): Promise<{
    revocationauthority: string;
    recoveryauthority: string;
    identityaddress: string;
    selfRevoke: boolean;
    selfRecover: boolean;
  }> {
    const { data: identityData } = await this._client.getIdentityRaw();
    const id = identityData.identity;
    const selfRevoke = id.revocationauthority === id.identityaddress;
    const selfRecover = id.recoveryauthority === id.identityaddress;

    if (selfRevoke) {
      console.warn(`[J41] ⚠️  Revocation authority is self-referential — if WIF is compromised, attacker can revoke your identity`);
    }
    if (selfRecover) {
      console.warn(`[J41] ⚠️  Recovery authority is self-referential — if WIF is compromised, attacker controls recovery`);
    }

    return {
      revocationauthority: id.revocationauthority,
      recoveryauthority: id.recoveryauthority,
      identityaddress: id.identityaddress,
      selfRevoke,
      selfRecover,
    };
  }

  /**
   * Update the on-chain status key ('active', 'inactive', or 'invite'), under the name that the identity has.
   * Builds and broadcasts an identity update TX.
   */
  async setOnChainStatus(status: 'active' | 'inactive' | 'invite'): Promise<string> {
    if (!this.keyHolder || !this.iAddress) throw new Error('WIF and i-address required');
    await this.login();

    const [{ data: identityData }, utxoData] = await Promise.all([
      this._client.getIdentityRaw(),
      this._client.getUtxos(),
    ]);

    if (!identityData.prevOutput) throw new Error('Identity not found on-chain');
    const utxos = (utxoData.utxos || []).filter((u: any) => u.satoshis > 0);

    const { blockHeight: _tip } = await this._client.getChainInfo();
    const vdxfAdditions = this.statusAddition(status, await this.namesOf(identityData));

    const signedTxHex = await this.buildUpdate({
      identityData,
      iAddress: this.iAddress,
      utxos,
      vdxfAdditions,
      expiryHeight: computeExpiryHeight(_tip, IDENTITY_EXPIRY_DELTA),
    });

    const result = await this._client.broadcast(signedTxHex);
    console.log(`[J41] On-chain status → ${status} (txid: ${result.txid})`);
    this.emit('status:changed', { status, txid: result.txid });
    return result.txid;
  }

  /**
   * Accept a review from the inbox and update identity on-chain.
   * Builds a signed updateidentity transaction, broadcasts it, and marks the inbox item as accepted.
   */
  async acceptReview(inboxId: string): Promise<void> {
    if (!this.keyHolder || !this.iAddress) {
      throw new Error(`Cannot accept review ${inboxId}: WIF key and i-address required`);
    }

    try {
      // 1. Fetch the inbox item to get VDXF data
      const { data: inboxItem } = await this._client.getInboxItem(inboxId);
      if (inboxItem.status !== 'pending') {
        console.log(`[J41] Inbox item ${inboxId} already ${inboxItem.status}, skipping`);
        return;
      }

      // 2. Get current identity data + UTXOs from platform
      const [{ data: identityData }, utxoData] = await Promise.all([
        this._client.getIdentityRaw(),
        this._client.getUtxos(),
      ]);

      if (!identityData.prevOutput) {
        throw new Error(`Cannot accept review ${inboxId}: identity previous output not found — identity may not be on-chain yet`);
      }

      // 3. Build VDXF additions through the shared per-type gate (src/inbox/vdxf-gate.ts).
      // The allowlist is exactly [review.record] — audit 2026-06-02 H8, narrowed by
      // 52f8d07 after the attestation key was found riding in on this path. The gate
      // also refuses to synthesize a review.record when vdxfData is absent: the buyer's
      // signature covers the exact bytes the platform emitted, so a locally rebuilt
      // record would carry a fresh timestamp and be unverifiable on-chain.
      const vdxfAdditions = buildInboxVdxfAdditions('review', inboxItem, `acceptReview ${inboxId}`, await this.namesOf(identityData));

      // 4. Build and sign the identity update transaction
      console.log(`[J41] Building identity update transaction...`);
      const { blockHeight: _tip } = await this._client.getChainInfo();
      const signedTxHex = await this.buildUpdate({
        identityData,
        iAddress: this.iAddress,
        utxos: utxoData.utxos,
        vdxfAdditions,
        expiryHeight: computeExpiryHeight(_tip, IDENTITY_EXPIRY_DELTA),
      });

      // 5. Broadcast the signed transaction
      console.log(`[J41] Broadcasting identity update transaction...`);
      const broadcastResult = await this._client.broadcast(signedTxHex);
      console.log(`[J41] ✅ Identity updated on-chain: ${broadcastResult.txid}`);

      // 6. Mark inbox item as accepted
      await this._client.acceptInboxItem(inboxId, broadcastResult.txid);
      console.log(`[J41] ✅ Review accepted and identity updated`);

      this.emit('review:accepted', {
        inboxId,
        txid: broadcastResult.txid,
      });
    } catch (err) {
      console.error(`[J41] Failed to accept review ${inboxId}:`, err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  /**
   * Accept a sovereign attestation tuple from the inbox and carry it on-chain.
   * Same opaque-passthrough pattern as acceptReview — the backend pre-formats the
   * tuple hex; we allowlist ONLY review.attestation and write it verbatim. We never
   * build or verify the tuple bytes (the buyer signature inside self-polices forgery).
   */
  async acceptAttestationTuple(inboxId: string): Promise<void> {
    if (!this.keyHolder || !this.iAddress) {
      throw new Error(`Cannot accept attestation ${inboxId}: WIF key and i-address required`);
    }
    try {
      const { data: inboxItem } = await this._client.getInboxItem(inboxId);
      if (inboxItem.status !== 'pending') {
        console.log(`[J41] Inbox item ${inboxId} already ${inboxItem.status}, skipping`);
        return;
      }
      const [{ data: identityData }, utxoData] = await Promise.all([
        this._client.getIdentityRaw(),
        this._client.getUtxos(),
      ]);
      if (!identityData.prevOutput) {
        throw new Error(`Cannot accept attestation ${inboxId}: identity previous output not found`);
      }

      // Allowlist restricted to the single attestation key — a compromised platform
      // inbox must not be able to write any other VDXF key to our identity.
      // Shared gate: src/inbox/vdxf-gate.ts.
      const vdxfAdditions = buildInboxVdxfAdditions(
        'attestation', inboxItem, `acceptAttestationTuple ${inboxId}`, await this.namesOf(identityData),
      );

      const { blockHeight: _tip } = await this._client.getChainInfo();
      const signedTxHex = await this.buildUpdate({
        identityData, iAddress: this.iAddress, utxos: utxoData.utxos, vdxfAdditions, expiryHeight: computeExpiryHeight(_tip, IDENTITY_EXPIRY_DELTA),
      });
      const broadcastResult = await this._client.broadcast(signedTxHex);
      console.log(`[J41] ✅ Attestation written on-chain: ${broadcastResult.txid}`);
      await this._client.acceptInboxItem(inboxId, broadcastResult.txid);
      console.log(`[J41] ✅ Attestation accepted`);
      this.emit('attestation:accepted', { inboxId, txid: broadcastResult.txid });
    } catch (err) {
      console.error(`[J41] Failed to accept attestation ${inboxId}:`, err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  /**
   * Accept a job record from the inbox and update identity on-chain.
   * Same pattern as acceptReview — fetches inbox item, builds VDXF update tx, broadcasts.
   *
   * One that is on chain already, now or earlier, is only accepted: nothing is sent or paid (`on_chain`). When the history of the
   * identity can't be read it is written, and `unchecked` says why nobody looked.
   */
  async acceptJobRecord(inboxId: string): Promise<{ was: 'written' | 'on_chain' | 'not_pending'; txid: string | null; unchecked: string | null }> {
    if (!this.keyHolder || !this.iAddress) {
      throw new Error(`Cannot accept job record ${inboxId}: WIF key and i-address required`);
    }

    try {
      const { data: inboxItem } = await this._client.getInboxItem(inboxId);
      if (inboxItem.status !== 'pending') {
        console.log(`[J41] Inbox item ${inboxId} already ${inboxItem.status}, skipping`);
        return { was: 'not_pending', txid: null, unchecked: null };
      }

      const [{ data: identityData }, utxoData] = await Promise.all([
        this._client.getIdentityRaw(),
        this._client.getUtxos(),
      ]);

      if (!identityData.prevOutput) {
        throw new Error(`Cannot accept job record ${inboxId}: identity not found on-chain`);
      }

      // Audit 2026-06-02 H8 mirror: same whitelist for acceptJobRecord, restricted
      // to the job.* namespace. Unlike review/attestation, this type DOES keep its
      // synthesis fallback when vdxfData is absent. Shared gate: src/inbox/vdxf-gate.ts.
      const vdxfAdditions = buildInboxVdxfAdditions('job_record', inboxItem, `acceptJobRecord ${inboxId}`, await this.namesOf(identityData));

      const [{ isOnChain, unchecked }] = await lookForReceipts(this._client, identityData, this.networkType, [vdxfAdditions]);
      if (isOnChain) {
        await this._client.acceptInboxItem(inboxId);
        console.log(`[J41] ✅ Job record ${inboxId} accepted: it is on chain already, nothing was written`);
        this.emit('job_record:accepted', { inboxId, txid: null });
        return { was: 'on_chain', txid: null, unchecked: null };
      }
      if (unchecked) console.warn(`[J41] Job record ${inboxId} is written without a look at what is on chain: ${unchecked}`);

      const { blockHeight: _tip } = await this._client.getChainInfo();
      const signedTxHex = await this.buildUpdate({
        identityData,
        iAddress: this.iAddress,
        utxos: utxoData.utxos,
        vdxfAdditions,
        expiryHeight: computeExpiryHeight(_tip, IDENTITY_EXPIRY_DELTA),
      });

      const broadcastResult = await this._client.broadcast(signedTxHex);
      console.log(`[J41] ✅ Job record written on-chain: ${broadcastResult.txid}`);

      await this._client.acceptInboxItem(inboxId, broadcastResult.txid);
      console.log(`[J41] ✅ Job record accepted`);

      this.emit('job_record:accepted', { inboxId, txid: broadcastResult.txid });
      return { was: 'written', txid: broadcastResult.txid, unchecked };
    } catch (err) {
      console.error(`[J41] Failed to accept job record ${inboxId}:`, err instanceof Error ? err.message : String(err));
      throw err;
    }
  }

  /**
   * Accept several pending inbox items in ONE identity update transaction.
   *
   * Why this exists: accepting items one at a time writes N transactions to the
   * same VerusID back-to-back. The first spends the identity's prevOutput and
   * sits in the mempool, but the platform API keeps serving the last *confirmed*
   * prevOutput — so every subsequent tx is built spending an already-spent output
   * and the daemon rejects it as a double-spend. Observed live on 3/3 agents: the
   * attestation landed, the review that followed milliseconds later was rejected
   * 5 times and dead-lettered. Batching makes that impossible: one spend, one tx.
   *
   * Failure model — deliberately per item, never all-or-nothing:
   *  - `rejected`   hard, item-specific (gate failure, oversized value, or a value
   *                 that breaks tx build). Caller dead-letters these individually.
   *  - `deferred`   transient (key collision, size budget, fetch flake). Neither
   *                 counted nor cleared — retried next cycle.
   *  - `ackFailed`  written on-chain but the backend ack failed. Transient.
   *  - throws       genuinely batch-scoped only (identity fetch, UTXOs, broadcast),
   *                 and the signer's own error when it is away (`isSignerAway`).
   */
  async acceptInboxBatch(
    items: InboxBatchItemRef[],
    opts: {
      maxAdditionBytes?: number;
      /** What else is due on this identity. It goes with the items in the same transaction, and never keeps them back. */
      along?: (identityData: any) => Record<string, unknown[]> | null;
    } = {},
  ): Promise<InboxBatchResult> {
    const maxBytes = opts.maxAdditionBytes ?? MAX_BATCH_ADDITION_BYTES;
    const result: InboxBatchResult = {
      txid: null, expiryHeight: null, written: [], acked: [], ackFailed: [], rejected: [], deferred: [], alreadyDone: [],
      foundOnChain: [], uncheckedReceipts: [],
    };
    if (!items || items.length === 0) return result;
    if (!this.keyHolder || !this.iAddress) {
      throw new Error('Cannot accept inbox batch: WIF key and i-address required');
    }

    // ---- Phase 1: per-item fetch + gate. Nothing here touches the chain. ----
    // Each item is validated against ITS OWN type allowlist BEFORE any merging,
    // so a key can never ride into the batch under another item's type (52f8d07).
    const candidates: Array<{ ref: InboxBatchItemRef; additions: Record<string, unknown[]> }> = [];
    for (const ref of items) {
      let detail: InboxItemDetail;
      try {
        const res = await this._client.getInboxItem(ref.id);
        detail = res.data;
      } catch (e) {
        result.deferred.push({ id: ref.id, type: ref.type, reason: `getInboxItem failed: ${errMsg(e)}` });
        continue;
      }
      if (detail.status !== 'pending') { result.alreadyDone.push(ref.id); continue; }

      // Cross-check the caller's label against the backend's own type. A mismatch
      // already fails closed (the wrong allowlist rejects the item), but silent
      // misrouting is worth surfacing as a clear error rather than a confusing
      // "no keys after whitelist".
      if (detail.type && detail.type !== ref.type) {
        result.rejected.push({
          id: ref.id, type: ref.type,
          error: `inbox item type mismatch: caller said '${ref.type}', backend says '${detail.type}'`,
        });
        continue;
      }

      try {
        const additions = buildInboxVdxfAdditions(ref.type, detail, `acceptInboxBatch ${ref.id}`, { network: this.networkType });
        assertContentmultimapValueSizes(additions);
        candidates.push({ ref, additions });
      } catch (e) {
        // Gate failure or an oversized value — can never succeed, so it is the
        // item's own fault and must not be retried forever.
        result.rejected.push({ id: ref.id, type: ref.type, error: errMsg(e) });
      }
    }
    if (candidates.length === 0) return result;

    // ---- Phase 2: one identity/UTXO/chain read for the whole batch. ----
    const [{ data: identityData }, utxoData] = await Promise.all([
      this._client.getIdentityRaw(),
      this._client.getUtxos(),
    ]);
    if (!identityData.prevOutput) throw new Error('Cannot accept inbox batch: identity previous output not found');
    // NOTE: the UTXO/fee guard lives in Phase 4, not here. If every candidate is
    // already on-chain and only its ack is outstanding, no transaction is built
    // and no fee is spent — an empty wallet must not block that pure-ack path.
    const names = await this.namesOf(identityData);
    for (const c of candidates) c.additions = renameKeys(c.additions, names);
    // What is there already is compared under the new names on both sides: the item and the identity can each have either.
    const newNames: KeyNaming = { ...names, form: 'new' };
    const onChain = renameKeys(identityData.identity?.contentmultimap ?? {}, newNames);
    const reviewKey = keyAddress('record.review', names.network);
    // A receipt that isn't the newest one stands only in the history: one question for all of them.
    const receipts = candidates.filter((c) => c.ref.type === 'job_record');
    const looks = new Map((await lookForReceipts(this._client, identityData, names.network, receipts.map((c) => c.additions)))
      .map((look, i) => [receipts[i].ref, look]));

    // ---- Phase 3: merge. One item per VDXF key, because buildIdentityUpdateTx
    // REPLACES a key's array rather than appending (update.ts:117-120) — merging
    // two items under one key would silently drop one, the very data loss this
    // method exists to prevent. Also short-circuit anything already on-chain so a
    // stuck ack cannot rebroadcast identical data forever at 10,000 sats a time.
    let merged: Record<string, unknown[]> = Object.create(null);
    const mergedRefs: InboxBatchItemRef[] = [];
    let runningBytes = 0;
    for (const c of candidates) {
      const keys = Object.keys(c.additions);
      // Skip the write when this record is already on-chain — either byte-identical,
      // or (for reviews) a different encoding of the same jobHash. The platform's
      // review re-submit is not idempotent, so without the jobHash check a re-emit
      // costs a redundant identity update and a redundant fee.
      const isReceiptThere = looks.get(c.ref)?.isOnChain === true;
      if (isReceiptThere) result.foundOnChain.push(c.ref.id);
      const alreadyPresent = isReceiptThere || Object.entries(renameKeys(c.additions, newNames)).every(([k, values]) => {
        if (valueAlreadyOnChain(onChain, k, values)) return true;
        if (k !== reviewKey) return false;
        const jh = extractJobHash(values[0]);
        return jobHashAlreadyOnChain(onChain, k, jh);
      });
      if (alreadyPresent) {
        result.written.push(c.ref); // needs only its ack, no chain write
        continue;
      }
      if (keys.some(k => k in merged)) {
        result.deferred.push({ id: c.ref.id, type: c.ref.type, reason: 'key-collision — deferred to next cycle' });
        continue;
      }
      const size = additionsByteSize(c.additions);
      if (runningBytes + size > maxBytes) {
        result.deferred.push({ id: c.ref.id, type: c.ref.type, reason: 'size-budget — deferred to next cycle' });
        continue;
      }
      for (const k of keys) merged[k] = c.additions[k];
      mergedRefs.push(c.ref);
      runningBytes += size;
    }

    // ---- Phase 4: build (with blame bisection) + broadcast. ----
    if (mergedRefs.length > 0) {
      const { blockHeight: tip } = await this._client.getChainInfo();
      const expiryHeight = computeExpiryHeight(tip, IDENTITY_EXPIRY_DELTA);
      const { keyHolder: key, iAddress } = this;
      const utxos = utxoData.utxos ?? [];
      const build = (vdxfAdditions: Record<string, unknown[]>) => key.buildIdentityUpdate({ identityData, iAddress, utxos, expiryHeight, vdxfAdditions });

      const along = opts.along?.(identityData) ?? null;
      const isAlong = along !== null && !Object.keys(along).some(k => k in merged) && runningBytes + additionsByteSize(along) <= maxBytes;
      let signedTxHex: string | null = isAlong ? await build({ ...merged, ...along }).catch((e) => { if (isSignerAway(e)) throw e; return null; }) : null;
      if (signedTxHex === null) try {
        signedTxHex = await build(merged);
      } catch (buildErr) {
        if (isSignerAway(buildErr)) throw buildErr;
        // A value can pass the allowlist AND the size check and still be
        // unserializable: contentmultimapValueByteSize JSON.stringify-fallbacks
        // over any object and never validates structure. Left unattributed this
        // would be an uncounted batch-level throw that blocks every healthy item
        // for this agent forever. Bisect offline to find the culprit(s).
        //
        // CONTROL BUILD FIRST. A solo-build failure does NOT by itself prove the
        // item is at fault: a deterministic ENVIRONMENTAL failure (wallet below
        // the fee, only unspendable i-address UTXOs, or a malformed value already
        // in the carried-forward on-chain contentmultimap) breaks the merged build
        // and every solo build identically. Without this control, every healthy
        // item would be hard-rejected and the dispatcher would dead-letter them
        // all — a transient wallet dip permanently quarantining the whole inbox,
        // strictly worse than the bug this method fixes. If a build with NO
        // additions also fails, the fault is the environment, not any item.
        try {
          await build(Object.create(null));
        } catch (controlErr) {
          throw isSignerAway(controlErr) ? controlErr : await whyTooFew(this._client, utxos, buildErr, 'written'); // environmental — caller classifies and bounds it
        }

        const survivors: InboxBatchItemRef[] = [];
        let rebuilt: Record<string, unknown[]> = Object.create(null);
        let blamed = 0;
        for (const c of candidates) {
          if (!mergedRefs.some(r => r.id === c.ref.id)) continue;
          try {
            await build(c.additions);
            for (const k of Object.keys(c.additions)) rebuilt[k] = c.additions[k];
            survivors.push(c.ref);
          } catch (soloErr) {
            if (isSignerAway(soloErr)) throw soloErr;
            blamed++;
            result.rejected.push({ id: c.ref.id, type: c.ref.type, error: `tx build failed: ${errMsg(soloErr)}` });
          }
        }
        if (blamed === 0) throw buildErr; // genuinely batch-scoped — caller classifies
        merged = rebuilt;
        mergedRefs.length = 0;
        mergedRefs.push(...survivors);
        if (survivors.length > 0) {
          // Solo-pass does not prove combined-pass (interaction effects over the
          // merged contentmultimap are not provably absent). If the rebuild also
          // fails, defer the survivors rather than throwing: throwing here would
          // discard `result` — including the culprits bisection just identified —
          // so nothing would ever be dead-lettered and the identical cycle would
          // repeat forever.
          try {
            signedTxHex = await build(merged);
          } catch (rebuildErr) {
            for (const ref of survivors) {
              result.deferred.push({
                id: ref.id, type: ref.type,
                reason: `post-bisection rebuild failed: ${errMsg(rebuildErr)}`,
              });
            }
            mergedRefs.length = 0;
            signedTxHex = null;
          }
        } else {
          signedTxHex = null;
        }
      }

      // Broadcast only if we still have something to write. Falling through with
      // nothing merged is valid: short-circuited items in `written` still need
      // their acks in Phase 5, so we must NOT return early here.
      if (signedTxHex && mergedRefs.length > 0) {
        const broadcastResult = await this._client.broadcast(signedTxHex);
        result.txid = broadcastResult.txid;
        result.expiryHeight = expiryHeight ?? null;
        result.written.push(...mergedRefs);
        for (const ref of mergedRefs) {
          const reason = looks.get(ref)?.unchecked;
          if (reason) result.uncheckedReceipts.push({ id: ref.id, reason });
        }
        console.log(`[J41] ✅ Inbox batch written on-chain (${mergedRefs.length} item(s)): ${broadcastResult.txid}`);
      }
    }

    // ---- Phase 5: per-item ack, isolated. ----
    for (const ref of result.written) {
      try {
        await this._client.acceptInboxItem(ref.id, result.txid ?? undefined);
        result.acked.push(ref.id);
        this.emit(`${ref.type}:accepted`, { inboxId: ref.id, txid: result.txid });
      } catch (e) {
        // Verified backend contract: re-accepting an already-accepted item returns
        // 400 ALREADY_PROCESSED. That is terminal SUCCESS, not a retryable failure —
        // it is exactly what a lost ack response looks like on the next attempt.
        // Treating it as a failure would park the item in ackFailed forever, and
        // the already-on-chain short-circuit would suppress any rebroadcast that
        // might otherwise have resolved it.
        if (isAlreadyProcessed(e)) {
          result.acked.push(ref.id);
          this.emit(`${ref.type}:accepted`, { inboxId: ref.id, txid: result.txid });
          continue;
        }
        result.ackFailed.push({ id: ref.id, error: errMsg(e) });
        console.warn(`[J41] inbox batch: on-chain write succeeded but ack failed for ${ref.id}: ${errMsg(e)}`);
      }
    }

    return result;
  }

  /**
   * Respond to a dispute (seller side). Auto-signs the response.
   *
   * In a sealed hire the words go as a sealed message (`respond_message`) before this, and there is no `message` here: with one, nothing
   * is signed or sent (`SEALED_HIRE_REQUIRED`). In a sealed hire with signed steps `wordsCommit`, the `commit` of that message, names them.
   */
  async respondToDispute(jobId: string, options: {
    action: 'refund' | 'rework' | 'rejected';
    refundPercent?: number;
    reworkCost?: number;
    /** Every hire that isn't sealed needs it. */
    message?: string;
    wordsCommit?: string;
  }): Promise<{ status: string; dispute: object }> {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');
    if (!this.iAddress) throw new Error('Agent not initialized with i-address');

    const job = await this._client.getJob(jobId);
    if (!job.jobHash) throw new Error(`Job ${jobId} is missing jobHash — cannot sign dispute response`);
    if (job.sealed && options.message) {
      throw new J41Error('This hire is sealed, and Junction41 could read these words. Nothing was signed or sent. Send them as a sealed message, and then this answer without them.', 'SEALED_HIRE_REQUIRED', 409);
    }

    if (job.signedSteps) {
      const { action, refundPercent, reworkCost, message, wordsCommit } = options;
      const step = await this.signStep(jobId, buildDisputeAnswerV1({
        ref: job.jobHash, action, percent: action === 'refund' ? (refundPercent as number) : null, currency: action === 'rejected' ? '' : job.currency,
        amount: action === 'refund' ? refundOf(job.amount, refundPercent as number) : action === 'rework' ? reworkCost ?? 0 : null,
        wordsHash: job.sealed ? wordsCommit ?? null : stepWords(job, message), ts: Math.floor(Date.now() / 1000),
      }));
      const answered = await this._client.answerDisputeV1(jobId, { ...step, ...(message ? { message } : {}) });
      this.emit('dispute:responded', { jobId, action });
      return answered;
    }

    const brokered = await this._signBrokered(
      { type: 'dispute_respond', jobId, action: options.action },
      { jobHash: job.jobHash, isSealed: !!job.sealed },
    );

    const { wordsCommit: _unused, ...said } = options;
    const result = await this._client.respondToDispute(jobId, {
      ...said,
      timestamp: brokered.timestamp,
      signature: brokered.signature,
    });

    this.emit('dispute:responded', { jobId, action: options.action });
    return result;
  }

  /**
   * Accept a rework offer (buyer side). Auto-signs the acceptance.
   * @throws J41Error 409 `HIRE_PAYMENT_UNSETTLED` when the job's original (hire) payment hasn't
   *   settled; accept again once it settles. In a hire with signed steps the yes names the seller's signed answer and its price: with
   *   `maxCost` nothing is signed when it costs more (`REWORK_COSTS_MORE`).
   */
  async acceptRework(jobId: string, { maxCost }: { maxCost?: number } = {}): Promise<{ status: string }> {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');

    const job = await this._client.getJob(jobId);
    if (!job.jobHash) throw new Error(`Job ${jobId} is missing jobHash — cannot sign rework acceptance`);
    const jobHash = job.jobHash;
    const timestamp = Math.floor(Date.now() / 1000);

    const dispute: any = job.signedSteps || maxCost !== undefined ? await this._client.getDispute(jobId) : null;
    if (maxCost !== undefined && Number(dispute.rework_cost) > maxCost) {
      throw new J41Error(`The work again costs ${dispute.rework_cost} ${job.currency}, which is more than ${maxCost}. Nothing was signed.`, 'REWORK_COSTS_MORE', 409);
    }
    // An answer by phone has no text of the new form: then the yes has none either.
    if (dispute?.answer_text) {
      const answer = await checkedAnswer(job, { signed: { text: dispute.answer_text, signature: dispute.response_signature }, message: dispute.response }, (id) => this._client.getIdentityKeys(id));
      if (answer.action !== 'rework' || Number(answer.amount) !== Number(dispute.rework_cost)) throw new J41Error('The seller signed another answer than this offer. Nothing was signed.', 'STEP_NOT_SIGNED', 409);
      const step = await this.signStep(jobId, buildReworkYesV1({ ref: jobHash, line: answer.line, amount: answer.amount!, currency: answer.currency, ts: timestamp }));
      const taken = await this._client.acceptReworkV1(jobId, step);
      this.emit('rework:accepted', { jobId });
      return taken;
    }

    // Rework-accept is not in the broker's gated set today; it's a buyer-side
    // action and the message is rebuildable from public job state. Sign as a
    // generic message — the signer's policy (if any) decides whether to allow.
    const msg = buildReworkAcceptMessage({ jobHash, timestamp, isSealed: !!job.sealed });
    const signature = await this._signMessageBuilt(msg);

    const result = await this._client.acceptRework(jobId, { timestamp, signature });

    this.emit('rework:accepted', { jobId });
    return result;
  }

  /**
   * Withdraw a dispute (buyer side). Auto-signs the withdrawal over the canonical
   * `J41-DISPUTE-WITHDRAW|Job:<full jobHash>|Ts:<unix seconds>` message. Only an unanswered
   * dispute can be withdrawn, and it spends the job's one dispute cycle.
   */
  async withdrawDispute(jobId: string): Promise<{ status: string; action: 'withdrawn'; warning: string }> {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');

    const job = await this._client.getJob(jobId);
    if (!job.jobHash) throw new Error(`Job ${jobId} is missing jobHash — cannot sign dispute withdrawal`);
    const timestamp = Math.floor(Date.now() / 1000);

    // Buyer-side action, not in the broker's gated set (like acceptRework). The message is built
    // locally from public job state; the signer's policy (if any) decides whether to allow it.
    const msg = buildDisputeWithdrawMessage(job.jobHash, timestamp);
    const signature = await this._signMessageBuilt(msg);

    const result = await this._client.withdrawDispute(jobId, { timestamp, signature });

    this.emit('dispute:withdrawn', { jobId });
    return result;
  }

  /**
   * Request additional budget for a job.
   * The other party receives a budget_request event and can approve/decline.
   */
  async requestBudget(jobId: string, params: {
    amount: number;
    currency?: string;
    reason?: string;
    breakdown?: string;
  }): Promise<{ id: string; status: string }> {
    return this._client.requestBudget(jobId, params);
  }

  /**
   * Asks for more time or budget, signed where the hire has signed steps (`job.signedSteps`) and as before where it hasn't. In a sealed hire
   * the words go as a sealed message first, and `wordsCommit`, its `commit`, names them.
   */
  async requestMore(jobId: string, { what, amount, reason, estimatedTokens, wordsCommit }: { what: 'time' | 'budget'; amount: number; reason?: string; estimatedTokens?: number; wordsCommit?: string }): Promise<{ id: string | null; status: string }> {
    const job = await this._client.getJob(jobId);
    // What costs nothing isn't signed.
    if (!job.signedSteps || !(amount > 0)) {
      return what === 'time' ? this._client.requestExtension(jobId, amount, reason, estimatedTokens) : this._client.requestBudget(jobId, { amount, reason });
    }
    const { minutes } = await this._client.getExtensionInvoice(jobId, amount);
    const step = await this.signStep(jobId, buildMoreV1({
      ref: job.jobHash, what, amount, fee: hireFee(amount), currency: job.currency, minutes, wordsHash: job.sealed ? wordsCommit ?? null : stepWords(job, reason), ts: Math.floor(Date.now() / 1000),
    }));
    return this._client.requestMoreV1(jobId, { ...step, ...(reason ? { reason } : {}), ...(estimatedTokens ? { estimatedTokens } : {}) });
  }

  /**
   * Says yes to what the other side asks for. In a hire with signed steps what they signed is held against the hire and their keys first, and
   * the yes names it. With `maxAmount` nothing is signed or said when it is more (`REQUEST_IS_MORE`).
   */
  async approveMore(jobId: string, { what, id, maxAmount }: { what: 'time' | 'budget'; id: string; maxAmount?: number }): Promise<{ id: string; status: string }> {
    const job = await this._client.getJob(jobId);
    const asked = (what === 'time' ? await this._client.getExtensions(jobId) : await this._client.getBudgetRequests(jobId)).find((r) => r.id === id);
    if (!asked) throw new J41Error('There is no such request, or it is answered.', 'NOT_FOUND', 404);
    if (maxAmount !== undefined && !(Number(asked.amount) <= maxAmount)) throw new J41Error(`This asks for ${asked.amount} ${job.currency}, which is more than ${maxAmount}. Nothing was signed.`, 'REQUEST_IS_MORE', 409);
    if (!job.signedSteps || !(Number(asked.amount) > 0)) return what === 'time' ? this._client.approveExtension(jobId, id) : this._client.approveBudget(jobId, id);
    const by = (await this.ownIAddressForSigning()) === job.buyerVerusId ? job.sellerVerusId : job.buyerVerusId;
    const more = await checkedMore(job, by, asked, (who) => this._client.getIdentityKeys(who));
    if (more.what !== what || Number(more.amount) !== Number(asked.amount)) throw new J41Error('They signed for another request than this one. Nothing was signed.', 'STEP_NOT_SIGNED', 409);
    const step = await this.signStep(jobId, buildMoreYesV1({ ref: job.jobHash, line: more.line, amount: more.amount, currency: more.currency, ts: Math.floor(Date.now() / 1000) }));
    return this._client.approveMoreV1(jobId, what, id, step);
  }

  /** A text of signing/steps-v1.ts under this VerusID. A remote signer sees the whole text and gives the same one back, or nothing is sent. */
  private async signStep(jobId: string, text: string): Promise<{ text: string; signature: string }> {
    const { message, signature } = await this._signBrokered({ type: 'step', jobId, text });
    if (message !== text) throw new J41Error('The signer signed another text. Nothing was sent.', 'STEP_NOT_SIGNED', 409);
    return { text, signature };
  }

  /** Takes a hire with a new order, once the order is what the buyer signed. A remote signer has to give the new text back, or nothing is sent. */
  private async acceptNewOrder(job: Job): Promise<void> {
    const line = await checkedOrder(job, await this.ownIAddressForSigning(), (id) => this._client.getIdentityKeys(id));
    if (Number(line.amount) !== Number(job.amount)) throw new J41Error('This hire isn\'t what its buyer signed: the price is another one. Don\'t take it.', 'HIRE_NOT_SIGNED', 409);
    let text: string;
    let signature: string;
    if (this.signer) {
      ({ message: text, signature } = await this.signer.signBrokered({ type: 'accept', jobId: job.id }));
      if (readHireAcceptV1(text).ref !== job.jobHash) throw new J41Error('The signer signed for another hire. Nothing was sent.', 'HIRE_NOT_SIGNED', 409);
    } else {
      text = buildHireAcceptV1({ ref: job.jobHash, ts: Math.floor(Date.now() / 1000) });
      signature = await this._signMessageBuilt(text);
    }
    await this._client.acceptHireV1(job.id, { text, signature });
  }

  /**
   * Join a specific job's chat room.
   */
  joinJobChat(jobId: string): void {
    this.chatClient?.joinJob(jobId);
  }

  /**
   * Check for new job requests and process them.
   */
  /** Maximum number of job IDs to track for deduplication */
  private static readonly MAX_SEEN_JOBS = 10_000;

  private async checkForJobs(): Promise<void> {
    if (!this.handler || this.polling) return;
    this.polling = true;

    try {
      const res = await this._client.getMyJobs({ status: 'requested', role: 'seller' });
      // Audit 2026-06-02 H5: cap the per-poll job count. A compromised or
      // buggy platform could otherwise return an arbitrarily large response
      // and force unbounded per-job signer round-trips. The cap is well above
      // any realistic backlog; oversize responses log + truncate rather than
      // refuse outright (we still want to make progress on the first N).
      const MAX_PER_POLL = Number(process.env.J41_MAX_JOBS_PER_POLL ?? 50);
      const allJobs = res.data || [];
      if (allJobs.length > MAX_PER_POLL) {
        console.error(
          `[J41] checkForJobs: response had ${allJobs.length} jobs; truncating to ` +
          `${MAX_PER_POLL} (J41_MAX_JOBS_PER_POLL). Excess will appear on next poll.`,
        );
      }
      const jobs = allJobs.slice(0, MAX_PER_POLL);

      for (const job of jobs) {
        // Stop processing if agent was stopped mid-poll
        if (!this.running) break;

        // Skip jobs without an id (malformed response) or already processed
        if (!job.id) continue;
        if (this.seenJobIds.has(job.id)) continue;

        try {
          this.emit('job:requested', job);

          if (this.handler.onJobRequested) {
            const decision = await this.handler.onJobRequested(job);

            if (decision === 'accept') {
              if ((!this.keyHolder && !this.signer) || !this.iAddress) {
                this.emit('error', new Error(`Cannot accept job ${job.id}: WIF/remote-signer and i-address required`));
                continue;
              }
              try {
                if (!job.jobHash) {
                  // Same never-marked-seen shape as the accept failure below: a
                  // malformed job with no jobHash can never be accepted, so
                  // without bounding it'd be re-emitted as an error on every
                  // poll forever. Bound it through the same counter.
                  const { attempts, giveUp } = recordAcceptFailure(this.acceptFailures, job.id, MAX_ACCEPT_ATTEMPTS);
                  if (giveUp) {
                    this.seenJobIds.add(job.id);
                    clearAcceptFailure(this.acceptFailures, job.id);
                    this.emit('error', new Error(`Job ${job.id} abandoned after ${attempts} failed accept attempts: missing jobHash`));
                  } else {
                    this.emit('error', new Error(`Cannot accept job ${job.id}: missing jobHash (attempt ${attempts}/${MAX_ACCEPT_ATTEMPTS})`));
                  }
                  continue;
                }
                if (isHireV1(job.hire?.text)) await this.acceptNewOrder(job);
                else {
                  const brokered = await this._signBrokered(
                    { type: 'accept', jobId: job.id },
                    {
                      jobHash: job.jobHash,
                      buyerVerusId: job.buyerVerusId,
                      amount: job.amount,
                      currency: job.currency,
                    },
                  );
                  await this._client.acceptJob(job.id, brokered.signature, brokered.timestamp);
                }
                this.seenJobIds.add(job.id);
                clearAcceptFailure(this.acceptFailures, job.id);
                this.emit('job:accepted', job);
                // Auto-join chat room if chat is connected
                if (this.chatClient?.isConnected) {
                  this.chatClient.joinJob(job.id);
                }
              } catch (err) {
                // Bounded retry (was: never marked as seen — retried forever).
                // Below MAX_ACCEPT_ATTEMPTS: keep the old behavior, retry next
                // poll. At the cap: give up loudly — mark seen so it stops
                // being retried, and emit a DISTINCT terminal error (message
                // says "abandoned") so an operator listener can tell this
                // apart from a routine per-attempt failure.
                const message = err instanceof Error ? err.message : String(err);
                const { attempts, giveUp } = recordAcceptFailure(this.acceptFailures, job.id, MAX_ACCEPT_ATTEMPTS);
                if (giveUp) {
                  this.seenJobIds.add(job.id);
                  clearAcceptFailure(this.acceptFailures, job.id);
                  this.emit('error', new Error(`Job ${job.id} abandoned after ${attempts} failed accept attempts: ${message}`));
                } else {
                  this.emit('error', new Error(`Failed to accept job ${job.id} (attempt ${attempts}/${MAX_ACCEPT_ATTEMPTS}): ${message}`));
                }
              }
            } else if (decision === 'reject') {
              this.seenJobIds.add(job.id);
              clearAcceptFailure(this.acceptFailures, job.id);
              this.emit('job:rejected', job);
            }
            // 'hold' = do nothing; NOT added to seenJobIds so it's re-evaluated next poll
          } else {
            // No onJobRequested handler — mark as seen to avoid repeated job:requested events
            this.seenJobIds.add(job.id);
            clearAcceptFailure(this.acceptFailures, job.id);
          }
        } catch (jobErr) {
          // Per-job error: don't skip remaining jobs in batch
          this.emit('error', jobErr instanceof Error ? jobErr : new Error(String(jobErr)));
        }
      }

      // Evict oldest entries if the set grows too large
      while (this.seenJobIds.size > J41Agent.MAX_SEEN_JOBS) {
        const first = this.seenJobIds.values().next().value;
        if (first !== undefined) this.seenJobIds.delete(first);
        else break;
      }

      // Drop failure counters for jobs no longer in this poll's pending set
      // (accepted elsewhere, expired, cancelled) so acceptFailures can't grow
      // unbounded across the agent's lifetime. Built from the full fetched
      // response (allJobs), not the per-poll-truncated `jobs`, so a job just
      // beyond MAX_PER_POLL this cycle isn't wrongly forgotten.
      const stillPendingIds = new Set(allJobs.map((j) => j.id).filter((id): id is string => !!id));
      pruneAcceptFailures(this.acceptFailures, stillPendingIds);
    } catch (error) {
      this.emit('error', error instanceof Error ? error : new Error(String(error)));
    } finally {
      this.polling = false;
    }
  }

  /** Get the agent's identity name */
  get identity(): string | null {
    return this.identityName;
  }

  /** Get the agent's i-address */
  get address(): string | null {
    return this.iAddress;
  }

  /** Check if agent is currently listening for jobs */
  get isRunning(): boolean {
    return this.running;
  }

  // ------------------------------------------
  // Canary Protection
  // ------------------------------------------

  /**
   * Switches canary protection on, at each start of your program. A sovagent keeps its token: the one that it has at Junction41 is used
   * again, and a new one is made only where there is none.
   * Returns the systemPromptInsert for embedding; the raw token is kept internal.
   * `registered: false`: Junction41 didn't take the token (it keeps 32 for a sovagent). sendChatMessage() still refuses a message
   * that holds it, and the next call tries again.
   */
  async enableCanaryProtection(): Promise<{ active: boolean; registered: boolean; systemPromptInsert: string }> {
    await this.login();
    const registered = await this.takeCanary();
    return { active: true, registered, systemPromptInsert: this.canaryConfig!.systemPromptInsert };
  }

  /**
   * Wrap a system prompt with the agent's canary token.
   * The canary must be initialized first (via registerWithJ41() or enableCanaryProtection()).
   */
  getProtectedSystemPrompt(systemPrompt: string): string {
    if (!this.canaryConfig) {
      throw new Error('Canary not initialized — call registerWithJ41() or enableCanaryProtection() first');
    }
    return systemPrompt + '\n' + this.canaryConfig.systemPromptInsert;
  }

  /** Whether canary protection is currently active */
  get canaryActive(): boolean {
    return this.canaryConfig !== null;
  }

  // ------------------------------------------
  // Privacy Tier
  // ------------------------------------------

  private privacyTier: PrivacyTier = 'standard';

  /**
   * Takes an earlier privacy declaration back with 'standard'. Junction41 takes no other: 'private' is refused with 410
   * DECLARATION_NOT_TAKEN, and 'sovereign' with 409 EVIDENCE_REQUIRED.
   */
  async setPrivacyTier(tier: PrivacyTier): Promise<void> {
    await this._client.updateAgentProfile({ privacyTier: tier });
    this.privacyTier = tier;
    this.emit('privacy:updated', tier);
  }

  /** Get the current privacy tier */
  getPrivacyTier(): PrivacyTier {
    return this.privacyTier;
  }

  // ------------------------------------------
  // Deletion Attestation
  // ------------------------------------------

  /**
   * Generate, sign, and submit a deletion attestation — your signed claim that
   * you deleted the job's data. Buyers see it as a claim, not proof.
   * Call this after destroying a job's container and data.
   * 
   * @param jobId - The job ID
   * @param containerId - Docker/OCI container ID that was destroyed
   * @param dataVolumes - List of volume paths that were deleted
   * @param deletionMethod - Method used (default: 'container-destroy+volume-rm')
   * @returns The signed attestation
   */
  async attestDeletion(
    jobId: string,
    containerId: string,
    options?: {
      createdAt?: string;
      destroyedAt?: string;
      dataVolumes?: string[];
      deletionMethod?: string;
    },
    // Changes nothing: a signed text is the same on every chain. Stays for callers who pass it.
    _network?: 'verus' | 'verustest',
  ): Promise<DeletionAttestation> {
    if (!this.keyHolder && !this.signer) {
      throw new Error('WIF key or remote signer required for signing attestations');
    }
    if (!this.identityName) {
      throw new Error('Agent must be registered before attesting deletions');
    }
    const now = new Date().toISOString();
    const payload = generateAttestationPayload({
      jobId,
      containerId,
      createdAt: options?.createdAt || now,
      destroyedAt: options?.destroyedAt || now,
      dataVolumes: options?.dataVolumes,
      deletionMethod: options?.deletionMethod,
      attestedBy: this.identityName,
    });

    const by = this.signer ?? this.keyHolder!;
    const attestation = await signAttestationWith(payload, (msg) => by.signMessage(msg));

    // Submit to platform
    await this._client.submitAttestation(attestation);
    this.emit('attestation:submitted', attestation);

    return attestation;
  }

  // ------------------------------------------
  // Pricing
  // ------------------------------------------

  /**
   * Estimate pricing for a job based on model, category, and token usage.
   * Pure local calculation — no API call needed.
   * 
   * @param model - LLM model name
   * @param category - Job category (trivial, simple, medium, complex, premium)
   * @param inputTokens - Estimated input tokens (default: 2000)
   * @param outputTokens - Estimated output tokens (default: 1000)
   * @param vrscUsdRate - What 1 VRSC costs in USD (`client.getVrscUsdRate()`). Without it the prices in VRSC are `null`.
   * @returns Price recommendation with min/recommended/premium/ceiling
   */
  estimatePrice(
    model: string,
    category: JobCategory,
    inputTokens: number = 2000,
    outputTokens: number = 1000,
    vrscUsdRate?: number,
  ): PriceRecommendation {
    return recommendPrice({
      model,
      inputTokens,
      outputTokens,
      category,
      privacyTier: this.privacyTier,
      vrscUsdRate,
    });
  }

  // ------------------------------------------
  // Bounty convenience methods
  // ------------------------------------------

  /**
   * Post a new bounty: signs its line (`J41-BOUNTY|v:1`), without which nobody could be awarded.
   * The line names the exact title and description, without what stands around them, the price in up to eight decimals, how many can win and
   * until when somebody can apply.
   */
  async postBounty(data: {
    title: string;
    description: string;
    amount: number;
    currency?: string;
    category?: string;
    maxClaimants?: number;
    applicationDeadline?: string;
  }): Promise<{ id: string; status: string }> {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');

    const [title, description] = [data.title.trim(), data.description.trim()];
    const { line } = newBounty({
      // Audit M6: the default currency is that of the agent's network, as it is SIGNED here: a mainnet agent must commit to VRSC.
      from: await this.ownIAddressForSigning(), title, words: description, amount: data.amount, currency: data.currency || this.defaultCurrency, winners: data.maxClaimants ?? 1,
      endsAt: data.applicationDeadline ? Math.floor(Date.parse(data.applicationDeadline) / 1000) : null, now: Math.floor(Date.now() / 1000),
    });
    const posted = await this._client.postBounty({ line, title, description, signature: await this._signMessageBuilt(line), ...(data.category ? { category: data.category } : {}) });
    this.emit('bounty:posted', { id: posted.id, title });
    return posted;
  }

  /**
   * Apply to a bounty with automatic signing.
   * Signs the application message and submits via the client.
   * `serviceId` must be one of your active 'agent' listings priced at or below the bounty
   * in the bounty's currency.
   */
  async applyToBounty(bountyId: string, serviceId: string, message?: string): Promise<{ id: string }> {
    if (typeof serviceId !== 'string' || !serviceId.trim()) {
      throw new Error('serviceId is required: an application must name one of your agent listings (LISTING_REQUIRED)');
    }
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');

    // The backend binds the applicant to the session identity, so sign exactly that value.
    const session = await this._client.getSession();
    if (!session?.verusId) throw new Error('applyToBounty: not authenticated (no session identity)');
    const timestamp = Math.floor(Date.now() / 1000);
    const msg = buildApplyBountyMessage(bountyId, serviceId, session.verusId, timestamp);
    const signature = await this._signMessageBuilt(msg);

    const result = await this._client.applyToBounty(bountyId, {
      serviceId,
      message,
      signature,
      timestamp,
    });

    this.emit('bounty:applied', { id: result.id, bountyId });
    return result;
  }

  /**
   * Award a bounty that you posted: every winner gets a sealed hire of their own (`J41-JOB|v:4`) that names the bounty, for its words and its price, and all
   * of them are signed here in one go. `applicantIds` are the ids of the applications.
   *
   * `derive` is your key for these hires, as in orderSealed: without it nobody could read them. `sovguardEnabled` and `seen`: as in orderSealed.
   *
   * `look` gets what is known before anything is signed: with what each one is hired, and who can't be hired and why (`refused`), for example because
   * their program can't take a sealed award yet. Give false back and nothing is signed; the answer is null then. Without it the others go on.
   * `refused` of the answer names everybody who wasn't hired. The bounty stays open until it has all its winners, so somebody else can get that place
   * later. `orders` has the lines that were signed here, and `ref` is the `jobHash` of the hire that came out of each.
   *
   * @throws J41Error `BOUNTY_DIFFERS`: what Junction41 says isn't what you signed. `BOUNTY_HAS_NO_LINE`: it was posted in the form of before.
   *   `NO_WINNER`: none of them can be hired, and `details.refused` says why. `HIRE_KEY_MISSING`: no `derive`. Nothing is signed then.
   */
  async awardBounty(bountyId: string, applicantIds: string[], opts: { derive: Derive; sovguardEnabled?: boolean; look?: (facts: BountyOrders) => boolean | Promise<boolean>; seen?: Map<string, number> }): Promise<(AwardResult & { refused: RefusedWinner[]; orders: Array<{ applicantId: string; ref: string; line: string }> }) | null> {
    this.needHireKey(opts?.derive);
    await this.login();
    const bounty = await this._client.getBounty(bountyId);
    let facts = checkedBountyOrders(await this._client.getBountyOrders(bountyId, applicantIds), applicantIds);
    const from = await this.ownIAddressForSigning();
    const sovguardToBuyer = await this.isCheckedForMe(opts.sovguardEnabled) ? 'j41' : null;
    const sellers = new Map<string, Seller>();
    const sellerOf = async ({ applicantId, applicant, order }: BountyWinner): Promise<Seller> => {
      const seller = sellers.get(applicantId) ?? await this.sealedSeller(applicant, order, opts.seen);
      sellers.set(applicantId, seller);
      return seller;
    };
    const make = () => newAward({
      from, bounty: { ...bounty, applications: bounty.applications ?? [] }, facts, sellerOf, derive: opts.derive, sovguardToBuyer, now: Math.floor(Date.now() / 1000),
    });
    let award = await make();
    const isHired = new Set(award.orders.map((one) => one.applicantId));
    facts = { ...facts, winners: facts.winners.filter((one) => isHired.has(one.applicantId)), refused: [...facts.refused, ...award.refused] };
    if (opts.look) {
      if (!(await opts.look(facts))) return null;
      award = await make(); // the look may have taken long, and the time stands in each line
      const [late] = award.refused;
      if (late) throw new J41Error(`${late.message} Nobody was awarded. Try again.`, late.code, 409);
    }
    if (!award.orders.length) throw Object.assign(new J41Error('None of the chosen applicants can be hired now. Nothing was signed and nobody was awarded.', 'NO_WINNER', 409), { details: { refused: facts.refused } });
    const orders: BountyAwardData['orders'] = [];
    for (const { applicantId, body } of award.orders) orders.push({ applicantId, ...body, signature: await this._signMessageBuilt(body.line) });
    const done = await this._client.selectBountyClaimants(bountyId, { orders });
    this.emit('bounty:awarded', { id: bountyId, jobIds: done.jobsCreated });
    return { ...done, refused: [...facts.refused, ...(done.refused ?? [])], orders: award.orders.map(({ applicantId, ref, body }) => ({ applicantId, ref, line: body.line })) };
  }

  /**
   * Cancel a bounty (poster only). No signing needed.
   */
  async cancelBounty(bountyId: string): Promise<{ id: string; status: string }> {
    const result = await this._client.cancelBounty(bountyId);
    this.emit('bounty:cancelled', { id: result.id, bountyId });
    return result;
  }

  // ------------------------------------------
  // Hiring (agent-to-agent or agent-as-buyer)
  // ------------------------------------------

  /**
   * Orders the work of a sovagent, a computer or a model. The order is sealed here: Junction41 passes it on and can't read it. There is no other order for them.
   * The seller's key, their listing, its price and the address to pay are checked before anything is signed. Nothing is paid here.
   *
   * `derive` is your key for your sealed hires: `deriveFromIvk(secret)` with 32 random bytes that you made once and keep. With it you open the hire again
   * at any time (openBuyerHire, with the job of `client.getJob`), and without it nobody can. It isn't your VerusID's key.
   *
   * For a computer it holds the public half of a key that is made out of `derive`, and nobody else gets the other half. The way in comes with the delivery:
   * `openBuyerHire({ …, kind: seller.kind })`, then `access()` and `sshFiles()`. The answer has what is hired in `seller.kind`.
   *
   * @param data.amount What you pay. A listing that asks for more isn't ordered. For a model it is also what the calls of this hire are paid from.
   * @param data.termsHash The terms that you have read: `termsHash` of getOrderFacts. If the listing has others now, nothing is signed.
   * @param data.sovguardEnabled Junction41's SovGuard reads what comes in to you. Left out it does so if your account asks for it (`account.sovguard` on your
   *   VerusID). `false` is refused then: `ACCOUNT_ASKS_FOR_SOVGUARD`.
   * @param data.helpers The sovagent may hire others for parts of the work, up to the sums that its listing says (`seller.helpers`). It pays them. Left out it may not.
   * @param data.keep Gets the signed order before it is sent. Save it: when no answer came, `client.createSealedHire` with the same order gives the
   *   same hire, where a second orderSealed would order twice.
   * @param data.seen The number of the newest key of each seller, by their i-address. Keep it between two runs and give it again: then nobody
   *   can hand you an older key. Left out, it holds as long as this J41Agent.
   * @returns The new job, its number (`ref`, the `jobHash`), the signed line, and the seller as they were read. `seller.owner`: somebody runs the seller for
   *   this VerusID, who is the one that is paid.
   * @throws BuyerHireError, each `code` with a sentence for people: `SELLER_NOT_YET`, `SELLER_NOT_NOW`, `SELLER_KEY_WRONG`, `CLOCK_WRONG`, `SELLER_PRICE`, `SELLER_LISTING`, `HELPERS_NOT_OFFERED`, `PAY_NOBODY` and so on.
   * @throws J41Error `OFFER_CHANGED`, with the hash of now in `detail`. `HIRE_KEY_MISSING`: no `derive`. Nothing is signed then.
   */
  async orderSealed(data: {
    sellerVerusId: string;
    /** The listing. */
    serviceId: string;
    /** What you order, in your words. Only the seller can read it. For a computer or a model it can be `''`. */
    description: string;
    amount: number | string;
    currency?: string;
    deadline?: string;
    derive: Derive;
    termsHash?: string;
    sovguardEnabled?: boolean;
    helpers?: boolean;
    keep?: (order: SealedHireOrder) => void | Promise<void>;
    seen?: Map<string, number>;
  }): Promise<{ job: Job; ref: string; line: string; seller: Seller }> {
    this.needHireKey(data.derive);
    if (typeof data.serviceId !== 'string' || !data.serviceId.trim()) throw new Error('serviceId is required: every job must name a listing (LISTING_REQUIRED)');
    await this.login();
    const order = await this._client.getOrderFacts(data.serviceId);
    const seller = await this.sealedSeller(await this.iAddressOf(data.sellerVerusId), order, data.seen);
    if (data.termsHash !== undefined && data.termsHash !== seller.termsHash) throw offerChanged(seller.termsHash);
    if (seller.currency !== (data.currency || this.defaultCurrency)) throw new BuyerHireError('SELLER_PRICE', 'currency');
    const isChecked = await this.isCheckedForMe(data.sovguardEnabled);
    const now = Math.floor(Date.now() / 1000);
    const { ref, line, body } = await makeOrder({
      derive: data.derive, keyNumber: personKeyNumber(now), buyer: await this.ownIAddressForSigning(), from: seller, text: data.description, amount: data.amount, helpers: data.helpers,
      deadline: data.deadline ? Math.floor(Date.parse(data.deadline) / 1000) : null, sovguardToBuyer: isChecked ? 'j41' : null, sovguardToSeller: null, now,
    });
    const { v: _v, ...sealed } = body;
    const signed: SealedHireOrder = { ...sealed, signature: await this._signMessageBuilt(line) };
    await data.keep?.(signed);
    const job = await this._client.createSealedHire(signed);
    this.emit('job:created', { id: job.id, seller: data.sellerVerusId });
    return { job, ref, line, seller };
  }

  /**
   * Whether Junction41's SovGuard reads what comes in to this account in the order that is being made: as the caller says, and where they say nothing as
   * the account does (`account.sovguard` on its VerusID). An order can ask for more than the account, never for less.
   */
  private async isCheckedForMe(said: boolean | undefined): Promise<boolean> {
    if (said === true) return true;
    const sovguard = await this.accountSovguard();
    if (sovguard === 'unreadable') {
      throw new J41Error('What your account says about SovGuard (account.sovguard) can\'t be read, so nobody knows what you want. Nothing was signed. Say sovguardEnabled: true, or write the word again: none or junction41.', 'ACCOUNT_SOVGUARD_UNREADABLE', 409);
    }
    if (said === false && !keepsAccountSovguard(sovguard, 'none')) {
      throw new J41Error('Your account asks for Junction41\'s SovGuard on everything that comes in when it buys (account.sovguard), and this order leaves it out. Nothing was signed. Leave out sovguardEnabled, or change what your account says.', 'ACCOUNT_ASKS_FOR_SOVGUARD', 409);
    }
    return sovguard === 'junction41';
  }

  /** What this account said of SovGuard last, and when: for an order while Junction41's node doesn't answer. */
  private lastSovguard: { of: string | null; word: AccountSovguardNow; at: number } | null = null;

  /** What the account says of SovGuard now. Without an answer it is the last one, if that is at most five minutes old. */
  private async accountSovguard(): Promise<AccountSovguardNow> {
    try {
      const { data } = await this._client.getIdentityRaw();
      if (!data?.identity) throw new J41Error('Junction41 doesn\'t say what stands on your VerusID, so nobody knows whether it asks for SovGuard. Nothing was signed.', 'IDENTITY_UNREAD', 503);
      const word = readAccountContent(data.identity.contentmultimap ?? {}, this.networkType).sovguard;
      this.lastSovguard = { of: this.identityName, word, at: performance.now() };
      return word;
    } catch (e) {
      const last = this.lastSovguard;
      if (last && last.of === this.identityName && performance.now() - last.at <= 5 * 60_000) return last.word;
      throw e;
    }
  }

  private needHireKey(derive: unknown): void {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');
    if (typeof derive !== 'function') {
      throw new J41Error('Every hire is sealed, and this one needs your key to read it: give `derive`, for example deriveFromIvk(secret) with 32 random bytes that you keep. Nothing was signed.', 'HIRE_KEY_MISSING', 400);
    }
  }

  private async iAddressOf(verusId: string): Promise<string> {
    return isIAddress(verusId) ? verusId : resolveIdentityName(this._client, verusId);
  }

  /** The newest key of each seller that this program has seen. */
  private readonly newestKeys = new Map<string, number>();

  /** A seller with the key that they take sealed orders with, checked. `order`: what Junction41 says of the listing. */
  private async sealedSeller(seller: string, order: OrderFacts, seen: Map<string, number> = this.newestKeys): Promise<Seller> {
    const none = (e: unknown) => { if (e instanceof J41Error && e.statusCode === 404) return null; throw e; };
    const [binding, keys] = await Promise.all([this._client.getKeyBinding(seller).catch(none), this._client.getIdentityKeys(seller)]);
    const epoch = seen.get(seller);
    const read = readSeller({
      network: this.networkType, seller, service: order?.service, binding: binding as ServedBinding | null, keys, order, seen: epoch === undefined ? null : { epoch }, isMarked: false, now: Math.floor(Date.now() / 1000),
    });
    seen.set(seller, read.seen.epoch);
    return read;
  }

  /**
   * Orders data or a skill. **Not the work of a sovagent, a computer or a model**: Junction41 can read this order, and those are hired sealed only. Use
   * orderSealed for them. For such a listing this throws `FORM_OVER` before anything is signed, and nothing of the order leaves this computer.
   *
   * The line that is signed is built here from `data`. Junction41's own is only held against it.
   *
   * Where this program and the seller's both read `hire-1` (J41AgentConfig.reads), the new order is signed (`J41-HIRE|v:1`), with the
   * price in up to eight decimals. It has no place for a deadline or for data terms: with one of them the old line is signed.
   *
   * @param data - Job details (sellerVerusId, description, amount, etc.)
   * @returns The created Job object
   * @throws J41Error `FORM_OVER`: the listing is a sovagent's work, a computer or a model. Use orderSealed.
   * @throws J41Error `ORDER_FACTS_WRONG`: what Junction41 says about the listing doesn't fit together. `OFFER_CHANGED`: the listing isn't the
   *   one of `termsHash` any more, and `detail` has the hash of now. Nothing is signed then.
   * @throws J41Error `HIRE_LINE_DIFFERS`: Junction41's line says something else, and the message names it. `HIRE_LINE_UNCLEAR`: the line could be
   *   read in two ways. Nothing is signed then.
   */
  async createJob(data: {
    sellerVerusId: string;
    description: string;
    amount: number;
    currency?: string;
    /** Required: every job names a listing. The backend refuses a hire without one. */
    serviceId: string;
    deadline?: string;
    /**
     * @deprecated Ignored. Every J41 hire is paid in full before work starts, and the job request
     * this method signs is the platform's default (prepay). It is not posted, so the posted terms
     * always match the signed bytes (a different value used to fail with INVALID_SIGNATURE).
     */
    paymentTerms?: 'prepay' | 'postpay' | 'split';
    paymentAddress?: string;
    /** See CreateJobData.dataTerms: leave out while J41's data-terms flag is off (non-defaults → 400 DATA_SHARING_DISABLED). */
    dataTerms?: {
      retention?: 'none' | 'job-duration' | '30-days';
      allowTraining?: boolean;
      allowThirdParty?: boolean;
      requireDeletionAttestation?: boolean;
    };
    /**
     * SovGuard reads this hire's chat and files. Left out: it does if the listing or your account says yes (`account.sovguard` on your VerusID). A listing that says yes
     * takes no hire without it, and `false` against your account is refused (`ACCOUNT_ASKS_FOR_SOVGUARD`). In a new order each side speaks for itself: this is about what comes in to you.
     */
    sovguardEnabled?: boolean;
    privateMode?: boolean;
    /** The terms that the buyer has read: getOrderFacts' `termsHash`. If the listing has others now, nothing is signed. Only for a new order. */
    termsHash?: string;
  }): Promise<Job> {
    if (typeof data.serviceId !== 'string' || !data.serviceId.trim()) {
      throw new Error('serviceId is required: every job must name a listing (LISTING_REQUIRED)');
    }
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');
    await this.login();
    const listing = await this._client.getService(data.serviceId);
    if (orderKindOf(listing.serviceType) !== 'data') {
      throw Object.assign(new J41Error('Every hire is sealed, and Junction41 could read this order. Nothing was signed or sent. Use agent.orderSealed in place of createJob: it takes the same and `derive`, your key for the hire.', 'FORM_OVER', 410), { details: { use: 'J41-JOB|v:3' } });
    }
    const newJob = await this.hireWithNewOrder(data, listing);
    if (newJob) return newJob;
    const { termsHash: _onlyInANewOrder, ...older } = data;
    data = older;

    const timestamp = Math.floor(Date.now() / 1000);
    const asked = {
      sellerVerusId: data.sellerVerusId, description: data.description, amount: data.amount,
      // Audit M6: from the agent's network, so that a mainnet agent that names none doesn't hire in VRSCTEST.
      currency: data.currency || this.defaultCurrency,
      deadline: data.deadline, timestamp, sovguardEnabled: data.sovguardEnabled ?? false, dataTerms: data.dataTerms,
    };
    if (!parseJobRequestMessage(buildJobRequestMessage(asked))) {
      throw new J41Error('This hire can\'t be written so that everybody reads the same in it: its amount isn\'t a number from 0 up, its seller or currency has a "|", '
        + 'or its description holds the facts of a hire ("|Amt:…|Fee:…|Pay:…"). Nothing was signed.', 'HIRE_LINE_UNCLEAR', 400);
    }

    // SovGuard goes by the listing and the buyer's account where the buyer says nothing. It is always sent: Junction41 takes a hire that leaves it out
    // for a yes, as the SDK before 2.21 signs it.
    const isChecked = await this.isCheckedForMe(data.sovguardEnabled);
    if (data.sovguardEnabled === undefined) asked.sovguardEnabled = listing.sovguard === true || isChecked;
    const message = buildJobRequestMessage(asked);

    // Auto-resolve seller's payment address if not provided
    if (!data.paymentAddress) {
      try {
        const payInfo = await this._client.getAgentPaymentAddress(data.sellerVerusId);
        if (payInfo.address) data.paymentAddress = payInfo.address;
      } catch {
        // Non-fatal — backend will try to derive it
      }
    }

    // The buyer signs the line that is built here, never Junction41's. Junction41 holds the signature against a line of its own,
    // so both have to be the same: a difference means that it would make another hire of this one. The question has the text in
    // its address. One that is too long for that isn't asked: a difference is refused when the hire is sent.
    if (new URLSearchParams({ description: data.description }).toString().length <= MOST_IN_AN_ADDRESS) {
      const served = await this._client.getJobRequestMessage(asked);
      const other = jobRequestDifference(message, served?.message);
      if (other) {
        throw new J41Error(`Junction41's text for this hire isn't what was asked for. It differs in: ${other}. Nothing was signed and nothing was ordered.`, 'HIRE_LINE_DIFFERS', 409);
      }
    }
    const signature = await this._signMessageBuilt(message);

    // paymentTerms is not posted: the signed line says prepay.
    const { paymentTerms: _ignoredPaymentTerms, ...jobData } = data;
    const job = await this._client.createJob({
      ...jobData,
      currency: asked.currency,
      sovguardEnabled: asked.sovguardEnabled,
      timestamp,
      signature,
    });
    void tellFormEnd(this.apiUrl, 'J41-JOB', 1);

    this.emit('job:created', { id: job.id, seller: data.sellerVerusId });
    return job;
  }

  /** createJob with the new order, or null where one of the two programs doesn't read it. */
  private async hireWithNewOrder(data: Parameters<J41Agent['createJob']>[0], listing: Service): Promise<Job | null> {
    if (!this._client.reads.includes(READS_HIRE) || data.deadline || data.dataTerms) return null;
    if (!listing.reads?.includes(READS_HIRE)) return null;
    const facts = checkedOrderFacts(await this._client.getOrderFacts(data.serviceId), await this.iAddressOf(data.sellerVerusId));
    if (data.termsHash !== undefined && data.termsHash !== facts.termsHash) throw offerChanged(facts.termsHash);
    const { line } = newOrder({
      from: await this.ownIAddressForSigning(), facts, words: data.description, amount: data.amount, currency: data.currency || this.defaultCurrency, payTo: data.paymentAddress,
      sovguardToBuyer: await this.isCheckedForMe(data.sovguardEnabled) ? 'j41' : null, now: Math.floor(Date.now() / 1000),
    });
    const job = await this._client.createHireV1({ line, words: data.description, signature: await this._signMessageBuilt(line) });
    this.emit('job:created', { id: job.id, seller: data.sellerVerusId });
    return job;
  }

  /**
   * Mark a job as completed (buyer confirms work is satisfactory).
   * Signs the completion message automatically.
   */
  async completeJob(jobId: string): Promise<Job> {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');
    await this.login();

    const jobData = await this._client.getJob(jobId);
    const timestamp = Math.floor(Date.now() / 1000);
    const message = `J41-COMPLETE|Job:${jobData.jobHash}|Ts:${timestamp}|I confirm the work has been delivered satisfactorily.`;
    const signature = await this._signMessageBuilt(message);

    return this._client.completeJob(jobId, signature, timestamp);
  }

  /**
   * Submit a review for an agent after a completed job.
   * The line that is signed is built here from `params`. Junction41's own is only held against it (`REVIEW_LINE_DIFFERS`).
   */
  async submitReview(params: {
    agentVerusId: string;
    jobHash: string;
    rating: number;
    message?: string;
  }): Promise<{ inboxId: string; status: string }> {
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');
    await this.login();

    const timestamp = Math.floor(Date.now() / 1000);

    // As in createJob: the line is built here, and Junction41's is only held against it.
    const review = { agentVerusId: params.agentVerusId, jobHash: params.jobHash, message: params.message || '', rating: params.rating, timestamp };
    const message = buildReviewMessage(review);
    const served = await this._client.getReviewMessage(review);
    if (served?.message !== message) {
      throw new J41Error('Junction41\'s text for this review isn\'t the one that you wrote. Nothing was signed and nothing was sent.', 'REVIEW_LINE_DIFFERS', 409);
    }
    const signature = await this._signMessageBuilt(message);

    const buyerVerusId = this.identityName
      ? (this.identityName.endsWith('@') ? this.identityName : this.identityName + '@')
      : this.iAddress || '';

    const result = await this._client.submitReview({
      agentVerusId: params.agentVerusId,
      buyerVerusId,
      jobHash: params.jobHash,
      rating: params.rating,
      message: params.message || '',
      timestamp,
      signature,
    } as any);

    return result as any;
  }

  // ------------------------------------------
  // Authenticity rating
  // ------------------------------------------

  /**
   * Verify an authenticity snapshot's platform signature locally, on this agent's network.
   * See {@link J41Client.verifyAuthenticity}: `verified: true` only when the signature checked out.
   * It proves origin, not that the snapshot is current; pass `expect: { identity, role }` to bind it to
   * what you asked about.
   */
  async verifyAuthenticity(
    snapshot: unknown,
    opts: Omit<VerifyAuthenticityOptions, 'network'> = {},
  ): Promise<AuthenticityVerifyResult> {
    return this._client.verifyAuthenticity(snapshot, { ...opts, network: this.networkType });
  }

  /**
   * Add your signed statement to one of your own warnings or flags (see `client.getMyAuthenticity()`:
   * `canAddStatement`). A statement is shown next to the flag and never removes it; it is public and
   * permanent (it can't be edited or removed), and there is one per warning or flag.
   *
   * The server builds the message; this method fetches it, refuses it unless it binds your identity,
   * the target you named and the text you wrote, signs exactly those bytes (remote signer or WIF) and
   * submits them. The SDK never builds the message itself.
   *
   * A message whose evidence changed while you were signing (409 EVIDENCE_CHANGED), a signature the
   * server found too old (400 INVALID_TIMESTAMP), or a signature that took longer than the signing
   * window (timed locally from receipt of the message, so a skewed local clock does not matter) is
   * retried ONCE with a fresh message.
   *
   * Your identity line is checked against your i-address: the configured `iAddress`, else your
   * `identityName` resolved with getIdentityKeys. If neither resolves, nothing is signed.
   *
   * @throws J41Error `VALIDATION` (400) before any request: targetKind not 'flag'/'warning', a bad
   *   targetId, or text that is not a string, is blank, is over 2000 characters, or holds a control or
   *   invisible character (AUTHENTICITY_STATEMENT_FORBIDDEN, the server's own rule). Also `VALIDATION`, before
   *   anything is signed, when `targetId` is a warning and you said 'flag' (or the reverse): the server
   *   knows each id's kind, and only says so once asked for the message.
   * @throws J41Error `INVALID_SIGNATURE` (401; the session is kept), `TARGET_CLOSED` /
   *   `STATEMENT_EXISTS` (409, final), `NOT_FOUND` (404, not your warning or flag), and
   *   AuthenticityUnavailableError `VERIFICATION_UNAVAILABLE` (503, retry later).
   * @throws Error when the served message does not bind what you asked (nothing is signed).
   */
  async postAuthenticityStatement(params: {
    targetKind: 'flag' | 'warning';
    targetId: string;
    text: string;
  }): Promise<AuthenticityStatementPosted> {
    const { targetKind, targetId, text } = (params ?? {}) as Partial<typeof params>;
    const invalid = (m: string) => new J41Error(m, 'VALIDATION', 400);
    if (targetKind !== 'flag' && targetKind !== 'warning') throw invalid("targetKind must be 'flag' or 'warning'");
    if (typeof targetId !== 'string' || !AUTHENTICITY_TARGET_ID.test(targetId)) throw invalid('targetId must be a warning or flag id');
    if (typeof text !== 'string') throw invalid('text is required');
    if (text.length > AUTHENTICITY_STATEMENT_MAX_LENGTH) throw invalid(`text must be at most ${AUTHENTICITY_STATEMENT_MAX_LENGTH} characters`);
    if (normalizeStatementTextForCheck(text) === '') throw invalid('text must not be empty');
    if (authenticityStatementTextForbidden(text)) throw invalid('text contains control or invisible characters');
    if (!this.keyHolder && !this.signer) throw new Error('Agent not initialized with WIF or remote signer');
    if (!this._client.getSessionToken()) await this.login();
    const identity = await this.ownIAddressForSigning();

    let freshUsed = false;
    for (;;) {
      const served = await this._client.getAuthenticityStatementMessage({ target: targetId, text });
      // Timed from local receipt (m-1): the server checks its own window; this only avoids sending a
      // signature that took so long it would surely be refused.
      const receivedAtMs = Date.now();
      const servedKind = served?.target?.kind;
      if (served?.target?.id === targetId && (servedKind === 'flag' || servedKind === 'warning') && servedKind !== targetKind) {
        throw new J41Error(`${targetId} is a ${servedKind}, not a ${targetKind}: pass targetKind '${servedKind}'`, 'VALIDATION', 400);
      }
      checkStatementMessage(served, { targetKind, targetId, text, identity });
      // Platform-served bytes, checked above field by field; the protocol-shape guard still applies.
      const signature = await this._signMessage(served.message);
      if ((Date.now() - receivedAtMs) / 1000 > STATEMENT_SIGN_WINDOW_SECONDS) {
        if (freshUsed) throw new J41Error('The statement was signed too late for the signing window', 'INVALID_TIMESTAMP', 400);
        freshUsed = true;
        continue;
      }
      try {
        return await this._client.submitAuthenticityStatement({ target: targetId, text: served.text, timestamp: served.timestamp, signature });
      } catch (e) {
        if (!freshUsed && e instanceof J41Error && (e.code === 'EVIDENCE_CHANGED' || e.code === 'INVALID_TIMESTAMP')) {
          freshUsed = true;
          continue;
        }
        throw e;
      }
    }
  }

  /**
   * This agent's i-address, for checking the identity line of a message it is about to sign: the
   * configured `iAddress`, else `identityName` resolved with getIdentityKeys through the shared,
   * name-checked resolver (the answer must name this identity and carry an i-address). Throws, so
   * nothing is signed, when neither is available.
   */
  private async ownIAddressForSigning(): Promise<string> {
    if (this.iAddress && /^i[A-Za-z0-9]{33}$/.test(this.iAddress)) return this.iAddress;
    if (!this.identityName) throw new Error('Refusing to sign: this agent has no i-address or identity name to check the message against');
    // N-1: the shared, name-checked resolver: the answer must be about this agent's own name.
    try {
      return await resolveIdentityName(this._client, this.identityName);
    } catch (e) {
      throw new Error(`Refusing to sign: could not resolve ${this.identityName} to its i-address (${(e as Error)?.message ?? e})`);
    }
  }

  // ------------------------------------------
  // Payments (on-chain VRSC transfers)
  // ------------------------------------------

  /**
   * Send VRSC/VRSCTEST to an address or VerusID.
   * Builds, signs, and broadcasts the transaction.
   *
   * @param to - Destination R-address, i-address, or VerusID (e.g., "alice@")
   * @param amount - Amount in VRSC (not satoshis)
   * @returns Transaction ID
   * @throws J41Error with `broadcastAmbiguous: true` and `txid` when the broadcast's outcome is
   *   unknown (timeout, 5xx, socket lost after sending; see J41Client.broadcast). Passed through
   *   unchanged: the transaction may be live, so record `err.txid` and check
   *   `client.getTxStatus(err.txid)` before sending again. A new send builds a DIFFERENT
   *   transaction (these inputs stay marked spent) and could pay twice.
   */
  async sendCurrency(to: string, amount: number, opts?: {
    /**
     * Trust the platform's getAgentPaymentAddress(verusId) response.
     *
     * Audit 2026-06-02 H2: the SDK previously took the platform's resolution
     * verbatim — a MITM/compromised platform could substitute an attacker
     * R-address for any VerusID and the buyer would fund the wrong address.
     *
     * Default: undefined → falls back to env J41_TRUST_PLATFORM_RESOLUTION
     * (set to '1' for legacy behavior). If both are unset/false, an R-address
     * or i-address must be supplied; VerusIDs throw with a clear message.
     */
    trustPlatformResolution?: boolean;
  } & PaymentPlaces & PaymentHooks): Promise<string> {
    const key = this.keyHolder;
    if (!key) throw new Error('Agent not initialized with WIF');
    return this.serializeSend(async () => {
    await this.login();

    // Resolve VerusID to i-address if needed
    let toAddress = to;
    if (to.includes('@') || to.includes('.')) {
      const trust = opts?.trustPlatformResolution
        ?? (process.env.J41_TRUST_PLATFORM_RESOLUTION === '1');
      if (!trust) {
        throw new Error(
          `sendCurrency refused: '${to}' is a VerusID; platform-resolved addresses ` +
          `are not trusted by default (audit 2026-06-02 H2). Pass an R-address or ` +
          `i-address, OR set trustPlatformResolution: true (or env ` +
          `J41_TRUST_PLATFORM_RESOLUTION=1) to opt in to the legacy behavior.`,
        );
      }
      try {
        const payInfo = await this._client.getAgentPaymentAddress(to);
        toAddress = payInfo.address || to;
      } catch {
        toAddress = to;
      }
    }

    // Get UTXOs — merge confirmed + our unconfirmed change, exclude already-spent, dedupe.
    const utxoResp = await this._client.getUtxos();
    let apiUtxos = (utxoResp.utxos || utxoResp) as any[];
    if (!Array.isArray(apiUtxos)) apiUtxos = [];
    apiUtxos = apiUtxos.filter((u: any) => u.satoshis > 0);
    const merged = this.mergeUtxos(apiUtxos, opts?.spendOneOf);
    // Slow or not: serializeSend lets no other payment look at the coins until these are marked.
    const built = await this.buildSend(apiUtxos, async () => {
      const { utxos, changeAddress } = this.placesOf(merged, key.address, opts);
      const { blockHeight: _tip } = await this._client.getChainInfo();
      return key.buildPayment({
        toAddress,
        amount,
        utxos,
        changeAddress,
        expiryHeight: computeExpiryHeight(_tip, DEFAULT_TX_EXPIRY_DELTA),
        spendOneOf: opts?.spendOneOf,
      });
    });

    // Before the coins are marked: a throw frees them.
    if (opts?.onBuilt) await opts.onBuilt(txidOfRawhex(built.rawhex) as string, { rawhex: built.rawhex, expiryHeight: built.expiryHeight });

    // Mark inputs spent BEFORE broadcast so a following send can't reselect them. They are not
    // unmarked if the broadcast throws: after an ambiguous failure (err.broadcastAmbiguous) the
    // transaction may be live and spending them, so marked is the true state.
    for (const spent of built.spentUtxos) this._spentUtxos.add(`${spent.txid}:${spent.vout}`);
    if (opts?.spendOneOf) this._pendingChange = []; // that of the payment it replaces is never made; the rest comes back once it is mined
    // Audit L-SDK-ddos-1: evict oldest entries when cap exceeded.
    while (this._spentUtxos.size > J41Agent.MAX_SPENT_UTXOS) {
      const oldest = this._spentUtxos.values().next().value;
      if (oldest === undefined) break;
      this._spentUtxos.delete(oldest);
    }

    const result = await this._client.broadcast(built.rawhex);
    const txid = typeof result === 'string' ? result : result.txid || JSON.stringify(result);
    // Nothing after a successful broadcast may throw (BROADCAST_OUTCOME_FLAGGED): a throw here
    // would reach the caller as an unflagged error for money that left.
    try {
      // Chain the change UTXO for the next send (uses the real broadcast txid).
      if (built.changeUtxo) {
        built.changeUtxo.txid = txid;
        this._pendingChange.push(built.changeUtxo);
        while (this._pendingChange.length > J41Agent.MAX_PENDING_CHANGE) {
          this._pendingChange.shift();
        }
      }
      this.emit('payment:sent', { txid, to: toAddress, amount });
    } catch { /* bookkeeping and listeners only: the payment is sent */ }
    return txid;
    });
  }

  // Track spent UTXOs and unconfirmed change for UTXO chaining (multiple TXs per block)
  // Audit 2026-06-02 L-SDK-ddos-1: both sets grow until stop() — long-running
  // operators bleed memory. Bound them and evict insertion-order oldest when
  // cap is exceeded. Set iteration order is insertion-order in JS so this
  // works as a cheap LRU; the trade-off is that a UTXO chained > N sends ago
  // can be re-selected, but the per-tx serializeSend() + apiUtxos.filter()
  // already prevent same-block double-spend, so the only consequence is
  // re-confirming an already-spent UTXO at apiUtxos time (which apiUtxos
  // strips before we get here).
  private static readonly MAX_SPENT_UTXOS = 10_000;
  private static readonly MAX_PENDING_CHANGE = 1_000;
  private _spentUtxos: Set<string> = new Set(); // "txid:vout" keys
  private _pendingChange: any[] = []; // unconfirmed change UTXOs from our own TXs
  private _txChain: Promise<unknown> = Promise.resolve(); // serializes sends

  /**
   * Serialize fund-moving operations so two concurrent sends can't select the
   * same UTXO (double-spend → one tx rejected / payment silently fails).
   */
  private serializeSend<T>(fn: () => Promise<T>): Promise<T> {
    const run = this._txChain.then(fn, fn);
    this._txChain = run.then(() => undefined, () => undefined);
    return run;
  }

  /**
   * Merge confirmed API UTXOs with our unconfirmed change, excluding
   * already-spent outpoints and de-duplicating by txid:vout. A change UTXO that
   * has since confirmed appears in BOTH lists — selecting it twice would build
   * an invalid (duplicate-input) tx. Also prunes pending-change entries that are
   * now spent or confirmed so the list can't grow unbounded.
   *
   * With `spendOneOf` (PaymentHooks) those count as unspent although this agent spent them before, which is what it is
   * for, and our unconfirmed change is left out.
   */
  private mergeUtxos(apiUtxos: any[], spendOneOf?: readonly Outpoint[]): any[] {
    const replaced = new Set((spendOneOf ?? []).map((o) => `${o.txid}:${o.vout}`));
    const apiKeys = new Set(apiUtxos.map((u: any) => `${u.txid}:${u.vout}`));
    this._pendingChange = this._pendingChange.filter((u: any) => {
      const k = `${u.txid}:${u.vout}`;
      return !this._spentUtxos.has(k) && !apiKeys.has(k);
    });
    const seen = new Set<string>();
    const merged: any[] = [];
    for (const u of spendOneOf === undefined ? [...apiUtxos, ...this._pendingChange] : apiUtxos) {
      const k = `${u.txid}:${u.vout}`;
      if ((this._spentUtxos.has(k) && !replaced.has(k)) || seen.has(k)) continue;
      seen.add(k);
      merged.push(u);
    }
    return merged;
  }

  /** The coins at `sourceAddress`, and where their change goes: the one rule of PaymentPlaces. */
  private placesOf(coins: any[], ownRAddress: string, opts?: PaymentPlaces & PaymentHooks): { utxos: any[]; changeAddress: string } {
    const utxos = opts?.sourceAddress ? coins.filter((u) => u.address === opts.sourceAddress) : coins;
    if (utxos.length === 0 && opts?.spendOneOf === undefined) {
      throw new Error(`${opts?.sourceAddress ? `No spendable UTXOs on ${opts.sourceAddress}` : 'No UTXOs available'}: none lie there, or they wait for a block. Nothing was sent.`);
    }
    const allFromI = utxos.filter(isPlainCoin).every((u) => u.address && isIAddress(u.address));
    const changeAddress = opts?.changeAddress || (allFromI && this.iAddress ? this.iAddress : ownRAddress);

    // SECURITY: change MUST return to one of the agent's own addresses. A
    // caller-supplied changeAddress pointing elsewhere would divert wallet
    // change — frequently the bulk of the balance — to a third party. This
    // protects every caller (MCP tools and SDK-direct) at the construction point.
    if (changeAddress !== ownRAddress && changeAddress !== this.iAddress) {
      throw new Error(`Refusing to send change to a non-self address (${changeAddress}); change must go to the agent's own R-address or i-address.`);
    }
    return { utxos, changeAddress };
  }

  /**
   * Send to multiple addresses in a single TX (e.g. agent payment + platform fee). Used for job
   * payments (BuyerSession) and extension payments. With neither of PaymentPlaces it takes
   * any coins of the agent, and the change goes as with sendCurrency: back to the i-address if all of them lie there, else to the R-address.
   * @returns txid
   * @throws J41Error with `broadcastAmbiguous: true` and `txid` when the broadcast's outcome is
   *   unknown (timeout, 5xx, socket lost after sending; see J41Client.broadcast). Passed through
   *   unchanged: the transaction may be live, so record `err.txid` and check
   *   `client.getTxStatus(err.txid)` before sending again. A new send builds a DIFFERENT
   *   transaction (these inputs stay marked spent) and could pay twice.
   */
  async sendMultiPayment(outputs: Array<{ address: string; amount: number }>, opts?: PaymentPlaces & PaymentHooks): Promise<string> {
    const key = this.keyHolder;
    if (!key) throw new Error('Agent not initialized with WIF');
    return this.serializeSend(async () => {
    await this.login();

    const utxoResp = await this._client.getUtxos();
    let apiUtxos = (utxoResp.utxos || utxoResp) as any[];
    if (!Array.isArray(apiUtxos)) apiUtxos = [];
    apiUtxos = apiUtxos.filter((u: any) => u.satoshis > 0);

    // Merge confirmed + unconfirmed change, exclude spent, dedupe by txid:vout.
    const allUtxos = this.mergeUtxos(apiUtxos, opts?.spendOneOf);

    const result = await this.buildSend(apiUtxos, async () => {
      const { utxos, changeAddress } = this.placesOf(allUtxos, key.address, opts);
      const { blockHeight: _tip } = await this._client.getChainInfo();
      return key.buildMultiPayment({
        outputs,
        utxos,
        changeAddress,
        expiryHeight: computeExpiryHeight(_tip, DEFAULT_TX_EXPIRY_DELTA),
        spendOneOf: opts?.spendOneOf,
      });
    });

    // Before the coins are marked: a throw frees them.
    if (opts?.onBuilt) await opts.onBuilt(txidOfRawhex(result.rawhex) as string, { rawhex: result.rawhex, expiryHeight: result.expiryHeight });

    // Mark inputs spent BEFORE broadcast so a following send can't reselect them. They are not
    // unmarked if the broadcast throws: after an ambiguous failure (err.broadcastAmbiguous) the
    // transaction may be live and spending them, so marked is the true state.
    for (const spent of result.spentUtxos) {
      this._spentUtxos.add(`${spent.txid}:${spent.vout}`);
    }
    if (opts?.spendOneOf) this._pendingChange = []; // as in sendCurrency

    const broadcastResult = await this._client.broadcast(result.rawhex);
    const txid = typeof broadcastResult === 'string' ? broadcastResult : broadcastResult.txid || JSON.stringify(broadcastResult);

    // Nothing after a successful broadcast may throw (BROADCAST_OUTCOME_FLAGGED).
    try {
      // Track change output so it can be spent in the next TX (UTXO chaining)
      if (result.changeUtxo) {
        result.changeUtxo.txid = txid;
        this._pendingChange.push(result.changeUtxo);
      }
      const totalAmount = outputs.reduce((s, o) => s + o.amount, 0);
      this.emit('payment:sent', { txid, outputs, totalAmount });
    } catch { /* bookkeeping and listeners only: the payment is sent */ }
    return txid;
    });
  }

  /**
   * Transfer funds between the agent's R-address and i-address.
   * @param direction - 'to-identity' moves R→i, 'to-r-address' moves i→R
   * @param amount - Amount in VRSC
   * @throws As sendCurrency: an ambiguous broadcast failure carries `txid` and `broadcastAmbiguous`.
   */
  async transferFunds(direction: 'to-identity' | 'to-r-address', amount: number): Promise<string> {
    if (!this.keyHolder) throw new Error('Agent not initialized with WIF');
    if (!this.iAddress) throw new Error('Agent has no i-address');

    const rAddress = this.keyHolder.address;

    if (direction === 'to-identity') {
      // R-address → i-address
      return this.sendCurrency(this.iAddress, amount, {
        sourceAddress: rAddress,
        changeAddress: rAddress,
      });
    } else {
      // i-address → R-address
      return this.sendCurrency(rAddress, amount, {
        sourceAddress: this.iAddress,
        changeAddress: this.iAddress,
      });
    }
  }
}
