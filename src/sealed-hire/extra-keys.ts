/**
 * Two more keys that the buyer of a hire has without another scan, one for a rented computer and one for data:
 *
 *   HKDF-SHA256(jobSecret, no salt, "j41/hire-extra/v1" ‖ its name)     each part after its length
 *
 *   ssh    the seed of the Ed25519 key that opens the computer. Its public half stands in the order (orderText)
 *   data   the seed of the address that the data is sealed to, and of the viewing key that opens it (saleKeyPair)
 *
 * A browser makes jobSecret again from the person's key, so these come out again on every device. A program that deletes jobSecret once the seller has
 * answered saves them before the order goes out. Neither leads back to jobSecret or to the other.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { hkdf } from '@noble/hashes/hkdf.js';
import { iAddressHash } from '../crypto/seal-v2/keys';
import { sharedVerusLib } from '../crypto/seal-v2/verus-lib';
import { lp, sha256, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { address } from './format/fields.js';
import { orderText } from './format/order.js';
import { sshLine } from './format/ssh.js';
import { key32 } from './given';

export const EXTRA_KEYS_VERSION = 'j41/hire-extra/v1';
export const EXTRA_KEYS = Object.freeze(['ssh', 'data'] as const);
export type ExtraKey = (typeof EXTRA_KEYS)[number];

export function extraKey(jobSecret: Uint8Array, name: ExtraKey): Uint8Array {
  if (!EXTRA_KEYS.includes(name)) throw new SealedHireError('HIRE_VALUE', 'name');
  return hkdf(sha256, key32('jobSecret', jobSecret), undefined, lp(utf8(EXTRA_KEYS_VERSION), utf8(name)), 32);
}

/** `ssh` for the text of an order. `secret` is extraKey(jobSecret, 'ssh'). */
export const sshPublicKey = (secret: Uint8Array): string => sshLine(ed25519.getPublicKey(key32('secret', secret)));

/**
 * `text` for sealHirePacket where a computer is ordered: the words of the buyer, and the public half of the key `ssh` of this very hire. The words are
 * held to their length before anything is made.
 */
export function computerOrder(note: string): (secrets: { jobSecret: Uint8Array }) => string {
  if (typeof note !== 'string') throw new SealedHireError('HIRE_VALUE', 'text');
  return ({ jobSecret }) => orderText('computer', { note, ssh: sshPublicKey(extraKey(jobSecret, 'ssh')) });
}

/** The key of one sale. `address` is `sealTo` in its terms, 43 bytes; `ivk` opens what is sealed to it, and nothing else. `from` and `to` are those of the line. */
export async function saleKeyPair(jobSecret: Uint8Array, { from, to }: { from: string; to: string }): Promise<{ address: Uint8Array; ivk: Uint8Array }> {
  const [fromId, toId] = [address('From', from), address('To', to)].map(iAddressHash);
  const seed = extraKey(jobSecret, 'data');
  try {
    const key = (await sharedVerusLib()).zGetEncryptionAddress(seed, fromId, toId, 0);
    return { address: key.address, ivk: key.ivk };
  } finally {
    seed.fill(0);
  }
}
