/**
 * SovGuard's half: its keys, a question that comes in, and the answer. scripts/export-sovguard.mjs hands it over with all that
 * it needs. It knows nothing of hires: what it gets are words or a file, sealed for it. It keeps nothing by itself and writes
 * no log. The routes that a server builds around it:
 *
 *   GET  /sealed/keys    → 200, `keys.list`
 *   POST /sealed/check   { question, piece, sealed } → 202, { next } after each piece of a file but the last, else 200 and `asked.answer(…)`
 *   A SovguardRefusal → its `status` and `body`. Busy → 503 with Retry-After in seconds, before anything is opened.
 *
 * One request:
 *
 *   const asked = files.get(askHash(body)) ?? (await openAsk(body, keys));   // then look at asked.pass
 *   const { content, last } = asked.take(body);
 *   if (last) … look at asked.words, or at the file, then asked.answer(…); else files.set(asked.hash, asked) …
 */
import { decodeSealPublicKey } from '../../contracts/wire';
import type { SealKeyPair, SealPublicKey } from '../../crypto/seal-v2/keys';
import { ed25519 } from '@noble/curves/ed25519';
import { b64u, hashOf, sha256, toHex, utf8 } from '../format/bytes.js';
import { SealedHireError } from '../format/errors.js';
import type { RandomBytes } from '../given';
import { answerText, isAnswer, letsThrough, sealAnswer, type AnswerWire, type SovguardAnswer } from './answer';
import { checkSealer, checkSigner, readSealingBinding, readSigningBinding, type KeyList, type KeyTrust, type Signer } from './bindings';
import { filledContent, openPiece, PIECE_TAG_BYTES, readWords, SOVGUARD_PIECE } from './content';
import { coversIdentity, type IdentitySigned } from './identity-signature';
import { sealingPair, type KeptKey } from './make-keys';
import { openQuestion, parseQuestion, QUESTION_MAX, type QuestionKeys, type SovguardQuestion } from './question';
import { NotChecked } from './reasons';

export { makeSealingKey, makeSigningKey, type KeptKey, type NewSigningKey } from './make-keys';
export { SOVGUARD_PIECE } from './content';
export { QUESTION_MAX, SOVGUARD_BODY_MAX, SOVGUARD_FILE_MAX, type SovguardMode, type SovguardThing } from './question';
export { readSealingBinding, readSigningBinding, type KeyList } from './bindings';
export { NotChecked } from './reasons';
export type { AnswerWire, SovguardAnswer, SovguardVerdict } from './answer';

/** What SovGuard answers in the clear, because it can't or won't open the question. `body` says no more than the code. */
export type RefusalCode = 'form' | 'version' | 'key' | 'gone';
const STATUS: Record<RefusalCode, number> = { form: 400, version: 400, key: 409, gone: 410 };

export class SovguardRefusal extends Error {
  readonly status: number;
  readonly body: { error: RefusalCode };
  constructor(readonly code: RefusalCode) {
    super(`The question was refused: ${code}.`);
    this.name = 'SovguardRefusal';
    this.status = STATUS[code];
    this.body = { error: code };
  }
}

/** The VerusID that vouches for the signing keys, with its addresses as the settings name them. Null: one's own SovGuard. */
export type SovguardOwner = Pick<IdentitySigned, 'primaryAddresses' | 'minimumSignatures' | 'network'> & { identity: string };

interface Opener { pair: SealKeyPair; signSecret: Uint8Array }

/** SovGuard's keys in use. It shows no secret, not in a log either. */
export class SovguardKeys {
  /** The body of GET /sealed/keys. */
  readonly list: KeyList;
  /** The newest sealing key: what a program asks with, and the look every 30 seconds too. */
  readonly newest: SealPublicKey;
  readonly #openers: Map<string, Opener>;

  constructor(list: KeyList, newest: SealPublicKey, openers: Map<string, Opener>) {
    this.list = list;
    this.newest = newest;
    this.#openers = openers;
  }

  opener(keyId: string): Opener | undefined {
    return this.#openers.get(keyId);
  }
}

/**
 * The keys from SovGuard's files, checked as every program will check them: they fit together, the identity signed the signing
 * keys, and one of each is in force. If not, this throws NotChecked, and SovGuard doesn't start. Keys that are over are left
 * out: delete their secret halves. Call it again after each new key.
 */
