/**
 * A program asks SovGuard about something that it opened, before it shows it or hands it to a model.
 *
 *   const guard = junction41Sovguard('verustest', { sources: [junction41, aNode], notes });
 *   const said = await askSovguard(guard, { what: 'message', words: [read.text], mode: 'user_chat', pass }, { timeoutMs: 10_000 });
 *   if (said.result !== 'passed') …
 *
 * It never throws. Only `passed` is a yes, and that comes from one place: an answer that SovGuard signed for exactly this
 * question. All else is `stopped`, or `not_checked` with a reason.
 *
 * SovGuard gets the opened words or the opened file, and what to hold them against, sealed for it alone. It learns nothing of
 * where they come from: not the hire, not who wrote them, not who asks. The sealed original never leaves this program.
 *
 * This is the one file of sealed hires that uses the network and a clock. Before the first question it fetches SovGuard's keys
 * from SovGuard and holds them against the keys fixed in this package and against the identity on the chain (bindings.ts). That
 * counts for ten minutes.
 */
import { createHash } from 'node:crypto';
import type { SealPublicKey } from '../../crypto/seal-v2/keys';
import type { KeyNetwork } from '../../keys/table.js';
import { hashOf, isHash, utf8 } from '../format/bytes.js';
import { SealedHireError } from '../format/errors.js';
import type { ByteSource } from '../files';
import { isSigKey } from '../given';
import { letsThrough, openAnswer, type SovguardAnswer, type SovguardVerdict } from './answer';
import { pickKeys, SKEW, type SeenEpochs } from './bindings';
import { agreedState, type ChainSource } from './chain';
import { filledContent, isWords, sealPiece, SOVGUARD_PIECE, wordsBytes } from './content';
import { isNetwork, SOVGUARD } from './identity';
import { coversIdentity } from './identity-signature';
import { sealQuestion, SOVGUARD_FILE_MAX, wrongValue, type SovguardMode, type SovguardQuestion } from './question';
import { answerSentence, NotChecked } from './reasons';

/** What goes with every question. */
interface Rules {
  mode: SovguardMode;
  /** Your own marked words: when one of them comes back, a secret text got out. */
  canaries?: readonly string[];
  /** Addresses that may stand in it. */
  exceptions?: readonly string[];
  /** From Junction41, for the SovGuard that it runs. It is only handed on, sealed. */
  pass?: string | null;
}

export type SovguardAsk = Rules & (
  /** `words`: every text that the other side wrote in it, for example the words of a budget and its breakdown. */
  | { what: 'order' | 'message' | 'delivery'; words: readonly string[] }
  /**
   * `read` gives the bytes of the opened file, which still has its temporary name: `() => fs.createReadStream(path)`. It is
   * called twice, for its hash and for sending it. After a `passed`, hand the file over only if isPassedFile says yes.
   */
  | { what: 'file'; read: () => ByteSource; name: string; type: string }
);

export interface SovguardResult {
  /**
   * Only `passed` is a yes: SovGuard read all of it and found nothing. `flagged`: it read all of it and isn't sure; show it with
   * a warning, or hold it back. A file is never handed over after `flagged`.
   */
  result: SovguardVerdict;
  /** One of SOVGUARD_ANSWER_CODES (by: sovguard; there may be new ones) or SOVGUARD_PROGRAM_CODES (by: program). */
  code: string;
  /** Who says so: SovGuard, signed, or this program, because it got no answer that counts. */
  by: 'sovguard' | 'program';
  /** One sentence for a person. */
  why: string;
  /** A hash over SovGuard's own patterns and models, and the time by its clock. Null when this program says it. */
  rules: string | null;
  ts: number | null;
  /** Of a file that passed: SHA-256 of exactly the bytes that were looked at, for isPassedFile. Else null. */
  hash: string | null;
  /** With the code `busy`: ask again in so many seconds. */
  retryAfter: number | null;
}

/** Which of SovGuard's keys were taken last. It holds no secret. */
export interface SovguardSeen extends SeenEpochs {
  v: 1;
  /** Whose keys: the identity, or one's own SovGuard's signing key. */
  of: string;
}

export interface SovguardOptions {
  /** Two places where the chain is looked up. Needed for Junction41's SovGuard, not for one's own. */
  sources?: readonly ChainSource[];
  /** Keeps which keys were seen, so that old ones served again are noticed after a restart too. Without it, only until then. */
  notes?: { load(): unknown; save(seen: SovguardSeen): unknown };
  /** Unix time in seconds. */
  now?: () => number;
  fetch?: typeof globalThis.fetch;
}

interface Target {
  address: string;
  /** Null: one's own, without a VerusID. */
  identity: string | null;
  signingKeys: readonly string[];
  network: KeyNetwork | null;
}

