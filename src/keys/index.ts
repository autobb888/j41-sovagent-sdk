/**
 * The names of Junction41's keys, and the one place where a content map changes from old names to new ones and back.
 *
 * Code that works with a content map knows only the new names: it reads through `readKeys`. What is written goes through
 * `writeKeys`, in the form the identity already has, because a dispatcher that knows only the old names drops the rest.
 *
 * This folder is the one source; the backend holds a byte-identical copy, made by scripts/export-keys.mjs. So it imports
 * only its own files (with `.js` endings, which both builds accept) and uses nothing that only Node has.
 */
import { PARENTS, type SellerKind } from './parents.js';
import { KEY_OWNER, KEY_ROWS, KEYS_WITHOUT_NEW_NAME, type KeyNetwork, type KeyRow } from './table.js';

export * from './parents.js';
export * from './table.js';

/** `new`: the identity has a new key. `before`: only old ones. `none`: no key of ours, so it gets new ones. */
export type KeyForm = 'new' | 'before' | 'none';

export type KeyNameErrorCode = 'UNKNOWN_KEY' | 'UNKNOWN_NETWORK' | 'UNKNOWN_FORM' | 'NO_OLD_NAME' | 'KEY_OF_OTHER_NETWORK' | 'NOT_ON_THIS_NAME' | 'NO_PARENT' | 'REMOVAL_NOT_ALONE';

export class KeyNameError extends Error {
  readonly code: KeyNameErrorCode;

  constructor(code: KeyNameErrorCode, message: string) {
    super(message);
    this.name = 'KeyNameError';
    this.code = code;
  }
}

/** What an address means on one network. Mainnet has no old names, so there an old key is a foreign one. */
interface Lookup {
  prefix: string;
  /** Its new and its old addresses all lead to a key's row. */
  rows: ReadonlyMap<string, KeyRow>;
  oldNames: ReadonlyMap<string, string>;
}

/** Where a key's values may stand on this network, the newest name first. */
const addressesOf = (row: KeyRow, network: KeyNetwork): string[] =>
  [row[network], ...(network === 'verustest' ? row.before ?? [] : []).map((old) => old.address)];
const rowsOn = (network: KeyNetwork) => new Map(KEY_ROWS.flatMap((row) => addressesOf(row, network).map((address): [string, KeyRow] => [address, row])));
const LOOKUPS: ReadonlyMap<string, Lookup> = new Map([
  ['verustest', {
    prefix: `${KEY_OWNER.verustest}.vrsctest::`,
    rows: rowsOn('verustest'),
    oldNames: new Map([...KEYS_WITHOUT_NEW_NAME, ...KEY_ROWS.flatMap((row) => row.before ?? [])].map((old) => [old.address, old.name])),
  }],
  ['verus', {
    prefix: `${KEY_OWNER.verus}.vrsc::`,
    rows: rowsOn('verus'),
    oldNames: new Map(),
  }],
]);
const ROW_BY_NAME: ReadonlyMap<string, KeyRow> = new Map(KEY_ROWS.map((row) => [row.name, row]));

function lookup(network: KeyNetwork): Lookup {
  const found = LOOKUPS.get(network);
  if (!found) throw new KeyNameError('UNKNOWN_NETWORK', `The network is 'verustest' or 'verus', not '${String(network)}'`);
  return found;
}

const list = <T>(values: T[] | T | null | undefined): T[] =>
  values === null || values === undefined ? [] : Array.isArray(values) ? values : [values];

function checkForm(form: KeyForm): void {
  if (!['new', 'before', 'none'].includes(form)) throw new KeyNameError('UNKNOWN_FORM', `The form is 'new', 'before' or 'none', not '${String(form)}'`);
}

/** Where a key is written on an identity of this form: `before` is the newest of its old names. */
function addressIn(row: KeyRow, network: KeyNetwork, form: KeyForm): string {
  if (form !== 'before' || network === 'verus') return row[network];
  const old = row.before?.[0];
  if (!old) throw new KeyNameError('NO_OLD_NAME', `'${row.name}' has no old name: this identity has to move to the new names first`);
  return old.address;
}

