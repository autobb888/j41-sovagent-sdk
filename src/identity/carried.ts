/**
 * What an identity update may not change. It is compared with the output that the update spends: those bytes are the chain's
 * own (a signature over other ones doesn't count there), while the identity beside them is only what Junction41 says it is.
 */
// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';
import { IdentityScript, VdxfUniValue, type Identity } from 'verus-typescript-primitives';

import { KEY_ROWS, readKeys, type KeyNetwork } from '../keys/index.js';
import { DATA_DESCRIPTOR_KEY, MULTIMAPREMOVE_KEY } from '../onboarding/vdxf.js';

type Content = Record<string, string[]>;
type Fields = Record<string, unknown> & { contentmultimap?: Content };

/**
 * Nothing was signed. `IDENTITY_UNREADABLE`: the output to spend holds no identity that can be written back as it is.
 * `IDENTITY_TOO_LARGE`: with the update it would take more bytes than a node takes (`MAX_IDENTITY_BYTES`).
 * `COINS_WAIT_FOR_BLOCK`: the coins for the fee are there, and are being spent in a transaction that has no block yet.
 */
export class IdentityWriteError extends Error {
  constructor(readonly code: 'IDENTITY_UNREADABLE' | 'IDENTITY_WRITE_REFUSED' | 'IDENTITY_TOO_LARGE' | 'COINS_WAIT_FOR_BLOCK', message: string) {
    super(message);
    this.name = 'IdentityWriteError';
  }
}

/** The identity in an output of an identity, as its bytes: values as hex, whatever they hold. */
export function identityInOutput(scriptHex: string): Identity {
  try {
    const script = new IdentityScript();
    script.fromBuffer(Buffer.from(scriptHex, 'hex'));
    const identity = script.getIdentity();
    if (!(script as any).params.getParamObject().equals(identity.toBuffer())) throw new Error('it holds something that this program would lose');
    return identity;
  } catch (e) {
    throw new IdentityWriteError('IDENTITY_UNREADABLE', `The identity output to spend can't be read (${(e as Error).message}). Nothing was written.`);
  }
}

const fieldsOf = (identity: Identity) => identity.toJson() as unknown as Fields;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const privateAddresses = (identity: Identity): string[] => (identity.privateAddresses ?? []).map((a) => a.toAddressString());

/** The keys that differ, but for those in `owned`; and those of `gone` that are still there. */
function changedByWrite(was: Content, now: Content, owned: ReadonlySet<string>, gone: readonly string[]): string[] {
  const changed = Object.keys(was).filter((key) => !owned.has(key) && !gone.includes(key) && key !== MULTIMAPREMOVE_KEY && !same(was[key], now[key]));
  changed.push(...gone.filter((key) => Object.hasOwn(now, key)).map((key) => `${key} (still there)`));
  for (const key of Object.keys(now)) {
    if (owned.has(key) || gone.includes(key)) continue;
    // Written again, a removal instruction would remove what came after it.
    if (key === MULTIMAPREMOVE_KEY) changed.push(`${key} (a removal instruction, written again)`);
    else if (!Object.hasOwn(was, key)) changed.push(`${key} (added)`);
  }
  return changed;
}

/** One value: its DataDescriptor, if it is exactly one, and what it says, with or without one. */
function open(hex: string) {
  const value = new VdxfUniValue();
  try { value.fromBuffer(Buffer.from(hex, 'hex')); } catch { return { says: hex }; } // bytes of no known kind
  const dd = value.values.length === 1 ? (value.values[0] as Record<string, any>)[DATA_DESCRIPTOR_KEY] : undefined;
  return { value, dd, says: dd ? Buffer.from(dd.objectdata).toString('hex') : hex };
}

/** Where a key stands after a move to the new names, and how many values it can have; null for one that stays where it is. */
function newPlaceOf(address: string, network: KeyNetwork): { to: string; isMany: boolean } | null {
  const [to] = Object.keys(readKeys({ [address]: [] }, network));
  return to === address ? null : { to, isMany: KEY_ROWS.find((row) => row[network] === to)?.values !== 'one' };
}

