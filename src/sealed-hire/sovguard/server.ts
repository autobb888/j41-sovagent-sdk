/**
 * SovGuard's half: its keys, a question that comes in, and the answer. scripts/export-sovguard.mjs hands it over with all that
 * it needs. It keeps nothing by itself and writes no log. Whoever builds the server around it: see "For SovGuard" in the plan's
 * report, and the routes in short:
 *
 *   GET  /sealed/keys    → `keys.list`
 *   POST /sealed/check   { question, sealed }               → 200, `asked.answer(…)`
 *                        { question, sealed, piece, tag }   → 202, { next } after each piece of a file but the last
 *   A SovguardRefusal → its `status` and `body`. Busy → 503 with Retry-After in seconds, before anything is opened.
 */
import { decodeSealPublicKey } from '../../contracts/wire';
import type { SealKeyPair, SealPublicKey } from '../../crypto/seal-v2/keys';
import { ed25519 } from '@noble/curves/ed25519';
import { b64u, equalText, hashOf, toHex, utf8 } from '../format/bytes.js';
import { SealedHireError } from '../format/errors.js';
import { parseHireFrame, type HireKind } from '../format/frame.js';
import { parsePacket, WIRE_MAX, wireHash } from '../format/packet.js';
import type { RandomBytes } from '../given';
import { FileOpener, sealedFileSize } from '../open-file';
import { openFrameAlone, openPacketAlone } from '../open';
import { answerText, isAnswer, sealAnswer, type AnswerWire, type SovguardAnswer } from './answer';
import { checkSealer, checkSigner, readSealingBinding, readSigningBinding, type KeyList, type KeyTrust, type Signer } from './bindings';
import { coversIdentity, type IdentitySigned } from './identity-signature';
import { sealingPair, type KeptKey } from './make-keys';
import { openQuestion, parseQuestion, pieceTag, QUESTION_MAX, SOVGUARD_PIECE, type QuestionKeys, type SovguardFile, type SovguardQuestion } from './question';
import { NotChecked } from './reasons';

export { makeSealingKey, makeSigningKey, type KeptKey, type NewSigningKey } from './make-keys';
export { QUESTION_MAX, SOVGUARD_BODY_MAX, SOVGUARD_FILE_MAX, SOVGUARD_PIECE, type SovguardFile, type SovguardMode, type SovguardThing } from './question';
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

/** The largest piece in base64url. A sealed message is shorter, and has a limit of its own. */
const SEALED_MAX = Math.ceil((SOVGUARD_PIECE * 4) / 3);

interface Body { question: string; sealed: string; piece: number | null; tag: string | null }

function readBody(body: unknown): Body {
  const b = body as any;
  const names = typeof b === 'object' && b !== null && !Array.isArray(b) ? Object.keys(b).sort().join() : '';
  const isPiece = names === 'piece,question,sealed,tag';
  if ((!isPiece && names !== 'question,sealed') || typeof b.question !== 'string' || typeof b.sealed !== 'string') throw new SovguardRefusal('form');
  if (b.question.length > QUESTION_MAX || b.sealed.length > SEALED_MAX) throw new SovguardRefusal('form');
  if (isPiece && (!Number.isInteger(b.piece) || b.piece < 0 || typeof b.tag !== 'string')) throw new SovguardRefusal('form');
  return { question: b.question, sealed: b.sealed, piece: isPiece ? b.piece : null, tag: isPiece ? b.tag : null };
}

/** SHA-256 of the question in a request. Under it a server finds the file whose next piece this is. */
export function askHash(body: unknown): string {
  return wireHash(readBody(body).question);
}

/** One question, opened. After `answer` or `forget` nothing of it is left but its hash. */
export class Asked {
  readonly hash: string;
  readonly what: SovguardQuestion['what'];
  readonly mode: SovguardQuestion['mode'];
  readonly file: SovguardFile | null;
  /** The kind of a message (chat, delivery, …). Null for an order and a file. */
  readonly kind: HireKind | null = null;
  canaries: readonly string[];
  exceptions: readonly string[];
  /** To be checked before anything is computed. */
  pass: string | null;
  /**
   * All words that the other side wrote; every one of them has to be looked at. Null: the key doesn't open it (answer
   * `not_opened`), or it is a file, whose content `take` gives.
   */
  words: readonly string[] | null = null;
  readonly #sealed: string;
  readonly #signSecret: Uint8Array;
  readonly #pieces: number;
  #keys: QuestionKeys | null;
  #opener: FileOpener | null = null;
  #next = 0;
  /** Everything was opened, to its end. Only then `passed` can be signed. */
  #whole = false;

  constructor(q: SovguardQuestion, keys: QuestionKeys, signSecret: Uint8Array, sealed: string) {
    this.hash = keys.hash;
    this.what = q.what;
    this.mode = q.mode;
    this.file = q.file;
    this.canaries = q.canaries;
    this.exceptions = q.exceptions;
    this.pass = q.pass;
    this.#keys = keys;
    this.#signSecret = signSecret;
    this.#sealed = q.sealed;
    this.#pieces = q.file ? Math.ceil(sealedFileSize(q.file.size) / SOVGUARD_PIECE) : 0;
    if (q.file) {
      this.#opener = new FileOpener({ key: b64u(q.key), size: q.file.size, hash: q.sealed });
      return;
    }
    if (sealed.length > WIRE_MAX || wireHash(sealed) !== q.sealed) throw new SovguardRefusal('form');
    const opened = q.what === 'order' ? openOrder(sealed, q.key) : openMessage(sealed, q.key);
    q.key.fill(0);
    this.kind = opened.kind;
    this.words = opened.words;
    this.#whole = opened.words !== null;
  }

