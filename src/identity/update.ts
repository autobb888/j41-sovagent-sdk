/**
 * Identity update transaction builder.
 * Builds and signs `updateidentity` transactions offline using @bitgo/utxo-lib.
 * No Verus daemon required — uses platform APIs for chain data.
 */

// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';
// @ts-ignore - VerusCoin fork dependency
import { Identity, IdentityScript } from 'verus-typescript-primitives';

import type { RawIdentityData, Utxo } from '../client/index.js';
import { KeyNameError, assertRemovalAlone, keyAddress, keyFormFor, kindOfParent, fullKeyName } from '../keys/index.js';
import { readSince } from '../offers/add-up.js';
import { MAX_IDENTITY_BYTES, MULTIMAPREMOVE_KEY, assertContentmultimapValueSizes, assertForNewName, renameKeys } from '../onboarding/vdxf.js';
import { IdentityWriteError, assertCarriedInTx, identityInOutput } from './carried.js';
import { isPlainCoin, takeCoins, tooFewCoins } from '../tx/coins.js';
import bs58check from 'bs58check';

/**
 * hash160 of a VDXF i-address — how contentmultimap keys are actually serialized
 * on-chain, and therefore the order the daemon expects them in.
 */
function hash160Hex(iAddr: string): string {
  return Buffer.from(bs58check.decode(iAddr).slice(1)).toString('hex');
}

const FEE_UNIT = 10000; // 0.0001 VRSC in satoshis
const SATS_PER_COIN = 100000000;

export const IDENTITY_EXPIRY_DELTA = 200;

export interface IdentityUpdateParams {
  /** Agent's WIF key */
  wif: string;
  /**
   * What GET /v1/me/identity/raw gives. The update starts from the identity in `prevOutput.scriptHex`, the output that is spent,
   * and never from the JSON beside it: only those bytes are the chain's own.
   */
  identityData: RawIdentityData;
  /**
   * The i-address of the identity to write. One key can own several identities, and only this says which one is meant: the output
   * of another one is refused. Left out, `identityData` has to have the name and the parent, and they have to fit the output.
   */
  iAddress?: string;
  /** Agent's UTXOs for funding the transaction fee */
  utxos: Utxo[];
  /**
   * What to write, as values per key (nested DD objects or hex strings). A key of ours is written under the name that the identity has.
   * A key without a value (`[]`) is taken away. A `listing.since` in the place of another one takes the `listing.offer` that stands there
   * away too, but for what this update writes: it cuts off what was offered before, and an offer that is written again would count from now on.
   */
  vdxfAdditions: Record<string, unknown[]>;
  /** Network (default: verustest) */
  network?: 'verus' | 'verustest';
  /** Fee in satoshis. Left out, it is what the node asks at the least: `identityUpdateFee`. */
  fee?: number;
  /** New revocation authority i-address (if changing) */
  revocationauthority?: string;
  /** New recovery authority i-address (if changing) */
  recoveryauthority?: string;
  /**
   * The move of our old keys to their new names, and nothing else: `vdxfAdditions` is the whole content that `moveToNewKeys`
   * gives. What isn't ours goes along by itself, and an update that would lose a value is refused.
   */
  clearContentmultimap?: boolean;
  /** Block height at which the transaction expires. If omitted, falls back to identityData.blockHeight + IDENTITY_EXPIRY_DELTA. */
  expiryHeight?: number;
}

/**
 * The identity as an update writes it: with this content, and the rest as it was read. In hash160 order of the keys, the
 * only order the node accepts.
 */
