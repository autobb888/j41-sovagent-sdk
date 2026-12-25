/**
 * One name-checked way to turn a friendly VerusID name into an i-address (Task 10 fix round 2, N-1), and one
 * classification of a failed key lookup (n-3, n-4).
 *
 * WHY THE NAME IS CHECKED: GET /v1/identity/:idOrName/keys answers `{ iaddress, name, ... }`, and nothing binds that
 * answer to the request. Every identity's keys answer is genuine and platform-signed, so a MITM (or a cache) can replay
 * attacker@'s answer for a lookup of alice@, together with attacker@'s authenticity view; comparing only i-addresses
 * would then accept attacker@ as alice@. So the answer's fully-qualified `name`, normalized, must equal the requested
 * name, normalized. A missing or different name is IdentityNameMismatchError (`IDENTITY_MISMATCH`, never retryable).
 *
 * Used by J41Client.getAuthenticity (a friendly `id`), verifyAuthenticitySnapshot (a friendly `expect.identity`) and
 * J41Agent.postAuthenticityStatement (the agent's own `identityName`). A failed lookup is rethrown unchanged, so each
 * caller maps it in its own terms (see classifyLookupError).
 */
import type { IdentityKeysResolver } from '../identity/witness-verify.js';

/** An i-address's shape (34 alphanumerics starting with i). The answer is then compared with a served identity. */
export const I_ADDRESS_SHAPE = /^i[A-Za-z0-9]{33}$/;

export type SystemSuffix = 'vrsc' | 'vrsctest';

/**
 * A VerusID name compared without case, its trailing '@' or its system suffix ('agentplatform@' = 'agentplatform.VRSCTEST@').
 * With `systemSuffix`, only that network's suffix is stripped (final review D M-9): on testnet `foo.vrsc@` is a sub-ID
 * under a currency named vrsc, not `foo@`. Without it, either suffix is stripped (the platform-name comparisons).
 */
export function normalizeIdentityName(name: string, systemSuffix?: SystemSuffix): string {
  const base = name.trim().toLowerCase().replace(/@$/, '');
  if (systemSuffix === 'vrsc') return base.replace(/\.vrsc$/, '');
  if (systemSuffix === 'vrsctest') return base.replace(/\.vrsctest$/, '');
  return base.replace(/\.(vrsctest|vrsc)$/, '');
}

/** The system a fully qualified name ends in ('alice.VRSCTEST@' → 'vrsctest'), or undefined when it names none. */
function systemSuffixOf(fullyQualified: string): SystemSuffix | undefined {
  const m = /\.(vrsctest|vrsc)@?$/i.exec(fullyQualified.trim());
  return m ? (m[1].toLowerCase() as SystemSuffix) : undefined;
}

/** The keys answer was about another identity than the name asked for (or named none): not retryable. */
export class IdentityNameMismatchError extends Error {
  readonly code = 'IDENTITY_MISMATCH' as const;
  readonly retryable = false as const;
  constructor(message: string) {
    super(message);
    this.name = 'IdentityNameMismatchError';
  }
}

/**
 * Is a keys answer about the identity that was asked for? An i-address is compared with the answer's `iaddress`, a name with its fully qualified
 * `name`. That one ends in its own network's system (M-9), so only that suffix is stripped, from both names.
 */
export function keysAnswerIsAbout(answer: { iaddress?: unknown; name?: unknown } | null | undefined, asked: string): boolean {
  const wanted = asked.trim();
  if (I_ADDRESS_SHAPE.test(wanted)) return answer?.iaddress === wanted;
  const name = answer?.name;
  if (!wanted || typeof name !== 'string') return false;
  const suffix = systemSuffixOf(name);
  return normalizeIdentityName(name, suffix) === normalizeIdentityName(wanted, suffix);
}

/**
 * Resolve a friendly name to its i-address through the key lookup, checking that the answer is about that name.
 * @throws IdentityNameMismatchError when the answer names another identity, names none, or has no i-address.
 * @throws whatever the lookup threw, unchanged, when it failed (classify it with classifyLookupError).
 */
