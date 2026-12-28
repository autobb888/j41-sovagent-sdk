/**
 * The three secrets of a buyer's hire, made from one key of their wallet and from what stands in the hire's line. So a browser
 * keeps nothing of a hire: the same scan on another computer opens it there.
 *
 *   root   = HKDF(key of the wallet, "j41/person-key/v1")
 *   secret = HKDF(root, HireNonce, "j41/hire-secrets/v1" ‖ "buyer" ‖ From ‖ To ‖ its name)     each part after its length
 *
 * rules/person-key.json has examples. In a browser the root is a key that can't be read out, so everything here takes a
 * function that derives, never the bytes.
 */
import { hkdf } from '@noble/hashes/hkdf.js';
import { isHash, lp, sha256, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { address } from './format/fields.js';
import { key32 } from './given';
import type { BuyerSecrets } from './packet';

/** 32 bytes out of the root, HKDF-SHA256. */
export type Derive = (salt: Uint8Array, info: Uint8Array) => Promise<Uint8Array>;

export const ROOT_SALT = 'j41/person-key/v1';
export const SECRETS_VERSION = 'j41/hire-secrets/v1';
const BYTES = 32;

/** What the browser puts into a key that can't be read out. Wipe it after that. */
export function rootKey(ivk: Uint8Array): Uint8Array {
  if (!key32('ivk', ivk).some((b) => b !== 0)) throw new SealedHireError('HIRE_VALUE', 'ivk');
  return hkdf(sha256, ivk, utf8(ROOT_SALT), undefined, BYTES);
}

/** For a program without WebCrypto. It holds the root as bytes. */
export function deriveFromIvk(ivk: Uint8Array): Derive {
  const root = rootKey(ivk);
  return async (salt, info) => hkdf(sha256, root, salt, info, BYTES);
}

/** For a browser: `root` is an HKDF key with the one use deriveBits. */
export function deriveWith(subtle: Pick<SubtleCrypto, 'deriveBits'>, root: CryptoKey): Derive {
  return async (salt, info) => new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(salt), info: new Uint8Array(info) }, root, BYTES * 8));
}

/** `from`, `to` and `hireNonce` are those of the line. */
export async function hireSecrets(derive: Derive, { from, to, hireNonce }: { from: string; to: string; hireNonce: string }): Promise<BuyerSecrets> {
  if (!isHash(hireNonce)) throw new SealedHireError('HIRE_VALUE', 'hireNonce');
  const salt = Uint8Array.from({ length: BYTES }, (_, i) => parseInt(hireNonce.slice(i * 2, i * 2 + 2), 16));
  const who = [SECRETS_VERSION, 'buyer', address('From', from), address('To', to)];
  const one = async (name: string): Promise<Uint8Array> => key32('derive', await derive(salt, lp(...[...who, name].map(utf8))));
  const secrets = { kHire: await one('kHire'), jobSecret: await one('jobSecret'), signSecret: await one('signSecret') };
  // kHire goes to the seller. Were another one the same, they could sign as the buyer.
  if (new Set(Object.values(secrets).map(String)).size !== 3) throw new SealedHireError('HIRE_VALUE', 'derive');
  return secrets;
}
