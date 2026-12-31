/**
 * A Junction41 of one sealed hire for the tests: it keeps the order, the log and the lists as the real one gives them, and it can lie. The seller beside
 * it uses the same functions as a seller's program does.
 */
import { generateSealKeys, type SealKeyPair } from '../../src/crypto/seal-v2/keys';
import { encodeBase58check } from '../../src/crypto/base58check';
import {
  buildDeliver, HireFrames, hireFrameHash, listingTermsHash, openHirePacket, orderKindOf, parseHireFrame, parseHireLine, sealAccept, sealFile, type FrameNotes, type FrameStore, type HireAbout, type HireFile, type HireKind, type OpenedFrame,
} from '../../src/sealed-hire/index';
import { hireFee } from '../../src/signing/hire-v1';
import { buildDisputeAnswerV1, buildMoreV1 } from '../../src/signing/steps-v1';
import type { ListingFacts } from '../../src/hires/facts';
import type { ServedBinding } from '../../src/hires/intake';
import type { OrderBody } from '../../src/browser-hire/order';
import type { AskWhat } from '../../src/hires/asks';
import type { Lock, LogEntry, SealedJob } from '../../src/browser-hire/hire';
import { fixedRandom } from '../sealed-hire/helper';
import { NOW, person, sha, type Person } from './people';

/** Notes in memory. Each call reads and writes the whole of them, as a database does. */
export function memoryStore(): FrameStore & { saved: string | null } {
  const store = {
    saved: null as string | null,
    async update<T>(change: (saved: unknown) => { state: FrameNotes; result: T }): Promise<T> {
      const { state, result } = change(store.saved === null ? null : JSON.parse(store.saved));
      store.saved = JSON.stringify(state);
      return result;
    },
  };
  return store;
}

/** One lock for all who share it. */
export function memoryLock(): Lock {
  let last: Promise<unknown> = Promise.resolve();
  return (_name, work) => {
    const mine = last.then(work, work);
    last = mine.catch(() => undefined);
    return mine;
  };
}

export const refusal = (code: string): Error => Object.assign(new Error(code), { code });

export class Market {
  now = NOW;
  readonly seller: Person;
  readonly buyer: Person;
  readonly owner: Person;
  intake!: SealKeyPair;
  entry: Record<string, any> & { name: string } = { name: 'Translation', description: 'One page', pricing: [{ currency: 'VRSCTEST', price: 3.5 }], status: 'active' };
  body: OrderBody | null = null;
  signature = '';
  accept: any = null;
  delivered: { text: string; signature: string } | null = null;
  status = 'requested';
  payment: any = { address: null, feeAmount: null, verified: false, status: null };
  signedSteps = true;
  isOwned = false;
  amount: number | null = null;
  log: LogEntry[] = [];
  extensions: any[] = [];
  budgets: any[] = [];
  disputeRow: any = null;
  frames!: HireFrames;
  readonly random: (n: number) => Uint8Array;

  constructor(name = 'market', { buyer = person('Bea'), seller = person('Sam') }: { buyer?: Person; seller?: Person } = {}) {
    this.random = fixedRandom(name);
    this.seller = seller;
    this.owner = person('Olga');
    this.buyer = buyer;
  }

  async open(): Promise<this> {
    this.intake = await generateSealKeys(this.random(32), { fromIAddr: this.seller.id, toIAddr: this.seller.id, index: 1 });
    return this;
  }

  // ── What Junction41 answers ────────────────────────────────────────────────

  binding({ caps = 'seal-v2,hires-v2,sovguard-off', epoch = 5, exp = this.now + 6 * 86_400, made = this.now - 3600, by = this.seller }: { caps?: string; epoch?: number; exp?: number; made?: number; by?: Person } = {}): ServedBinding {
    const { pub } = this.intake;
    const binding = `J41-KEY-V2|intake|j41-seal-v2|${this.seller.id}|-|${epoch}|${Buffer.from(pub.verusAddress).toString('hex')}|${sha(pub.ek).toString('hex')}|${caps}|${exp}|${this.now - 7200}`;
    const fresh = `J41-FRESH|${this.seller.id}|${sha(binding).toString('hex')}|${epoch}|${made}`;
    return { binding, bindingSig: by.phone(binding, this.seller.id), fresh, freshSig: by.phone(fresh, this.seller.id), ek: Buffer.from(pub.ek).toString('base64url') };
  }
  order(part: Partial<ListingFacts> = {}): ListingFacts {
    return {
      seller: this.seller.id, service: this.entry.name, form: 'entry', termsHash: listingTermsHash(this.entry), value: JSON.stringify(this.entry), payTo: this.isOwned ? this.owner.id : this.seller.id, currency: 'VRSCTEST', sovguardToSeller: null,
      reads: ['hire-1', 'steps-1'], ...(this.isOwned && { runBy: { owner: this.owner.id } }), ...part,
    };
  }
  get keys() { return [this.seller.keys, ...(this.isOwned ? [this.owner.keys] : [])]; }

