/**
 * A sealed message of a hire as it looks from outside, and the check of one that somebody shows.
 *
 * One line of JSON: {"h":<header>,"n":<nonce>,"c":<sealed>,"s":<signature>}, the last three in base64url. The header is
 * readable and signed:
 *
 *   v, suite, jobRef, sender, device, seq, lastSeen, prev, commit, kind, ts
 *
 * `device` is one program (12 characters, random), `seq` counts its messages from 0, and `prev` is the hash of its message
 * before this one (the first: jobRef). `lastSeen` says up to which number the messages of the other side's devices came, each
 * as "device:seq". The highest number there is, 2147483647, says something else: two different messages came under one
 * number of that device, so it has to go on under another name. `commit` is an HMAC over the content with a key that lies
 * sealed beside it. A message that has to be sealed again keeps its commit, so that both are known to be one.
 *
 * The signature is Ed25519 with the sender's key of this hire, whose hash stands in the signed line of the hire (buyer) or of
 * the accept (seller).
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { SealedHireError, type HireErrorCode } from './errors.js';
import { b64u, concat, equalText, fixedB64u, fromB64u, isHash, lp, sha256, toHex, utf8 } from './bytes.js';
import { hireAmount, hireCurrency, parseDeliver, parseDispute, type DeliverLine, type DisputeLine } from './lines.js';
import { HIRE_SUITE, isSealedSize, KEY_BYTES, NONCE_BYTES, readJson, wireHash } from './packet.js';

export const HIRE_KINDS = [
  'chat', 'delivery', 'file', 'extension_reason', 'budget_reason', 'dispute_reason', 'dispute_response', 'rejection_reason', 'end_reason', 'review_note',
] as const;
export type HireKind = (typeof HIRE_KINDS)[number];
export type HireSender = 'buyer' | 'seller';

/** Kinds that only one side sends. */
const ONLY_FROM: Partial<Record<HireKind, HireSender>> = { delivery: 'seller', review_note: 'buyer' };
/** Kinds that nobody shows in a dispute: a list of files holds their keys, and a private note was promised to stay private. */
const NEVER_SHOWN: readonly HireKind[] = ['file', 'review_note'];
export const canSend = (sender: HireSender, kind: HireKind): boolean => (ONLY_FROM[kind] ?? sender) === sender;
export const canShow = (kind: HireKind): boolean => !NEVER_SHOWN.includes(kind);

export interface HireFrameHeader {
  jobRef: string;
  sender: HireSender;
  device: string;
  seq: number;
  lastSeen: string[];
  prev: string;
  commit: string;
  kind: HireKind;
  /** Unix time in seconds, by the sender's clock. */
  ts: number;
}

export interface HireFrame {
  header: HireFrameHeader;
  nonce: Uint8Array;
  ct: Uint8Array;
  sig: Uint8Array;
}

/** The largest number; it fits an integer column. In `lastSeen` it asks the device to go on under another name. */
export const SEQ_MAX = 2147483647;
export const LAST_SEEN_MAX = 32;
export const DEVICE = /^[A-Za-z0-9_-]{12}$/;
const SEEN = /^([A-Za-z0-9_-]{12}):(0|[1-9]\d{0,9})$/;
const SIG_BYTES = 64;

