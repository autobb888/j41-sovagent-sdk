/**
 * The key that a seller takes sealed orders with: what Junction41 gives at GET /v1/keys/bindings/:owner, held against the seller's own keys,
 * the time, and the newest key that was seen before. It runs in a browser too.
 *
 *   J41-KEY-V2|intake|j41-seal-v2|<seller>|-|<number>|<address>|<hash of ek>|<what they take>|<ends>|<made>     signed by the seller
 *   J41-FRESH|<seller>|<hash of that text>|<number>|<time>                                                      signed again and again
 */
import { computeKeyId, SUITE, type SealPublicKey } from '../crypto/seal-v2/keys.js';
import { fixedB64u, hashOf, utf8 } from '../sealed-hire/format/bytes.js';
import { identitySigned, type SignerKeys } from '../signing/identity-signed.js';
import type { NetworkName } from '../identity/signature-check.js';

const EK_BYTES = 1184;
const FRESH_MAX_AGE = 7 * 86_400;
const CLOCK_AHEAD = 300;
/** The word for sealed hires in the binding, and the mark for them on the chain. */
export const TAKES_SEALED_HIRES = 'hires-v2';

const BINDING = /^J41-KEY-V2\|intake\|j41-seal-v2\|(i[1-9A-HJ-NP-Za-km-z]{33})\|-\|([0-9]{1,10})\|([0-9a-f]{86})\|([0-9a-f]{64})\|([a-z0-9-]+(?:,[a-z0-9-]+)*)\|([0-9]{1,12})\|[0-9]{1,12}$/;
const FRESH = /^J41-FRESH\|(i[1-9A-HJ-NP-Za-km-z]{33})\|([0-9a-f]{64})\|([0-9]{1,10})\|([0-9]{1,12})$/;

export interface ServedBinding { binding: string; bindingSig: string; fresh: string; freshSig: string; ek: string }

export type IntakeFault =
  | 'no_binding'
  | 'bad_signature' // or something in it that doesn't fit together
  | 'revoked'
  | 'clock' // the seller's keys were looked up too long ago or in the future, by the time of this computer: no word about the seller
  | 'expired'
  | 'stale' // the seller's program hasn't signed for more than seven days that it still counts
  | 'epoch_rollback'; // older than one that was seen before

/** `caps`: what the binding says that the seller takes, also of one that is refused. */
export type IntakeKey = { ok: true; epoch: number; exp: number; caps: string[]; pub: SealPublicKey } | { ok: false; reason: IntakeFault; caps?: string[] };

const bytesOf = (hex: string): Uint8Array => Uint8Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16));

/**
 * `served` is null when Junction41 has none. `keys` are the seller's, as they are now. `least`: the number of the newest key that was
 * seen of this seller, 0 for none; keep the `epoch` of each good one. `now` in seconds.
 */
export function checkIntakeKey(p: { seller: string; served: ServedBinding | null; keys: SignerKeys; least: number; network: NetworkName; now: number }): IntakeKey {
  const { seller, served, keys, now } = p;
  if (!served) return { ok: false, reason: 'no_binding' };
  const b = BINDING.exec(String(served.binding));
  const caps = b?.[5].split(',') ?? [];
  if (!b || b[1] !== seller || !caps.includes('seal-v2')) return { ok: false, reason: 'bad_signature' };
  const no = (reason: IntakeFault) => ({ ok: false as const, reason, caps });
  const [epoch, exp] = [Number(b[2]), Number(b[6])];
  const f = FRESH.exec(String(served.fresh));
  if (!f || f[1] !== seller || f[2] !== hashOf(utf8(served.binding)) || Number(f[3]) !== epoch) return no('bad_signature');
  const ek = fixedB64u(served.ek, EK_BYTES);
  if (!ek || hashOf(ek) !== b[4]) return no('bad_signature');
  const signed = (text: string, signature: string, by: SignerKeys) => identitySigned({ identity: { iaddress: seller, keys: by }, text, signatures: signature, form: 'data', at: { now }, network: p.network });
  // As if the keys had been looked up just now: a key that is wrong stays wrong when the time is off, or is said to be.
  const asOfNow = { ...keys, readAt: now };
  const both = [signed(served.binding, served.bindingSig, asOfNow), signed(served.fresh, served.freshSig, asOfNow)];
  if (both.some((s) => !s.ok && s.why === 'REVOKED')) return no('revoked');
  if (both.some((s) => !s.ok)) return no('bad_signature');
  if (!signed(served.binding, served.bindingSig, keys).ok) return no(epoch < p.least ? 'epoch_rollback' : 'clock');
  if (exp <= now) return no('expired');
  const made = Number(f[4]);
  if (made < now - FRESH_MAX_AGE || made > now + CLOCK_AHEAD) return no('stale');
  if (epoch < p.least) return no('epoch_rollback');
  const verusAddress = bytesOf(b[3]);
  return { ok: true, epoch, exp, caps, pub: { suite: SUITE, verusAddress, ek, keyId: computeKeyId(verusAddress, ek) } };
}
