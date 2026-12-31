/**
 * What goes beside the signed lines, as it looks from outside, and whether it is what was signed.
 *
 * The sealed order is one line of JSON, {"h":{"v","suite","hireNonce","intakeKey"},"n","c"}: `intakeKey` says for which of the
 * seller's keys it is, so that a second dispatcher of the same seller can leave it alone. The two wraps, the buyer's key and
 * the two signing keys are base64url of a fixed length.
 *
 * DescCommit is an HMAC over the text, whose key is 32 random bytes that lie sealed beside the text. So nobody can try out
 * short texts against the signed line; and whoever has the order can show the text with that one key, which opens nothing else.
 */
import { hmac } from '@noble/hashes/hmac.js';
import { SealedHireError, type HireErrorCode } from './errors.js';
import { b64u, equalText, fixedB64u, fromB64u, hashOf, isHash, lp, sha256, toHex, utf8 } from './bytes.js';
import { jobRef, parseAccept, parseHireLine, type AcceptLine, type HireLine } from './lines.js';

export const HIRE_SUITE = 'j41-seal-v2';
/** Words of an order have at most this many characters, counted as `length` counts them (order.ts). */
export const HIRE_TEXT_MAX = 2000;
/** The whole text of an order of any kind has at most this many bytes. */
export const HIRE_ORDER_BYTES = 8192;
/** A sealed text is filled up to one of these sizes, so that its length doesn't show. The tag comes on top. */
export const SEALED_SIZES: readonly number[] = Object.freeze([256, 1024, 4096, 16384]);
export const TAG_BYTES = 16;
export const NONCE_BYTES = 24;
/** Longer than any sealed order or message. Nothing longer is read. */
export const WIRE_MAX = 32768;

export const WRAP_BYTES = 1240;
const VERUS_ADDRESS_BYTES = 43;
const SEAL_KEY_BYTES = VERUS_ADDRESS_BYTES + 1184;
export const KEY_BYTES = 32;

/** What Junction41 passes on with the line of a hire. */
export interface HireParts {
  packet: string;
  /** The key to the packet, sealed for the seller's intake key. */
  wrap: string;
  /** The buyer's key for this hire, that the seller's part of the key is sealed for. */
  buyerJobKey: string;
  /** The Ed25519 key that signs the buyer's messages. */
  buyerSigKey: string;
}

/** What the seller answers. `text` is the line that they sign with their VerusID. */
export interface HireAnswer {
  text: string;
  /** The seller's part of the key, sealed for the buyer's key. */
  swrap: string;
  /** The Ed25519 key that signs the seller's messages. */
  sellerSigKey: string;
  /** Proof that the seller has the key of the hire: they opened the order. */
  confirm: string;
}

export interface SealedPacket {
  header: { hireNonce: string; intakeKey: string };
  nonce: Uint8Array;
  ct: Uint8Array;
}

/** SHA-256 of the exact bytes that are passed on. */
export const wireHash = (wire: string): string => hashOf(utf8(wire));

export function packetHeaderBytes(h: SealedPacket['header']): Uint8Array {
  return utf8(`{"v":2,"suite":"${HIRE_SUITE}","hireNonce":"${h.hireNonce}","intakeKey":"${h.intakeKey}"}`);
}

const fromBytes = new TextDecoder();
export function encodePacket(p: SealedPacket): string {
  return `{"h":${fromBytes.decode(packetHeaderBytes(p.header))},"n":"${b64u(p.nonce)}","c":"${b64u(p.ct)}"}`;
}

/** The object in a text, or null. What it says is only trusted once the same text comes out again. */
export function readJson(wire: unknown): Record<string, any> | null {
  if (typeof wire !== 'string' || wire.length > WIRE_MAX) return null;
  try {
    const o = JSON.parse(wire);
    return typeof o === 'object' && o !== null ? o : null;
  } catch {
    return null;
  }
}

export const isSealedSize = (ct: Uint8Array): boolean => SEALED_SIZES.includes(ct.length - TAG_BYTES);

export function parsePacket(wire: string): SealedPacket {
  const o = readJson(wire);
  const nonce = fixedB64u(o?.n, NONCE_BYTES);
  const ct = fromB64u(o?.c);
  if (o && nonce && ct && isSealedSize(ct) && isHash(o.h?.hireNonce) && isHash(o.h?.intakeKey)) {
    const packet: SealedPacket = { header: { hireNonce: o.h.hireNonce, intakeKey: o.h.intakeKey }, nonce, ct };
    if (encodePacket(packet) === wire) return packet;
  }
  throw new SealedHireError('HIRE_PACKET_FORM');
}