const isCount = (v: unknown, max: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

export function readSeen(entry: string): { device: string; seq: number } | null {
  const m = SEEN.exec(entry);
  return m && isCount(Number(m[2]), SEQ_MAX) ? { device: m[1], seq: Number(m[2]) } : null;
}

function isLastSeen(v: unknown): v is string[] {
  if (!Array.isArray(v) || v.length > LAST_SEEN_MAX) return false;
  const devices = v.map((x) => (typeof x === 'string' ? readSeen(x)?.device : undefined));
  return !devices.includes(undefined) && new Set(devices).size === v.length;
}

function isHeader(h: any): h is HireFrameHeader {
  return isHash(h.jobRef) && (h.sender === 'buyer' || h.sender === 'seller') && typeof h.device === 'string' && DEVICE.test(h.device) && isCount(h.seq, SEQ_MAX)
    && isLastSeen(h.lastSeen) && isHash(h.prev) && (h.seq > 0 || h.prev === h.jobRef) && isHash(h.commit) && HIRE_KINDS.includes(h.kind) && isCount(h.ts, Number.MAX_SAFE_INTEGER);
}

const headerText = (h: HireFrameHeader): string =>
  `{"v":2,"suite":"${HIRE_SUITE}","jobRef":"${h.jobRef}","sender":"${h.sender}","device":"${h.device}","seq":${h.seq},"lastSeen":[${h.lastSeen.map((x) => `"${x}"`).join(',')}]`
  + `,"prev":"${h.prev}","commit":"${h.commit}","kind":"${h.kind}","ts":${h.ts}}`;

/** The exact bytes of the header: they are signed, sealed in, and make the key of this one message. */
export const frameHeaderBytes = (h: HireFrameHeader): Uint8Array => utf8(headerText(h));

export function encodeHireFrame(f: HireFrame): string {
  return `{"h":${headerText(f.header)},"n":"${b64u(f.nonce)}","c":"${b64u(f.ct)}","s":"${b64u(f.sig)}"}`;
}

/** The parts of a message, without opening it. Refuses whatever encodeHireFrame wouldn't write in just this way. */
export function parseHireFrame(wire: string): HireFrame {
  const o = readJson(wire);
  if (o?.h && typeof o.h === 'object' && (o.h.v !== 2 || o.h.suite !== HIRE_SUITE)) throw new SealedHireError('HIRE_FRAME_VERSION');
  const nonce = fixedB64u(o?.n, NONCE_BYTES);
  const ct = fromB64u(o?.c);
  const sig = fixedB64u(o?.s, SIG_BYTES);
  if (o?.h && nonce && ct && sig && isSealedSize(ct) && isHeader(o.h)) {
    const frame: HireFrame = { header: o.h, nonce, ct, sig };
    if (encodeHireFrame(frame) === wire) {
      const { jobRef, sender, device, seq, lastSeen, prev, commit, kind, ts } = o.h;
      return { header: { jobRef, sender, device, seq, lastSeen, prev, commit, kind, ts }, nonce, ct, sig };
    }
  }
  throw new SealedHireError('HIRE_FRAME_FORM');
}

/** SHA-256 of a message's exact bytes, 64 hex digits: `prev` of the next one, and `Delivery:` in J41-DELIVER. */
export const hireFrameHash = wireHash;

/** What the sender signs. */
export const frameDigest = (h: HireFrameHeader, nonce: Uint8Array, ct: Uint8Array): Uint8Array =>
  sha256(lp(utf8('j41/v2/hire-frame'), frameHeaderBytes(h), concat(nonce, ct)));

/** Refuses a message that isn't signed with this key (base64url), as the sender's own line names it. */
export function checkFrameSignature(f: HireFrame, sigKey: string): void {
  const key = fixedB64u(sigKey, KEY_BYTES);
  let ok = false;
  try {
    ok = key !== null && ed25519.verify(f.sig, frameDigest(f.header, f.nonce, f.ct), key, { zip215: false });
  } catch { /* not a key */ }
  if (!ok) throw new SealedHireError('HIRE_FRAME_SIGNATURE');
}

/** `commit`: HMAC-SHA256 with the key `kf` over the content. */
export const frameCommit = (kf: Uint8Array, content: Uint8Array): string => toHex(hmac(sha256, kf, lp(utf8('j41/v2/frank'), content)));

export const NOTE_MAX = 500;

/**
 * What some kinds carry beside their words, sealed with them. Junction41 shows the request, the amount and the state; with
 * this the other side's program sees whether the words belong to what is shown, or to an earlier request.
 *
 *   delivery           manifest: the hash of the message that lists its files, or null for none
 *   extension_reason   amount, currency, tokens (a whole number or null), as in the request
 *   budget_reason      amount, currency, breakdown (words, or null), as in the request
 *   rejection_reason   delivery: the hash of the delivery that is sent back, as in J41-DELIVER
 */
export interface HireAbout {
  manifest?: string | null;
  /** When read: as hireAmount writes it. */
  amount?: number | string;
  currency?: string;
  tokens?: number | null;
  breakdown?: string | null;
  delivery?: string;
}

const TOKENS_MAX = 1e9;
type Field = keyof HireAbout;
const fieldOf = (ok: (v: any) => boolean) => (v: unknown, name: Field): unknown => {
  if (!ok(v)) throw new SealedHireError('HIRE_VALUE', name);
  return v;
};
const orNull = (ok: (v: any) => boolean) => (v: unknown, name: Field): unknown => fieldOf((x) => x === null || ok(x))(v ?? null, name);
const amount = (v: unknown, name: Field): string => hireAmount(v as string, name);
const currency = (v: unknown, name: Field): string => hireCurrency(v, name);
const ABOUT: Partial<Record<HireKind, Partial<Record<Field, (v: unknown, name: Field) => unknown>>>> = {
  delivery: { manifest: orNull(isHash) },
  extension_reason: { amount, currency, tokens: orNull((v) => isCount(v, TOKENS_MAX)) },
  budget_reason: { amount, breakdown: orNull((v) => typeof v === 'string'), currency },
  rejection_reason: { delivery: fieldOf(isHash) },
};
const FIELDS: readonly string[] = ['manifest', 'amount', 'currency', 'tokens', 'breakdown', 'delivery'];

/** What is sealed: the words themselves, or JSON with its fields in the order of the alphabet where a kind carries more. */
export function writeContent(kind: HireKind, text: string, about: HireAbout | null = null): string {
  const fields = ABOUT[kind] ?? {};
  const foreign = Object.keys(about ?? {}).find((name) => !Object.keys(fields).includes(name));
  if (foreign !== undefined) throw new SealedHireError('HIRE_VALUE', FIELDS.includes(foreign) ? foreign : 'about');
  if (!ABOUT[kind]) return text;
  const all: Record<string, unknown> = { text };
  for (const [name, read] of Object.entries(fields)) all[name] = read(about?.[name as Field], name as Field);
  return JSON.stringify(Object.fromEntries(Object.keys(all).sort().map((name) => [name, all[name]])));
}

/** The words in a content, or null if this kind has another form. */
export function readContent(kind: HireKind, content: string): { text: string; about: HireAbout | null } | null {
  if (kind === 'review_note' && content.length > NOTE_MAX) return null;
  if (!ABOUT[kind]) return { text: content, about: null };
  const { text, ...about } = readJson(content) ?? {};
  try {
    return typeof text === 'string' && writeContent(kind, text, about) === content ? { text, about } : null;
  } catch {
    return null;
  }
}

/** One message with the key of its commit (32 bytes, base64url) and its content. They open nothing. */
export interface ShownFrame {
  frame: string;
  kf: string;
  content: string;
}

/** The signing keys of a hire, in base64url, each checked against the line that names it. */
export interface HireSigKeys {
  ref: string;
  buyerSigKey: string;
  sellerSigKey: string;
}

export interface ShownLine {
  sender: HireSender;
  kind: HireKind;
  text: string;
  /** What the words are about, for the kinds that carry it; else null. */
  about: HireAbout | null;
  device: string;
  seq: number;
  ts: number;
  /** hireFrameHash of the message. */
  hash: string;
}

/** Whether the sender of this message really wrote this text, in this hire. It takes no key that opens anything. */
export function verifyShown(shown: ShownFrame, hire: HireSigKeys): ShownLine {
  const f = parseHireFrame(shown?.frame);
  const { jobRef, sender, kind, device, seq, ts, commit } = f.header;
  if (jobRef !== hire.ref) throw new SealedHireError('HIRE_FRAME_OTHER_HIRE');
  if (!canShow(kind)) throw new SealedHireError('HIRE_FRAME_KIND');
  checkFrameSignature(f, sender === 'buyer' ? hire.buyerSigKey : hire.sellerSigKey);
  // Exactly 32 bytes: HMAC takes a shorter key and the same one with zeros behind it for one key.
  const kf = fixedB64u(shown.kf, KEY_BYTES);
  const said = kf && typeof shown.content === 'string' && equalText(frameCommit(kf, utf8(shown.content)), commit) ? readContent(kind, shown.content) : null;
  if (!said) throw new SealedHireError('HIRE_SHOWN_WRONG');
  return { sender, kind, ...said, device, seq, ts, hash: hireFrameHash(shown.frame) };
}

/** The message of this hire that a signed line names, signed by the side it has to be from. `code` where it is another one. */
function namedFrame(frame: string | null | undefined, by: HireSender, kind: HireKind, isNamed: (f: HireFrame, hash: string) => boolean, hire: HireSigKeys, code: HireErrorCode): void {
  if (frame === null || frame === undefined) throw new SealedHireError(code);
  const f = parseHireFrame(frame);
  if (f.header.jobRef !== hire.ref) throw new SealedHireError('HIRE_FRAME_OTHER_HIRE');
  if (f.header.kind !== kind || f.header.sender !== by || !isNamed(f, hireFrameHash(frame))) throw new SealedHireError(code);
  checkFrameSignature(f, by === 'buyer' ? hire.buyerSigKey : hire.sellerSigKey);
}

/**
 * Whether `frame` is the delivery that the seller's line names. It needs no key and opens nothing. The seller's signature
 * over `text` is checked apart, against the chain.
 */
export function checkDeliverParts(p: { text: string; frame: string }, hire: HireSigKeys): DeliverLine {
  const line = parseDeliver(p.text);
  if (line.ref !== hire.ref) throw new SealedHireError('HIRE_LINE_OTHER_HIRE');
  namedFrame(p.frame, 'seller', 'delivery', (_, hash) => hash === line.delivery, hire, 'HIRE_DELIVERY_CHANGED');
  return line;
}

/**
 * The same for a dispute. `by` is the side whose VerusID signed `text`. A dispute without a reason (`Reason:-`) has no
 * `frame` (null).
 */
export function checkDisputeParts(p: { text: string; frame: string | null; by: HireSender }, hire: HireSigKeys): DisputeLine {
  const line = parseDispute(p.text);
  if (line.ref !== hire.ref) throw new SealedHireError('HIRE_LINE_OTHER_HIRE');
  if (line.reason !== null) namedFrame(p.frame, p.by, 'dispute_reason', (f) => f.header.commit === line.reason, hire, 'HIRE_REASON_CHANGED');
  else if (p.frame !== null) throw new SealedHireError('HIRE_REASON_CHANGED');
  return line;
}
