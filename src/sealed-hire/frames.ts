/**
 * The messages of a sealed hire, both ways: chat, delivery, lists of files, and the words of an extension, a dispute and so on.
 *
 * Each message has a key of its own, made from the key of its direction and its whole header. The header has the commit, and
 * that is different each time. So the key of one message opens no other one, not even one with the same number.
 *
 * Each program is a device with a number that goes up by one. Its notes (which number is next, which messages came) are kept
 * by the caller, in a place where one change runs at a time (FrameStore). With them it is noticed when a message is missing,
 * comes twice, or was never seen by the other side.
 *
 * `open` gives a message again until the caller says `done`: a program that stops in between handles it after its restart.
 * Say `done` for every message, also for one that is only shown. The message is known by its commit, which stays the same when
 * it has to be sealed again, so it is handled once, whichever of the two comes first.
 *
 * The notes don't grow without end. 1,000 opened messages can wait for `done` and 1,000 sealed ones for `sent`; then the next
 * is refused. Of the handled ones the last 1,000 are remembered, and the time of the newest one that was forgotten: what is
 * older than that and comes out of its order is refused, because nobody can tell whether it was handled.
 *
 * A folder that comes back from an old copy doesn't know which numbers it has used. The other side has opened messages with
 * those numbers and refuses new ones. So a device that finds out goes on under a new name, and says which of its messages have
 * to be sealed again. It finds out in three ways: the other side names a number that isn't in the notes, or says that it got
 * two messages with one number (`open`); Junction41 has another message with that number, or one that isn't in the notes
 * (`noteOwn`); or Junction41 says that the number is taken (`sealAgain`). Notes that are gone altogether are a new device.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { hkdf32 } from '../crypto/seal-v2/primitives';
import { MAX_FRAME_PLAINTEXT } from '../crypto/seal-v2/frame';
import { b64u, isHash, lp, utf8 } from './format/bytes.js';
import { SealedHireError, type HireErrorCode } from './format/errors.js';
import {
  canSend, canShow, checkFrameSignature, DEVICE, encodeHireFrame, frameCommit, frameDigest, frameHeaderBytes, HIRE_KINDS, hireFrameHash, LAST_SEEN_MAX, NOTE_MAX, parseHireFrame, readSeen,
  SEQ_MAX, writeContent, type HireAbout, type HireFrame, type HireFrameHeader, type HireKind, type HireSender, type ShownFrame, type ShownLine,
} from './format/frame.js';
import { NONCE_BYTES } from './format/packet.js';
import { fresh, isSigKey, key32, type HireKeys, type HireRole, type RandomBytes } from './keys';
import { readManifest, writeManifest, type HireFile } from './manifest';
import { openFrameAlone } from './open';
import { sealText } from './packet';

/** Messages `from` to `to` haven't come. `before` is the hash of the one before them, `after` that of the last of them. */
interface Gap { from: number; to: number; before: string; after: string }
/**
 * One of this side's devices: its last number and message, and up to where the other side has them. `waiting` are the ones
 * after that, and the last RECENT in any case. `settled` are the numbers that don't count any more, because their messages
 * were sealed again or are named in `again`.
 */
interface Mine { device: string; last: number; hash: string; seen: number; waiting: Array<{ seq: number; hash: string }>; settled: number[] }
/** One of the other side's devices: its highest number, that message's hash, what is missing below, and whether two messages had one number. */
interface Other { device: string; last: number; hash: string; gaps: Gap[]; clash: boolean }
/** A message that was opened and isn't done, with what `open` said about it. */
interface Opened { hash: string; commit: string; ts: number; missing: number; broken: boolean; unseen: number }

/** So many messages wait or are remembered, and so many gaps and devices of the other side. */
const KEPT = 1000;
/** So many go again when two messages had one number: a number that was reported before may have been the other one's. */
const RECENT = 100;
/** So many names this side takes because the other side asks for it. A folder that is put back from a copy needs one each time. */
const NAMES_ASKED = 3;
const DAY = 86_400;

