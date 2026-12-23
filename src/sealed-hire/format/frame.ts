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
 * as "device:seq". `commit` is an HMAC over the content with a key that lies sealed beside it.
 *
 * The signature is Ed25519 with the sender's key of this hire, whose hash stands in the signed line of the hire (buyer) or of
 * the accept (seller).
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { hmac } from '@noble/hashes/hmac.js';
import { SealedHireError, type HireErrorCode } from './errors.js';
import { b64u, concat, equalText, fixedB64u, fromB64u, isHash, lp, sha256, toHex, utf8 } from './bytes.js';
import { parseDeliver, parseDispute, type DeliverLine, type DisputeLine } from './lines.js';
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

/** The largest number that a message can have; it fits an integer column. */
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

/** What is sealed: the text itself, except for a delivery, which also names the list of its files. */
export function writeContent(kind: HireKind, text: string, manifest: string | null): string {
  return kind === 'delivery' ? JSON.stringify({ manifest, text }) : text;
}

/** The text in a content, or null if this kind has another form. */
export function readContent(kind: HireKind, content: string): { text: string; manifest: string | null } | null {
  if (kind === 'review_note' && content.length > NOTE_MAX) return null;
  if (kind !== 'delivery') return { text: content, manifest: null };
  const o = readJson(content);
  if (typeof o?.text !== 'string' || !(o.manifest === null || isHash(o.manifest)) || writeContent(kind, o.text, o.manifest) !== content) return null;
  return { text: o.text, manifest: o.manifest };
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
  /** For a delivery: the hash of the message that lists its files, or null for none. */
  manifest: string | null;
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
