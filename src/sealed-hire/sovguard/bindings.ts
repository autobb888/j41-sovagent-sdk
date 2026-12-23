/**
 * Who vouches for SovGuard's keys, and which of them a program takes.
 *
 *   the VerusID           signs, for about 90 days, the signing key. Its own key is never on SovGuard's server.
 *   the signing key       (Ed25519) signs the answers, and every 7 days a new sealing key
 *   the sealing key       (Verus and ML-KEM) is what a question is sealed for. It counts for 7 days and one more.
 *
 * Both signed texts have the form of every key binding of the suite (J41-KEY-V2), and `from` is the last field:
 *
 *   J41-KEY-V2|sovguard-sig|j41-seal-v2|<i-address>|-|<epoch>|<sha256 of the key>|sealed-check|<exp>|<from>
 *   J41-KEY-V2|sovguard-kem|j41-seal-v2|<i-address or own>|<sha256 of the signing key>|<epoch>|<Verus address>|<sha256 of the ML-KEM key>|sealed-check|<exp>|<from>
 *
 * `epoch` only goes up; it is the same number as `from`. A program remembers the highest one that it took, and refuses an
 * older one. One's own SovGuard has no VerusID: its owner gives the signing key to the programs themselves.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { decodeSealPublicKey } from '../../contracts/wire';
import type { SealPublicKey } from '../../crypto/seal-v2/keys';
import { fixedB64u, hashOf, toHex, utf8 } from '../format/bytes.js';
import { isSigKey } from '../given';
import { NotChecked, type SovguardProgramCode } from './reasons';

const DAY = 86_400;
export const SIGNING_DAYS = 90;
/** The next signing key starts this long before the one in use is over: as long as a sealing key counts. */
export const SEALING_DAYS = 8;
/** Nobody can sign for longer, not even by mistake. */
export const SIGNING_DAYS_MAX = 100;
/** Clocks of two machines may differ by this much. */
export const SKEW = 900;
/** So many entries of each kind are read. SovGuard serves two at most: the key in use and the one beside it. */
const ENTRIES_MAX = 8;

/**
 * Verus's half of a sealing key is made for two addresses, and the wrap names two. Here both are this one, for every SovGuard:
 * nobody's, the first 20 bytes of SHA-256("j41/v2/sovguard"). So nothing in a question says who asks.
 */
export const ANY_SOVGUARD = 'i8r9JkCbPXykMqy7fQVojbWo974ARvVv68';

const I_ADDRESS = 'i[1-9A-HJ-NP-Za-km-z]{33}';
const NUMBER = '(0|[1-9][0-9]{0,9})';
const HASH = '([0-9a-f]{64})';
const SIGNING = new RegExp(`^J41-KEY-V2\\|sovguard-sig\\|j41-seal-v2\\|(${I_ADDRESS})\\|-\\|${NUMBER}\\|${HASH}\\|sealed-check\\|${NUMBER}\\|${NUMBER}$`);
const SEALING = new RegExp(`^J41-KEY-V2\\|sovguard-kem\\|j41-seal-v2\\|(${I_ADDRESS}|own)\\|${HASH}\\|${NUMBER}\\|([0-9a-f]{86})\\|${HASH}\\|sealed-check\\|${NUMBER}\\|${NUMBER}$`);
export const isIAddress = (v: unknown): v is string => typeof v === 'string' && new RegExp(`^${I_ADDRESS}$`).test(v) && !v.endsWith('\n');

export interface SigningBinding { owner: string; epoch: number; keyHash: string; exp: number; from: number }
export interface SealingBinding { owner: string; signer: string; epoch: number; addr: string; ekHash: string; exp: number; from: number }

export const signingText = (b: SigningBinding): string => `J41-KEY-V2|sovguard-sig|j41-seal-v2|${b.owner}|-|${b.epoch}|${b.keyHash}|sealed-check|${b.exp}|${b.from}`;
export const sealingText = (b: SealingBinding): string => `J41-KEY-V2|sovguard-kem|j41-seal-v2|${b.owner}|${b.signer}|${b.epoch}|${b.addr}|${b.ekHash}|sealed-check|${b.exp}|${b.from}`;

/** The parts of a signing key's binding, or null when the text isn't one. */
export function readSigningBinding(text: unknown): SigningBinding | null {
  const m = typeof text === 'string' ? SIGNING.exec(text) : null;
  const b = m && { owner: m[1], epoch: Number(m[2]), keyHash: m[3], exp: Number(m[4]), from: Number(m[5]) };
  return b && signingText(b) === text ? b : null;
}

/** The same for a sealing key's. */
export function readSealingBinding(text: unknown): SealingBinding | null {
  const m = typeof text === 'string' ? SEALING.exec(text) : null;
  const b = m && { owner: m[1], signer: m[2], epoch: Number(m[3]), addr: m[4], ekHash: m[5], exp: Number(m[6]), from: Number(m[7]) };
  return b && sealingText(b) === text ? b : null;
}

/** SHA-256 of a signing key's 32 bytes, as bindings name it. */
export const sigKeyHash = (key: string): string => hashOf(fixedB64u(key, 32)!);

/** One key as GET /sealed/keys gives it. The signing key of one's own SovGuard has neither binding nor sig. */
export interface KeyEntry {
  /** base64url: 32 bytes of a signing key; 43 and 1,184 bytes of a sealing key. */
  key: string;
  binding: string | null;
  /** The VerusID's signature (`signdata` over the hash of the binding, base64), or the signing key's (64 bytes, base64url). */
  sig: string | null;
}
export interface KeyList { v: 1; signing: KeyEntry[]; sealing: KeyEntry[] }

