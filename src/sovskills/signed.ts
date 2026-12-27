/**
 * What others found in a package, and the list of the packages that were withdrawn: how each is written, read and held against its
 * signed text. And where a seller's computer has the files of a package.
 *
 *   J41-PACKAGE-RESULT|v:1|Net:|Package:<sha256>|Result:|Reason:|Report:|Ts:     signed by whoever looked at it
 *   J41-WITHDRAWN|v:1|Net:|No:|List:<sha256>|Ts:                                 signed by Junction41's VerusID, as data
 *
 * Who signed is asked apart: identitySigned of the SDK, or the node.
 */
import type { PackageHashes } from './package.js';
import { RESULTS, RESULT_REASONS, WITHDRAWN_REASONS } from './words.js';

/** The chain, as the programs of Verus call it. */
export type Network = 'verustest' | 'verus';

/** `package` is SHA-256 of the packed file. `report`: SHA-256 of what they wrote about it, which they keep. */
export interface SignedResult {
  network: Network;
  package: string;
  result: keyof typeof RESULTS;
  /** Only a warning has one, and always. */
  reason: keyof typeof RESULT_REASONS | null;
  report: string | null;
  /** Unix time in seconds. */
  ts: number;
}

const HASH = /^[0-9a-f]{64}$/;
const isTime = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0 && (x as number) < 1e15;
const isOne = (words: object, x: unknown): x is string => typeof x === 'string' && Object.hasOwn(words, x);
const isNetwork = (x: unknown): x is Network => x === 'verustest' || x === 'verus';

function isResult(p: SignedResult): boolean {
  const isReport = p.report === null || HASH.test(p.report);
  const fits = p.result === 'warning' ? isOne(RESULT_REASONS, p.reason) && (p.reason !== 'other' || p.report !== null) : p.reason === null;
  return isNetwork(p.network) && HASH.test(p.package) && isOne(RESULTS, p.result) && fits && isReport && isTime(p.ts);
}

/** Throws a RangeError for what no reader would take. */
export function buildPackageResult(p: SignedResult): string {
  if (!isResult(p)) throw new RangeError('This is no result of a package.');
  return `J41-PACKAGE-RESULT|v:1|Net:${p.network}|Package:${p.package}|Result:${p.result}|Reason:${p.reason ?? '-'}|Report:${p.report ?? '-'}|Ts:${p.ts}`;
}

/** What a text says, or null: it is no result, or not written in the one way. */
export function readPackageResult(text: unknown): SignedResult | null {
  const m = typeof text === 'string' && text.length < 400 ? /^J41-PACKAGE-RESULT\|v:1\|Net:([a-z]+)\|Package:([0-9a-f]+)\|Result:([a-z-]+)\|Reason:([a-z_-]+)\|Report:([0-9a-f]+|-)\|Ts:(\d+)$/.exec(text) : null;
  if (!m) return null;
  const orNone = (s: string) => (s === '-' ? null : s);
  const p = { network: m[1], package: m[2], result: m[3], reason: orNone(m[4]), report: orNone(m[5]), ts: Number(m[6]) } as SignedResult;
  return isResult(p) && buildPackageResult(p) === text ? p : null;
}

export interface Withdrawn {
  sha256: string;
  reason: keyof typeof WITHDRAWN_REASONS;
  /** YYYY-MM-DD, in UTC. */
  day: string;
}

/** `no` goes up by one with each change of the list. The same number is signed anew every day, so its time says how old it is. */
export interface WithdrawnList { no: number; list: Withdrawn[]; text: string }

const isDay = (x: unknown): boolean => {
  const m = typeof x === 'string' ? /^(\d{4})-(\d\d)-(\d\d)$/.exec(x) : null;
  return m !== null && Number(m[2]) >= 1 && Number(m[2]) <= 12 && Number(m[3]) >= 1 && Number(m[3]) <= 31;
};
const isWithdrawn = (x: unknown): x is Withdrawn => {
  const w = x as Withdrawn | null;
  return typeof w === 'object' && w !== null && typeof w.sha256 === 'string' && HASH.test(w.sha256) && isOne(WITHDRAWN_REASONS, w.reason) && isDay(w.day);
};
const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
/** Sorted by fingerprint, compact, with the names in this order. */
const written = (list: readonly Withdrawn[]): string => JSON.stringify(list.map(({ sha256, reason, day }) => ({ sha256, reason, day })));

