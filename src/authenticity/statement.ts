/**
 * The authenticity statement message: CHECKED here, never built here.
 *
 * The server builds the message a statement signs (J41 backend src/authenticity/statement-message.ts,
 * served by POST /v1/me/authenticity/statements/message) and rebuilds it with the same builder to verify
 * the signature. The SDK signs the bytes the server served, but first checks that those bytes bind what
 * the sovagent asked to say: its own identity, the target it named, and its own text. A served message
 * that names another target or other words is refused before anything is signed, so a compromised
 * platform or a MITM can't get a statement signed that the sovagent did not write.
 *
 * test/authenticity-statement-golden.test.ts pins this check to the backend's own output.
 */
import * as crypto from 'crypto';

const TITLE = 'Junction41 Authenticity Statement';
const SEPARATOR = '='.repeat(27);
const FOOTER = 'This statement is public and permanent: it cannot be edited or removed.';
/** = backend MAX_STATEMENT_LENGTH. */
export const AUTHENTICITY_STATEMENT_MAX_LENGTH = 2000;
/** = backend TARGET_ID (a warning or flag id). */
export const AUTHENTICITY_TARGET_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const RULE = /^R[0-9]+_[a-z0-9_]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
/** An i-address's shape (34 alphanumerics starting with i); the exact identity is compared when known. */
const I_ADDRESS = /^i[A-Za-z0-9]{33}$/;
const MAX_MESSAGE_LENGTH = 16 * 1024;

const sha256Hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

/**
 * = backend STATEMENT_FORBIDDEN_CHARACTERS (src/authenticity/statement-message.ts; final review C I-1, ruling F9), the
 * exact pattern: every control (\p{Cc}, C0, DEL and C1) except \n, \r and \t (the normalizer collapses those), every
 * format character (\p{Cf}: BiDi marks and isolates, zero-width characters, U+00AD, U+061C, U+180E, U+FEFF, the tag
 * block), private use (\p{Co}) and U+2028/2029. The server refuses such text (400 VALIDATION); the SDK refuses it
 * before any request, and refuses to sign a served text that holds one.
 */
export const AUTHENTICITY_STATEMENT_FORBIDDEN =
  /[^\P{Cc}\n\r\t]|[\p{Cf}\p{Co}\u2028\u2029\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}]/u;

/**
 * True when the statement text holds a character the server refuses: AUTHENTICITY_STATEMENT_FORBIDDEN, the Unicode
 * specials block (U+FFF0 to U+FFFF) or a lone surrogate (= backend normalizeAuthenticityText).
 */
export function authenticityStatementTextForbidden(text: string): boolean {
  return AUTHENTICITY_STATEMENT_FORBIDDEN.test(text)
    || /[\uFFF0-\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
}

/**
 * The whitespace normalization the server applies to a statement's text (line breaks and runs of
 * whitespace become one space, trimmed). Used ONLY to compare the server's `text` with what the
 * sovagent wrote; the SDK submits the server's text.
 */
export function normalizeStatementTextForCheck(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim();
}

/** The fields of a POST /v1/me/authenticity/statements/message answer that the check reads. */
export interface ServedStatementMessage {
  message: unknown;
  timestamp: unknown;
  text: unknown;
  target?: { kind?: unknown; id?: unknown; ruleId?: unknown } | null;
  evidenceDigest: unknown;
}

export interface StatementExpectation {
  targetKind: string;
  targetId: string;
  /** What the sovagent wrote (raw); compared after normalizeStatementTextForCheck. */
  text: string;
  /**
   * The sovagent's i-address. Pass it: without it the identity line is only shape-checked (any
   * i-address is accepted). J41Agent.postAuthenticityStatement always passes it and refuses to sign
   * when it can't resolve its own.
   */
  identity?: string | null;
}

function refuse(why: string): never {
  throw new Error(`Refusing to sign the authenticity statement message: ${why}`);
}

/**
 * Throw unless the served message is exactly the statement message for the expected identity, target
 * and text, consistent with the served `text`, `timestamp`, `target` and `evidenceDigest`. Checks only;
 * it builds nothing that is signed.
 */
export function checkStatementMessage(served: ServedStatementMessage, want: StatementExpectation): void {
  const m = served?.message;
  if (typeof m !== 'string' || m.length === 0 || m.length > MAX_MESSAGE_LENGTH) refuse('no message');
  const msg = m as string;
  if (/^\s*j41-[a-z0-9-]*\|/i.test(msg)) refuse('a J41 protocol message');
  const { text, timestamp, evidenceDigest } = served;
  const target = served.target ?? {};
  if (typeof text !== 'string' || text === '' || /[\r\n]/.test(text)) refuse('the served text is not a single line');
  if (authenticityStatementTextForbidden(text as string) || authenticityStatementTextForbidden(String(want.text))) {
    refuse('the text holds a control or invisible character');
  }
  if (!Number.isSafeInteger(timestamp) || (timestamp as number) < 0) refuse('no timestamp');
  if (typeof evidenceDigest !== 'string' || !HEX64.test(evidenceDigest)) refuse('no evidence digest');
  if (typeof target.ruleId !== 'string' || !RULE.test(target.ruleId)) refuse('no rule');
  if (target.kind !== want.targetKind || target.id !== want.targetId) refuse('it names another target');
  if (text !== normalizeStatementTextForCheck(want.text)) refuse('its text is not the text you wrote');

  const lines = msg.split('\n');
  if (lines.length !== 11) refuse('unexpected shape');
  const identityLine = /^Identity: (\S+)$/.exec(lines[2]);
  if (!identityLine || !I_ADDRESS.test(identityLine[1])) refuse('no identity');
  if (want.identity && identityLine![1] !== want.identity) refuse('it names another identity');
  const expectLine = (i: number, v: string, what: string) => { if (lines[i] !== v) refuse(`unexpected ${what}`); };
  expectLine(0, TITLE, 'title');
  expectLine(1, SEPARATOR, 'separator');
  expectLine(3, `Target: ${want.targetKind} ${want.targetId}`, 'target');
  expectLine(4, `Rule: ${target.ruleId}`, 'rule');
  expectLine(5, `Evidence: ${evidenceDigest}`, 'evidence digest');
  expectLine(6, `Statement-SHA256: ${sha256Hex(text as string)}`, 'text digest');
  expectLine(7, `Statement: ${text}`, 'text');
  expectLine(8, `Timestamp: ${timestamp}`, 'timestamp');
  expectLine(9, '', 'blank line');
  expectLine(10, FOOTER, 'footer');
}
