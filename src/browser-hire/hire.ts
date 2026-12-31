/**
 * One sealed hire at its buyer's, in a browser. Everything is made anew from the person's key and from what Junction41 has: so another browser with the
 * same key opens it just as well, and nothing of a hire has to be kept but its notes (FrameStore).
 *
 * Junction41 passes all of it on, and none of it counts because Junction41 says so. The order has to open with this key, the seller has to have signed
 * their answer to just this order, each message and each step is signed, and money and address are those of the order's line.
 */
import { answerStands, readSignedAnswer, type AnswerInHire, type AnswerStands, type AnswerWords } from '../hires/answers.js';
import { askRows, wordsForAsks, yesToAsk, type AskFound, type AskRow, type AskWhat, type AskWords } from '../hires/asks.js';
import { eventFits } from '../hires/events.js';
import { canStep, type BuyerStep, type DisputeView } from '../hires/places.js';
import { isPaid, paymentDiffers, viewDiffers, type HireView } from '../hires/view.js';
import type { NetworkName } from '../identity/signature-check.js';
import { SealedHireError } from '../sealed-hire/format/errors.js';
import { hireAmount } from '../sealed-hire/format/fields.js';
import { hireFrameHash, parseHireFrame, type HireAbout, type HireKind } from '../sealed-hire/format/frame.js';
import { hashOf, utf8 } from '../sealed-hire/format/bytes.js';
import type { SaleProof } from '../sealed-hire/format/sale-proof.js';
import { buildDispute, jobRef, parseDeliver, parseHireLine, type HireLine } from '../sealed-hire/format/lines.js';
import { checkHireParts, type HireAnswer, type HireParts } from '../sealed-hire/format/packet.js';
import { personKeyNumber } from '../sealed-hire/format/person-key.js';
import { openFileInto, sealFile, type ByteSource, type FilePlace } from '../sealed-hire/files.js';
import { HireFrames, type FrameStore, type SealedFrame } from '../sealed-hire/frames.js';
import { checkSealedSale, checkStoredParts, type EditionRecord, type StoredPart } from '../sealed-hire/sale.js';
import { proveSale } from '../sealed-hire/sale-proof.js';
import { readAccess, sshFiles, type Access, type SshFiles, type SshPlace } from '../sealed-hire/access.js';
import { extraKey, saleKeyPair } from '../sealed-hire/extra-keys.js';
import { readOrderText, type OrderKind } from '../sealed-hire/format/order.js';
import { packetKey } from '../sealed-hire/keys.js';
import type { RandomBytes } from '../sealed-hire/given.js';
import type { HireFile, HireFileKey } from '../sealed-hire/manifest.js';
import { openPacketWithKey } from '../sealed-hire/open.js';
import { openAccept, type BuyerSecrets } from '../sealed-hire/packet.js';
import { hireSecrets, type Derive } from '../sealed-hire/person-key.js';
import { buildMoreV1, buildReworkYesV1, stepHash } from '../signing/steps-v1.js';
import { hireFee } from '../signing/hire-v1.js';
import { identitySigned, keysOfAnswer } from '../signing/identity-signed.js';
import { buildCompleteMessage, buildDisputeWithdrawMessage, buildReworkAcceptMessage } from '../signing/step-messages.js';
import { ed25519 } from '@noble/curves/ed25519.js';
import { checkContent, type ContentCheck, type ContentDeps } from '../sovdata/check.js';
import type { Hashes } from '../sovdata/hashes.js';
import { openDelivery, type Manifest } from '../sovdata/manifest.js';
import type { SealedSaleTerms } from '../sovdata/terms.js';
import { sharedVerusLib } from '../crypto/seal-v2/verus-lib.js';
import { BuyerHireError } from './errors.js';
import { HireMemory, isFree, keepRow } from './memory.js';
import type { KeysAnswer } from './seller.js';

/** GET /v1/jobs/:id, as far as it is looked at here. */
export interface SealedJob extends Omit<HireView, 'sealed'> {
  signedSteps?: boolean;
  declined?: unknown;
  /** Of data and skills. `deliveryNumber` is 2 once the seller has sent the data again. */
  sale?: { deliveryNumber?: number } | null;
  sealed?: {
    sovguard?: { toBuyer?: 'j41' | null; toSeller?: 'j41' | null } | null;
    order?: HireParts | null;
    accept?: (HireAnswer & { signature: string }) | null;
    delivery?: { text: string; signature: string } | null;
  } | null;
}

/** One entry of GET /v1/jobs/:id/frames. */
export interface LogEntry { no: number; by: string; at: string; frame?: string | null; event?: string | null; text?: string | null; signature?: string | null }

export interface HireMessage {
  type: 'message';
  /** Its place in the hire. */
  no: number;
  at: string;
  by: 'buyer' | 'seller';
  isMine: boolean;
  kind: HireKind;
  text: string;
  about: HireAbout | null;
  files: HireFile[] | null;
  hash: string;
  commit: string;
  ts: number;
  /** So many of the seller's before this one haven't come, and so many of this side's they hadn't seen. Known only when it comes for the first time. */
  missing: number;
  unseen: number;
  /** What is odd about it, for the person: HIRE_FRAME_AGAIN and the like. */
  code: string | null;
}
export interface HireStep {
  type: 'step';
  no: number;
  at: string;
  /** `owner`: whom somebody runs the seller for. */
  by: 'buyer' | 'seller' | 'owner' | 'junction41';
  isMine: boolean;
  event: string;
  /** What was signed for it, or null. */
  text: string | null;
  /** HIRE_EVENT_UNPROVEN: the signature isn't theirs, so it says nothing. HIRE_SIGNATURE_UNCHECKED: their keys weren't given. */
  code: 'HIRE_EVENT_UNPROVEN' | 'HIRE_SIGNATURE_UNCHECKED' | null;
}
/** Something that can't be read. */
export interface HireUnread { type: 'unread'; no: number; at: string; code: string }
export type HireItem = HireMessage | HireStep | HireUnread;

