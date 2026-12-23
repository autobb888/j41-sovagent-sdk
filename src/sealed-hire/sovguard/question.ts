/**
 * The question to SovGuard: one sealed whole, and beside it the sealed message as it is.
 *
 *   {"h":{"v":1,"suite":"j41-seal-v2","key":"<which sealing key>"},"w":"<wrap>","n":"<nonce>","c":"<sealed>"}
 *
 * `w` is a fresh key, sealed for SovGuard; three keys come from it (HKDF, with the wrap's bytes): for the question, for the
 * answer, and for the pieces of a file. Under the first one lies, as JSON in this order:
 *
 *   v, what (order, message, file), sealed (SHA-256 of the sealed thing's bytes), key (that opens it), file (size, name, type,
 *   or null), mode, canaries, exceptions, pass (a text that is only handed on, or null), nonce (random)
 *
 * It is filled up to 1,024, 4,096 or 16,384 bytes. So whoever ends the connection reads none of it, can add no exception, and
 * can't use the pass. Nothing in it says who asks. SovGuard refuses a field, a version, a kind or a mode that it doesn't know.
 *
 * A file goes in pieces of about 1 MiB of the sealed file, each with an HMAC over its number and its bytes. The question goes with
 * each piece, and it names the hash of the whole file.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { hmac } from '@noble/hashes/hmac';
import { decodeWrap, encodeWrap } from '../../contracts/wire';
import type { SealKeyPair, SealPublicKey } from '../../crypto/seal-v2/keys';
import { hkdf32, pad, unpad } from '../../crypto/seal-v2/primitives';
import { unwrapSecret, wrapSecret, type WrapContext } from '../../crypto/seal-v2/wrap';
import { b64u, fixedB64u, fromB64u, fromUtf8, isHash, lp, sha256, toHex, utf8 } from '../format/bytes.js';
import { SealedHireError } from '../format/errors.js';
import { HIRE_SUITE, isSealedSize, NONCE_BYTES, wireHash } from '../format/packet.js';
import { fresh, key32, type RandomBytes } from '../given';
import { isFileName, isFileType } from '../manifest';
import { ANY_SOVGUARD } from './bindings';

export const SOVGUARD_THINGS = ['order', 'message', 'file'] as const;
export type SovguardThing = (typeof SOVGUARD_THINGS)[number];
/** As SovGuard's scanner has them: words from a person, content from anywhere, and research into attacks (lets more through). */
export const SOVGUARD_MODES = ['user_chat', 'untrusted_content', 'security_research'] as const;
export type SovguardMode = (typeof SOVGUARD_MODES)[number];

/** Files up to 25 MB are looked into. */
export const SOVGUARD_FILE_MAX = 25 * 1024 * 1024;
/** So many bytes of the sealed file go with one request: 1 MiB of the file, sealed. The last piece has the rest. */
export const SOVGUARD_PIECE = 1_048_856;
/** Longer than any question. */
export const QUESTION_MAX = 24_000;
/** Longer than any request. */
export const SOVGUARD_BODY_MAX = 1_500_000;
const CANARIES = { most: 20, length: 200 };
const EXCEPTIONS = { most: 50, length: 500 };
const PASS_MAX = 2048;

export interface SovguardFile { size: number; name: string; type: string }

export interface SovguardQuestion {
  what: SovguardThing;
  /** hireFrameHash of a message, SHA-256 of an order's bytes, or the `hash` of a file's entry. */
  sealed: string;
  /** frameKey(frame), packetKey(kHire, hireNonce), or the key of a file's entry: 32 bytes. */
  key: Uint8Array;
  file: SovguardFile | null;
  mode: SovguardMode;
  /** Words that must never come back: when one of them is in the text, a secret text got out. At most 20 of 200 characters. */
  canaries: readonly string[];
  /** Addresses that may stand in the text. At most 50 of 500 characters. */
  exceptions: readonly string[];
  /** The pass from Junction41, at most 2,048 characters. Nobody looks into it here. */
  pass: string | null;
}