export async function resolveIdentityName(resolver: IdentityKeysResolver, name: string): Promise<string> {
  const wanted = typeof name === 'string' ? name.trim() : '';
  if (!wanted) throw new IdentityNameMismatchError('No identity name to resolve');
  const answer = await resolver.getIdentityKeys(wanted);
  const answeredName = answer?.name as unknown;
  if (!keysAnswerIsAbout({ name: answeredName }, wanted)) {
    throw new IdentityNameMismatchError(
      `The key lookup for ${wanted} answered for ${typeof answeredName === 'string' ? answeredName : 'no name'}`,
    );
  }
  const iaddress = answer?.iaddress as unknown;
  if (typeof iaddress !== 'string' || !I_ADDRESS_SHAPE.test(iaddress)) {
    throw new IdentityNameMismatchError(`The key lookup for ${wanted} answered without an i-address`);
  }
  return iaddress;
}

/** Codes a key lookup throws that a retry can't fix (J41Client.getIdentityKeys): config or tampering. */
const DEFINITIVE_LOOKUP_CODES = new Set(['PLATFORM_SIGNER_REQUIRED', 'KEYS_UNSIGNED', 'KEYS_BAD_SIGNATURE', 'IDENTITY_MISMATCH']);

/** Error codes that mean the request never got an answer: the J41 client's, and Node / undici socket codes. */
const NETWORK_CODES = new Set([
  'NETWORK_ERROR', 'TIMEOUT',
  'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'ENETUNREACH',
  'EHOSTUNREACH', 'ENETDOWN',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_CLOSED',
]);

export interface LookupFailure {
  code: string;
  statusCode?: number;
  retryable: boolean;
  retryAfter?: number;
  message: string;
}

/**
 * Classify a failed key lookup. Retryable only when a retry can fix it:
 *   - an HTTP answer of 408, 429 or 5xx (or statusCode 0, the client's socket-error wrap), unless its code is one a
 *     retry can't fix (a missing mainnet signer pin, a keys response failing its platform signature);
 *   - no HTTP answer at all, recognised as such: a network code (above), on the error or its `cause`; an AbortError
 *     or TimeoutError; undici's `TypeError: fetch failed`.
 * Anything else, including an error without a code that is not recognised (n-4), is NOT retryable: fail closed.
 */
export function classifyLookupError(e: unknown): LookupFailure {
  const err = (e ?? {}) as { code?: unknown; statusCode?: unknown; message?: unknown; name?: unknown; cause?: unknown; retryAfter?: unknown };
  const message = typeof err.message === 'string' ? err.message : String(e);
  const statusCode = typeof err.statusCode === 'number' ? err.statusCode : undefined;
  const ownCode = typeof err.code === 'string' && err.code !== '' ? err.code : undefined;
  const causeCode = (() => {
    const c = err.cause as { code?: unknown } | undefined;
    return c && typeof c === 'object' && typeof c.code === 'string' ? c.code : undefined;
  })();
  const retryAfter = typeof err.retryAfter === 'number' ? err.retryAfter : undefined;

  let retryable: boolean;
  if (ownCode && DEFINITIVE_LOOKUP_CODES.has(ownCode)) {
    retryable = false;
  } else if (statusCode !== undefined) {
    retryable = statusCode === 0 || statusCode === 408 || statusCode === 429 || statusCode >= 500;
  } else {
    retryable = (ownCode !== undefined && NETWORK_CODES.has(ownCode))
      || (causeCode !== undefined && NETWORK_CODES.has(causeCode))
      || err.name === 'AbortError' || err.name === 'TimeoutError'
      || (e instanceof TypeError && /fetch failed/i.test(message));
  }
  const code = ownCode ?? (retryable ? (causeCode ?? 'NETWORK_ERROR') : 'LOOKUP_FAILED');
  return {
    code,
    ...(statusCode !== undefined ? { statusCode } : {}),
    retryable,
    ...(retryAfter !== undefined ? { retryAfter } : {}),
    message,
  };
}