export async function loadSovguardKeys(kept: { signing: readonly KeptKey[]; sealing: readonly KeptKey[] }, owner: SovguardOwner | null, now: number): Promise<SovguardKeys> {
  if (!Array.isArray(kept?.signing) || !Array.isArray(kept.sealing) || kept.signing.length === 0 || kept.sealing.length === 0) throw new NotChecked('keys_form');
  const trust: KeyTrust = {
    identity: owner?.identity ?? null, pinned: kept.signing.map((k) => k.key), now, seen: { signing: 0, sealing: 0 },
    signedByIdentity: (text, sig) => owner !== null && coversIdentity({ ...owner, signerIAddress: owner.identity, datahashHex: hashOf(utf8(text)), signature: sig }),
  };
  const inTime = (exp: number | undefined): boolean => exp === undefined || exp > now;
  const signing = kept.signing.filter((k) => inTime(readSigningBinding(k.binding)?.exp));
  const sealing = kept.sealing.filter((k) => inTime(readSealingBinding(k.binding)?.exp));

  const signers: Signer[] = [];
  const secrets = new Map<string, Uint8Array>();
  for (const k of signing) {
    // The next one can lie here before its time: it is checked as it will be then.
    const from = readSigningBinding(k.binding)?.from ?? now;
    const s = checkSigner(k, { ...trust, now: Math.max(now, from) });
    if (typeof s === 'string') throw new NotChecked(s);
    if (b64u(ed25519.getPublicKey(k.secret)) !== k.key) throw new NotChecked('keys_signature');
    secrets.set(k.key, k.secret);
    if (from <= now) signers.push(s);
  }
  const openers = new Map<string, Opener>();
  let newest: { pub: SealPublicKey; epoch: number } | null = null;
  for (const k of sealing) {
    const s = checkSealer(k, signers, trust);
    if (typeof s === 'string') throw new NotChecked(s);
    const pair = await sealingPair(k.secret);
    const keyId = toHex(decodeSealPublicKey(k.key).keyId);
    if (toHex(pair.pub.keyId) !== keyId) throw new NotChecked('keys_signature');
    openers.set(keyId, { pair, signSecret: secrets.get(s.signer)! });
    if (!newest || s.epoch > newest.epoch) newest = s;
  }
  if (!newest) throw new NotChecked('keys_over');
  const served = ({ key, binding, sig }: KeptKey) => ({ key, binding, sig });
  return new SovguardKeys({ v: 1, signing: signing.map(served), sealing: sealing.map(served) }, newest.pub, openers);
}

/** The largest piece in base64url. */
const SEALED_MAX = Math.ceil(((SOVGUARD_PIECE + PIECE_TAG_BYTES) * 4) / 3);

interface Body { question: string; piece: number; sealed: string }

function readBody(body: unknown): Body {
  const b = body as any;
  const isBody = typeof b === 'object' && b !== null && Object.keys(b).sort().join() === 'piece,question,sealed'
    && typeof b.question === 'string' && b.question.length <= QUESTION_MAX && Number.isInteger(b.piece) && b.piece >= 0 && typeof b.sealed === 'string' && b.sealed.length <= SEALED_MAX;
  if (!isBody) throw new SovguardRefusal('form');
  return b;
}

/** SHA-256 of the question in a request. Under it a server finds the file whose next piece this is. */
export function askHash(body: unknown): string {
  return hashOf(utf8(readBody(body).question));
}

/** One question, opened. After `answer` or `forget` nothing of it is left but its hash. */
export class Asked {
  readonly hash: string;
  readonly what: SovguardQuestion['what'];
  readonly mode: SovguardQuestion['mode'];
  /** Null for words. The name was written by the other side too: look at it, and never write to a place of that name. */
  readonly file: { name: string; type: string; size: number } | null;
  canaries: readonly string[];
  exceptions: readonly string[];
  /** To be checked before anything is computed. */
  pass: string | null;
  /** All texts, once `take` has run; every one of them has to be looked at. Null for a file. */
  words: readonly string[] | null = null;
  readonly #wanted: { hash: string; size: number };
  readonly #signSecret: Uint8Array;
  readonly #pieces: number;
  readonly #digest = sha256.create();
  #keys: QuestionKeys | null;
  #next = 0;
  /** Everything was opened, to its end. Only then `passed` can be signed. */
  #whole = false;