/** The address of `listing.kind` and the like, on this network; with a form, the one an identity of that form has. */
export function keyAddress(name: string, network: KeyNetwork, form: KeyForm = 'new'): string {
  lookup(network);
  checkForm(form);
  const row = ROW_BY_NAME.get(name);
  if (!row) throw new KeyNameError('UNKNOWN_KEY', `Junction41 has no key named '${name}'`);
  return addressIn(row, network, form);
}

/** The whole name, as in `agentplatform.vrsctest::listing.kind`; of an old key its old name. Null: not a key of ours. */
export function fullKeyName(address: string, network: KeyNetwork): string | null {
  const { prefix, rows, oldNames } = lookup(network);
  const old = oldNames.get(address);
  if (old) return old;
  const row = rows.get(address);
  return row ? prefix + row.name : null;
}

/**
 * The form of an identity, from its current content. One that holds both is `new`: it has moved. For reading only, and never to decide what is
 * written: that is keyFormFor, which knows the parent.
 */
export function formOf(cmm: Record<string, unknown> | null | undefined, network: KeyNetwork): KeyForm {
  const { rows, oldNames } = lookup(network);
  const held = Object.entries(cmm ?? {}).filter(([, values]) => list(values).length > 0).map(([address]) => address);
  if (held.some((address) => rows.has(address) && !oldNames.has(address))) return 'new';
  return held.some((address) => oldNames.has(address)) ? 'before' : 'none';
}

/** What a name of this network ends with, where somebody writes the chain as well: `alice.sovagent.VRSCTEST@`. */
const CHAIN_NAMES = { verustest: 'vrsctest', verus: 'vrsc' } as const;
const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;

/**
 * What a name sells, by its parent alone: `parent` is the i-address of its parent (an identity's `parent`), or its whole name, as
 * `alice.sovagent@`. Null: the parent is none of the five, and then it says nothing. A name below `alice.sovagent@` isn't below `sovagent@`.
 * The i-address of the name itself isn't what is asked for here.
 */
export function kindOfParent(parent: string | null | undefined, network: KeyNetwork): SellerKind | null {
  lookup(network);
  const said = (parent ?? '').trim();
  const steps = said.replace(/@$/, '').split('.');
  if (steps.length === 3 && steps[2].toLowerCase() === CHAIN_NAMES[network]) steps.pop();
  const name = steps.length === 2 && steps[0] ? steps[1].toLowerCase() : '';
  return PARENTS.find((row) => row[network] !== '' && (I_ADDRESS.test(said) ? row[network] === said : row.name === name))?.kind ?? null;
}

const isSaid = (parent: string | null | undefined): parent is string => typeof parent === 'string' && parent.trim() !== '';

/**
 * Which key names an identity gets: the one answer for every program that writes on one. Below one of the five parents always the new
 * ones, from the first block and whatever stands on it. Everywhere else those that it has; `none` there: neither says it, so ask whether
 * this Junction41 reads the new names (`namesToWrite`). `parent`: as kindOfParent takes it. A name without a parent says its whole name, as
 * `alice@`; who leaves it out gets `NO_PARENT`, because the names of before are wrong for whatever stands below one of the five.
 */
export function keyFormFor(parent: string, cmm: Record<string, unknown> | null | undefined, network: KeyNetwork): KeyForm {
  if (!isSaid(parent)) throw new KeyNameError('NO_PARENT', "Say the parent of the VerusID (`parent` in what a node says of it), or its whole name: it decides which names of the keys are written. Nothing was written.");
  return kindOfParent(parent, network) ? 'new' : formOf(cmm, network);
}

/**
 * The names of those keys in `cmm` that nobody writes on a name below one of the five parents, whichever name they are given under. Empty:
 * all of it can be written there. Keys that aren't ours are nobody's business here.
 */
