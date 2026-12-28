/**
 * j41-seal-v2 hybrid keys: a Verus pair-scoped encryption address plus an ML-KEM-768 key,
 * both derived from one 32-byte seal secret.
 *
 * - The seal secret is fresh random bytes per intake epoch or per job. It is never a wallet or
 *   identity seed (a keystore leak must not become a funds leak).
 * - The Verus half is z_getencryptionaddress(seed = secret, fromId, toId, index): the same
 *   derivation as verusd, so a holder of the secret can re-derive it with the daemon.
 * - The ML-KEM half is keygen(d ‖ z), with d and z from HKDF under their own labels. The info
 *   binds the suite and the scope, so each scope gets its own ML-KEM key.
 */
import { ml_kem768 } from '@noble/post-quantum/ml-kem';
import { decodeBase58check } from '../base58check';
import { SealError } from './errors';
import { hkdf32, lp, sha256, utf8Bytes } from './primitives';
import { maskEncryptionIndex, sharedVerusLib } from './verus-lib';

export const SUITE = 'j41-seal-v2' as const;

/** Base58check version byte of a VerusID i-address. */
const I_ADDRESS_VERSION = 102;
const SECRET_BYTES = 32;

export interface SealPublicKey {
  suite: typeof SUITE;
  /** Sapling payment address, 43 bytes. */
  verusAddress: Uint8Array;
  /** ML-KEM-768 encapsulation key, 1,184 bytes. */
  ek: Uint8Array;
  /** sha256(lp("j41/v2/keyid", verusAddress, ek)). */
  keyId: Uint8Array;
}

export interface SealKeyPair {
  pub: SealPublicKey;
  /** Sapling incoming viewing key, 32 bytes. */
  ivk: Uint8Array;
  /** ML-KEM-768 decapsulation key, 2,400 bytes. */
  dk: Uint8Array;
}

export interface SealScope {
  fromIAddr: string;
  toIAddr: string;
  index: number;
}

/** The 20-byte identity hash inside an i-address. Anything else is SEAL_SCOPE. */
export function iAddressHash(iAddr: string): Uint8Array {
  let raw: Uint8Array;
  try {
    raw = decodeBase58check(String(iAddr));
  } catch {
    throw new SealError('SEAL_SCOPE', 'Not a valid i-address.');
  }
  if (raw.length !== 21 || raw[0] !== I_ADDRESS_VERSION) {
    throw new SealError('SEAL_SCOPE', 'Not a valid i-address.');
  }
  return raw.slice(1);
}

export function computeKeyId(verusAddress: Uint8Array, ek: Uint8Array): Uint8Array {
  return sha256(lp(utf8Bytes('j41/v2/keyid'), verusAddress, ek));
}

const EK_BYTES = 1184;
const EK_T_BYTES = 1152;
const Q = 3329;

/**
 * FIPS 203 §7.2 encapsulation-key check: 1,184 bytes, and every 12-bit coefficient of t below q.
 * Required before Encaps; @noble/post-quantum 0.4.1 does not do it.
 */
export function isValidEncapsulationKey(ek: Uint8Array): boolean {
  if (!(ek instanceof Uint8Array) || ek.length !== EK_BYTES) return false;
  for (let i = 0; i < EK_T_BYTES; i += 3) {
    const a = ek[i] | ((ek[i + 1] & 0x0f) << 8);
    const b = (ek[i + 1] >> 4) | (ek[i + 2] << 4);
    if (a >= Q || b >= Q) return false;
  }
  return true;
}

function u32be(n: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, false);
  return out;
}

export async function generateSealKeys(secret: Uint8Array, scope: SealScope): Promise<SealKeyPair> {
  if (!(secret instanceof Uint8Array) || secret.length !== SECRET_BYTES) {
    throw new SealError('SEAL_SEED', 'The seal secret must be 32 bytes.');
  }
  const fromId = iAddressHash(scope.fromIAddr);
  const toId = iAddressHash(scope.toIAddr);
  const index = maskEncryptionIndex(scope.index);
  const lib = await sharedVerusLib();
  const verus = lib.zGetEncryptionAddress(secret, fromId, toId, index);
  const info = lp(utf8Bytes(SUITE), fromId, toId, u32be(index));
  const d = hkdf32('j41/v2/mlkem-seed/d', secret, info);
  const z = hkdf32('j41/v2/mlkem-seed/z', secret, info);
  const seed = new Uint8Array(64);
  seed.set(d, 0);
  seed.set(z, 32);
  const kem = ml_kem768.keygen(seed);
  seed.fill(0);
  d.fill(0);
  z.fill(0);
  return {
    pub: {
      suite: SUITE,
      verusAddress: verus.address,
      ek: kem.publicKey,
      keyId: computeKeyId(verus.address, kem.publicKey),
    },
    ivk: verus.ivk,
    dk: kem.secretKey,
  };
}