  /** POST /v1/jobs, once the phone has signed. */
  take(body: OrderBody): void {
    this.body = JSON.parse(JSON.stringify(body));
    this.signature = this.buyer.phone(body.line);
  }
  job(part: Partial<SealedJob> = {}): SealedJob {
    const { line, packet, wrap, buyerJobKey, buyerSigKey } = this.body!;
    const is = parseHireLine(line);
    const isTaken = this.accept !== null;
    return JSON.parse(JSON.stringify({
      id: 'job-1', jobHash: this.ref, buyerVerusId: is.from, sellerVerusId: is.to, amount: this.amount ?? Number(is.amount), currency: is.currency, deadline: is.deadline === null ? null : new Date(is.deadline * 1000).toISOString(), status: this.status,
      hire: { text: line, signature: this.signature, form: 'signdata' }, signedSteps: this.signedSteps, payment: { ...this.payment, address: isTaken ? is.payTo : null, feeAmount: Number(is.fee) },
      sealed: { sovguard: { toBuyer: is.sovguardToBuyer, toSeller: is.sovguardToSeller }, order: { packet, wrap, buyerJobKey, buyerSigKey }, accept: this.accept, delivery: this.delivered }, ...part,
    }));
  }
  get ref(): string { return sha('j41/v2/job-ref', this.body!.line).toString('hex'); }