/** The keys of now, of one or more VerusIDs: the seller, and the owner where there is one. */
export type Keys = KeysAnswer | readonly KeysAnswer[];

/** Runs `work` while nobody else has this name, in any tab: navigator.locks.request. */
export type Lock = <T>(name: string, work: () => Promise<T>) => Promise<T>;

export interface Delivery { hash: string; commit: string; no: number; signedAt: number; text: string; files: HireFile[] }
export interface AccessShown extends Access { no: number; isChanged: boolean }
/** Data or a skill that was paid, opened here. `check` says whether it is what was bought. Show `content` only with that beside it. */
export interface OpenedSale { content: Uint8Array; check: ContentCheck; manifest: Manifest }
export interface ToPay { payTo: string; amount: string; fee: string; currency: string }
export interface AskShown { id: string; what: AskWhat; amount: string; currency: string; tokens: number | null; text: string | null; code: AskFound['code'] }

/** `text`: what the phone signs, or null where nobody signs this. */
export interface PhoneStep { action: string; text: string | null; more: Record<string, unknown> }

const PAGE_MAX = 100;
const FRAME_MAX = 32_768;
const EVENT = /^[a-z][a-z_]{1,39}$/;
/** So often a queue is sealed anew in one go, because Junction41 says that its numbers are taken. */
const ROUNDS = 3;
/** These say that this side's notes are wrong, and nothing about the message. */
const STOPS: ReadonlySet<string> = new Set(['HIRE_FRAME_NOTES', 'HIRE_FRAMES_WAITING', 'HIRE_VALUE']);
/** Nobody would read these any more once the seller has lost their keys. The others are named by a step. */
const ONLY_TO_READ: ReadonlySet<HireKind> = new Set(['chat', 'extension_reason', 'budget_reason', 'review_note']);
/** Data comes once and as it is: nobody works on it, so there is no more time or work to agree on. What is wrong with it goes through a complaint. */
const NOT_OF_A_SALE: ReadonlySet<BuyerStep> = new Set(['send_back', 'rework_accept', 'end', 'time', 'budget']);
const REASONS: Partial<Record<HireKind, AskWhat>> = { extension_reason: 'time', budget_reason: 'budget' };
const same = (a: unknown, b: unknown): boolean => { try { return hireAmount(a as string) === hireAmount(b as string); } catch { return false; } };

export interface OpenHire {
  network: NetworkName;
  /** Of the key with the number that the line's `Ts` gives: personKeyNumber. */
  derive: Derive;
  /** The number of the key that `derive` is of. Where it is given, a key of another month is told from one of another wallet. */
  keyNumber?: number;
  job: SealedJob;
  store: FrameStore;
  lock: Lock;
  /** Unix time in seconds. */
  now: () => number;
  /** What is hired: `kind` of readSeller, or orderKindOf of the listing. Left out: a sovagent's work. */
  kind?: OrderKind;
  /** The number of the order (`ref` of makeOrder), where this browser still knows it: then no other order is taken for it. */
  ref?: string;
  random?: RandomBytes;
}

/**
 * The terms of a sale in the text of an order, or null where it isn't one that this program knows. The buyer's own program wrote them; whether they fit the
 * catalog, checkSealedSale says.
 */
function saleIn(text: string): SealedSaleTerms | null {
  try {
    const terms = readOrderText('data', text);
    return terms.v === 3 && typeof terms.dataset === 'string' && typeof terms.edition === 'number' && typeof terms.sealTo === 'string' ? terms as unknown as SealedSaleTerms : null;
  } catch {
    return null;
  }
}

/** The line that the buyer signed for this hire. */
function lineOf(job: Pick<SealedJob, 'hire'>): { text: string; line: HireLine } {
  const text = job?.hire?.text;
  if (typeof text !== 'string') throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the order');
  return { text, line: parseHireLine(text) };
}

/** The number of the person's key that opens this hire: the month in its line, whatever else Junction41 says of its time. */
export const keyNumberOf = (job: Pick<SealedJob, 'hire'>): number => personKeyNumber(lineOf(job).line.ts);

/** Where it is at Junction41. That stays, so it is written down with the first look. */
function placeOf(job: SealedJob, first: string | null): string {
  if (typeof job.id !== 'string' || (first !== null && job.id !== first)) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'its place at Junction41');
  return job.id;
}

/** Opens the hire. Throws HIRE_OTHER_KEY where this key didn't make it. */
export async function openBuyerHire(o: OpenHire): Promise<BuyerHire> {
  const { text, line } = lineOf(o.job);
  const differs = viewDiffers(o.job, text, line, { isTaken: Boolean(o.job.sealed?.accept) });
  if (differs) throw new BuyerHireError('HIRE_VIEW_DIFFERS', differs);
  if (o.ref !== undefined && o.ref !== jobRef(text)) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the order');
  if (o.keyNumber !== undefined && o.keyNumber !== personKeyNumber(line.ts)) throw new BuyerHireError('KEY_NUMBER_OTHER');
  const secrets = await hireSecrets(o.derive, line);
  if (hashOf(ed25519.getPublicKey(secrets.signSecret)) !== line.buyerSigKeyHash) throw new BuyerHireError('HIRE_OTHER_KEY');
  const memory = new HireMemory(o.store, jobRef(text));
  await memory.change((now) => { const job = placeOf(o.job, now.job); return now.job === null ? { job } : null; });
  return new BuyerHire(o, text, line, secrets, memory);
}