/** The highest epochs that a program took so far. 0: none. */
export interface SeenEpochs { signing: number; sealing: number }

/** What a program holds SovGuard's keys against. */
export interface KeyTrust {
  /** SovGuard's i-address. Null: one's own SovGuard, where only `pinned` counts. */
  identity: string | null;
  /** The signing keys that this program knows: the one in use and the next. */
  pinned: readonly string[];
  /** Whether the identity, as it stands on the chain now, signed this text. */
  signedByIdentity: (text: string, sig: string) => boolean;
  now: number;
  seen: SeenEpochs;
}

export interface PickedKeys {
  /** A question is sealed for this. */
  sealing: SealPublicKey;
  /** The answer has to be signed by this: the key that vouches for the sealing key. */
  signer: string;
  /** From then on they don't count any more. */
  until: number;
  seen: SeenEpochs;
}

const hasFields = (o: any, names: readonly string[]): boolean =>
  typeof o === 'object' && o !== null && !Array.isArray(o) && Object.keys(o).length === names.length && names.every((n) => Object.prototype.hasOwnProperty.call(o, n));
const isEntry = (e: any): boolean => hasFields(e, ['key', 'binding', 'sig']) && typeof e.key === 'string' && [e.binding, e.sig].every((x) => x === null || typeof x === 'string');
const isEntries = (l: any): boolean => Array.isArray(l) && l.length > 0 && l.length <= ENTRIES_MAX && l.every(isEntry);

export function isKeyList(o: any): o is KeyList {
  return hasFields(o, ['v', 'signing', 'sealing']) && o.v === 1 && isEntries(o.signing) && isEntries(o.sealing);
}

const inForce = (b: { from: number; exp: number }, now: number): boolean => now >= b.from - SKEW && now < b.exp;
const lasts = (b: { from: number; exp: number }, days: number): boolean => b.exp > b.from && b.exp - b.from <= days * DAY;

/** A signing key that counts now. One's own has no end. */
export interface Signer { key: string; hash: string; epoch: number; until: number }

export function checkSigner(e: KeyEntry, t: KeyTrust): Signer | SovguardProgramCode {
  if (!isSigKey(e.key)) return 'keys_form';
  if (!t.pinned.includes(e.key)) return 'keys_unknown';
  const hash = sigKeyHash(e.key);
  if (t.identity === null) return { key: e.key, hash, epoch: 0, until: Infinity };
  const b = readSigningBinding(e.binding);
  if (!b || e.sig === null || !lasts(b, SIGNING_DAYS_MAX)) return 'keys_form';
  if (!inForce(b, t.now)) return 'keys_over';
  if (b.owner !== t.identity || b.keyHash !== hash || !t.signedByIdentity(e.binding!, e.sig)) return 'keys_signature';
  return { key: e.key, hash, epoch: b.epoch, until: b.exp };
}

export interface Sealer { pub: SealPublicKey; signer: string; epoch: number; until: number }

export function checkSealer(e: KeyEntry, signers: readonly Signer[], t: KeyTrust): Sealer | SovguardProgramCode {
  const b = readSealingBinding(e.binding);
  const sig = fixedB64u(e.sig, 64);
  let pub: SealPublicKey;
  try {
    pub = decodeSealPublicKey(e.key);
  } catch {
    return 'keys_form';
  }
  if (!b || !sig || !lasts(b, SEALING_DAYS)) return 'keys_form';
  if (!inForce(b, t.now)) return 'keys_over';
  const by = signers.find((s) => s.hash === b.signer);
  if (!by || b.owner !== (t.identity ?? 'own') || toHex(pub.verusAddress) !== b.addr || hashOf(pub.ek) !== b.ekHash) return 'keys_signature';
  if (!ed25519.verify(sig, utf8(e.binding!), fixedB64u(by.key, 32)!, { zip215: false })) return 'keys_signature';
  return { pub, signer: by.key, epoch: b.epoch, until: Math.min(b.exp, by.until) };
}

/** The further a key came in the checks, the more its reason says. */
const BY_WEIGHT: readonly SovguardProgramCode[] = ['keys_form', 'keys_unknown', 'keys_over', 'keys_signature', 'keys_old'];

/** Of several entries those that are right and not older than one seen before; the newest is the first. */
function right<T extends { epoch: number }>(checked: Array<T | SovguardProgramCode>, seen: number): T[] {
  const good = checked.filter((c): c is T => typeof c !== 'string').sort((a, b) => b.epoch - a.epoch);
  if (good.length > 0 && good[0].epoch >= seen) return good;
  const why = good.length > 0 ? 'keys_old' : checked.reduce<number>((n, c) => Math.max(n, BY_WEIGHT.indexOf(c as SovguardProgramCode)), 0);
  throw new NotChecked(typeof why === 'string' ? why : BY_WEIGHT[why]);
}

/**
 * The keys to ask with: the newest sealing key that is in force, vouched for by a signing key that is in force, that this
 * program knows, and that the identity signed. An entry that isn't right is passed over as long as another one is; if none is,
 * this throws NotChecked with the reason.
 */
export function pickKeys(list: unknown, trust: KeyTrust): PickedKeys {
  if (!isKeyList(list)) throw new NotChecked('keys_form');
  const signers = right(list.signing.map((e) => checkSigner(e, trust)), trust.seen.signing);
  const [sealer] = right(list.sealing.map((e) => checkSealer(e, signers, trust)), trust.seen.sealing);
  return { sealing: sealer.pub, signer: sealer.signer, until: sealer.until, seen: { signing: signers[0].epoch, sealing: sealer.epoch } };
}