export function identityWith(
  identity: RawIdentityData['identity'],
  contentmultimap: Record<string, unknown[]>,
  authorities: { revocationauthority?: string; recoveryauthority?: string } = {},
): Identity {
  // Serialize contentmultimap keys in canonical hash160 order.
  //
  // NOT cosmetic — this is a correctness requirement the daemon enforces but does
  // not document. Verus returns the map already hash160-sorted; a JS object
  // preserves insertion order, so REPLACING a key kept the order valid by
  // accident while ADDING one appended it at the end and broke the ordering. The
  // daemon then rejects the transaction with a bare
  // `-25 bad-txns-failed-precheck`, which names nothing.
  //
  // Symptom this caused (2026-08-04): no identity could ever gain a VDXF field it
  // did not already have — dispute policies, new profile fields, and the
  // action-3 MULTIMAPREMOVE key (itself a new key, hence `update-profile`'s
  // two-phase failure) were all unwritable. Replacing an existing value worked,
  // which made it look like a chain-side restriction on new keys. It was ours.
  //
  // Proven by pre-inserting a new key in sorted position and broadcasting the
  // otherwise-identical transaction: accepted (agent-1 tx 68875887).
  const sortedCmm: Record<string, unknown[]> = {};
  for (const key of Object.keys(contentmultimap).sort((a, b) => {
    const ha = hash160Hex(a), hb = hash160Hex(b);
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  })) {
    sortedCmm[key] = contentmultimap[key];
  }

  // Matching getidentity RPC output format
  const idJson: Record<string, unknown> = {
    version: identity.version ?? 3,
    flags: identity.flags ?? 0,
    minimumsignatures: identity.minimumsignatures,
    primaryaddresses: identity.primaryaddresses,
    parent: identity.parent,
    name: identity.name,
    contentmap: identity.contentmap || {},
    contentmultimap: sortedCmm,
    revocationauthority: authorities.revocationauthority || identity.revocationauthority,
    recoveryauthority: authorities.recoveryauthority || identity.recoveryauthority,
    systemid: identity.systemid || identity.parent,
    // Carried as read, like the private address below: a hard-coded 0 would clear a timelock the identity has.
    timelock: typeof identity.timelock === 'number' ? identity.timelock : 0,
  };
  // The identity's private (Sapling) address is part of the identity, not of the contentmultimap: an update that
  // leaves it out removes it on chain. Carry it as read (owner round 2026-12-11, Task 3 review I-1).
  if (typeof identity.privateaddress === 'string' && identity.privateaddress) {
    idJson.privateaddress = identity.privateaddress;
  }
  return Identity.fromJson(idJson);
}

/**
 * The least that a node takes for the update that writes this identity, in satoshis. Since verusd 1.3.0 that is 0.0001 for
 * each 128 bytes of content that begins, all of it and not only what is new, and for each entry of the content map and each
 * primary and private address after the first. For less it answers "insufficient fee".
 */
export function identityUpdateFee(identity: Identity): number {
  const json = identity.toJson();
  const without = Identity.fromJson({ ...json, contentmultimap: {} });
  const content = identity.toBuffer().length - without.toBuffer().length;
  const beyondOne = (n: number): number => Math.max(n - 1, 0);
  const units = Math.ceil(content / 128) + Object.keys(json.contentmap ?? {}).length
    + beyondOne(json.primaryaddresses?.length ?? 0) + beyondOne(identity.privateAddresses?.length ?? 0);
  return Math.max(units, 1) * FEE_UNIT;
}

/**
 * What is added, under the names that the identity gets: below one of the five parents the new ones, elsewhere those that it has. One that
 * has none of our keys gets them as they were given.
 */
function inNamesOf(additions: Record<string, unknown[]>, held: Record<string, unknown[]>, network: 'verus' | 'verustest', parent: string): Record<string, unknown[]> {
  // A key of the other network is a foreign key here, which nobody reads: a builder that wasn't told the network makes them.
  const other = network === 'verus' ? 'verustest' : 'verus';
  const wrong = Object.keys(additions).find((key) => !fullKeyName(key, network) && fullKeyName(key, other));
  if (wrong) {
    throw new KeyNameError('KEY_OF_OTHER_NETWORK', `${wrong} is ${fullKeyName(wrong, other)}, and this identity is on ${network}. Give the builder of the content 'names' with this network. Nothing was written.`);
  }
  const form = keyFormFor(parent, held, network);
  return form === 'none' ? additions : renameKeys(additions, { network, form });
}

/**
 * Whether this update puts another `listing.since` in the place of one. Who has one says the content that stands there, or Junction41
 * (`content`), because it counts until a newer one comes, also when a later update leaves it out. The first one takes nothing's place.
 */
function cutsOffOffers(additions: Record<string, unknown[]>, held: Record<string, unknown[]>, content: RawIdentityData['content'], network: 'verus' | 'verustest'): boolean {
  const key = keyAddress('listing.since', network), next = additions[key]?.at(-1);
  if (next === undefined) return false;
  return held[key]?.length ? readSince(held[key].at(-1)) !== readSince(next) : content !== undefined && content.since !== readSince(next);
}