const FIELDS = ['what', 'sealed', 'key', 'file', 'mode', 'canaries', 'exceptions', 'pass'];

const isList = (v: unknown, { most, length }: { most: number; length: number }): boolean =>
  Array.isArray(v) && v.length <= most && v.every((s) => typeof s === 'string' && s !== '' && s.length <= length);
const isFile = (f: any): f is SovguardFile =>
  Boolean(f) && Object.keys(f).length === 3 && Number.isInteger(f.size) && f.size >= 0 && f.size <= SOVGUARD_FILE_MAX && isFileName(f.name) && isFileType(f.type);

/** The name of the first value that isn't as it has to be, or null. */
export function wrongValue(q: SovguardQuestion): string | null {
  const other = Object.keys(q).find((name) => !FIELDS.includes(name));
  if (other !== undefined) return 'question';
  if (!SOVGUARD_THINGS.includes(q.what)) return 'what';
  if (!isHash(q.sealed)) return 'sealed';
  if (!(q.key instanceof Uint8Array) || q.key.length !== 32) return 'key';
  if (q.what === 'file' ? !isFile(q.file) : q.file !== null) return 'file';
  if (!SOVGUARD_MODES.includes(q.mode)) return 'mode';
  if (!isList(q.canaries, CANARIES)) return 'canaries';
  if (!isList(q.exceptions, EXCEPTIONS)) return 'exceptions';
  return q.pass === null || (typeof q.pass === 'string' && q.pass !== '' && q.pass.length <= PASS_MAX) ? null : 'pass';
}

const contentText = (q: SovguardQuestion, nonce: string): string =>
  JSON.stringify({
    v: 1, what: q.what, sealed: q.sealed, key: b64u(q.key), file: q.file && { size: q.file.size, name: q.file.name, type: q.file.type }, mode: q.mode, canaries: q.canaries, exceptions: q.exceptions, pass: q.pass, nonce,
  });

function readContent(text: string | null): SovguardQuestion | null {
  try {
    const { v: _v, nonce, key, ...rest } = JSON.parse(text!);
    const q: SovguardQuestion = { ...rest, key: fixedB64u(key, 32) };
    // contentText writes version 1, so another one isn't the same text.
    return isHash(nonce) && wrongValue(q) === null && contentText(q, nonce) === text ? q : null;
  } catch {
    return null;
  }
}

/** What both ends keep of a question until it is answered. */
export interface QuestionKeys {
  /** SHA-256 of the question's bytes: the answer names it. */
  hash: string;
  answer: Uint8Array;
  piece: Uint8Array;
}

const context = (keyId: Uint8Array): WrapContext => ({ jobRef: 'sovguard-question', senderIAddr: ANY_SOVGUARD, recipientIAddr: ANY_SOVGUARD, recipientKeyId: keyId, purpose: 'sovguard-question' });
const headText = (key: string): string => `{"v":1,"suite":"${HIRE_SUITE}","key":"${key}"}`;
const encode = (key: string, wrap: string, nonce: Uint8Array, ct: Uint8Array): string => `{"h":${headText(key)},"w":"${wrap}","n":"${b64u(nonce)}","c":"${b64u(ct)}"}`;

function subkeys(secret: Uint8Array, wrap: string) {
  const info = lp(fromB64u(wrap)!);
  return { own: hkdf32('j41/v2/sovguard-question', secret, info), answer: hkdf32('j41/v2/sovguard-answer', secret, info), piece: hkdf32('j41/v2/sovguard-piece', secret, info) };
}
const cipher = (own: Uint8Array, nonce: Uint8Array, key: string) => xchacha20poly1305(own, nonce, lp(utf8('j41/v2/sovguard-question'), utf8(headText(key))));

