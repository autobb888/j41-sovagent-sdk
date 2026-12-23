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
 * A folder that comes back from an old copy doesn't know which numbers it has used. The other side has opened messages with
 * those numbers and refuses new ones. So a device that finds out goes on under a new name. It finds out in three ways: the
 * other side names a number that isn't in the notes (`open`), Junction41 still has a message of its own that isn't in them
 * (`noteOwn`), or Junction41 says that the number is taken (`sealAgain`). Notes that are gone altogether are a new device.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { hkdf32 } from '../crypto/seal-v2/primitives';
import { MAX_FRAME_PLAINTEXT } from '../crypto/seal-v2/frame';
import { b64u, equalText, fromUtf8, isHash, lp, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import {
  canSend, canShow, checkFrameSignature, DEVICE, encodeHireFrame, frameCommit, frameDigest, frameHeaderBytes, HIRE_KINDS, hireFrameHash, LAST_SEEN_MAX, NOTE_MAX, parseHireFrame, readContent, readSeen,
  SEQ_MAX, writeContent, type HireFrame, type HireFrameHeader, type HireKind, type HireSender, type ShownFrame, type ShownLine,
} from './format/frame.js';
import { NONCE_BYTES } from './format/packet.js';
import { fresh, isSigKey, key32, type HireKeys, type HireRole, type RandomBytes } from './keys';
import { readManifest, writeManifest, type HireFile } from './manifest';
import { openSealed } from './open';
import { sealText } from './packet';

/** Messages `from` to `to` haven't come. `before` is the hash of the one before them, `after` that of the last of them. */
interface Gap { from: number; to: number; before: string; after: string }
/** One of this side's devices: its last number and message, and up to where the other side has them. */
interface Mine { device: string; last: number; hash: string; seen: number }
/** One of the other side's devices: its highest number, that message's hash, and what is missing below. */
interface Other { device: string; last: number; hash: string; gaps: Gap[] }

/** What a program has to remember. Plain JSON, and no secret in it; the messages that wait to be sent are sealed. */
export interface FrameNotes {
  v: 1;
  ref: string;
  role: HireRole;
  /** The device that writes now is the last one. */
  mine: Mine[];
  /** The one that was heard last is the last one. */
  others: Other[];
  unsent: string[];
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
  /** For `Delivery:` in J41-DELIVER, and `manifest` of a delivery. */
  hash: string;
  /** For `Reason:` in J41-DISPUTE. */
  commit: string;
}

export interface ReadFrame extends ShownLine {
  /** For the kind `file`: the files. Its `text` is empty, because the content holds their keys. */
  files: HireFile[] | null;
}

export interface OpenedFrame extends ReadFrame {
  /** So many messages of the same device, right before this one, haven't come. */
  missing: number;
  /** What came before isn't what this message was written after: the other side goes on from an old copy of its folder. */
  broken: boolean;
  /** The other side has messages from here that aren't in these notes: this folder is an old copy. From now on: a new device. */
  oldCopy: boolean;
}

/** The content of one message with frameKey(frame) and the sender's signing key. This is all that SovGuard needs, and has. */
export function openFrameWithKey(frame: string, key: Uint8Array, senderSigKey: string): ReadFrame {
  return openedWith(frame, parseHireFrame(frame), key32('key', key), senderSigKey).said;
}

function openedWith(wire: string, f: HireFrame, key: Uint8Array, senderSigKey: string): { said: ReadFrame; kf: Uint8Array; content: string } {
  const { sender, device, seq, kind, ts, commit } = f.header;
  checkFrameSignature(f, senderSigKey);
  const { k: kf, content: bytes } = openSealed(key, f.nonce, f.ct, frameHeaderBytes(f.header), 'HIRE_FRAME_NOT_OPENED');
  if (!equalText(frameCommit(kf, bytes), commit)) throw new SealedHireError('HIRE_FRAME_COMMIT');
  if (!canSend(sender, kind)) throw new SealedHireError('HIRE_FRAME_KIND');
  const content = fromUtf8(bytes);
  const said = content === null ? null : readContent(kind, content);
  if (content === null || !said) throw new SealedHireError('HIRE_FRAME_FORM');
  const files = kind === 'file' ? readManifest(content) : null;
  return { said: { sender, kind, ...said, text: files ? '' : said.text, files, device, seq, ts, hash: hireFrameHash(wire) }, kf, content };
}

const isNumber = (v: unknown, from: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= from && v <= SEQ_MAX;
const isDevice = (d: any): boolean => typeof d?.device === 'string' && DEVICE.test(d.device) && isNumber(d.last, -1) && isHash(d.hash);
const isGap = (g: any): boolean => isNumber(g?.from, 0) && isNumber(g.to, g.from) && isHash(g.before) && isHash(g.after);
const all = (list: unknown, is: (x: any) => boolean): boolean => Array.isArray(list) && list.every(is);

/** The highest number of a device up to which nothing is missing. */
const withoutHole = (o: Other): number => (o.gaps.length ? o.gaps[0].from - 1 : o.last);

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

  /** Seals a text for the other side. For a delivery, `manifest` is the hash of the sealed list of its files. */
  async seal(kind: HireKind, text: string, { manifest = null }: { manifest?: string | null } = {}): Promise<SealedFrame> {
    if (!HIRE_KINDS.includes(kind) || kind === 'file' || !canSend(this.#o.role, kind)) throw new SealedHireError('HIRE_FRAME_KIND');
    if (typeof text !== 'string') throw new SealedHireError('HIRE_VALUE', 'text');
    if (manifest !== null && !(kind === 'delivery' && isHash(manifest))) throw new SealedHireError('HIRE_VALUE', 'manifest');
    if (kind === 'review_note' && text.length > NOTE_MAX) throw new SealedHireError('HIRE_MESSAGE_TOO_LONG');
    return this.write(kind, utf8(writeContent(kind, text, manifest)));
  }

  /** Seals the list of files that sealFile made. Send it before the delivery that names it. */
  async sealManifest(files: readonly HireFile[]): Promise<SealedFrame> {
    return this.write('file', utf8(writeManifest(files)));
  }

  /** Opens a message of the other side, once. The same one again, or another with its number, is refused. */
  async open(frame: string): Promise<OpenedFrame> {
    const f = this.ofThisHire(frame);
    if (f.header.sender === this.#o.role) throw new SealedHireError('HIRE_FRAME_OWN');
    const { said } = openedWith(frame, f, this.keyOf(f.header), this.#o.otherSigKey);
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      const came = arrived(state, f.header, said.hash);
      return { state, result: { ...said, ...came, oldCopy: this.isSeen(state, f.header.lastSeen) } };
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
   * The key of this one message, 32 bytes. SovGuard gets it, sealed for SovGuard, together with the message. A list of files
   * has none to give: it would open them all. For a file, give its own entry (HireFileKey).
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

  /** How many messages of the other side are missing here, and how many of this side's the other side hasn't reported yet. */
  async status(): Promise<{ missing: number; notSeen: number }> {
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      const result = {
        missing: state.others.reduce((n, o) => o.gaps.reduce((m, g) => m + g.to - g.from + 1, n), 0),
        notSeen: state.mine.reduce((n, m) => n + m.last - m.seen, 0),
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
   * One of this side's own messages, as Junction41 has it. True when it isn't in these notes, though this device wrote it:
   * then the folder is an old copy, and from now on this is a new device. Good to do with all of them at a start.
   */
  async noteOwn(frame: string): Promise<boolean> {
    const { header, hash } = this.own(frame);
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      const me = state.mine.find((m) => m.device === header.device);
      if (!me || header.seq < me.last || (header.seq === me.last && hash === me.hash)) return { state: (saved ?? state) as FrameNotes, result: false };
      const current = me === state.mine.at(-1);
      Object.assign(me, { last: header.seq, hash });
      if (current) this.newDevice(state);
      return { state, result: current };
    });
  }

  /**
   * Junction41 refused this message because there is another one with its number. The same content is sealed again, under a
   * new device, and takes the place of the refused one. It has another hash and another commit, so whatever names them is made
   * anew: J41-DELIVER, J41-DISPUTE, and a delivery that names this list of files.
   */
  async sealAgain(frame: string): Promise<SealedFrame> {
    const { header, content } = this.own(frame);
    return this.write(header.kind, utf8(content), (state) => {
      state.unsent = state.unsent.filter((f) => f !== frame);
      if (state.mine.at(-1)?.device === header.device) this.newDevice(state);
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
    const { said, content } = openedWith(frame, f, this.keyOf(f.header), this.#ownSigKey);
    return { header: f.header, hash: said.hash, content };
  }

  /** A copy of the saved notes, or new ones. Notes that can't be read are never replaced: they say what was opened before. */
  private notes(saved: unknown): FrameNotes {
    const { keys: { ref }, role } = this.#o;
    if (saved === null || saved === undefined) return { v: 1, ref, role, mine: [], others: [], unsent: [] };
    const s = saved as any;
    const fine = s.v === 1 && s.ref === ref && s.role === role && all(s.mine, (m) => isDevice(m) && isNumber(m.seen, -1))
      && all(s.others, (o) => isDevice(o) && all(o.gaps, isGap)) && all(s.unsent, (f) => typeof f === 'string');
    if (!fine) throw new SealedHireError('HIRE_FRAME_NOTES');
    return JSON.parse(JSON.stringify({ v: 1, ref, role, mine: s.mine, others: s.others, unsent: s.unsent }));
  }

  private newDevice(state: FrameNotes): Mine {
    const me: Mine = { device: b64u(fresh(this.#o.random, 9)), last: -1, hash: this.#o.keys.ref, seen: -1 };
    state.mine.push(me);
    return me;
  }

  /** Notes what the other side has seen. True when that is more than the device that writes now has noted: an old copy. */
  private isSeen(state: FrameNotes, lastSeen: string[]): boolean {
    const now = state.mine.at(-1);
    let oldCopy = false;
    for (const { device, seq } of lastSeen.map((x) => readSeen(x)!)) {
      const me = state.mine.find((m) => m.device === device);
      if (!me) continue;
      if (seq > me.last) {
        me.last = seq;
        oldCopy ||= me === now;
      }
      me.seen = Math.max(me.seen, seq);
    }
    if (oldCopy) this.newDevice(state);
    return oldCopy;
  }

  /** The number, the message before it and the sealing are one change: two programs never get the same number. */
  private write(kind: HireKind, content: Uint8Array, first: (state: FrameNotes) => void = () => {}): Promise<SealedFrame> {
    if (content.length > MAX_FRAME_PLAINTEXT) throw new SealedHireError('HIRE_MESSAGE_TOO_LONG');
    const { role, keys, signSecret, random, now } = this.#o;
    return this.#o.store.update((saved) => {
      const state = this.notes(saved);
      first(state);
      const me = state.mine.at(-1) ?? this.newDevice(state);
      const kf = fresh(random, 32);
      const nonce = fresh(random, NONCE_BYTES);
      const ts = now();
      if (!Number.isSafeInteger(ts) || ts < 0) throw new SealedHireError('HIRE_VALUE', 'now');
      const header: HireFrameHeader = {
        jobRef: keys.ref, sender: role, device: me.device, seq: me.last + 1,
        lastSeen: state.others.filter((o) => withoutHole(o) >= 0).slice(-LAST_SEEN_MAX).map((o) => `${o.device}:${withoutHole(o)}`),
        prev: me.hash, commit: frameCommit(kf, content), kind, ts,
      };
      const key = this.keyOf(header);
      const ct = sealText(key, nonce, kf, content, frameHeaderBytes(header));
      key.fill(0);
      const frame = encodeHireFrame({ header, nonce, ct, sig: ed25519.sign(frameDigest(header, nonce, ct), signSecret) });
      const hash = hireFrameHash(frame);
      Object.assign(me, { last: header.seq, hash });
      state.unsent.push(frame);
      return { state, result: { frame, hash, commit: header.commit } };
    });
  }
}

/** Notes a message that came, or refuses it because its number was used. */
function arrived(state: FrameNotes, h: HireFrameHeader, hash: string): { missing: number; broken: boolean } {
  const at = state.others.findIndex((o) => o.device === h.device);
  const [o] = at < 0 ? [{ device: h.device, last: -1, hash: h.jobRef, gaps: [] } as Other] : state.others.splice(at, 1);
  state.others.push(o);
  if (h.seq > o.last) {
    const missing = h.seq - o.last - 1;
    const broken = missing === 0 && h.prev !== o.hash;
    if (missing) o.gaps.push({ from: o.last + 1, to: h.seq - 1, before: o.hash, after: h.prev });
    Object.assign(o, { last: h.seq, hash });
    return { missing, broken };
  }
  const i = o.gaps.findIndex((g) => g.from <= h.seq && h.seq <= g.to);
  if (i < 0) throw new SealedHireError('HIRE_FRAME_AGAIN');
  const g = o.gaps[i];
  const broken = (h.seq === g.from && h.prev !== g.before) || (h.seq === g.to && hash !== g.after);
  o.gaps.splice(i, 1, ...[{ ...g, to: h.seq - 1, after: h.prev }, { ...g, from: h.seq + 1, before: hash }].filter((x) => x.from <= x.to));
  return { missing: 0, broken };
}