interface HeldKeys { sealing: SealPublicKey; signer: string; from: number; until: number }
interface Said { status: number; json: any }

const KEYS_SECONDS = 600;
const KEYS_LIMIT_MS = 15_000;
const LIMIT_MAX_MS = 3_600_000;
const BUSY_MAX = 3600;
const KEYS_BYTES = 65_536;
const ANSWER_BYTES = 16_384;

/** Runs `work` for so long and no longer. What it still has open is stopped through the signal. */
async function within<T>(ms: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work(stop.signal), new Promise<never>((_, no) => { timer = setTimeout(() => no(new NotChecked('too_late')), ms); })]);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

/** The whole answer as JSON, or undefined: it isn't JSON, or longer than any answer. */
async function readJson(res: Response, most: number): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    for await (const part of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += part.length;
      if (size > most) return undefined;
      parts.push(part);
    }
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    return undefined;
  }
}

/** https, or this machine by its number: `localhost` can be made to mean another one. */
function baseOf(address: unknown): string {
  try {
    const u = new URL(address as string);
    const here = u.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(u.hostname);
    if ((here || u.protocol === 'https:') && !u.username && !u.password && !u.search && !u.hash) return u.href.endsWith('/') ? u.href : `${u.href}/`;
  } catch { /* below */ }
  throw new NotChecked('address');
}

/** One SovGuard, and what is known about its keys. Make it once and use it for all questions. */
export class Sovguard {
  readonly #target: Target | NotChecked;
  readonly #options: SovguardOptions;
  #held: HeldKeys | null = null;
  #loading: Promise<HeldKeys> | null = null;
  #seen: SeenEpochs = { signing: 0, sealing: 0 };

  /** Not for callers: junction41Sovguard and ownSovguard make these. */
  constructor(target: Target | NotChecked, options: SovguardOptions = {}) {
    this.#target = target;
    this.#options = { ...options };
  }