  constructor(q: SovguardQuestion, keys: QuestionKeys, signSecret: Uint8Array) {
    this.hash = keys.hash;
    this.what = q.what;
    this.mode = q.mode;
    this.file = q.file && { ...q.file, size: q.size };
    this.canaries = q.canaries;
    this.exceptions = q.exceptions;
    this.pass = q.pass;
    this.#wanted = { hash: q.hash, size: q.size };
    this.#keys = keys;
    this.#signSecret = signSecret;
    this.#pieces = Math.ceil(filledContent(q.size) / SOVGUARD_PIECE);
  }

  /**
   * Opens the next piece, the first one too: of words there is only one. `content` is what is in it. `last`: that was all, and
   * now it gets its answer. Refuses a piece that isn't the next one of this question, or whose end shows that the content isn't
   * the one that the question names.
   */
  take(body: unknown): { content: Uint8Array; last: boolean } {
    const { piece, sealed } = readBody(body);
    const { hash, size } = this.#wanted;
    const at = piece * SOVGUARD_PIECE;
    // The piece is sealed, so it doesn't matter how strictly its letters are read, and this way is fast.
    const bytes = this.#keys && piece === this.#next ? openPiece(this.#keys, piece, Buffer.from(sealed, 'base64url')) : null;
    if (!bytes || piece >= this.#pieces || bytes.length !== Math.min(SOVGUARD_PIECE, filledContent(size) - at)) throw new SovguardRefusal('form');
    const content = bytes.subarray(0, Math.max(0, size - at));
    if (bytes.subarray(content.length).some((b) => b !== 0)) throw new SovguardRefusal('form');
    this.#digest.update(content);
    this.#next++;
    const last = this.#next === this.#pieces;
    if (last) {
      const words = this.file ? null : readWords(content);
      if (toHex(this.#digest.digest()) !== hash || (!this.file && !words)) throw new SovguardRefusal('form');
      this.words = words;
      this.#whole = true;
    }
    return { content, last };
  }

  /**
   * The signed answer: the body of the response. `rules`: 64 hex digits, a hash over SovGuard's own patterns, models and
   * limits. `passed` goes only with the code `checked`, `flagged` only with `suspicious`, and both only for what was opened
   * to its end. Afterwards all is forgotten.
   */
  answer({ result, code, rules, now, random }: Omit<SovguardAnswer, 'ts'> & { now: number; random?: RandomBytes }): AnswerWire {
    if (!this.#keys || (letsThrough(result) && !this.#whole)) throw new SealedHireError('HIRE_VALUE', 'result');
    if (!isAnswer({ result, code, rules, ts: now })) throw new SealedHireError('HIRE_VALUE', 'answer');
    const wire = sealAnswer(answerText({ question: this.hash, result, code, rules, ts: now }), this.#signSecret, this.#keys, random);
    this.forget();
    return wire;
  }

  /** Forgets the question unanswered: when the asker is gone, or the next piece doesn't come within 60 seconds. */
  forget(): void {
    this.#keys?.content.fill(0);
    this.#keys?.answer.fill(0);
    this.#keys = null;
    this.words = null;
    this.canaries = [];
    this.exceptions = [];
    this.pass = null;
  }
}

/**
 * Opens the question of a request to POST /sealed/check, for a file that of its first piece. Then `take` opens what it is about.
 * Later pieces go to the same `Asked`, found by askHash. Refuses (SovguardRefusal) whatever isn't as it has to be: `key` when
 * the sealing key is gone, `gone` for a later piece whose file isn't here any more.
 */
export async function openAsk(body: unknown, keys: SovguardKeys): Promise<Asked> {
  const { question, piece } = readBody(body);
  const p = parseQuestion(question);
  if (typeof p === 'string') throw new SovguardRefusal(p);
  if (piece > 0) throw new SovguardRefusal('gone');
  const opener = keys.opener(p.key);
  if (!opener) throw new SovguardRefusal('key');
  const opened = await openQuestion(question, opener.pair);
  if (!opened) throw new SovguardRefusal('form');
  return new Asked(opened.q, opened.keys, opener.signSecret);
}