/** Seals any text as a question. Only tests give one that sealQuestion wouldn't write. */
export async function sealContent(content: string, to: SealPublicKey, random?: RandomBytes): Promise<{ question: string; keys: QuestionKeys }> {
  const secret = fresh(random, 32);
  const nonce = fresh(random, NONCE_BYTES);
  const wrap = encodeWrap(await wrapSecret(secret, to, context(to.keyId)));
  const { own, answer, piece } = subkeys(secret, wrap);
  const key = toHex(to.keyId);
  const filled = pad(utf8(content));
  const question = encode(key, wrap, nonce, cipher(own, nonce, key).encrypt(filled));
  for (const b of [secret, own, filled]) b.fill(0);
  return { question, keys: { hash: wireHash(question), answer, piece } };
}

/** Seals a question for the sealing key that pickKeys gave. */
export async function sealQuestion(q: SovguardQuestion, to: SealPublicKey, random?: RandomBytes): Promise<{ question: string; keys: QuestionKeys }> {
  const wrong = wrongValue(q);
  if (wrong !== null) throw new SealedHireError('HIRE_VALUE', wrong);
  const content = contentText(q, toHex(fresh(random, 32)));
  // Within each limit, and all the same too long together.
  if (utf8(content).length > QUESTION_CONTENT_MAX) throw new SealedHireError('HIRE_VALUE', 'exceptions');
  return sealContent(content, to, random);
}
const QUESTION_CONTENT_MAX = 16_382;

/** Which key a question is sealed for, and its parts. 'version' or 'form' when it isn't one that this version reads. Its length was looked at before. */
export function parseQuestion(question: unknown): { key: string; wrap: string; nonce: Uint8Array; ct: Uint8Array } | 'version' | 'form' {
  if (typeof question !== 'string') return 'form';
  let o: any;
  try {
    o = JSON.parse(question);
  } catch {
    return 'form';
  }
  if (o?.h && typeof o.h === 'object' && (o.h.v !== 1 || o.h.suite !== HIRE_SUITE)) return 'version';
  const nonce = fixedB64u(o?.n, NONCE_BYTES);
  const ct = fromB64u(o?.c);
  if (!isHash(o?.h?.key) || typeof o.w !== 'string' || !nonce || !ct || !isSealedSize(ct) || encode(o.h.key, o.w, nonce, ct) !== question) return 'form';
  return { key: o.h.key, wrap: o.w, nonce, ct };
}

/** Opens a question with SovGuard's sealing key. Null: it isn't one, or somebody changed it. */
export async function openQuestion(question: string, me: SealKeyPair): Promise<{ q: SovguardQuestion; keys: QuestionKeys } | null> {
  const p = parseQuestion(question);
  if (typeof p === 'string') return null;
  let secret: Uint8Array;
  let filled: Uint8Array;
  let keys: ReturnType<typeof subkeys>;
  try {
    secret = await unwrapSecret(decodeWrap(p.wrap), me, context(me.pub.keyId));
    keys = subkeys(secret, p.wrap);
    filled = cipher(keys.own, p.nonce, p.key).decrypt(p.ct);
  } catch {
    return null;
  }
  let q: SovguardQuestion | null;
  try {
    q = readContent(fromUtf8(unpad(filled)));
  } catch {
    q = null;
  }
  for (const b of [secret, keys.own, filled]) b.fill(0);
  return q && { q, keys: { hash: wireHash(question), answer: keys.answer, piece: keys.piece } };
}

/** Goes with piece `n` of a file, base64url. Without the question's key nobody can make, move or repeat one. */
export function pieceTag(keys: QuestionKeys, n: number, bytes: Uint8Array): string {
  const number = new Uint8Array(4);
  new DataView(number.buffer).setUint32(0, n, false);
  return b64u(hmac(sha256, key32('piece', keys.piece), lp(utf8('j41/v2/sovguard-piece'), number, sha256(bytes))));
}