export function neverOnNewName(cmm: Record<string, unknown>, network: KeyNetwork): string[] {
  const { rows, oldNames } = lookup(network);
  return Object.keys(cmm).flatMap((address) => {
    const row = rows.get(address);
    if (row) return row.onlyBefore ? [row.name] : [];
    return oldNames.has(address) ? [oldNames.get(address)!] : [];
  });
}

const DATA_DESCRIPTOR = 'i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv';

/** Equal for two values that say the same: bare hex, or a DataDescriptor around it, whose label names the key. */
function content(value: unknown): string {
  if (typeof value === 'string') return value;
  const data = (value as Record<string, { objectdata?: unknown } | undefined> | null | undefined)?.[DATA_DESCRIPTOR]?.objectdata;
  if (typeof data === 'string') return data;
  const message = (data as { message?: unknown } | null | undefined)?.message;
  if (typeof message !== 'string') return JSON.stringify(data ?? value);
  return Array.from(new TextEncoder().encode(message), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The text of a value, as plain bytes or in a DataDescriptor. Null: it is no text. */
export function valueText(value: unknown): string | null {
  const isOne = typeof value === 'string' || typeof value === 'object' && value !== null && Object.hasOwn(value, DATA_DESCRIPTOR);
  const hex = isOne ? content(value) : null;
  if (hex === null || !/^(?:[0-9a-fA-F]{2})*$/.test(hex)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16)));
  } catch {
    return null;
  }
}

/** One key's values from under all its names, given the newest name first. The oldest were written first, so they come first. */
function merge<T>(row: KeyRow, newestFirst: T[][]): T[] {
  const held = newestFirst.filter((values) => values.length > 0);
  if (held.length < 2 || row.values === 'one') return held[0] ?? [];
  const seen = new Set<string>();
  return held.reverse().flatMap((values) => values).filter((value) => {
    const said = content(value);
    return !seen.has(said) && seen.add(said);
  });
}

/**
 * The same content under the new names. No value is changed, not even a label inside one that names the old key. Keys that
 * aren't ours, and old ones without a new name, stay as they are.
 */
export function readKeys<T>(cmm: Record<string, T[] | T>, network: KeyNetwork): Record<string, T[]> {
  const { rows } = lookup(network);
  const out = new Map<string, T[]>();
  for (const [address, values] of Object.entries(cmm)) {
    const row = rows.get(address);
    if (!row) out.set(address, [...list(values)]);
    else if (!out.has(row[network])) {
      out.set(row[network], [...merge(row, addressesOf(row, network).map((at) => list(cmm[at])))]);
    }
  }
  return Object.fromEntries(out);
}

/** An instruction to remove something (`vrsc::identity.multimapremove`). Written again, it would remove what came after it. */
const REMOVAL = 'i5Zkx5Z7tEfh42xtKfwbJ5LgEWE9rEgpFY';

/**
 * A removal goes alone in its update, and new values in a later one. In one update the node works in the order of the keys, whatever order they are
 * given in: a value whose key comes before the removal is taken out with the older ones, and nothing says so. `cmm`: all that the update writes.
 */
export function assertRemovalAlone(cmm: Record<string, unknown>): void {
  if (!Object.hasOwn(cmm, REMOVAL)) return;
  const beside = Object.keys(cmm).filter((key) => key !== REMOVAL);
  if (beside.length > 0) {
    throw new KeyNameError('REMOVAL_NOT_ALONE', `A removal (vrsc::identity.multimapremove) goes alone in its update, and everything else in a later one: a value beside it can vanish. Beside it here: ${beside.join(', ')}. Nothing was written.`);
  }
}

/**
 * What every update of an identity writes again, out of the content that it has now: the keys with one value and those that aren't
 * ours, each value as it stands on the chain. Never build them from files of your own: they may be older than what is there, and a
 * hash of the value would be another one. Keys with `many` and `each` are left out: there an update writes only what is new.
 */