/** What a program has to remember. Plain JSON, and no secret in it; the messages that wait to be sent are sealed. */
export interface FrameNotes {
  v: 1;
  ref: string;
  role: HireRole;
  /** The device that writes now is the last one. */
  mine: Mine[];
  /** The one that was heard last is the last one. */
  others: Other[];
  opened: Opened[];
  /** Handled, oldest first: 32 characters of the commit, 32 of the hash, and the time. */
  done: string[];
  /** The time of the newest message that is no longer in `done`; -1 for none. */
  tooOld: number;
  /** The hashes of this side's messages that have to be sealed again. */
  again: string[];
  unsent: string[];
  /** What a buyer's program keeps here besides its messages. Nothing in this file reads it, and it stays as it is. */
  buyer?: unknown;
}

/** Where the notes are kept: the caller's folder of this hire. */
export interface FrameStore {
  /**
   * Calls `change` with the notes as they were saved last (null or undefined: none), saves `state`, and only then gives
   * `result`. From reading to saving nobody else may change them, no other process either. If `change` throws, nothing is
   * saved. If `state` is the very object that `change` was given, nothing has changed. `change` never waits.
   */
  update<T>(change: (saved: unknown) => { state: FrameNotes; result: T }): Promise<T>;
}

export interface HireFramesOptions {
  /** From sealAccept or openAccept, or jobKeys(kHire, s, ref). */
  keys: HireKeys;
  role: HireRole;
  /** This side's signSecret. */
  signSecret: Uint8Array;
  /** The other side's buyerSigKey or sellerSigKey, checked against the line that names it (openHirePacket, openAccept). */
  otherSigKey: string;
  store: FrameStore;
  /** Unix time in seconds. */
  now: () => number;
  /** For tests and vectors only. */
  random?: RandomBytes;
}

export interface SealedFrame {
  /** What is sent. It stands among the unsent ones until `sent`. */
  frame: string;
  /** For `Delivery:` in J41-DELIVER, and what a delivery or a rejection is about. */
  hash: string;
  /** For `Reason:` in J41-DISPUTE. */
  commit: string;
}

export interface ReadFrame extends ShownLine {
  /** For the kind `file`: the files. Its `text` is empty, because the content holds their keys. */
  files: HireFile[] | null;
}

export interface OldCopy {
  /** This folder is an old copy, as was just found out. From now on this is a new device. */
  oldCopy: boolean;
  /** The hashes of all messages of this side that may not have come: give each of them to `sealAgain`. One that did come is known by its commit. */
  again: string[];
}

export interface OpenedFrame extends ReadFrame, OldCopy {
  /** For `Reason:` in J41-DISPUTE. It is the same when a message had to be sealed again; the hash isn't. */
  commit: string;
  /** It was opened before, and nobody said `done`: look whether it was handled. */
  repeated: boolean;
  /** So many messages of the same device, right before this one, haven't come. */
  missing: number;
  /** What came before isn't what this message was written after: the other side goes on from an old copy of its folder. */
  broken: boolean;
  /** So many of this side's messages the other side hadn't seen when it wrote this. An answer may be to an earlier question. */
  unseen: number;
  /**
   * It says once more that this folder is an old copy, and that isn't believed any more: each time costs this side all of its
   * messages again. Nothing has to be sealed again. `noteOwn` and a number that Junction41 refuses still find a real old copy.
   */
  oldCopyDoubted: boolean;
}

/** The content of one message, for somebody who has frameKey(frame) and the sender's signing key and nothing else of the hire. */
export function openFrameWithKey(frame: string, key: Uint8Array, senderSigKey: string): ReadFrame {
  return openedWith(frame, parseHireFrame(frame), key32('key', key), senderSigKey).said;
}

