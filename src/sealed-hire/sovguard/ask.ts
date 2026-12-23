/**
 * A program asks SovGuard about something that it opened, before it shows it or hands it to a model.
 *
 *   const guard = junction41Sovguard('verustest', { sources: [junction41, aNode], notes });
 *   const said = await askSovguard(guard, { what: 'message', sealed: frame, key: frames.frameKey(frame), mode: 'user_chat', pass }, { timeoutMs: 10_000 });
 *   if (said.result !== 'passed') …
 *
 * It never throws. Only `passed` is a yes, and that comes from one place: an answer that SovGuard signed for exactly this
 * question. All else is `stopped`, or `not_checked` with a reason.
 *
 * This is the one file of sealed hires that uses the network and a clock. Before the first question it fetches SovGuard's keys
 * from SovGuard and holds them against the keys fixed in this package and against the identity on the chain (bindings.ts). That
 * counts for ten minutes. SovGuard learns the text of what is asked, and which hire it belongs to by a hash; not who asks.
 */
import { createHash } from 'node:crypto';
import type { SealPublicKey } from '../../crypto/seal-v2/keys';
import { verifySigndataOffline } from '../../identity/witness-verify';
import type { KeyNetwork } from '../../keys/table.js';
import { hashOf, utf8 } from '../format/bytes.js';
import { SealedHireError } from '../format/errors.js';
import { parseHireFrame } from '../format/frame.js';
import { parsePacket, wireHash } from '../format/packet.js';
import type { ByteSource } from '../files';
import { isSigKey } from '../given';
import { isFileKey, type HireFile } from '../manifest';
import { sealedFileSize } from '../open-file';
import { openAnswer, type SovguardAnswer, type SovguardVerdict } from './answer';
import { pickKeys, SKEW, type SeenEpochs } from './bindings';
import { agreedState, type ChainSource } from './chain';
import { isNetwork, SOVGUARD } from './identity';
import { pieceTag, sealQuestion, SOVGUARD_FILE_MAX, SOVGUARD_PIECE, wrongValue, type SovguardMode, type SovguardQuestion } from './question';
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
  /** `sealed`: the packet of an order, with packetKey(kHire, hireNonce). Or a message, with frameKey(frame). */
  | { what: 'order' | 'message'; sealed: string; key: Uint8Array }
  /** `source`: the sealed file, as it lies on the disk. `file`: its entry in the list of files. */
  | { what: 'file'; source: ByteSource; file: Pick<HireFile, 'key' | 'size' | 'hash' | 'name' | 'type'> }
);