export class BuyerHire {
  /** The signed line, and what it says. */
  readonly line: string;
  readonly facts: HireLine;
  readonly ref: string;
  /** The number of the person's key that opens it. */
  readonly keyNumber: number;
  readonly kind: OrderKind;
  /** The words of the order; of data and skills the text of its terms. Null once Junction41 has removed the texts. */
  readonly order: string | null;
  /** What was bought, where it is data or a skill: `dataset` and `edition` name the record that checkSale and openSale need. Null for all else, and without `order`. */
  readonly sale: SealedSaleTerms | null;
  /** Whom somebody runs the seller for, by the line: that one is paid. */
  readonly owner: string | null;

  readonly #o: OpenHire;
  readonly #secrets: BuyerSecrets;
  readonly #memory: HireMemory;
  #frames: HireFrames | null = null;
  #accept: string | null = null;
  readonly #log = new Map<number, HireItem>();
  readonly #byHash = new Map<string, HireMessage>();
  readonly #byCommit = new Map<string, HireMessage>();
  /** This side's words that aren't at Junction41 yet, by their commit. */
  readonly #said = new Map<string, { kind: HireKind; text: string; about: HireAbout | null }>();
  /** This side's messages, as they were sent. */
  readonly #own = new Map<string, string>();
  /** The seller's messages with a delivery of data, as they came: a complaint shows one. */
  readonly #sent = new Map<string, string>();
  /** The delivery that was held against the order. Only that one is paid. */
  #checked: string | null = null;

  constructor(o: OpenHire, text: string, line: HireLine, secrets: BuyerSecrets, memory: HireMemory) {
    this.#o = o;
    this.#secrets = secrets;
    this.#memory = memory;
    this.line = text;
    this.facts = line;
    this.ref = jobRef(text);
    this.keyNumber = personKeyNumber(line.ts);
    this.owner = line.payTo.startsWith('i') && line.payTo !== line.to ? line.payTo : null;
    const parts = o.job.sealed?.order;
    if (parts) checkHireParts({ ...parts, line: text });
    this.kind = o.kind ?? 'work';
    this.order = parts ? this.#wordsOf(openPacketWithKey(line, parts.packet, packetKey(secrets.kHire, line.hireNonce)).text) : null;
    this.sale = this.kind === 'data' && this.order !== null ? saleIn(this.order) : null;
  }

