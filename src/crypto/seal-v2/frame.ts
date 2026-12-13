/**
 * j41-seal-v2 frames: one message on a contract channel, in one direction.
 *
 * - Body: XChaCha20-Poly1305(direction key, pad(k_f ‖ plaintext)), aad = the canonical header.
 * - Franking: commit = HMAC-SHA256(k_f, lp("j41/v2/frank", plaintext)) sits in the signed clear
 *   header; k_f, fresh and random, travels inside the ciphertext. The recipient recomputes it and
 *   refuses a mismatch, so a sender can't make one ciphertext that opens two ways.
 * - Signature: Ed25519 over sha256(lp("j41/v2/frame", header, nonce ‖ ct)), strict RFC 8032.
 * - Replay: a sliding window per direction; a frame that fails never consumes its seq.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { hmac } from '@noble/hashes/hmac';
import { randomBytes } from '@noble/ciphers/webcrypto';
import { SealError, openFailed } from './errors';
import {
  aeadOpen,
  aeadSeal,
  b64u,
  BUCKETS,
  fromB64u,
  hkdf32,
  lp,
  MAX_PADDED_CONTENT,
  pad,
  sha256,
  unpad,
  utf8Bytes,
} from './primitives';
import { SUITE } from './keys';

export type FrameDir = 'b2s' | 's2b';

export interface FrameHeader {
  v: 2;
  suite: typeof SUITE;
  channel: string;
  dir: FrameDir;
  seq: number;
  requestId: string;
  /** base64url of the 32-byte franking commitment. */
  commit: string;
}

export interface Frame {
  header: FrameHeader;
  nonce: Uint8Array;
  ct: Uint8Array;
  sig: Uint8Array;
}

const KF_BYTES = 32;
const TAG_BYTES = 16;
const NONCE_BYTES = 24;
const SIG_BYTES = 64;
const KEY_BYTES = 32;
/** The most plaintext one frame carries: the top bucket less the length and k_f. */
export const MAX_FRAME_PLAINTEXT = MAX_PADDED_CONTENT - KF_BYTES;
const ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const HEADER_KEYS = ['v', 'suite', 'channel', 'dir', 'seq', 'requestId', 'commit'];

export function deriveDirectionKeys(contractKey: Uint8Array): { b2s: Uint8Array; s2b: Uint8Array } {
  if (!(contractKey instanceof Uint8Array) || contractKey.length !== KEY_BYTES) {
    throw new SealError('SEAL_KEY', 'The contract key must be 32 bytes.');
  }
  const info = lp(utf8Bytes(SUITE));
  return { b2s: hkdf32('j41/v2/dir/b2s', contractKey, info), s2b: hkdf32('j41/v2/dir/s2b', contractKey, info) };
}

function wireError(what: string): SealError {
  return new SealError('SEAL_WIRE', `Frame refused: ${what}.`);
}

/** Check a header's shape. Unknown v or suite is SEAL_VERSION; anything else wrong is SEAL_WIRE. */
export function checkHeader(h: unknown): FrameHeader {
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw wireError('header is not an object');
  const o = h as Record<string, unknown>;
  if (o.v !== 2 || o.suite !== SUITE) throw new SealError('SEAL_VERSION', 'Unknown frame version or suite.');
  const keys = Object.keys(o);
  if (keys.length !== HEADER_KEYS.length || !HEADER_KEYS.every((k) => keys.includes(k))) throw wireError('header fields');
  if (typeof o.channel !== 'string' || !ID_RE.test(o.channel)) throw wireError('channel');
  if (typeof o.requestId !== 'string' || !ID_RE.test(o.requestId)) throw wireError('requestId');
  if (o.dir !== 'b2s' && o.dir !== 's2b') throw wireError('dir');
  if (typeof o.seq !== 'number' || !Number.isSafeInteger(o.seq) || o.seq < 0) throw wireError('seq');
  const commit = typeof o.commit === 'string' ? fromB64u(o.commit) : null;
  if (!commit || commit.length !== 32) throw wireError('commit');
  return o as unknown as FrameHeader;
}