/**
 * Build a signed updateidentity transaction that writes `vdxfAdditions` and changes nothing else. It starts from the identity in
 * the output that it spends, and what was signed is compared with that output again before it is given back.
 *
 * @returns Signed raw transaction hex ready for broadcast
 * @throws IdentityWriteError when the output can't be read, or when something else than what was asked for would change
 */
export function buildIdentityUpdateTx(params: IdentityUpdateParams): string {
  const {
    wif,
    identityData,
    utxos,
    network = 'verustest',
    revocationauthority,
    recoveryauthority,
    clearContentmultimap = false,
  } = params;

  const networkObj = network === 'verustest'
    ? utxolib.networks.verustest
    : utxolib.networks.verus;

  // Validate required data
  if (!identityData.prevOutput) {
    throw new Error('Identity prevOutput is required (previous identity transaction output)');
  }
  if (!identityData.identity) {
    throw new Error('Identity data is required');
  }

  // 1. The identity as it stands on chain: every field and every key that this update doesn't own goes along as those bytes.
  const spent = identityInOutput(identityData.prevOutput.scriptHex);
  const current = spent.toJson() as RawIdentityData['identity'];
  const { name, parent } = identityData.identity;
  const found = spent.getIdentityAddress();
  const isNamed = params.iAddress ? (!name || name === current.name) && (!parent || parent === current.parent) : name === current.name && parent === current.parent;
  if (!isNamed || (params.iAddress && params.iAddress !== found)) {
    const meant = params.iAddress ?? (name && parent ? `${name} under ${parent}` : 'one that the answer names with its parent');
    throw new IdentityWriteError('IDENTITY_WRITE_REFUSED', `The output to spend is of the identity ${current.name} (${found}), and not of ${meant}. Nothing was written.`);
  }
  // A removal instruction is never carried forward: written again, it would remove again what came after it.
  const { [MULTIMAPREMOVE_KEY]: _removal, ...held } = current.contentmultimap ?? {};

  // 2. The new content. In a move, too, a key that isn't ours keeps the bytes that it has. Below one of the five parents nobody writes the
  // keys of before; one that stands there already stays.
  if (kindOfParent(current.parent, network)) {
    assertForNewName(Object.fromEntries(Object.entries(params.vdxfAdditions).filter(([key]) => !clearContentmultimap || !Object.hasOwn(held, key))), network);
  }
  const given = clearContentmultimap
    ? Object.fromEntries(Object.entries(params.vdxfAdditions).filter(([key]) => fullKeyName(key, network) || !Object.hasOwn(held, key)))
    : inNamesOf(params.vdxfAdditions, held, network, current.parent);
  // Fail loud if any new value would silently truncate on-chain (>~5.5KB script
  // element) — e.g. too many/large services serialized into one entry. Guard the
  // ADDITIONS only; existing on-chain values already fit (they were stored).
  assertContentmultimapValueSizes(given);
  const additions = Object.fromEntries(Object.entries(given).filter(([, values]) => !Array.isArray(values) || values.length > 0));
  const gone = Object.keys(given).filter((key) => !Object.hasOwn(additions, key));
  const offer = keyAddress('listing.offer', network);
  if (!Object.hasOwn(given, offer) && cutsOffOffers(additions, held, identityData.content, network)) gone.push(offer);
  const carried = Object.fromEntries(Object.entries(held).filter(([key]) => !gone.includes(key) && (!clearContentmultimap || !fullKeyName(key, network))));
  // What is carried is written again too, so this takes a removal only on an identity that holds nothing else.
  assertRemovalAlone({ ...carried, ...additions });

  // 3. Build the updated identity and get its output script
  const identity = identityWith(current, { ...carried, ...additions }, { revocationauthority, recoveryauthority });
  // Small values together can be too much too. One that is over it already can still be written smaller.
  const [bytes, before] = [identity.toBuffer().length, spent.toBuffer().length];
  if (bytes > Math.max(MAX_IDENTITY_BYTES, before)) {
    throw new IdentityWriteError('IDENTITY_TOO_LARGE', `${current.name} would take ${bytes} bytes with this update (${before} now), and an identity holds ${MAX_IDENTITY_BYTES}. Nothing was written. Make what you add shorter, or take something else off the identity.`);
  }
  const idOutputScript = IdentityScript.fromIdentity(identity).toBuffer();
  const fee = params.fee ?? identityUpdateFee(identity);

  // 4. Create key pair from WIF
  const keyPair = utxolib.ECPair.fromWIF(wif, networkObj);
  try {
  const agentAddress = keyPair.getAddress();
  const agentScript = utxolib.address.toOutputScript(agentAddress, networkObj);

  // SECURITY: refuse to sign unless this key is a primary address of the identity on chain, and of the one that Junction41 says.
  const isPrimary = (list: unknown): boolean => Array.isArray(list) && list.includes(agentAddress);
  if (!isPrimary(current.primaryaddresses) || !isPrimary(identityData.identity.primaryaddresses)) {
    throw new IdentityWriteError('IDENTITY_WRITE_REFUSED', 'Refusing to build identity update: signing key is not a primary address of the identity to update.');
  }

  // 5. Select UTXOs to cover fee — only use R-address UTXOs (not i-address)
  // i-address UTXOs (e.g. from job payments) have a different script and can't be
  // signed with a simple P2PKH signature, and neither can one that holds another currency too.
  const rAddressUtxos = utxos.filter(u => u.satoshis > 0 && (!u.address || u.address === agentAddress));
  if (!rAddressUtxos.some(isPlainCoin)) {
    const none = 'No spendable R-address UTXOs for fee', costs = `${fee / SATS_PER_COIN} VRSC`;
    throw tooFewCoins(`${none}: the coins of ${agentAddress} are waiting for the next block, or there are none. This update takes ${costs}. Look at what lies there before you send any. Nothing was written.`, rAddressUtxos, {
      need: fee, have: 0, ifNone: `${none}. Fund ${agentAddress} with at least ${costs}, unless coins were sent there a moment ago: those count once a block has them.`,
    });
  }
  const { selected: selectedUtxos, total: totalInput } = takeCoins(rAddressUtxos, fee);

  // 6. Build the transaction
  const txb = new utxolib.TransactionBuilder(networkObj);
  txb.setVersion(4);
  const expiry = (Number.isInteger(params.expiryHeight) && (params.expiryHeight as number) > 0)
    ? (params.expiryHeight as number)
    : (identityData.blockHeight + IDENTITY_EXPIRY_DELTA);
  txb.setExpiryHeight(expiry);
  txb.setVersionGroupId(0x892f2085); // Sapling version group ID

  // Output 0: Updated identity (value=0)
  txb.addOutput(idOutputScript, 0);

  // Inputs: UTXOs for fee funding
  for (const utxo of selectedUtxos) {
    const txidBuf = Buffer.from(utxo.txid, 'hex').reverse(); // txid is little-endian
    txb.addInput(txidBuf, utxo.vout, 0xffffffff, agentScript);
  }

  // Output 1: Change (input total minus fee)
  const change = totalInput - fee;
  if (change > 0) {
    txb.addOutput(agentScript, change);
  }

  // Input: Previous identity UTXO (spending the identity to update it)
  const prevIdTxid = Buffer.from(identityData.prevOutput.txid, 'hex').reverse();
  const prevIdScript = Buffer.from(identityData.prevOutput.scriptHex, 'hex');
  txb.addInput(prevIdTxid, identityData.prevOutput.vout, 0xffffffff, prevIdScript);

  // 7. Sign all inputs
  const SIGHASH_ALL = utxolib.Transaction.SIGHASH_ALL;

  // Sign UTXO inputs
  for (let i = 0; i < selectedUtxos.length; i++) {
    txb.sign(i, keyPair, undefined, SIGHASH_ALL, selectedUtxos[i].satoshis);
  }

  // Sign identity input (value=0 for identity UTXOs)
  const identityIdx = selectedUtxos.length; // identity input is after all UTXO inputs
  txb.sign(identityIdx, keyPair, undefined, SIGHASH_ALL, Math.round(identityData.prevOutput.value * SATS_PER_COIN));

  // 8. Build it, and look at what was signed before it leaves this function.
  const signedTx = txb.build().toHex();
  assertCarriedInTx(spent, signedTx, network, clearContentmultimap
    ? { movedOn: network }
    : { keys: Object.keys(additions), gone, revocationauthority, recoveryauthority });
  return signedTx;
  } finally {
    // Wipe the private scalar from memory on every exit path (mirror
    // verus-sign.ts zeroization). Best-effort — underlying libs keep copies.
    try {
      const d: any = (keyPair as any).d;
      if (d && d.words && typeof d.words.fill === 'function') d.words.fill(0);
      if (d && typeof d.toBuffer === 'function') { const b = d.toBuffer(32); if (b && b.fill) b.fill(0); }
    } catch { /* best-effort */ }
  }
}