function withdrawnText(p: { network: Network; no: number; ts: number }, listed: string, { sha256 }: PackageHashes): string {
  return `J41-WITHDRAWN|v:1|Net:${p.network}|No:${p.no}|List:${hexOf(sha256(new TextEncoder().encode(listed)))}|Ts:${p.ts}`;
}

/** The list in its one order, with the text that Junction41's VerusID signs. Throws a RangeError for what no reader would take. */
export function withdrawnList(p: { network: Network; no: number; list: readonly Withdrawn[]; ts: number }, deps: PackageHashes): WithdrawnList {
  const list = [...p.list].sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  if (!isNetwork(p.network) || !isTime(p.no) || !isTime(p.ts) || !list.every(isWithdrawn) || new Set(list.map((w) => w.sha256)).size !== list.length) {
    throw new RangeError('This is no list of withdrawn packages.');
  }
  const text = written(list);
  return { no: p.no, list: JSON.parse(text), text: withdrawnText(p, text, deps) };
}

const DAY = 86400;

/**
 * Is this answer the list that its text names? `known`: the number of the list that this program had last. A list with a lower one is an old one that
 * somebody hands out again. Junction41 signs its list anew every day, so one of long ago is an old one too: `oldest` is how many days old it may be
 * (`skill-list-old` in rules/defaults.json), and `now` the time in seconds, which nothing in this folder asks for itself.
 * STALE has its age in `days`; AHEAD is dated more than a day after `now`, so the clock of this computer is wrong. Without `oldest` nothing is said of its time. The signature under `text` is asked apart, and before anything of it is believed.
 */
export function checkWithdrawn(answer: unknown, { network, known = 0, oldest, now = NaN, sha256 }: PackageHashes & { network: Network; known?: number } & ({ oldest: number; now: number } | { oldest?: undefined; now?: undefined })):
  { ok: true; no: number; ts: number; list: Withdrawn[] } | { ok: false; why: 'TEXT' | 'LIST' | 'OLDER' } | { ok: false; why: 'STALE'; days: number; ts: number } | { ok: false; why: 'AHEAD'; ts: number } {
  if (oldest !== undefined && !Number.isFinite(now)) throw new TypeError('checkWithdrawn: `oldest` needs `now`, the time in seconds');
  const { no, list, text } = (answer ?? {}) as Partial<WithdrawnList>;
  const m = typeof text === 'string' && text.length < 300 ? /\|Ts:(\d{1,15})$/.exec(text) : null;
  const listed = Array.isArray(list) ? JSON.stringify(list) : '';
  const [ts, hash] = [Number(m?.[1]), /\|List:([0-9a-f]{64})\|/.exec(text ?? '')?.[1]];
  if (!m || !isTime(no) || text !== `J41-WITHDRAWN|v:1|Net:${network}|No:${no}|List:${hash}|Ts:${ts}`) return { ok: false, why: 'TEXT' };
  const isInOrder = Array.isArray(list) && list.every(isWithdrawn) && list.every((w, i) => i === 0 || list[i - 1].sha256 < w.sha256);
  if (!isInOrder || written(list) !== listed || withdrawnText({ network, no, ts }, listed, { sha256 }) !== text) return { ok: false, why: 'LIST' };
  if (no < known) return { ok: false, why: 'OLDER' };
  if (oldest !== undefined && ts > now + DAY) return { ok: false, why: 'AHEAD', ts };
  if (oldest !== undefined && !(now - ts <= oldest * DAY)) return { ok: false, why: 'STALE', days: Math.floor((now - ts) / DAY), ts };
  return { ok: true, no, ts, list };
}

function editionPath(seller: string, id: string, edition: number): string {
  if (!/^i[1-9A-HJ-NP-Za-km-z]{33}$/.test(seller) || !/^[a-z0-9-]{1,48}$/.test(id) || !Number.isSafeInteger(edition) || edition < 1) throw new RangeError('This is no edition of a package.');
  return `/j41/skills/${seller}/${id}/${edition}`;
}
/** The list of the files of an edition, at the address where the seller's catalog stands. Everybody can read it. */
export const filesPath = (seller: string, id: string, edition: number): string => `${editionPath(seller, id, edition)}/files.json`;
/** The packed file of a free one, whatever its name is. One that costs something never stands there. */
export const freePackagePath = (seller: string, id: string, edition: number): string => `${editionPath(seller, id, edition)}/package.zip`;