/** The canonical header bytes: fixed key order, no whitespace. They are the AEAD aad and signed. */
export function headerBytes(h: FrameHeader): Uint8Array {
  return utf8Bytes(
    `{"v":${h.v},"suite":${JSON.stringify(h.suite)},"channel":${JSON.stringify(h.channel)},"dir":${JSON.stringify(h.dir)},` +
      `"seq":${h.seq},"requestId":${JSON.stringify(h.requestId)},"commit":${JSON.stringify(h.commit)}}`,
  );
}

export function signingDigest(h: FrameHeader, nonce: Uint8Array, ct: Uint8Array): Uint8Array {
  const body = new Uint8Array(nonce.length + ct.length);
  body.set(nonce, 0);
  body.set(ct, nonce.length);
  return sha256(lp(utf8Bytes('j41/v2/frame'), headerBytes(h), body));
}

function frankCommit(kf: Uint8Array, plaintext: Uint8Array): Uint8Array {
  return hmac(sha256, kf, lp(utf8Bytes('j41/v2/frank'), plaintext));
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export function sealFrame(o: {
  key: Uint8Array;
  signSecret: Uint8Array;
  header: Omit<FrameHeader, 'commit' | 'v' | 'suite'>;
  plaintext: Uint8Array;
}): Frame {
  if (!(o.plaintext instanceof Uint8Array)) throw wireError('plaintext');
  if (o.plaintext.length > MAX_FRAME_PLAINTEXT) {
    throw new SealError('SEAL_TOO_LARGE', `A frame carries at most ${MAX_FRAME_PLAINTEXT} bytes; split the content.`);
  }
  const kf = randomBytes(KF_BYTES);
  const header = checkHeader({
    v: 2,
    suite: SUITE,
    channel: o.header.channel,
    dir: o.header.dir,
    seq: o.header.seq,
    requestId: o.header.requestId,
    commit: b64u(frankCommit(kf, o.plaintext)),
  });
  const body = new Uint8Array(KF_BYTES + o.plaintext.length);
  body.set(kf, 0);
  body.set(o.plaintext, KF_BYTES);
  kf.fill(0);
  const padded = pad(body);
  body.fill(0);
  const { nonce, ct } = aeadSeal(o.key, padded, headerBytes(header));
  padded.fill(0);
  const sig = ed25519.sign(signingDigest(header, nonce, ct), o.signSecret);
  return { header, nonce, ct, sig };
}

/** Lengths a frame must have before any crypto runs. */
export function checkFrameShape(f: { nonce: unknown; ct: unknown; sig: unknown }): void {
  if (!(f.nonce instanceof Uint8Array) || f.nonce.length !== NONCE_BYTES) throw wireError('nonce');
  if (!(f.sig instanceof Uint8Array) || f.sig.length !== SIG_BYTES) throw wireError('signature');
  if (!(f.ct instanceof Uint8Array) || !BUCKETS.includes(f.ct.length - TAG_BYTES)) throw wireError('ciphertext size');
}

export interface OpenFrameOptions {
  key: Uint8Array;
  senderPub: Uint8Array;
  window: ReplayWindow;
  /**
   * The channel and direction `window` belongs to. A frame labelled for any other is refused:
   * direction keys are shared by every channel of a contract, so without this a relay could
   * replay a frame from one channel into another (review I2).
   */
  expect: { channel: string; dir: FrameDir };
}

export interface OpenedFrame {
  header: FrameHeader;
  plaintext: Uint8Array;
  /**
   * The franking key. Revealing it with the plaintext lets a third party check what the sender
   * sent (verifyFrank) without the direction key, which would open every frame (review I3).
   */
  kf: Uint8Array;
}

function verifySignature(f: Frame, header: FrameHeader, senderPub: Uint8Array): void {
  let ok = false;
  try {
    ok = ed25519.verify(f.sig, signingDigest(header, f.nonce, f.ct), senderPub, { zip215: false });
  } catch {
    ok = false;
  }
  if (!ok) throw new SealError('SEAL_SIGNATURE', 'The frame signature is not the sender’s.');
}

export function openFrame(f: Frame, o: OpenFrameOptions): OpenedFrame {
  const header = checkHeader(f && f.header);
  if (!o || !o.expect || header.channel !== o.expect.channel || header.dir !== o.expect.dir) {
    throw new SealError('SEAL_REPLAY', 'This frame belongs to a different channel or direction.');
  }
  checkFrameShape(f);
  verifySignature(f, header, o.senderPub);
  if (!o.window.check(header.seq)) throw new SealError('SEAL_REPLAY', 'This frame was already accepted or is too old.');
  const body = unpad(aeadOpen(o.key, f.nonce, f.ct, headerBytes(header)));
  if (body.length < KF_BYTES) throw openFailed();
  const kf = body.slice(0, KF_BYTES);
  const plaintext = body.slice(KF_BYTES);
  const commit = fromB64u(header.commit) as Uint8Array;
  const matches = equalBytes(frankCommit(kf, plaintext), commit);
  body.fill(0);
  if (!matches) {
    kf.fill(0);
    throw new SealError('SEAL_COMMIT', 'The frame commitment does not match its content.');
  }
  o.window.accept(header.seq);
  return { header, plaintext, kf };
}

/**
 * Third-party check of a revealed frame: the sender signed this frame, and its commitment opens
 * to `plaintext` under `kf`. Throws a SealError otherwise. `kf` must be exactly 32 bytes: HMAC
 * zero-pads a shorter key, so kf and kf‖00 would give the same commitment.
 */
export function verifyFrank(f: Frame, senderPub: Uint8Array, kf: Uint8Array, plaintext: Uint8Array): void {
  const header = checkHeader(f && f.header);
  checkFrameShape(f);
  if (!(kf instanceof Uint8Array) || kf.length !== KF_BYTES) {
    throw new SealError('SEAL_KEY', `The franking key must be ${KF_BYTES} bytes.`);
  }
  if (!(plaintext instanceof Uint8Array)) throw wireError('plaintext');
  verifySignature(f, header, senderPub);
  if (!equalBytes(frankCommit(kf, plaintext), fromB64u(header.commit) as Uint8Array)) {
    throw new SealError('SEAL_COMMIT', 'The frame commitment does not match this content.');
  }
}

const MIN_WINDOW = 64;
const MAX_WINDOW = 4096;

/** Sliding anti-replay window. Bit i of `bits` marks seq (top - i) as accepted. */
export class ReplayWindow {
  readonly size: number;
  private top = -1;
  private bits = 0n;
  private readonly mask: bigint;

  constructor(size: number) {
    if (!Number.isSafeInteger(size) || size < MIN_WINDOW || size > MAX_WINDOW) {
      throw new SealError('SEAL_REPLAY', `A replay window holds ${MIN_WINDOW} to ${MAX_WINDOW} frames.`);
    }
    this.size = size;
    this.mask = (1n << BigInt(size)) - 1n;
  }

  /** Would `seq` be accepted? Does not change the window. */
  check(seq: number): boolean {
    if (!Number.isSafeInteger(seq) || seq < 0) return false;
    if (seq > this.top) return true;
    const off = this.top - seq;
    if (off >= this.size) return false;
    return ((this.bits >> BigInt(off)) & 1n) === 0n;
  }

  /** Mark `seq` accepted. False, and no change, for a duplicate or a seq below the window. */
  accept(seq: number): boolean {
    if (!this.check(seq)) return false;
    if (seq > this.top) {
      const shift = seq - this.top;
      this.bits = shift >= this.size ? 0n : (this.bits << BigInt(shift)) & this.mask;
      this.bits |= 1n;
      this.top = seq;
    } else {
      this.bits |= 1n << BigInt(this.top - seq);
    }
    return true;
  }

  toJSON(): { size: number; top: number; bits: string } {
    return { size: this.size, top: this.top, bits: this.bits.toString(16) };
  }

  static from(json: unknown): ReplayWindow {
    const j = json as { size?: unknown; top?: unknown; bits?: unknown };
    const bad = () => new SealError('SEAL_REPLAY', 'Saved replay window is malformed.');
    if (!j || typeof j !== 'object' || typeof j.size !== 'number' || typeof j.top !== 'number' || typeof j.bits !== 'string') throw bad();
    const w = new ReplayWindow(j.size);
    if (!Number.isSafeInteger(j.top) || j.top < -1 || !/^[0-9a-f]{1,1024}$/.test(j.bits)) throw bad();
    const bits = BigInt('0x' + j.bits);
    if (bits > w.mask || (j.top === -1 && bits !== 0n)) throw bad();
    w.top = j.top;
    w.bits = bits;
    return w;
  }
}