  /** The text of the order was signed, and says itself which kind it can be. */
  #wordsOf(text: string): string {
    try {
      // Else a sale would be opened as work, and paid without a look at what the seller sealed.
      if (this.kind !== 'data' && saleIn(text)) throw new SealedHireError('HIRE_ORDER_FORM');
      return this.kind === 'computer' ? readOrderText('computer', text).note : (readOrderText(this.kind, text), text);
    } catch (e) {
      throw e instanceof SealedHireError && e.code === 'HIRE_ORDER_FORM' ? new BuyerHireError('HIRE_VIEW_DIFFERS', 'the kind') : e;
    }
  }

  /** The hire behind this view, or a refusal. */
  #shown(job: SealedJob): void {
    const differs = viewDiffers(job, this.line, this.facts, { isTaken: Boolean(job.sealed?.accept) });
    if (differs) throw new BuyerHireError('HIRE_VIEW_DIFFERS', differs);
    placeOf(job, this.#memory.now.job);
  }

  /** Is this signed by them? Null when their keys aren't there. */
  #isSigned(by: string, text: string, signature: string, keys: Keys): boolean | null {
    const now = this.#o.now();
    const its = (Array.isArray(keys) ? keys as readonly KeysAnswer[] : [keys as KeysAnswer]).filter((k) => k?.iaddress === by);
    let isKnown = false;
    for (const k of its) {
      const said = identitySigned({ identity: { iaddress: by, keys: keysOfAnswer(k, by, now) }, text, signatures: signature, form: 'step', at: { now }, network: this.#o.network });
      if (said.ok) return true;
      isKnown ||= said.why !== 'KEYS_OLD' && said.why !== 'NO_KEYS';
    }
    return isKnown ? false : null;
  }

  #open(): HireFrames {
    if (!this.#frames) throw new BuyerHireError('ACCEPT_PENDING');
    return this.#frames;
  }

  /** The seller's answer: signed by them, for just this order, with a key for it. Everything else in the hire needs this first. */
  async look(job: SealedJob, keys: Keys): Promise<'waiting' | 'taken'> {
    this.#shown(job);
    const accept = job.sealed?.accept;
    if (this.#accept !== null) {
      if (!accept) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the seller\'s answer');
      if (accept.text !== this.#accept) throw new BuyerHireError('HIRE_ACCEPT_OTHER');
      return 'taken';
    }
    if (!accept) {
      if (this.#memory.now.accept !== null) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the seller\'s answer');
      return 'waiting';
    }
    const isTheirs = this.#isSigned(this.facts.to, accept.text, accept.signature, keys);
    if (isTheirs === false) throw new BuyerHireError('ACCEPT_UNSIGNED');
    if (isTheirs !== true) throw new BuyerHireError('ACCEPT_UNCHECKED');
    const { store, now, random } = this.#o;
    const opened = await openAccept({ ...accept, line: this.line }, this.#secrets);
    const its = hashOf(utf8(accept.text));
    await this.#memory.change((was) => {
      if (was.accept !== null && was.accept !== its) throw new BuyerHireError('HIRE_ACCEPT_OTHER');
      return was.accept === null ? { accept: its } : null;
    });
    this.#frames = new HireFrames({ keys: opened.keys, role: 'buyer', signSecret: this.#secrets.signSecret, otherSigKey: accept.sellerSigKey, store, now, random });
    this.#accept = accept.text;
    return 'taken';
  }

  /**
   * What may be paid now, and to whom. All of it is the line's, and Junction41 shows the same. A page writes its payment code from this and shows no code
   * that Junction41 made: that one could name another address. Data and skills only after checkSale.
   */
  async toPay(job: SealedJob, keys: Keys): Promise<ToPay> {
    if (await this.look(job, keys) !== 'taken') throw new BuyerHireError(job.declined ? 'SELLER_DECLINED' : job.status === 'requested' ? 'ACCEPT_PENDING' : 'ACCEPT_NEVER');
    if (isPaid(job)) throw new BuyerHireError('HIRE_PAID');
    if (job.status !== 'accepted') throw new BuyerHireError('HIRE_NOT_NOW');
    const differs = paymentDiffers(job, this.line, this.facts);
    if (differs) throw new BuyerHireError('HIRE_VIEW_DIFFERS', differs);
    if (this.kind === 'data' && this.#checked !== this.delivery(job, keys).hash) throw new BuyerHireError('SALE_UNCHECKED');
    const { payTo, amount, fee, currency } = this.facts;
    return { payTo, amount, fee, currency };
  }

  // ── Data and skills ────────────────────────────────────────────────────────

  /** The sale, held against the record of its edition and the list that the seller signed. */
  #saleOf(job: SealedJob, keys: Keys, record: EditionRecord): { terms: SealedSaleTerms; manifest: Manifest; hash: string } {
    if (this.kind !== 'data') throw new SealedHireError('HIRE_VALUE', 'kind');
    if (this.order === null) throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the order');
    const { text, hash } = this.delivery(job, keys);
    return { ...checkSealedSale({ ref: this.ref, order: this.order, record, manifest: text }), hash };
  }

  /**
   * The seller has sealed the data, and nothing is paid yet: is it what was ordered, and does Junction41 have all of it? Junction41 can't say so itself, because it
   * reads neither. `record` is the edition in `sale` (GET /v1/datasets/:seller/:id?edition= or /v1/skills/…), and `stored` the `parts` of GET /v1/jobs/:id/sealed.
   * Only after this toPay gives an address.
   */
  async checkSale(job: SealedJob, keys: Keys, { record, stored }: { record: EditionRecord; stored: readonly StoredPart[] }): Promise<Manifest> {
    this.#checked = null;
    if (await this.look(job, keys) !== 'taken') throw new BuyerHireError('ACCEPT_PENDING');
    const { manifest, hash } = this.#saleOf(job, keys, record);
    checkStoredParts(manifest, stored);
    this.#checked = hash;
    return manifest;
  }

  /**
   * Opens what was bought. `parts` are all the parts, as GET /v1/jobs/:id/sealed/:no gave them. `h` and `packageFault` are those of the program: for a skill
   * packageFault of src/sovskills is needed. The key stays in here.
   *
   * Throws a SealError where there is nothing to look at: SEAL_WIRE, a part isn't the one of the seller's list, so load it again; SEAL_OPEN_FAILED, the seller sealed
   * it for another key, and a complaint with the proof shows that.
   */
  async openSale(job: SealedJob, keys: Keys, { record, parts, h, packageFault }: { record: EditionRecord; parts: Uint8Array[]; h: Hashes } & ContentDeps): Promise<OpenedSale> {
    if (!isPaid(job)) throw new BuyerHireError('SALE_NOT_THERE');
    const { terms, manifest } = this.#saleOf(job, keys, record);
    const { ivk } = await saleKeyPair(this.#secrets.jobSecret, this.facts);
    try {
      const { content, proof } = openDelivery(await sharedVerusLib(), ivk, manifest, parts, h);
      return { content, check: checkContent({ terms, record: record as Parameters<typeof checkContent>[0]['record'], manifest, content, proof }, h, { packageFault }), manifest };
    } finally {
      ivk.fill(0);
    }
  }

  /**
   * The proof for a complaint about data or a skill: with it Junction41 checks the data. It holds the order, the delivery, and the key that opens the data of this one
   * sale, so from then on Junction41 can read what was bought. A worker hands it to the page only when the person asks for it.
   */
  async saleProof(job: SealedJob, keys: Keys): Promise<SaleProof> {
    if (this.kind !== 'data') throw new SealedHireError('HIRE_VALUE', 'kind');
    const frames = this.#open();
    const { hash } = this.delivery(job, keys);
    const { packet } = job.sealed?.order ?? {};
    if (typeof packet !== 'string') throw new BuyerHireError('HIRE_VIEW_DIFFERS', 'the order');
    const { ivk } = await saleKeyPair(this.#secrets.jobSecret, this.facts);
    try {
      return await proveSale({ line: this.line, packet, kHire: this.#secrets.kHire, ivk, deliver: job.sealed!.delivery!.text, delivery: frames.show(this.#sent.get(hash)!) }, {
        ref: this.ref, buyerSigKey: job.sealed!.order!.buyerSigKey, sellerSigKey: job.sealed!.accept!.sellerSigKey,
      });
    } finally {
      ivk.fill(0);
    }
  }

  // ── Messages ───────────────────────────────────────────────────────────────

  /**
   * One page of the log, from the first on, in any browser and as often as wanted: the same entries give the same items. Give all pages before a
   * step is taken. An own message that had to be sealed again stands in the log twice and comes once.
   */
  async take(entries: readonly LogEntry[], keys: Keys): Promise<HireItem[]> {
    const frames = this.#open();
    const wrong = () => new BuyerHireError('HIRE_PAGE_WRONG');
    if (!Array.isArray(entries) || entries.length > PAGE_MAX) throw wrong();
    let before = 0;
    for (const { no, at, by, frame, event, text, signature } of entries) {
      const isShort = (t: unknown): boolean => t === null || t === undefined || (typeof t === 'string' && t.length <= FRAME_MAX);
      if (!Number.isSafeInteger(no) || no <= before || typeof at !== 'string' || at.length > 40 || typeof by !== 'string' || !isShort(frame) || !isShort(text) || !isShort(signature) || (!frame && !EVENT.test(event ?? ''))) throw wrong();
      before = no;
    }
    const unsent = new Set(await frames.unsent());
    const items: HireItem[] = [];
    for (const entry of entries) {
      const item = entry.frame ? await this.#message(frames, entry as LogEntry & { frame: string }, unsent) : this.#step(entry, keys);
      if (!item) continue;
      this.#log.set(item.no, item);
      items.push(item);
    }
    const back = this.#backInLog();
    await this.#memory.change((now) => (back.every((hash) => now.back.includes(hash)) ? null : { back: [...new Set([...now.back, ...back])] }));
    return items;
  }

  async #message(frames: HireFrames, { no, at, frame }: LogEntry & { frame: string }, unsent: ReadonlySet<string>): Promise<HireMessage | HireUnread | null> {
    try {
      const { header: { sender, commit } } = parseHireFrame(frame);
      const isMine = sender === 'buyer';
      let [missing, unseen, code] = [0, 0, null as string | null];
      if (isMine) {
        await frames.noteOwn(frame);
        if (unsent.has(frame)) await frames.sent(frame); // the answer to it was lost on the way
      } else {
        try {
          const m = await frames.open(frame);
          ({ missing, unseen } = m);
          await frames.done(m.hash);
        } catch (e) {
          const why = e instanceof SealedHireError ? e.code : null;
          if (why === null || STOPS.has(why)) throw e;
          // It was read here before, or its number was: it is shown, and `read` below refuses whatever isn't theirs.
          if (why !== 'HIRE_FRAME_DONE') code = why;
        }
      }
      const { kind, text, about, files, hash, ts } = frames.read(frame);
      if (!isMine && kind === 'delivery' && this.kind === 'data') this.#sent.set(hash, frame);
      const first = this.#byCommit.get(`${sender} ${commit}`);
      if (first && first.hash !== hash) { this.#byHash.set(hash, first); return null; } // it was sealed again
      const m: HireMessage = first ?? { type: 'message', no, at, by: sender, isMine, kind, text, about, files, hash, commit, ts, missing, unseen, code };
      this.#byHash.set(hash, m);
      this.#byCommit.set(`${sender} ${commit}`, m);
      if (isMine) { this.#own.set(hash, frame); this.#said.delete(commit); }
      return m;
    } catch (e) {
      if (!(e instanceof SealedHireError) || STOPS.has(e.code)) throw e;
      return { type: 'unread', no, at, code: e.code };
    }
  }

  #step({ no, at, by, event, text = null, signature = null }: LogEntry, keys: Keys): HireStep {
    const { from, to } = this.facts;
    const side: HireStep['by'] | null = by === from ? 'buyer' : by === to ? 'seller' : by === this.owner ? 'owner' : by === 'junction41' ? 'junction41' : null;
    const is: Omit<HireStep, 'code'> = { type: 'step', no, at, by: side ?? 'junction41', isMine: side === 'buyer', event: event!, text };
    if (side === null) return { ...is, code: 'HIRE_EVENT_UNPROVEN' };
    if (side === 'junction41') return { ...is, code: null }; // it speaks for itself, and nothing follows from it
    if (!eventFits({ event: event!, by, text, signature }, { ref: this.ref, owner: this.owner })) return { ...is, code: 'HIRE_EVENT_UNPROVEN' };
    const isTheirs = text === null || this.#isSigned(by, text, signature!, keys);
    return { ...is, code: isTheirs ? null : isTheirs === false ? 'HIRE_EVENT_UNPROVEN' : 'HIRE_SIGNATURE_UNCHECKED' };
  }

  #items(): HireItem[] {
    return [...this.#log.values()].sort((a, b) => a.no - b.no);
  }
  #messages(by: 'buyer' | 'seller', kind: HireKind): HireMessage[] {
    return this.#items().filter((m): m is HireMessage => m.type === 'message' && m.by === by && m.kind === kind);
  }
  #steps(event: string): HireStep[] {
    return this.#items().filter((s): s is HireStep => s.type === 'step' && s.event === event && s.code === null);
  }

  /** The seller said, signed, that they can't read this hire any more. */
  get isLostThere(): boolean { return this.#steps('keys_lost').some((s) => s.by === 'seller'); }

  /**
   * Seals words for the seller. They wait until `sent`, also over a reload. `commit` is what a signed step names. `about`: what the kind needs, as in
   * HireAbout.
   */
  async say({ kind, text, about }: { kind: HireKind; text: string; about?: HireAbout }): Promise<SealedFrame> {
    const frames = this.#open();
    if (typeof text !== 'string' || !text.trim()) throw new SealedHireError('HIRE_VALUE', 'text');
    if (kind === 'review_note' && text.length > 500) throw new BuyerHireError('HIRE_NOTE_LONG');
    if (ONLY_TO_READ.has(kind) && this.isLostThere) throw new BuyerHireError('HIRE_KEYS_LOST_THERE');
    const made = await frames.seal(kind, text, about);
    this.#said.set(made.commit, { kind, text, about: frames.read(made.frame).about });
    this.#own.set(made.hash, made.frame);
    return made;
  }

  /** Seals the list of files that were uploaded: `file()` of each sealFile. */
  async listFiles(files: readonly HireFile[]): Promise<SealedFrame> {
    if (this.isLostThere) throw new BuyerHireError('HIRE_KEYS_LOST_THERE');
    const made = await this.#open().sealManifest(files);
    this.#own.set(made.hash, made.frame);
    return made;
  }

  /** Junction41 has this message, at that place. */
  async sent(hash: string, _no?: number): Promise<void> {
    const frame = (await this.waiting()).find((f) => hireFrameHash(f) === hash);
    if (frame) await this.#open().sent(frame);
  }

  /** What isn't at Junction41 yet, oldest first. */
  waiting(): Promise<string[]> { return this.#open().unsent(); }

  /**
   * Sends all that waits, one after the other and in one tab at a time. `post` sends one message; its errors have the code of Junction41's answer.
   * Gives why it stopped, or null when nothing waits. What it stopped at stays.
   */
  flush(post: (frame: string) => Promise<unknown>): Promise<{ code: string | null; refused: string[] }> {
    const frames = this.#open();
    return this.#o.lock(`j41-hire-${this.ref}`, async () => {
      const refused: string[] = [];
      let isPaused = false;
      let rounds = 0;
      // The notes came back from an old copy: what may not have come goes again, before all else.
      const again = (await frames.status()).again.map((hash) => this.#own.get(hash)).filter((f) => f !== undefined);
      if (again.length) for (const frame of [...again, ...await frames.unsent()]) await this.#again(frames, frame);
      for (;;) {
        const all = await frames.unsent();
        const frame = all.find((f) => !(isPaused && parseHireFrame(f).header.kind === 'chat'));
        if (!frame) return { code: all.length ? 'SESSION_PAUSED' : null, refused };
        try {
          await post(frame);
        } catch (e) {
          const code = String((e as { code?: unknown })?.code ?? 'NO_CONNECTION');
          if (code === 'FRAME_NUMBER_TAKEN' && rounds++ < ROUNDS) {
            for (const f of all) await this.#again(frames, f);
            continue;
          }
          if (code === 'SESSION_PAUSED' && !isPaused) { isPaused = true; continue; } // chat waits, the steps go on
          if (code !== 'FRAMES_FULL' && code !== 'NOTE_EXISTS') return { code, refused };
          refused.push(hireFrameHash(frame)); // it will never be taken, so it doesn't stay in the way
        }
        await frames.sent(frame);
      }
    });
  }

  async #again(frames: HireFrames, frame: string): Promise<void> {
    const { frame: made, hash } = await frames.sealAgain(frame);
    this.#own.set(hash, made);
  }

  // ── Files ──────────────────────────────────────────────────────────────────

  /** As sealFile: read `sealed` to its end while it is uploaded, then `file()` is its entry for listFiles. */
  sealFile(source: ByteSource, about: { name: string; type?: string }): ReturnType<typeof sealFile> {
    return sealFile(source, about, { random: this.#o.random });
  }

  /** As openFileInto: `place.finish` is called only once the file is whole and the one that the seller sent. */
  openFile<T>(file: HireFileKey, source: ByteSource, place: FilePlace<T>): Promise<T> { return openFileInto(source, file, place); }

  // ── The work ───────────────────────────────────────────────────────────────

  /** What was sent back, and Junction41 said that it was. */
  #backInLog(): string[] {
    const last = this.#steps('delivery_rejected').at(-1)?.no ?? 0;
    return this.#messages('buyer', 'rejection_reason').filter((m) => m.no < last).map((m) => m.about!.delivery!);
  }

  /** Junction41 has just taken this delivery back (`…/reject-delivery`): from now on it doesn't count here, whatever the log says. `hash` is of `delivery`. */
  async sentBack(hash: string): Promise<void> {
    if (this.#byHash.get(hash)?.kind !== 'delivery') throw new SealedHireError('HIRE_VALUE', 'delivery');
    await this.#memory.change((now) => (now.back.includes(hash) ? null : { back: [...now.back, hash] }));
  }

  /** The delivery that counts now: the message and the files that the seller signed for this hire. */
  delivery(job: SealedJob, keys: Keys): Delivery {
    this.#open();
    this.#shown(job);
    const is = job.sealed?.delivery;
    if (!is) throw new BuyerHireError('DELIVERY_NONE');
    let line;
    try { line = parseDeliver(is.text); } catch { throw new BuyerHireError('DELIVERY_UNPROVEN'); }
    if (line.ref !== this.ref) throw new BuyerHireError('DELIVERY_UNPROVEN');
    const isTheirs = this.#isSigned(this.facts.to, is.text, is.signature, keys);
    if (isTheirs === false) throw new BuyerHireError('DELIVERY_UNPROVEN');
    if (isTheirs !== true) throw new BuyerHireError('DELIVERY_UNCHECKED');
    if (this.#memory.now.back.includes(line.delivery)) throw new BuyerHireError('DELIVERY_AGAIN');
    const named = (hash: string, kind: HireKind, field: string): HireMessage => {
      const m = this.#byHash.get(hash);
      if (!m || m.by !== 'seller' || m.kind !== kind) throw new BuyerHireError('DELIVERY_MISSING', field);
      return m;
    };
    const m = named(line.delivery, 'delivery', 'its message');
    const list = m.about?.manifest ?? null;
    return { hash: line.delivery, commit: m.commit, no: m.no, signedAt: line.ts, text: m.text, files: list ? named(list, 'file', 'its files').files ?? [] : [] };
  }

  /**
   * The way into the computer that was rented, by the seller's last message about it, or null while there is none. `isChanged`: an earlier one said something
   * else, and the person has to be told. Throws HIRE_ACCESS_FORM where the last one can't be read: then no older one is used.
   */
  access(): AccessShown | null {
    this.#open();
    if (this.kind !== 'computer') throw new SealedHireError('HIRE_VALUE', 'kind');
    const all = this.#messages('seller', 'delivery');
    const last = all.at(-1);
    return last ? { ...readAccess(last.text), no: last.no, isChanged: all.some((m) => m.text !== last.text) } : null;
  }

  /**
   * The files and the command for `ssh`. `relay`: what POST …/compute-edge/attach says now, where `access().at` is `relay`. `keyFile` is the key itself: a worker
   * hands it to the page only when the person asks for the file. The rest can stand there.
   */
  sshFiles(relay?: SshPlace): SshFiles {
    const is = this.access();
    if (!is) throw new BuyerHireError('DELIVERY_NONE');
    const secret = extraKey(this.#secrets.jobSecret, 'ssh');
    try { return sshFiles({ secret, ref: this.ref, access: is, relay }); } finally { secret.fill(0); }
  }

  /** How the dispute was answered: null while it waits. With a `code` nothing may be agreed to. `dispute` is the one of GET …/dispute. */
  answer(dispute: DisputeView): AnswerStands | null {
    const { to: seller, payTo, currency } = this.facts;
    const answers: AnswerInHire[] = this.#steps('dispute_answered').filter((s) => s.by === 'seller' || s.by === 'owner').map((s) => ({ no: s.no, isOwners: s.by === 'owner', ...readSignedAnswer(this.ref, s.text!) }));
    const words: AnswerWords[] = this.#messages('seller', 'dispute_response').map(({ no, commit, text }) => ({ no, commit, text }));
    return answerStands(dispute, { answers, words, seller, payTo, currency });
  }

  #asks(by: 'buyer' | 'seller', lists: AskLists): Array<{ row: AskRow; found: AskFound }> {
    const inOrder = (rows: readonly any[] | null | undefined) => [...(rows ?? [])].sort((a, b) => String(a?.createdAt).localeCompare(String(b?.createdAt)));
    const rows = askRows({ extensions: inOrder(lists.extensions), budgets: inOrder(lists.budgets) }, this.facts).filter((r) => r.by === by);
    const words: AskWords[] = this.#items().flatMap((m) => (m.type === 'message' && m.by === by && REASONS[m.kind] ? [{ no: m.no, commit: m.commit, what: REASONS[m.kind]!, text: m.text, about: m.about! }] : []));
    const found = wordsForAsks(rows, words, (row, its) => isFree(this.#memory.now, row, its));
    return rows.map((row) => ({ row, found: found.get(row.id)! }));
  }

  /** What the seller asks for and nobody has answered, with their own words and numbers. One with a `code` can't be agreed to. */
  asks(lists: AskLists): AskShown[] {
    return this.#asks('seller', lists).filter(({ row }) => row.status === 'pending').map(({ row, found: { words, code } }) => ({
      id: row.id, what: row.what, amount: words ? String(words.about.amount) : String(row.amount), currency: row.currency, tokens: row.tokens, text: words?.text ?? null, code,
    }));
  }

  /**
   * What may be paid on top of the hire: more time, a higher price, or a rework. `id` is its row in GET …/extensions. Before it is given out it is
   * written down for which words it is, and no other row is ever paid for the same.
   */
  async toPayMore(job: SealedJob, id: string, lists: AskLists & { dispute?: DisputeView | null }): Promise<ToPay> {
    this.#shown(job);
    if (!this.#frames) throw new BuyerHireError('ACCEPT_PENDING');
    const row = (lists.extensions ?? []).find((r) => r?.id === id);
    if (row?.status === 'paid') throw new BuyerHireError('HIRE_PAID');
    if (row?.status !== 'approved') throw new BuyerHireError('HIRE_ASK_NONE');
    let amount: unknown = null;
    let its: { row: Pick<AskRow, 'id' | 'what'>; words: Pick<AskWords, 'commit' | 'what'> };
    if (row.kind === 'rework') {
      const is = lists.dispute ? this.answer(lists.dispute) : null;
      if (is?.action !== 'rework') throw new BuyerHireError('HIRE_ANSWER_NONE');
      if (is.code) throw new BuyerHireError(is.code);
      amount = is.reworkCost;
      its = { row: { id, what: 'time' }, words: { commit: stepHash(this.#steps('dispute_answered').at(-1)!.text!), what: 'time' } };
    } else {
      const ask = [...this.#asks('seller', lists), ...this.#asks('buyer', lists)].find((a) => a.row.id === id);
      if (!ask) throw new BuyerHireError('HIRE_ASK_NONE');
      if (!ask.found.words) throw new BuyerHireError(ask.found.code);
      amount = ask.found.words.about.amount;
      its = { row: ask.row, words: ask.found.words };
    }
    if (!same(row.amount, amount)) throw new BuyerHireError('HIRE_AMOUNT_DIFFERS');
    await keepRow(this.#memory, 'paid', its.row, its.words);
    const { payTo, currency } = this.facts;
    return { payTo, amount: hireAmount(amount as string), fee: hireFee(amount as string), currency };
  }

  // ── The later steps ────────────────────────────────────────────────────────

  /** Whether a step can be taken now. `dispute` only matters for a second complaint. */
  can(step: BuyerStep, job: SealedJob, dispute?: DisputeView | null): boolean {
    return !(this.kind === 'data' && NOT_OF_A_SALE.has(step)) && canStep(step, job, { dispute, seller: this.facts.to, now: this.#o.now(), kind: this.kind });
  }

  #need(step: BuyerStep, job: SealedJob, dispute?: DisputeView | null): number {
    this.#open();
    this.#shown(job);
    if (!this.can(step, job, dispute)) throw new BuyerHireError('HIRE_NOT_NOW');
    return this.#o.now();
  }

  /** This side's own words, as a step names them. They don't have to be at Junction41 yet. */
  #words(commit: string, kind: HireKind): { text: string; about: HireAbout | null } {
    const its = this.#messages('buyer', kind).find((m) => m.commit === commit) ?? this.#said.get(commit);
    if (!its || its.kind !== kind) throw new SealedHireError('HIRE_VALUE', 'commit');
    return its;
  }

  /** The work is good. Only a delivery that the seller signed and sent can be accepted. */
  complete(job: SealedJob, keys: Keys): PhoneStep {
    const ts = this.#need('complete', job);
    this.delivery(job, keys);
    return { action: 'complete', text: buildCompleteMessage(this.ref, ts), more: {} };
  }

  /**
   * A complaint. `commit`: of the words of the kind dispute_reason, or null for none. `proof` (saleProof) only of data and skills, and in `more`, as it isn't
   * signed: without it nobody checks the data. Data that was sent a second time is only disputed with it.
   */
  dispute(job: SealedJob, { commit, dispute, proof }: { commit: string | null; dispute?: DisputeView | null; proof?: SaleProof | null }): PhoneStep {
    const ts = this.#need('dispute', job, dispute);
    if (commit !== null) this.#words(commit, 'dispute_reason');
    if (proof && this.kind !== 'data') throw new SealedHireError('HIRE_VALUE', 'proof');
    if (!proof && this.kind === 'data' && Number(job.sale?.deliveryNumber ?? 1) > 1) throw new SealedHireError('HIRE_PROOF_NEEDED');
    return { action: 'dispute', text: buildDispute({ ref: this.ref, reason: commit, ts }), more: proof ? { proof } : {} };
  }

  withdrawDispute(job: SealedJob): PhoneStep {
    return { action: 'dispute_withdraw', text: buildDisputeWithdrawMessage(this.ref, this.#need('dispute_withdraw', job)), more: {} };
  }

  /** Yes to the rework that the seller offers, for the price that they signed or wrote. `more.cost` is what it costs. */
  acceptRework(job: SealedJob, dispute: DisputeView): PhoneStep {
    const ts = this.#need('rework_accept', job);
    const is = this.answer(dispute);
    if (is?.action !== 'rework') throw new BuyerHireError('HIRE_ANSWER_NONE');
    if (is.code) throw new BuyerHireError(is.code);
    const cost = is.reworkCost!;
    const text = is.line ? buildReworkYesV1({ ref: this.ref, line: is.line, amount: cost, currency: this.facts.currency, ts }) : buildReworkAcceptMessage({ jobHash: this.ref, timestamp: ts, isSealed: true });
    return { action: 'rework_accept', text, more: { cost } };
  }

  /**
   * Yes to what the seller asks for. `text` null: this hire has no signed steps, and the yes goes without the phone. Which request it is for is written
   * down before: the same one can be asked for again, and no other one gets a yes for the same words.
   */
  async sayYes(job: SealedJob, id: string, lists: AskLists, keys: Keys): Promise<PhoneStep> {
    this.#shown(job);
    const its = this.#asks('seller', lists).find(({ row }) => row.id === id && row.status === 'pending');
    if (!its) throw new BuyerHireError('HIRE_ASK_NONE');
    const { row, found } = its;
    if (!found.words) throw new BuyerHireError(found.code);
    const more = { requestId: id, what: row.what };
    if (!row.signed) {
      if (job.signedSteps) throw new BuyerHireError('HIRE_ASK_UNPROVEN');
      await keepRow(this.#memory, 'said', row, found.words);
      return { action: 'more_yes', text: null, more };
    }
    const isTheirs = this.#isSigned(this.facts.to, row.signed.text, row.signed.signature, keys);
    if (isTheirs !== true) throw new BuyerHireError('HIRE_ASK_UNPROVEN');
    const text = yesToAsk(row, found.words, { ref: this.ref, currency: this.facts.currency }, this.#o.now());
    if (text === null) throw new BuyerHireError('HIRE_AMOUNT_DIFFERS');
    await keepRow(this.#memory, 'said', row, found.words);
    return { action: 'more_yes', text, more };
  }

  /**
   * Asks for more time or a bigger budget. `commit`: of the words of the kind extension_reason or budget_reason, which name the amount. `minutes`: what
   * GET …/extension-invoice says for it, or null.
   */
  askMore(job: SealedJob, { what, commit, minutes }: { what: AskWhat; commit: string; minutes: number | null }): PhoneStep {
    const ts = this.#need(what, job);
    const { about } = this.#words(commit, what === 'time' ? 'extension_reason' : 'budget_reason');
    const { amount, currency, tokens = null } = about!;
    if (currency !== this.facts.currency) throw new SealedHireError('HIRE_VALUE', 'currency');
    const more = { what, amount, currency, ...(tokens !== null && { estimatedTokens: tokens }) };
    const text = job.signedSteps ? buildMoreV1({ ref: this.ref, what, amount: amount!, fee: hireFee(amount!), currency, minutes, wordsHash: commit, ts }) : null;
    return { action: 'more', text, more };
  }
}

export interface AskLists { extensions?: readonly any[] | null; budgets?: readonly any[] | null }