  #add(by: Person | { id: string }, what: Partial<LogEntry>): number {
    const no = (this.log.at(-1)?.no ?? 0) + 1;
    this.log.push({ no, by: by.id, at: new Date(this.now * 1000).toISOString(), ...what });
    return no;
  }
  /** POST …/frames. The same bytes twice are one message, and another one with a number that is used is refused. */
  post = async (frame: string): Promise<{ no: number }> => {
    const { sender, device, seq } = parseHireFrame(frame).header;
    const there = this.log.find((e) => e.frame === frame);
    if (there) return { no: there.no };
    const isUsed = this.log.some((e) => { const h = e.frame ? parseHireFrame(e.frame).header : null; return h && h.sender === sender && h.device === device && h.seq === seq; });
    if (isUsed) throw refusal('FRAME_NUMBER_TAKEN');
    return { no: this.#add(sender === 'buyer' ? this.buyer : this.seller, { frame }) };
  };
  step(by: Person | { id: string }, event: string, text: string | null = null, signature: string | null = null): number { return this.#add(by, { event, text, signature }); }
  page(after = 0): LogEntry[] { return JSON.parse(JSON.stringify(this.log.filter((e) => e.no > after).slice(0, 100))); }

  // ── The seller ─────────────────────────────────────────────────────────────

  /** Opens the order and takes it. Gives its text. */
  async taken(): Promise<string> {
    const { line, packet, wrap, buyerJobKey, buyerSigKey } = this.body!;
    const opened = await openHirePacket({ line, packet, wrap, buyerJobKey, buyerSigKey }, [this.intake], orderKindOf(this.entry.serviceType));
    const { send, keep, keys } = await sealAccept({ line, buyerJobKey, kHire: opened.kHire, ts: this.now, random: this.random });
    this.accept = { ...send, signature: this.seller.program(send.text) };
    this.frames = new HireFrames({ keys, role: 'seller', signSecret: keep.signSecret, otherSigKey: buyerSigKey, store: memoryStore(), now: () => this.now, random: this.random });
    this.status = 'accepted';
    return opened.text;
  }
  paid(): void { this.payment = { ...this.payment, verified: true, status: 'confirmed' }; this.status = 'in_progress'; }

  async says(kind: HireKind, text: string, about?: HireAbout): Promise<{ hash: string; commit: string; no: number }> {
    const { frame, hash, commit } = await this.frames.seal(kind, text, about);
    return { hash, commit, ...await this.post(frame) };
  }
  /** What came from the buyer, opened as a seller's program does it. */
  async hears(): Promise<OpenedFrame[]> {
    const got: OpenedFrame[] = [];
    for (const { frame } of this.log) {
      if (!frame || parseHireFrame(frame).header.sender !== 'buyer') continue;
      try { got.push(await this.frames.open(frame)); await this.frames.done(hireFrameHash(frame)); } catch (e) { if ((e as any).code !== 'HIRE_FRAME_DONE') throw e; }
    }
    return got;
  }
  /** Files that lie at Junction41, by their stored name. */
  readonly stored = new Map<string, Uint8Array>();
  async uploads(name: string, content: Uint8Array): Promise<HireFile> {
    const { sealed, file } = sealFile([content], { name }, { random: this.random });
    const parts: Uint8Array[] = [];
    for await (const p of sealed) parts.push(p);
    this.stored.set(file().stored, Uint8Array.from(Buffer.concat(parts)));
    return file();
  }
  async delivers(text: string, files: HireFile[] = []): Promise<string> {
    let manifest: string | null = null;
    if (files.length) {
      const list = await this.frames.sealManifest(files);
      await this.post(list.frame);
      manifest = list.hash;
    }
    const { hash } = await this.says('delivery', text, { manifest });
    const line = buildDeliver({ ref: this.ref, delivery: hash, ts: this.now });
    this.delivered = { text: line, signature: this.seller.program(line) };
    this.status = 'delivered';
    return hash;
  }
  /** A request for more, with its words and, in a hire with signed steps, its signed text. */
  async asks(what: AskWhat, amount: string, { shown = amount, tokens = null, by = this.seller }: { shown?: string; tokens?: number | null; by?: Person } = {}): Promise<string> {
    const money = { amount, currency: 'VRSCTEST' };
    const { commit } = await this.says(what === 'time' ? 'extension_reason' : 'budget_reason', `More, please: ${amount}`, what === 'time' ? { ...money, tokens } : { ...money, breakdown: null });
    const text = buildMoreV1({ ref: this.ref, what, amount: shown, fee: hireFee(shown), currency: 'VRSCTEST', minutes: what === 'time' ? 30 : null, wordsHash: commit, ts: this.now });
    const id = `row-${this.extensions.length + this.budgets.length + 1}`;
    const row = { id, amount: Number(shown), status: 'pending', createdAt: new Date((this.now += 1) * 1000).toISOString(), ...(this.signedSteps && { signed: { text, signature: by.program(text) } }) };
    if (what === 'time') this.extensions.push({ ...row, requester: this.seller.id, estimatedTokens: tokens, kind: 'extension' });
    else this.budgets.push({ ...row, requester: 'agent', currency: 'VRSCTEST' });
    return id;
  }
  /** The answer to a dispute, signed as the hire's steps are. `words`: null for none. */
  async answers(action: 'refund' | 'rework' | 'rejected', { percent = null, cost = null, words, by = this.seller, shown = {} }: { percent?: number | null; cost?: string | null; words: string | null; by?: Person; shown?: any }): Promise<void> {
    const commit = words === null ? null : (await this.says('dispute_response', words)).commit;
    const amount = action === 'refund' ? '1' : action === 'rework' ? cost ?? '0' : null;
    const text = this.signedSteps ? buildDisputeAnswerV1({ ref: this.ref, action, percent, amount, currency: action === 'rejected' ? '' : 'VRSCTEST', wordsHash: commit, ts: this.now })
      : `J41-DISPUTE-RESPOND|Job:${this.ref}|Action:${action}|Ts:${this.now}`;
    this.step(by, 'dispute_answered', text, by.program(text));
    this.disputeRow = { ...this.disputeRow, action, refund_percent: percent, rework_cost: Number(cost ?? 0), ...shown };
  }
}

/** The address of nobody here. */
export const STRANGER = encodeBase58check(Uint8Array.of(102, ...sha('a stranger').subarray(0, 20)));