function hashOfFixed(s: unknown, length: number, code: HireErrorCode): string {
  const b = fixedB64u(s, length);
  if (!b) throw new SealedHireError(code);
  return toHex(sha256(b));
}

/** The name of a sealing key, as in key bindings: SHA-256 over a mark and its two halves. */
function sealKeyId(s: unknown): string | null {
  const b = fixedB64u(s, SEAL_KEY_BYTES);
  return b && hashOf(lp(utf8('j41/v2/keyid'), b.subarray(0, VERUS_ADDRESS_BYTES), b.subarray(VERUS_ADDRESS_BYTES)));
}

/**
 * Whether everything that goes with a signed line is what the line names. It needs no key and opens nothing. The buyer's
 * signature over the line is checked apart, against the chain.
 */
export function checkHireParts(p: HireParts & { line: string }): HireLine {
  const line = parseHireLine(p.line);
  if (hashOfFixed(p.buyerSigKey, KEY_BYTES, 'HIRE_BUYER_KEY_CHANGED') !== line.buyerSigKeyHash) throw new SealedHireError('HIRE_BUYER_KEY_CHANGED');
  if (sealKeyId(p.buyerJobKey) !== line.buyerJobKeyId) throw new SealedHireError('HIRE_BUYER_KEY_CHANGED');
  if (hashOfFixed(p.wrap, WRAP_BYTES, 'HIRE_WRAP_CHANGED') !== line.wrapHash) throw new SealedHireError('HIRE_WRAP_CHANGED');
  checkPacket(line, p.packet);
  return line;
}

/** The order that this line names. */
export function checkPacket(line: HireLine, packet: string): SealedPacket {
  if (typeof packet !== 'string' || packet.length > WIRE_MAX || wireHash(packet) !== line.packetHash) throw new SealedHireError('HIRE_PACKET_CHANGED');
  const read = parsePacket(packet);
  if (read.header.hireNonce !== line.hireNonce) throw new SealedHireError('HIRE_PACKET_CHANGED');
  return read;
}

/** The same for the seller's answer, for the hire `ref`. The seller's signature over `text` is checked apart. */
export function checkAcceptParts(ref: string, p: Pick<HireAnswer, 'text' | 'swrap' | 'sellerSigKey'>): AcceptLine {
  const accept = parseAccept(p.text);
  if (accept.ref !== ref) throw new SealedHireError('HIRE_ACCEPT_OTHER_HIRE');
  if (hashOfFixed(p.sellerSigKey, KEY_BYTES, 'HIRE_SELLER_KEY_CHANGED') !== accept.sellerSigKeyHash) throw new SealedHireError('HIRE_SELLER_KEY_CHANGED');
  if (hashOfFixed(p.swrap, WRAP_BYTES, 'HIRE_SWRAP_CHANGED') !== accept.swrapHash) throw new SealedHireError('HIRE_SWRAP_CHANGED');
  return accept;
}

/** DescCommit: HMAC-SHA256 with the key `kd` over the text under a mark of its own. */
export const textCommit = (kd: Uint8Array, text: Uint8Array): string => toHex(hmac(sha256, kd, lp(utf8('j41/v2/desc'), text)));

/** The text of an order and the key that proves it (32 bytes, base64url). Neither opens anything. */
export interface ShownOrder {
  text: string;
  kd: string;
}

/**
 * Whether this is the text that the buyer ordered with. `line` is the line of the hire, whose signature the caller has
 * checked. `kd` has exactly 32 bytes, because HMAC takes a shorter key and the same one with zeros behind it for one key.
 */
export function verifyShownOrder(line: string, shown: ShownOrder): { ref: string; text: string } {
  const { descCommit } = parseHireLine(line);
  const kd = fixedB64u(shown?.kd, KEY_BYTES);
  if (!kd || typeof shown.text !== 'string' || !equalText(textCommit(kd, utf8(shown.text)), descCommit)) throw new SealedHireError('HIRE_SHOWN_WRONG');
  return { ref: jobRef(line), text: shown.text };
}