export function keysToRepeat<T>(cmm: Record<string, T[] | T>, network: KeyNetwork): Record<string, T[]> {
  const { rows } = lookup(network);
  return Object.fromEntries(Object.entries(cmm).filter(([address]) => address !== REMOVAL && (rows.get(address)?.values ?? 'one') === 'one')
    .map(([address, values]) => [address, [...list(values)]]));
}

/**
 * The same content under the names an identity of this form has: `before` gives the newest old ones, on testnet; all else the new.
 * It takes a map in either form. A key without an old name can't be written to an identity that is on the old ones.
 */
export function writeKeys<T>(cmm: Record<string, T[]>, network: KeyNetwork, form: KeyForm): Record<string, T[]> {
  checkForm(form);
  const { rows } = lookup(network);
  return Object.fromEntries(Object.entries(readKeys(cmm, network)).map(([address, values]) => {
    const row = rows.get(address);
    return [row ? addressIn(row, network, form) : address, values];
  }));
}

/** Old names that only a seller has, without a new one: groups from before March 2026, and the offer of a jailbox. */
const OLD_SELLER_NAMES: ReadonlySet<string> = new Set(['agent', 'svc', 'session', 'platform', 'agent.owner', 'agent.network', 'agent.profile', 'workspace', 'workspace.capability']
  .map((name) => KEYS_WITHOUT_NEW_NAME.find((old) => old.name === `agentplatform::${name}`)!.address));
const SELLER_KINDS: readonly SellerKind[] = PARENTS.map((row) => row.kind);
const sellerKind = (said: unknown): SellerKind | null => SELLER_KINDS.find((kind) => kind === said) ?? null;

/** `unknown`: its content wasn't read, or the one word that says it can't be. `kind`: what a seller sells; null where that can't be read. */
export type WhoIs = { is: 'seller'; kind: SellerKind | null } | { is: 'buyer' | 'unknown'; kind: null };

/**
 * Whether a VerusID is a seller or a buyer, and what it sells. The parent speaks first: below one of the five it is a seller of that kind, also
 * with nothing on it. Everywhere else it is a seller if it holds `listing.*` or an old seller's key, and a buyer if not. A buyer of before may
 * have a name and a description under `listing.*`, with the word `general` in its policy.
 *
 * `cmm`: what stands on it now, as a node gives it. Null, where nobody has read it, is never an empty one. `parent`: as kindOfParent takes it.
 * Where nobody says it, the answer is `unknown`, whatever stands there.
 */
export function whoIs(parent: string | null | undefined, cmm: Record<string, unknown> | null | undefined, network: KeyNetwork): WhoIs {
  const kind = kindOfParent(parent, network);
  if (kind) return { is: 'seller', kind };
  const nobody: WhoIs = { is: 'unknown', kind: null };
  if (!cmm || !isSaid(parent)) return nobody;
  const held = Object.entries(readKeys(cmm as Record<string, unknown[]>, network)).filter(([, values]) => values.length > 0);
  const { rows } = lookup(network);
  const newest = new Map(held.map(([address, values]) => [rows.get(address)?.name ?? address, values[values.length - 1]]));

  if (newest.has('listing.kind')) return { is: 'seller', kind: sellerKind(valueText(newest.get('listing.kind'))) };
  if (newest.has('listing.since') || newest.has('listing.offer')) return { is: 'seller', kind: null };
  let word: unknown;
  if (newest.has('terms.policy')) {
    try {
      word = (JSON.parse(valueText(newest.get('terms.policy')) ?? '') as { kind?: unknown } | null)?.kind;
    } catch {
      return nobody;
    }
    if (word === 'general') return { is: 'buyer', kind: null };
  }
  const sells = [...newest.keys()].some((name) => /^(?:listing|agent|terms)\./.test(name) || (network === 'verustest' && OLD_SELLER_NAMES.has(name)));
  // Who sold here before there were kinds sells work.
  return sells ? { is: 'seller', kind: word === undefined ? 'agent' : sellerKind(word) } : { is: 'buyer', kind: null };
}