  private target(): Target {
    if (this.#target instanceof NotChecked) throw this.#target;
    return this.#target;
  }

  now(): number {
    const t = this.#options.now ? this.#options.now() : Math.floor(Date.now() / 1000);
    if (!Number.isSafeInteger(t)) throw new NotChecked('program');
    return t;
  }

  /** One request. No answer, or one that tells to wait, is thrown; everything else is for the caller to read. */
  async send(path: 'sealed/keys' | 'sealed/check', body: unknown, signal: AbortSignal): Promise<Said> {
    const url = baseOf(this.target().address) + path;
    const fetch = this.#options.fetch ?? globalThis.fetch;
    if (typeof fetch !== 'function') throw new NotChecked('program');
    let res: Response;
    let json: unknown;
    try {
      res = await fetch(url, {
        signal, redirect: 'error', credentials: 'omit', ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      });
      json = await readJson(res, body === undefined ? KEYS_BYTES : ANSWER_BYTES);
    } catch {
      throw new NotChecked('no_answer');
    }
    if (res.status === 503 || res.status === 429) {
      const wait = /^[1-9]\d{0,3}$/.exec(res.headers.get('retry-after') ?? '');
      if (wait && Number(wait[0]) <= BUSY_MAX) throw new NotChecked('busy', { retryAfter: Number(wait[0]) });
    }
    return { status: res.status, json };
  }

  /** The checked keys. Several questions at once share one look. */
  keys(): Promise<HeldKeys> {
    const now = this.now();
    if (this.#held && now >= this.#held.from && now < this.#held.until) return Promise.resolve(this.#held);
    // It has a limit of its own, not that of the question that came first.
    this.#loading ??= within(KEYS_LIMIT_MS, (signal) => this.load(signal)).finally(() => { this.#loading = null; });
    return this.#loading;
  }

  /** These keys don't count any more, if they are still the ones that are held. */
  drop(keys: HeldKeys): void {
    if (this.#held === keys) this.#held = null;
  }

  private async load(signal: AbortSignal): Promise<HeldKeys> {
    const { identity, signingKeys, network } = this.target();
    if (!signingKeys.every(isSigKey)) throw new NotChecked('value', { field: 'key' });
    const [said, state] = await Promise.all([this.send('sealed/keys', undefined, signal), identity === null ? null : agreedState(this.#options.sources, identity)]);
    if (said.status !== 200) throw new NotChecked('no_answer');
    const of = identity ?? signingKeys[0];
    const seen = await this.seen(of);
    const now = this.now();
    const picked = pickKeys(said.json, {
      identity, pinned: signingKeys, now, seen,
      signedByIdentity: (text, sig) => state !== null && coversIdentity({
        datahashHex: hashOf(utf8(text)), signature: sig, signerIAddress: identity!, primaryAddresses: state.primaryaddresses, minimumSignatures: state.minimumsignatures, network: network!,
      }),
    });
    if (picked.seen.signing > seen.signing || picked.seen.sealing > seen.sealing) await this.noted(() => this.#options.notes?.save({ v: 1, of, ...picked.seen }));
    this.#seen = picked.seen;
    this.#held = { sealing: picked.sealing, signer: picked.signer, from: now, until: Math.min(picked.until, now + KEYS_SECONDS) };
    return this.#held;
  }

  private async noted<T>(work: () => T | Promise<T>): Promise<T> {
    try {
      return await work();
    } catch {
      throw new NotChecked('seen_keys');
    }
  }

  /** The newest keys that were taken, by the note and by this program itself. */
  private async seen(of: string): Promise<SeenEpochs> {
    const saved = (await this.noted(() => this.#options.notes?.load())) as SovguardSeen | null | undefined;
    if (saved === null || saved === undefined) return this.#seen;
    const isEpoch = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
    if (saved.v !== 1 || typeof saved.of !== 'string' || !isEpoch(saved.signing) || !isEpoch(saved.sealing)) throw new NotChecked('seen_keys');
    if (saved.of !== of) return this.#seen;
    return { signing: Math.max(saved.signing, this.#seen.signing), sealing: Math.max(saved.sealing, this.#seen.sealing) };
  }
}

/** The SovGuard that Junction41 runs for everybody. This package knows its identity, its keys and its address. */
export function junction41Sovguard(network: KeyNetwork, options: SovguardOptions): Sovguard {
  const known = isNetwork(network) ? SOVGUARD[network] : new NotChecked('value', { field: 'network' });
  if (known === null) return new Sovguard(new NotChecked('sovguard_unknown'), options);
  return new Sovguard(known instanceof NotChecked ? known : { ...known, network }, options);
}

/** One's own SovGuard: where it runs, and its signing key (32 bytes, base64url), as makeSigningKey gave it. */
export function ownSovguard(own: { address: string; key: string }, options: SovguardOptions = {}): Sovguard {
  if (!own || !isSigKey(own.key)) return new Sovguard(new NotChecked('value', { field: 'key' }), options);
  return new Sovguard({ address: own.address, identity: null, signingKeys: [own.key], network: null }, options);
}

const RULES = ['what', 'mode', 'canaries', 'exceptions', 'pass'];

/** The bytes of a source, one part after the other, for as long as there is time. */
async function* partsOf(read: () => ByteSource, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  for await (const some of read()) {
    signal.throwIfAborted();
    if (!(some instanceof Uint8Array)) throw new NotChecked('value', { field: 'read' });
    yield some;
  }
}

/** The question, or NotChecked for the first value that isn't right: then nothing is sent, not even for the keys. */
async function questionOf(ask: SovguardAsk, signal: AbortSignal): Promise<{ q: SovguardQuestion; read: () => ByteSource }> {
  const wrong = (field: string) => new NotChecked('value', { field });
  if (typeof ask !== 'object' || ask === null) throw wrong('question');
  const isFile = ask.what === 'file';
  const known = [...RULES, ...(isFile ? ['read', 'name', 'type'] : ['words'])];
  if (Object.keys(ask).some((name) => !known.includes(name))) throw wrong('question');
  let size = 0;
  const digest = createHash('sha256');
  let read: () => ByteSource;
  if (ask.what === 'file') {
    if (typeof ask.read !== 'function') throw wrong('read');
    read = ask.read;
    for await (const some of partsOf(read, signal)) {
      size += some.length;
      if (size > SOVGUARD_FILE_MAX) throw new NotChecked('file_too_large');
      digest.update(some);
    }
  } else {
    if (!isWords(ask.words)) throw wrong('words');
    const bytes = wordsBytes(ask.words);
    if (bytes.length > SOVGUARD_PIECE) throw wrong('words');
    size = bytes.length;
    digest.update(bytes);
    read = () => [bytes];
  }
  const q: SovguardQuestion = {
    what: ask.what, hash: digest.digest('hex'), size, file: ask.what === 'file' ? { name: ask.name, type: ask.type } : null, mode: ask.mode, canaries: ask.canaries ?? [], exceptions: ask.exceptions ?? [], pass: ask.pass ?? null,
  };
  const field = wrongValue(q);
  if (field !== null) throw wrong(field);
  return { q, read };
}

/**
 * The content in pieces as SovGuard takes them, filled up. The last one only comes once the bytes turned out to be the same as
 * at the first reading, so what changed in between gets no answer.
 */
async function* inPieces(read: () => ByteSource, { size, hash }: { size: number; hash: string }, signal: AbortSignal): AsyncGenerator<{ bytes: Uint8Array; last: boolean }> {
  const changed = () => new NotChecked('file_changed');
  let toFill = filledContent(size);
  const next = (): Uint8Array => {
    const piece = new Uint8Array(Math.min(toFill, SOVGUARD_PIECE));
    toFill -= piece.length;
    return piece;
  };
  let left = size;
  let piece = next();
  let at = 0;
  const digest = createHash('sha256');
  for await (const some of partsOf(read, signal)) {
    if (some.length > left) throw changed();
    digest.update(some);
    left -= some.length;
    for (let from = 0; from < some.length;) {
      if (at === piece.length) {
        yield { bytes: piece, last: false };
        piece = next();
        at = 0;
      }
      const n = Math.min(piece.length - at, some.length - from);
      piece.set(some.subarray(from, from + n), at);
      at += n;
      from += n;
    }
  }
  if (left > 0 || digest.digest('hex') !== hash) throw changed();
  // The filling is always less than a piece, so it is in this one.
  yield { bytes: piece, last: true };
}

/** What SovGuard said instead of an answer. */
function refusalOf(said: Said): NotChecked {
  const codes: Record<string, NotChecked['code']> = { form: 'refused', version: 'version', key: 'keys_gone', gone: 'pieces_lost' };
  const error = said.json?.error;
  return new NotChecked(typeof error === 'string' && Object.prototype.hasOwnProperty.call(codes, error) ? codes[error] : 'no_answer');
}

async function work(guard: Sovguard, ask: SovguardAsk, signal: AbortSignal): Promise<SovguardAnswer & { hash: string | null }> {
  const { q, read } = await questionOf(ask, signal);
  /** The question, sealed once: it stays the same for all pieces of a file, and so does the key that has to sign the answer. */
  const begin = async () => {
    const held = await guard.keys();
    return { held, ...(await sealQuestion(q, held.sealing)) };
  };
  let on: Awaited<ReturnType<typeof begin>> | null = null;
  const send = async (n: number, bytes: Uint8Array): Promise<Said> => {
    on ??= await begin();
    return guard.send('sealed/check', { question: on.question, piece: n, sealed: Buffer.from(sealPiece(on.keys, n, bytes)).toString('base64url') }, signal);
  };

  let n = 0;
  for await (const { bytes, last } of inPieces(read, q, signal)) {
    let said = await send(n, bytes);
    if (n === 0 && said.json?.error === 'key') {
      // SovGuard has a new sealing key, and no longer the one that is held here.
      guard.drop(on!.held);
      on = null;
      said = await send(0, bytes);
    }
    n++;
    if (said.status === 202 && !last && said.json?.next === n) continue;
    if (said.status >= 300) throw refusalOf(said);
    const { held, keys } = on!;
    const a = openAnswer(said.json, keys, held.signer);
    if (!letsThrough(a.result)) return { ...a, hash: null };
    if (!last) throw new NotChecked('answer_early');
    if (Math.abs(a.ts - guard.now()) > SKEW) throw new NotChecked('clock');
    return { ...a, hash: a.result === 'passed' ? q.file && q.hash : null };
  }
  // The last piece has an answer or throws.
  throw new NotChecked('program');
}

/** Asks. `timeoutMs`: the limit for all of it, up to an hour; a file of 25 MB goes up within it. */
export async function askSovguard(guard: Sovguard, ask: SovguardAsk, options: { timeoutMs: number }): Promise<SovguardResult> {
  try {
    if (!(guard instanceof Sovguard)) throw new NotChecked('value', { field: 'guard' });
    const ms = options?.timeoutMs;
    if (!Number.isInteger(ms) || ms <= 0 || ms > LIMIT_MAX_MS) throw new NotChecked('value', { field: 'timeoutMs' });
    const { result, code, rules, ts, hash } = await within(ms, (signal) => work(guard, ask, signal));
    return { result, code, by: 'sovguard', why: answerSentence(code), rules, ts, hash, retryAfter: null };
  } catch (e) {
    const no = e instanceof NotChecked ? e : e instanceof SealedHireError && e.code === 'HIRE_VALUE' ? new NotChecked('value', { field: e.field }) : new NotChecked('program');
    return { result: 'not_checked', code: no.code, by: 'program', why: no.message, rules: null, ts: null, hash: null, retryAfter: no.retryAfter };
  }
}

/**
 * Whether a file is the one that passed, byte for byte. Between the question and the handing over somebody could have changed it.
 * Ask this once it lies where nobody else can write, right before it is handed over. An error while reading is thrown.
 */
export async function isPassedFile(said: SovguardResult, read: () => ByteSource): Promise<boolean> {
  if (said?.result !== 'passed' || !isHash(said.hash)) return false;
  const digest = createHash('sha256');
  for await (const some of read()) digest.update(some);
  return digest.digest('hex') === said.hash;
}