function openedWith(wire: string, f: HireFrame, key: Uint8Array, senderSigKey: string): { said: ReadFrame; kf: Uint8Array; content: string } {
  const { sender, device, seq, kind, ts } = f.header;
  checkFrameSignature(f, senderSigKey);
  const { text, about, content, kf } = openFrameAlone(f, key);
  const files = kind === 'file' ? readManifest(content) : null;
  return { said: { sender, kind, text: files ? '' : text, about, files, device, seq, ts, hash: hireFrameHash(wire) }, kf, content };
}

const isNumber = (v: unknown, from: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= from && v <= SEQ_MAX;
const isDevice = (d: any): boolean => typeof d?.device === 'string' && DEVICE.test(d.device) && isNumber(d.last, -1) && isHash(d.hash);
const isTime = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;
const isMine = (m: any): boolean => isDevice(m) && isNumber(m.seen, -1) && all(m.waiting, (w) => isNumber(w?.seq, 0) && isHash(w.hash)) && all(m.settled, (n) => isNumber(n, 0));
const isOpened = (o: any): boolean => isHash(o?.hash) && isHash(o.commit) && isTime(o.ts) && isTime(o.missing) && typeof o.broken === 'boolean' && isTime(o.unseen);
const isDone = (d: unknown): boolean => typeof d === 'string' && /^[0-9a-f]{64}\d{1,16}$/.test(d);
const isGap = (g: any): boolean => isNumber(g?.from, 0) && isNumber(g.to, g.from) && isHash(g.before) && isHash(g.after);
const all = (list: unknown, is: (x: any) => boolean): boolean => Array.isArray(list) && list.every(is);

/** What `lastSeen` says of a device: the highest number up to which nothing is missing, or SEQ_MAX for "go on under another name". */
const reported = (o: Other): number => (o.clash ? SEQ_MAX : o.gaps.length ? o.gaps[0].from - 1 : o.last);
/** This side's messages after that number, without those that were sealed again. */
const after = (m: Mine, seq: number): number => Math.max(0, m.last - seq - m.settled.filter((n) => n > seq).length);

/** A copy of the saved notes, or new ones. Notes that can't be read are never replaced: they say what was opened before. */
export function readFrameNotes(saved: unknown, ref: string, role: HireRole): FrameNotes {
  if (saved === null || saved === undefined) return { v: 1, ref, role, mine: [], others: [], opened: [], done: [], tooOld: -1, again: [], unsent: [] };
  const { v, mine, others, opened, done, tooOld, again, unsent, buyer, ...s } = saved as any;
  const fine = v === 1 && s.ref === ref && s.role === role && all(mine, isMine) && all(others, (o) => isDevice(o) && all(o.gaps, isGap) && typeof o.clash === 'boolean')
    && all(opened, isOpened) && all(done, isDone) && (tooOld === -1 || isTime(tooOld)) && all(again, isHash) && all(unsent, (f) => typeof f === 'string');
  if (!fine) throw new SealedHireError('HIRE_FRAME_NOTES');
  return JSON.parse(JSON.stringify({ v, ref, role, mine, others, opened, done, tooOld, again, unsent, buyer }));
}

export class HireFrames {
  /** Really private, so that a log of this object shows no key. */
  readonly #o: HireFramesOptions;
  readonly #ownSigKey: string;

  constructor(options: HireFramesOptions) {
    const o = { ...options };
    if (o.role !== 'buyer' && o.role !== 'seller') throw new SealedHireError('HIRE_VALUE', 'role');
    this.#ownSigKey = b64u(ed25519.getPublicKey(key32('signSecret', o.signSecret)));
    if (!isSigKey(o.otherSigKey) || o.otherSigKey === this.#ownSigKey) throw new SealedHireError('HIRE_VALUE', 'otherSigKey');
    if (typeof o.store?.update !== 'function') throw new SealedHireError('HIRE_VALUE', 'store');
    if (typeof o.now !== 'function') throw new SealedHireError('HIRE_VALUE', 'now');
    this.#o = o;
  }

  /** Seals a text for the other side. Some kinds carry what it is about: see HireAbout. */
  async seal(kind: HireKind, text: string, about?: HireAbout): Promise<SealedFrame> {
    if (!HIRE_KINDS.includes(kind) || kind === 'file' || !canSend(this.#o.role, kind)) throw new SealedHireError('HIRE_FRAME_KIND');
    if (typeof text !== 'string') throw new SealedHireError('HIRE_VALUE', 'text');
    if (kind === 'review_note' && text.length > NOTE_MAX) throw new SealedHireError('HIRE_MESSAGE_TOO_LONG');
    return this.write(kind, utf8(writeContent(kind, text, about)));
  }

  /** Seals the list of files that sealFile made. Send it before the delivery that names it. */
  async sealManifest(files: readonly HireFile[]): Promise<SealedFrame> {
    return this.write('file', utf8(writeManifest(files)));
  }

  /**
   * Opens a message of the other side. Until `done` the same one is given again, with `repeated`; after that it is refused, and
   * so is another one with its number.
   */
  async open(frame: string): Promise<OpenedFrame> {
    const f = this.ofThisHire(frame);
    if (f.header.sender === this.#o.role) throw new SealedHireError('HIRE_FRAME_OWN');
    const { said } = openedWith(frame, f, this.keyOf(f.header), this.#o.otherSigKey);
    const { hash, ts } = said;
    const { commit } = f.header;
    // A refusal that has to be noted comes back as a code, because nothing is saved when `change` throws.
    const result = await this.#o.store.update<HireErrorCode | OpenedFrame>((saved) => {
      const state = this.notes(saved);
      const before = state.opened.find((o) => o.hash === hash);
      if (before) {
        const { missing, broken, unseen } = before;
        return { state: saved as FrameNotes, result: { ...said, commit, repeated: true, missing, broken, unseen, oldCopy: false, oldCopyDoubted: false, again: state.again } };
      }
      const handled = state.opened.some((o) => o.commit === commit) || state.done.some((d) => d.startsWith(short(commit)) || d.startsWith(short(hash), 32));
      const old = ts <= state.tooOld;
      const inOrder = f.header.device === state.others.at(-1)?.device && f.header.seq > state.others.at(-1)!.last;
      const came = arrived(state, f.header, hash);
      if (handled) return { state, result: 'HIRE_FRAME_DONE' };
      if (!came) {
        if (old) return { state: saved as FrameNotes, result: 'HIRE_FRAME_DONE' };
        state.others.at(-1)!.clash = true;
        return { state, result: 'HIRE_FRAME_AGAIN' };
      }
      if (old && !inOrder) throw new SealedHireError('HIRE_FRAME_TOO_LATE');
      if (state.opened.length >= KEPT) throw new SealedHireError('HIRE_FRAMES_WAITING');
      const { unseen, ...copy } = this.isSeen(state, f.header.lastSeen);
      state.opened.push({ hash, commit, ts, ...came, unseen });
      return { state, result: { ...said, commit, repeated: false, ...came, unseen, ...copy, again: state.again } };
    });
    if (typeof result === 'string') throw new SealedHireError(result);
    return result;
  }

  /** What this message says is done, or it was shown: `open` doesn't give it again. False when it isn't one that waits for this. */
  async done(hash: string): Promise<boolean> {
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      const i = state.opened.findIndex((o) => o.hash === hash);
      if (i < 0) return { state: (saved ?? state) as FrameNotes, result: false };
      const [{ commit, ts }] = state.opened.splice(i, 1);
      // The writer's clock may be ahead. By more than a day it's wrong, and would make all that comes until then too old.
      state.done.push(`${short(commit)}${short(hash)}${Math.min(ts, this.time() + DAY)}`);
      for (const d of state.done.splice(0, Math.max(0, state.done.length - KEPT))) state.tooOld = Math.max(state.tooOld, Number(d.slice(64)));
      return { state, result: true };
    });
  }

  /** As open, for a message that has to be a list of files. */
  async openManifest(frame: string): Promise<OpenedFrame & { files: HireFile[] }> {
    if (this.ofThisHire(frame).header.kind !== 'file') throw new SealedHireError('HIRE_FRAME_KIND');
    return (await this.open(frame)) as OpenedFrame & { files: HireFile[] };
  }

  /** What a message says, from either side and as often as wanted: for showing a chat, never for acting on it. */
  read(frame: string): ReadFrame {
    return this.opened(frame).said;
  }

  /**
   * The key of this one message, 32 bytes. A list of files has none to give: it would open them all. For a file, give its own
   * entry (HireFileKey). SovGuard needs none of them: it gets the words (askSovguard).
   */
  frameKey(frame: string): Uint8Array {
    const { header } = this.ofThisHire(frame);
    if (header.kind === 'file') throw new SealedHireError('HIRE_FRAME_KIND');
    return this.keyOf(header);
  }

  /** A message with the proof of who wrote it, for a dispute: see verifyShown. It makes nothing else readable. */
  show(frame: string): ShownFrame {
    if (!canShow(this.ofThisHire(frame).header.kind)) throw new SealedHireError('HIRE_FRAME_KIND');
    const { kf, content } = this.opened(frame);
    return { frame, kf: b64u(kf), content };
  }

  /**
   * How many messages of the other side are missing here, and how many of this side's the other side hasn't reported yet; the
   * hashes of the messages that were opened and aren't done, and of those that have to be sealed again.
   */
  async status(): Promise<{ missing: number; notSeen: number; opened: string[]; again: string[] }> {
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      const result = {
        missing: state.others.reduce((n, o) => o.gaps.reduce((m, g) => m + g.to - g.from + 1, n), 0),
        notSeen: state.mine.reduce((n, m) => n + after(m, m.seen), state.again.length),
        opened: state.opened.map((o) => o.hash),
        again: state.again,
      };
      return { state: (saved ?? state) as FrameNotes, result };
    });
  }

  /** The messages that were sealed and not yet noted as sent, oldest first. After a restart they go out again, unchanged. */
  async unsent(): Promise<string[]> {
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      return { state: (saved ?? state) as FrameNotes, result: state.unsent };
    });
  }

  /** Junction41 has taken this message. */
  async sent(frame: string): Promise<void> {
    await this.#o.store.update((saved) => {
      const state = this.notes(saved);
      state.unsent = state.unsent.filter((f) => f !== frame);
      return { state, result: undefined };
    });
  }

  /**
   * One of this side's own messages, as Junction41 has it. When it isn't in these notes, or there is another one with its
   * number, though this device wrote it, then the folder is an old copy. Good to do with all of them at a start.
   */
  async noteOwn(frame: string): Promise<OldCopy> {
    const { header: { device, seq }, hash } = this.own(frame);
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      const me = state.mine.find((m) => m.device === device);
      const mine = me?.waiting.find((w) => w.seq === seq)?.hash ?? (me?.last === seq && !me.settled.includes(seq) ? me.hash : hash);
      if (!me || (seq <= me.last && mine === hash)) return { state: (saved ?? state) as FrameNotes, result: { oldCopy: false, again: state.again } };
      const oldCopy = me === state.mine.at(-1);
      if (seq > me.last) Object.assign(me, { last: seq, hash });
      else toSealAgain(state, me, [{ seq, hash: mine }]);
      if (oldCopy) this.newDevice(state);
      return { state, result: { oldCopy, again: state.again } };
    });
  }

  /**
   * Junction41 refused this message because there is another one with its number, or it is named in `again`. The same content is
   * sealed again, under a new device, and takes its place. It keeps its commit, so the other side handles it once even if both
   * come, and a J41-DISPUTE that names it still holds. It has another hash, so what names that is made anew: J41-DELIVER, a
   * delivery that names this list of files, and a rejection of this delivery.
   */
  async sealAgain(frame: string): Promise<SealedFrame> {
    const { header, content, hash, kf } = this.own(frame);
    return this.write(header.kind, utf8(content), { kf, ts: header.ts }, (state) => {
      const me = state.mine.find((m) => m.device === header.device);
      if (me) settle(me, me.waiting.filter((w) => w.hash === hash));
      state.again = state.again.filter((h) => h !== hash);
      state.unsent = state.unsent.filter((f) => f !== frame);
      if (me && me === state.mine.at(-1)) this.newDevice(state);
    });
  }

  private ofThisHire(frame: string): HireFrame {
    const f = parseHireFrame(frame);
    if (f.header.jobRef !== this.#o.keys.ref) throw new SealedHireError('HIRE_FRAME_OTHER_HIRE');
    return f;
  }

  private sigKeyOf(sender: HireSender): string {
    return sender === this.#o.role ? this.#ownSigKey : this.#o.otherSigKey;
  }

  private keyOf(h: HireFrameHeader): Uint8Array {
    return hkdf32('j41/v2/msg', h.sender === 'buyer' ? this.#o.keys.b2s : this.#o.keys.s2b, lp(frameHeaderBytes(h)));
  }

  private opened(frame: string) {
    const f = this.ofThisHire(frame);
    return openedWith(frame, f, this.keyOf(f.header), this.sigKeyOf(f.header.sender));
  }

  private own(frame: string) {
    const f = this.ofThisHire(frame);
    const { said, content, kf } = openedWith(frame, f, this.keyOf(f.header), this.#ownSigKey);
    return { header: f.header, hash: said.hash, content, kf };
  }

  private notes(saved: unknown): FrameNotes {
    return readFrameNotes(saved, this.#o.keys.ref, this.#o.role);
  }

  private time(): number {
    const now = this.#o.now();
    if (!isTime(now)) throw new SealedHireError('HIRE_VALUE', 'now');
    return now;
  }

  /** The other side reports its last LAST_SEEN_MAX devices, so no more are kept here. */
  private newDevice(state: FrameNotes): Mine {
    const me: Mine = { device: b64u(fresh(this.#o.random, 9)), last: -1, hash: this.#o.keys.ref, seen: -1, waiting: [], settled: [] };
    state.mine = [...state.mine, me].slice(-LAST_SEEN_MAX);
    return me;
  }

  /**
   * Notes what the other side has seen, and counts what it hadn't. A number that is higher than the last one here says that
   * this folder is an old copy. SEQ_MAX says so too, and then what was reported before isn't sure either. That is believed
   * NAMES_ASKED times: it costs the other side a line, and this side all of its messages.
   */
  private isSeen(state: FrameNotes, lastSeen: string[]): { oldCopy: boolean; oldCopyDoubted: boolean; unseen: number } {
    const said = new Map(lastSeen.map((x) => readSeen(x)!).map(({ device, seq }) => [device, seq]));
    const now = state.mine.at(-1);
    let oldCopy = false;
    let oldCopyDoubted = false;
    let unseen = 0;
    for (const me of state.mine) {
      // A device that isn't named was never heard, except if there was no more room.
      let seq = said.get(me.device) ?? (said.size < LAST_SEEN_MAX ? -1 : me.seen);
      if (seq > me.last && me === now && state.mine.length > NAMES_ASKED) {
        oldCopyDoubted = true;
        seq = me.seen;
      }
      if (seq > me.last) {
        oldCopy ||= me === now;
        toSealAgain(state, me, me.waiting.filter((w) => seq === SEQ_MAX || w.seq > me.seen));
      } else {
        me.seen = Math.max(me.seen, seq);
        me.waiting = me.waiting.filter((w) => w.seq > Math.min(me.seen, me.last - RECENT));
        unseen += after(me, seq);
      }
    }
    if (oldCopy) this.newDevice(state);
    return { oldCopy, oldCopyDoubted, unseen: unseen + state.again.length };
  }

  /** The number, the message before it and the sealing are one change: two programs never get the same number. */
  private write(kind: HireKind, content: Uint8Array, was?: { kf: Uint8Array; ts: number }, first: (state: FrameNotes) => void = () => {}): Promise<SealedFrame> {
    if (content.length > MAX_FRAME_PLAINTEXT) throw new SealedHireError('HIRE_MESSAGE_TOO_LONG');
    const { role, keys, signSecret, random } = this.#o;
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      first(state);
      if (state.unsent.length >= KEPT) throw new SealedHireError('HIRE_FRAMES_WAITING');
      const me = state.mine.at(-1) ?? this.newDevice(state);
      const kf = was?.kf ?? fresh(random, 32);
      const nonce = fresh(random, NONCE_BYTES);
      const ts = Math.max(this.time(), was?.ts ?? 0);
      const header: HireFrameHeader = {
        jobRef: keys.ref, sender: role, device: me.device, seq: me.last + 1,
        lastSeen: state.others.filter((o) => reported(o) >= 0).slice(-LAST_SEEN_MAX).map((o) => `${o.device}:${reported(o)}`),
        prev: me.hash, commit: frameCommit(kf, content), kind, ts,
      };
      const key = this.keyOf(header);
      const ct = sealText(key, nonce, kf, content, frameHeaderBytes(header));
      key.fill(0);
      const frame = encodeHireFrame({ header, nonce, ct, sig: ed25519.sign(frameDigest(header, nonce, ct), signSecret) });
      const hash = hireFrameHash(frame);
      Object.assign(me, { last: header.seq, hash, waiting: [...me.waiting, { seq: header.seq, hash }].slice(-KEPT) });
      state.unsent.push(frame);
      return { state, result: { frame, hash, commit: header.commit } };
    });
  }
}

/** These messages don't count any more under the number that they have. */
function settle(me: Mine, list: Mine['waiting']): void {
  me.settled = [...me.settled, ...list.map((w) => w.seq)].slice(-KEPT);
  me.waiting = me.waiting.filter((w) => !list.some((x) => x.hash === w.hash));
}

function toSealAgain(state: FrameNotes, me: Mine, list: Mine['waiting']): void {
  settle(me, list);
  state.again = [...state.again, ...list.map((w) => w.hash)].slice(-KEPT);
}

const short = (hash: string): string => hash.slice(0, 32);

/** Notes a message that came. Null when its number was used. */
function arrived(state: FrameNotes, h: HireFrameHeader, hash: string): { missing: number; broken: boolean } | null {
  const size = (): number => state.others.reduce((n, o) => n + 1 + o.gaps.length, 0);
  const before = size();
  const came = arrive(state, h, hash);
  if (size() > Math.max(before, KEPT)) throw new SealedHireError('HIRE_FRAME_GAPS');
  return came;
}

function arrive(state: FrameNotes, h: HireFrameHeader, hash: string): { missing: number; broken: boolean } | null {
  const at = state.others.findIndex((o) => o.device === h.device);
  const [o] = at < 0 ? [{ device: h.device, last: -1, hash: h.jobRef, gaps: [], clash: false } as Other] : state.others.splice(at, 1);
  state.others.push(o);
  if (h.seq > o.last) {
    const missing = h.seq - o.last - 1;
    const broken = missing === 0 && h.prev !== o.hash;
    if (missing) o.gaps.push({ from: o.last + 1, to: h.seq - 1, before: o.hash, after: h.prev });
    Object.assign(o, { last: h.seq, hash });
    return { missing, broken };
  }
  const i = o.gaps.findIndex((g) => g.from <= h.seq && h.seq <= g.to);
  if (i < 0) return null;
  const g = o.gaps[i];
  const broken = (h.seq === g.from && h.prev !== g.before) || (h.seq === g.to && hash !== g.after);
  o.gaps.splice(i, 1, ...[{ ...g, to: h.seq - 1, after: h.prev }, { ...g, from: h.seq + 1, before: hash }].filter((x) => x.from <= x.to));
  return { missing: 0, broken };
}
