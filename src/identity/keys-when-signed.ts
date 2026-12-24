/**
 * The keys that an identity had when it signed something, for a record that stands on chain.
 *
 * A record on chain keeps its signature for ever, its signer doesn't keep its key. Checked with the keys of today, every record from
 * before a key change looks unsigned. Checked with the keys at its own `signatureHeight` it is right again, but that height is only what
 * the signer wrote: whoever still has an old key can write an old height today. So the old keys count only for a record whose own
 * transaction was mined before they were changed. When that was says the chain, never the record.
 *
 * Only for a record that is on chain. Before one is written, its signature is checked with the keys of today.
 */
import type { IdentityHistorySnapshot } from './history.js';

/** Where the history of an identity comes from, as J41Client.getIdentityHistory gives it. */
export type IdentityHistorySource = (params: { identity: string; heightStart: number; heightEnd: number }) => Promise<{ data: { history: unknown[] } }>;

/** Says that a record is on chain, and where: it is then checked with the keys that its signer had at its `signatureHeight`. */
export interface OnChainRecord {
  /**
   * The block with the transaction that wrote the record: the `height` at which it first stands in the history of the identity that
   * has it (extractVdxfHistory). Never a number out of the record itself.
   */
  minedAt: number;
  /**
   * Your own source for the history of the signer, such as a Verus node. Without it Junction41 is asked, and only on testnet without
   * J41_PLATFORM_SIGNER: what it says about the keys of an identity is signed, what it says about its history isn't.
   */
  history?: IdentityHistorySource;
}

export type KeysWhenSigned = { ok: true; primaryAddresses: string[]; minimumSignatures: number } | { ok: false; reason: string };

/** The flag of an identity that is revoked: nobody can sign for it. */
const REVOKED = 0x8000;
/** An identity that writes often has a long history, and one that writes seldom a short one. So these last blocks are asked for first. */
const FIRST_LOOK = 10_000;

interface KeyState { height: number; primaryAddresses: string[]; minimumSignatures: number; isRevoked: boolean }

function readState(entry: unknown, signer: string): KeyState | null {
  const { height, identity: id } = (entry ?? {}) as IdentityHistorySnapshot;
  const [addresses, threshold] = [id?.primaryaddresses, id?.minimumsignatures];
  const isWhole = id?.identityaddress === signer && Number.isSafeInteger(height) && height! > 0
    && Array.isArray(addresses) && addresses.length > 0 && addresses.every((a) => typeof a === 'string')
    && Number.isSafeInteger(threshold) && (threshold as number) > 0;
  return isWhole ? { height: height!, primaryAddresses: addresses as string[], minimumSignatures: threshold as number, isRevoked: (Number(id!.flags ?? 0) & REVOKED) !== 0 } : null;
}

const sameKeys = (a: KeyState, b: KeyState): boolean => a.isRevoked === b.isRevoked && a.minimumSignatures === b.minimumSignatures
  && JSON.stringify([...a.primaryAddresses].sort()) === JSON.stringify([...b.primaryAddresses].sort());

/**
 * The keys of `signer` at `signatureHeight`, if they were still its keys when the record was mined. Anything else is `ok: false` with
 * the reason. It throws what the source of the history throws.
 */
export async function keysWhenSigned(
  signer: string,
  signatureHeight: unknown,
  { minedAt, history }: OnChainRecord,
  client: { getIdentityHistory?: IdentityHistorySource },
  network: 'verus' | 'verustest',
): Promise<KeysWhenSigned> {
  if (!Number.isSafeInteger(signatureHeight) || (signatureHeight as number) <= 0) return { ok: false, reason: 'signature_height_missing' };
  if (!Number.isSafeInteger(minedAt) || minedAt <= 0) return { ok: false, reason: 'mined_at_invalid' };
  const signedAt = signatureHeight as number;
  if (minedAt < signedAt) return { ok: false, reason: 'mined_before_signed' };
  if (!history && (network !== 'verustest' || process.env.J41_PLATFORM_SIGNER)) return { ok: false, reason: 'history_not_signed' };
  if (!history && !client.getIdentityHistory) return { ok: false, reason: 'no_history_source' };
  const ask: IdentityHistorySource = history ?? ((params) => client.getIdentityHistory!(params));

  const recent = Math.max(0, signedAt - FIRST_LOOK);
  for (const heightStart of recent > 0 ? [recent, 0] : [0]) {
    const entries = (await ask({ identity: signer, heightStart, heightEnd: minedAt }))?.data?.history;
    if (!Array.isArray(entries)) return { ok: false, reason: 'history_malformed' };
    const states: KeyState[] = [];
    for (const entry of entries) {
      const state = readState(entry, signer);
      if (!state) return { ok: false, reason: 'history_malformed' };
      states.push(state);
    }
    states.sort((a, b) => a.height - b.height);
    const then = states.filter((s) => s.height <= signedAt).pop();
    if (!then) continue;
    if (then.isRevoked) return { ok: false, reason: 'signer_revoked' };
    const isChanged = states.some((s) => s.height > signedAt && s.height <= minedAt && !sameKeys(s, then));
    return isChanged ? { ok: false, reason: 'keys_changed_before_mined' } : { ok: true, primaryAddresses: then.primaryAddresses, minimumSignatures: then.minimumSignatures };
  }
  return { ok: false, reason: 'signer_unknown_at_height' };
}