export interface SovguardResult {
  /** Only `passed` is a yes: SovGuard read all of it and found nothing. */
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
      signedByIdentity: (text, sig) => state !== null && verifySigndataOffline({
        datahashHex: hashOf(utf8(text)), signature: sig, signerIAddress: identity!, primaryAddresses: state.primaryaddresses, minimumSignatures: state.minimumsignatures, network: network!,
      }).verified === true,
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

const FIELDS = { rules: ['what', 'mode', 'canaries', 'exceptions', 'pass'], text: ['sealed', 'key'], file: ['source', 'file'] };

/** The question, or NotChecked for the first value that isn't right: then nothing is sent, not even for the keys. */
function questionOf(ask: SovguardAsk): SovguardQuestion {
  const wrong = (field: string) => new NotChecked('value', { field });
  if (typeof ask !== 'object' || ask === null) throw wrong('question');
  const known = [...FIELDS.rules, ...(ask.what === 'file' ? FIELDS.file : FIELDS.text)];
  if (Object.keys(ask).some((name) => !known.includes(name))) throw wrong('question');
  const rules = { mode: ask.mode, canaries: ask.canaries ?? [], exceptions: ask.exceptions ?? [], pass: ask.pass ?? null };
  let q: SovguardQuestion;
  if (ask.what === 'file') {
    if (!isFileKey(ask.file) || (ask.source as any)?.[Symbol.asyncIterator] === undefined && (ask.source as any)?.[Symbol.iterator] === undefined) throw wrong('file');
    if (ask.file.size > SOVGUARD_FILE_MAX) throw new NotChecked('file_too_large');
    const { key, size, hash, name, type } = ask.file;
    q = { what: 'file', sealed: hash, key: Uint8Array.from(Buffer.from(key, 'base64url')), file: { size, name, type }, ...rules };
  } else {
    try {
      // A list of files holds the keys of all files: SovGuard doesn't get it.
      if (ask.what === 'message' ? parseHireFrame(ask.sealed).header.kind === 'file' : ask.what !== 'order' || !parsePacket(ask.sealed)) throw wrong('sealed');
    } catch {
      throw wrong('sealed');
    }
    q = { what: ask.what, sealed: wireHash(ask.sealed), key: ask.key, file: null, ...rules };
  }
  const field = wrongValue(q);
  if (field !== null) throw wrong(field);
  return q;
}

/**
 * The sealed file in pieces as SovGuard takes them. The last one only comes once the file turned out to be the one of the
 * list, so what isn't gets no answer.
 */
async function* inPieces(source: ByteSource, { size, hash }: { size: number; hash: string }): AsyncGenerator<{ bytes: Uint8Array; last: boolean }> {
  const changed = () => new NotChecked('file_changed');
  let left = sealedFileSize(size);
  let piece = new Uint8Array(Math.min(left, SOVGUARD_PIECE));
  let at = 0;
  const digest = createHash('sha256');
  for await (const some of source) {
    if (!(some instanceof Uint8Array) || some.length > left) throw changed();
    digest.update(some);
    left -= some.length;
    for (let from = 0; from < some.length;) {
      if (at === piece.length) {
        yield { bytes: piece, last: false };
        piece = new Uint8Array(Math.min(left + some.length - from, SOVGUARD_PIECE));
        at = 0;
      }
      const n = Math.min(piece.length - at, some.length - from);
      piece.set(some.subarray(from, from + n), at);
      at += n;
      from += n;
    }
  }
  if (left > 0 || digest.digest('hex') !== hash) throw changed();
  yield { bytes: piece, last: true };
}

/** What SovGuard said instead of an answer. */
function refusalOf(said: Said): NotChecked {
  const codes: Record<string, NotChecked['code']> = { form: 'refused', version: 'version', key: 'keys_gone', gone: 'pieces_lost' };
  const error = said.json?.error;
  return new NotChecked(typeof error === 'string' && Object.prototype.hasOwnProperty.call(codes, error) ? codes[error] : 'no_answer');
}

async function work(guard: Sovguard, ask: SovguardAsk, signal: AbortSignal): Promise<SovguardAnswer> {
  const q = questionOf(ask);
  const pieces = ask.what === 'file' ? inPieces(ask.source, ask.file) : null;
  /** The question, sealed once: it stays the same for all pieces of a file, and so does the key that has to sign the answer. */
  const begin = async () => {
    const held = await guard.keys();
    return { held, ...(await sealQuestion(q, held.sealing)) };
  };
  let on: Awaited<ReturnType<typeof begin>> | null = null;
  const send = async (n: number, bytes: Uint8Array | null): Promise<Said> => {
    on ??= await begin();
    const body = bytes === null
      ? { question: on.question, sealed: (ask as { sealed: string }).sealed }
      : { question: on.question, sealed: Buffer.from(bytes).toString('base64url'), piece: n, tag: pieceTag(on.keys, n, bytes) };
    return guard.send('sealed/check', body, signal);
  };

  try {
    for (let n = 0; ; n++) {
      const piece = pieces ? (await pieces.next()).value! : null;
      const last = piece ? piece.last : true;
      let said = await send(n, piece && piece.bytes);
      if (n === 0 && said.json?.error === 'key') {
        // SovGuard has a new sealing key, and no longer the one that is held here.
        guard.drop(on!.held);
        on = null;
        said = await send(0, piece && piece.bytes);
      }
      if (said.status === 202 && !last && said.json?.next === n + 1) continue;
      if (said.status >= 300) throw refusalOf(said);
      const { held, keys } = on!;
      const a = openAnswer(said.json, keys, q.sealed, held.signer);
      if (a.result === 'passed') {
        if (!last) throw new NotChecked('answer_early');
        if (Math.abs(a.ts - guard.now()) > SKEW) throw new NotChecked('clock');
      }
      return a;
    }
  } finally {
    await pieces?.return(undefined);
  }
}

/** Asks. `timeoutMs`: the limit for all of it, up to an hour; a file of 25 MB goes up within it. */
export async function askSovguard(guard: Sovguard, ask: SovguardAsk, options: { timeoutMs: number }): Promise<SovguardResult> {
  try {
    if (!(guard instanceof Sovguard)) throw new NotChecked('value', { field: 'guard' });
    const ms = options?.timeoutMs;
    if (!Number.isInteger(ms) || ms <= 0 || ms > LIMIT_MAX_MS) throw new NotChecked('value', { field: 'timeoutMs' });
    const { result, code, rules, ts } = await within(ms, (signal) => work(guard, ask, signal));
    return { result, code, by: 'sovguard', why: answerSentence(code), rules, ts, retryAfter: null };
  } catch (e) {
    const no = e instanceof NotChecked ? e : e instanceof SealedHireError && e.code === 'HIRE_VALUE' ? new NotChecked('value', { field: e.field }) : new NotChecked('program');
    return { result: 'not_checked', code: no.code, by: 'program', why: no.message, rules: null, ts: null, retryAfter: no.retryAfter };
  }
}
