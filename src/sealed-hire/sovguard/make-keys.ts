/**
 * Makes SovGuard's keys. This runs where SovGuard runs, or on the owner's machine, never in a program that asks.
 *
 * The secret half of the next signing key had better not lie on the server before it is used: whoever takes the server would
 * have it too.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { encodeSealPublicKey } from '../../contracts/wire';
import { generateSealKeys, type SealKeyPair } from '../../crypto/seal-v2/keys';
import { b64u, hashOf, toHex, utf8 } from '../format/bytes.js';
import { SealedHireError } from '../format/errors.js';
import { fresh, key32, type RandomBytes } from '../given';
import { ANY_SOVGUARD, isIAddress, readSigningBinding, sealingText, SEALING_DAYS, sigKeyHash, SIGNING_DAYS, SIGNING_DAYS_MAX, signingText, type KeyEntry } from './bindings';

const DAY = 86_400;
const isTime = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) < 1e10;

/** A key as SovGuard keeps it: what it serves, and its secret half (32 bytes). */
export interface KeptKey extends KeyEntry {
  secret: Uint8Array;
}

export interface NewSigningKey {
  /** 32 bytes, for SovGuard's own file. */
  secret: Uint8Array;
  /** The public half: it goes into the SDK, or into the settings of those who ask one's own SovGuard. */
  key: string;
  /** The exact text that the VerusID signs, or null for one's own SovGuard. */
  text: string | null;
  /** SHA-256 of that text: `verus signdata '{"address":"<identity>","datahash":"<this>"}'`. The `signature` in the answer is `sig`. */
  datahash: string | null;
}

/**
 * Makes the next signing key. `from`: when it starts to count, for the next one 8 days before the one in use is over. Until
 * then it can be signed at any time.
 */
export function makeSigningKey({ identity, from, days = SIGNING_DAYS, random }: { identity: string | null; from: number; days?: number; random?: RandomBytes }): NewSigningKey {
  if (identity !== null && !isIAddress(identity)) throw new SealedHireError('HIRE_VALUE', 'identity');
  if (!isTime(from)) throw new SealedHireError('HIRE_VALUE', 'from');
  if (!Number.isInteger(days) || days < 1 || days > SIGNING_DAYS_MAX) throw new SealedHireError('HIRE_VALUE', 'days');
  const secret = fresh(random, 32);
  const key = b64u(ed25519.getPublicKey(secret));
  const text = identity === null ? null : signingText({ owner: identity, epoch: from, keyHash: sigKeyHash(key), exp: from + days * DAY, from });
  return { secret, key, text, datahash: text === null ? null : hashOf(utf8(text)) };
}

export const sealingPair = (secret: Uint8Array): Promise<SealKeyPair> =>
  generateSealKeys(key32('secret', secret), { fromIAddr: ANY_SOVGUARD, toIAddr: ANY_SOVGUARD, index: 0 });

/** Makes a new sealing key, every 7 days. It counts for 8, and never longer than the signing key that vouches for it. */
export async function makeSealingKey({ signing, now, random }: { signing: KeptKey; now: number; random?: RandomBytes }): Promise<KeptKey> {
  if (!isTime(now)) throw new SealedHireError('HIRE_VALUE', 'now');
  const by = signing.binding === null ? null : readSigningBinding(signing.binding);
  if (b64u(ed25519.getPublicKey(key32('signing', signing.secret))) !== signing.key || (signing.binding !== null && (!by || now < by.from || now >= by.exp))) throw new SealedHireError('HIRE_VALUE', 'signing');
  const secret = fresh(random, 32);
  const { pub } = await sealingPair(secret);
  const binding = sealingText({
    owner: by?.owner ?? 'own', signer: sigKeyHash(signing.key), epoch: now, addr: toHex(pub.verusAddress), ekHash: hashOf(pub.ek), exp: Math.min(now + SEALING_DAYS * DAY, by?.exp ?? Infinity), from: now,
  });
  return { secret, key: encodeSealPublicKey(pub), binding, sig: b64u(ed25519.sign(utf8(binding), signing.secret)) };
}