/** Whether `now` is the value `was` under the key `to`: byte for byte, but that a label with an old name of the key has the new one. */
function isSameValue(was: string, now: string, to: string, network: KeyNetwork): boolean {
  const { value, dd } = open(was);
  if (!value || typeof dd?.label !== 'string' || newPlaceOf(dd.label, network)?.to !== to) return was === now;
  if (value.toBuffer().toString('hex') !== was) return false; // it can't be written as it was
  dd.label = to;
  return value.toBuffer().toString('hex') === now;
}

/**
 * What a move of our old keys to their new names changes beside that, or an empty list. Each value has to stand under the new
 * name. Of a key that stood under both, the new name's value counts where there is one, and where there can be many all of them
 * stay, and what both say stands there once.
 */
function changedByMove(was: Content, now: Content, network: KeyNetwork): string[] {
  const sources = new Map<string, Array<{ from: string; values: string[]; isMany: boolean }>>();
  let moves = 0;
  for (const [from, values] of Object.entries(was)) {
    if (from === MULTIMAPREMOVE_KEY) continue;
    const place = newPlaceOf(from, network);
    if (place) moves += 1;
    const to = place?.to ?? from;
    sources.set(to, [...(sources.get(to) ?? []), { from, values, isMany: place?.isMany ?? false }]);
  }
  if (moves === 0) return ['no key of it has an old name'];
  const changed = Object.keys(now).filter((key) => !sources.has(key)).map((key) => `${key} (added)`);
  for (const [to, all] of sources) {
    const values = now[to] ?? [];
    const isSame = (one: string, other: string | undefined) => other !== undefined && isSameValue(one, other, to, network);
    const isSameList = (list: string[]) => list.length === values.length && list.every((one, i) => isSame(one, values[i]));
    let isKept: boolean;
    if (all.length === 1) isKept = isSameList(all[0].values);
    else if (!all.some((s) => s.isMany)) isKept = isSameList(all.find((s) => s.from === to)?.values ?? []);
    else {
      const said = values.map((value) => open(value).says);
      isKept = new Set(said).size === said.length
        && all.every((s) => s.values.every((one) => said.includes(open(one).says)))
        && values.every((value) => all.some((s) => s.values.some((one) => isSame(one, value))));
    }
    if (!isKept) changed.push(...all.map((s) => s.from));
  }
  return changed;
}

/** Fields that no update changes; the authorities only when it is told to. */
const CARRIED = ['version', 'flags', 'minimumsignatures', 'primaryaddresses', 'parent', 'name', 'systemid', 'timelock', 'contentmap',
  'identityaddress', 'revocationauthority', 'recoveryauthority'];

/**
 * Refuses unless `next` is `prev` but for what the update was asked for: the keys in `keys`, those in `gone`, which have to be away, and the
 * authorities given; or, with `movedOn`, the move of our old keys to their new names on that network and nothing else.
 */
export function assertCarried(prev: Identity, next: Identity, asked: {
  keys?: string[]; gone?: string[]; movedOn?: KeyNetwork; revocationauthority?: string; recoveryauthority?: string;
}): void {
  const [was, now] = [fieldsOf(prev), fieldsOf(next)];
  const wanted: Record<string, unknown> = {
    ...was,
    ...(asked.revocationauthority ? { revocationauthority: asked.revocationauthority } : {}),
    ...(asked.recoveryauthority ? { recoveryauthority: asked.recoveryauthority } : {}),
  };
  const changed = CARRIED.filter((field) => !same(wanted[field], now[field]));
  if (!same(privateAddresses(prev), privateAddresses(next))) changed.push('privateaddress');
  const [before, after] = [was.contentmultimap ?? {}, now.contentmultimap ?? {}];
  changed.push(...(asked.movedOn ? changedByMove(before, after, asked.movedOn) : changedByWrite(before, after, new Set(asked.keys), asked.gone ?? [])));
  if (changed.length > 0) {
    throw new IdentityWriteError('IDENTITY_WRITE_REFUSED', `The update would change what nobody asked for: ${changed.join(', ')}. Nothing was written.`);
  }
}

/** The same, for the signed transaction: its first output is the identity as it would be. */
export function assertCarriedInTx(prev: Identity, txHex: string, network: KeyNetwork, asked: Parameters<typeof assertCarried>[2]): void {
  const tx = utxolib.Transaction.fromHex(txHex, utxolib.networks[network]);
  assertCarried(prev, identityInOutput(tx.outs[0].script.toString('hex')), asked);
}