  /** Whether this is the next piece of this file, and nobody changed it. */
  private pieceOf(b: Body): Uint8Array | null {
    if (!this.file || !this.#keys || !this.#opener || b.piece !== this.#next || wireHash(b.question) !== this.hash) return null;
    // `tag` is over the bytes, so it doesn't matter how strictly they are read here, and this way is fast.
    const bytes = Buffer.from(b.sealed, 'base64url');
    const length = b.piece < this.#pieces - 1 ? SOVGUARD_PIECE : sealedFileSize(this.file.size) - (this.#pieces - 1) * SOVGUARD_PIECE;
    return bytes.length === length && equalText(b.tag!, pieceTag(this.#keys, b.piece, bytes)) ? bytes : null;
  }

  /** Refuses a first request whose piece isn't right, before a server keeps anything of it. */
  checkFirst(b: Body): void {
    if (!this.pieceOf(b)) throw new SovguardRefusal('form');
  }

  /**
   * The next piece of a file, the first one too. `content` is what was opened. `last`: the file is complete, and now it gets
   * its answer. `opened: false`: it isn't the file that the question names; answer `not_opened`.
   */
  take(body: unknown): { content: Uint8Array[]; last: boolean; opened: boolean } {
    const bytes = this.pieceOf(readBody(body));
    if (!bytes) throw new SovguardRefusal('form');
    const last = this.#next === this.#pieces - 1;
    this.#next++;
    try {
      const content = [...this.#opener!.push(bytes), ...(last ? this.#opener!.end() : [])];
      this.#whole = last;
      return { content, last, opened: true };
    } catch {
      this.#opener = null;
      return { content: [], last, opened: false };
    }
  }

  /**
   * The signed answer: the body of the response. `rules`: 64 hex digits, a hash over SovGuard's own patterns, models and
   * limits. `passed` goes only with the code `checked`, and only for what was opened to its end. Afterwards all is forgotten.
   */
  answer({ result, code, rules, now, random }: Omit<SovguardAnswer, 'ts'> & { now: number; random?: RandomBytes }): AnswerWire {
    if (!this.#keys || (result === 'passed' && !this.#whole)) throw new SealedHireError('HIRE_VALUE', 'result');
    if (!isAnswer({ result, code, rules, ts: now })) throw new SealedHireError('HIRE_VALUE', 'answer');
    const wire = sealAnswer(answerText({ question: this.hash, sealed: this.#sealed, result, code, rules, ts: now }), this.#signSecret, this.#keys, random);
    this.forget();
    return wire;
  }

  /** Forgets the question unanswered: when the asker is gone, or the next piece doesn't come within 60 seconds. */
  forget(): void {
    this.#keys?.answer.fill(0);
    this.#keys?.piece.fill(0);
    this.#keys = null;
    this.#opener = null;
    this.words = null;
    this.canaries = [];
    this.exceptions = [];
    this.pass = null;
  }
}

function openOrder(sealed: string, key: Uint8Array): { kind: null; words: string[] | null } {
  try {
    parsePacket(sealed);
  } catch {
    throw new SovguardRefusal('form');
  }
  try {
    return { kind: null, words: [openPacketAlone(sealed, key)] };
  } catch {
    return { kind: null, words: null };
  }
}

function openMessage(sealed: string, key: Uint8Array): { kind: HireKind; words: string[] | null } {
  let f: ReturnType<typeof parseHireFrame>;
  try {
    f = parseHireFrame(sealed);
  } catch {
    throw new SovguardRefusal('form');
  }
  const { kind } = f.header;
  // It holds the keys of all files, so no program hands it in.
  if (kind === 'file') throw new SovguardRefusal('form');
  try {
    const { text, about } = openFrameAlone(f, key);
    return { kind, words: about?.breakdown ? [text, about.breakdown] : [text] };
  } catch {
    return { kind, words: null };
  }
}

/**
 * Opens a request to POST /sealed/check, for a file its first one. Later pieces go to the same `Asked`, found by askHash.
 * Refuses (SovguardRefusal) whatever isn't as it has to be: `key` when the sealing key is gone, `gone` for a later piece whose
 * file isn't here any more.
 */
export async function openAsk(body: unknown, keys: SovguardKeys): Promise<Asked> {
  const b = readBody(body);
  const p = parseQuestion(b.question);
  if (typeof p === 'string') throw new SovguardRefusal(p);
  if (b.piece !== null && b.piece > 0) throw new SovguardRefusal('gone');
  const opener = keys.opener(p.key);
  if (!opener) throw new SovguardRefusal('key');
  const opened = await openQuestion(b.question, opener.pair);
  if (!opened || (opened.q.what === 'file') !== (b.piece !== null)) throw new SovguardRefusal('form');
  const asked = new Asked(opened.q, opened.keys, opener.signSecret, b.sealed);
  if (b.piece !== null) asked.checkFirst(b);
  return asked;
}
