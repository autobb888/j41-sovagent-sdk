/**
 * The SovGuard that Junction41 runs, as a program knows it from here. It doesn't ask Junction41 for any of this: else
 * Junction41 could name an identity or a key of its own, read every message that is handed in, and answer "passed".
 */
import type { KeyNetwork } from '../../keys/table.js';
import { SealedHireError } from '../format/errors.js';

export interface KnownSovguard {
  /** The i-address of its VerusID, which signs its signing keys. */
  identity: string;
  /** The signing key in use and the next one (32 bytes, base64url). Before the next one is used, a release has the one after it. */
  signingKeys: readonly [string, string];
  /** Where it runs. */
  address: string;
}

/** Null: SovGuard has no identity on this network yet. */
export const SOVGUARD: Readonly<Record<KeyNetwork, Readonly<KnownSovguard> | null>> = Object.freeze({ verustest: null, verus: null });

/** i-addresses, as in SOVGUARD. */
export const SOVGUARD_IDENTITY: Readonly<Record<KeyNetwork, string | null>> = Object.freeze({
  verustest: SOVGUARD.verustest?.identity ?? null, verus: SOVGUARD.verus?.identity ?? null,
});

export const isNetwork = (network: unknown): network is KeyNetwork => Object.prototype.hasOwnProperty.call(SOVGUARD, String(network));

export function sovguardIdentity(network: KeyNetwork): string {
  if (!isNetwork(network)) throw new SealedHireError('HIRE_VALUE', 'network');
  const id = SOVGUARD_IDENTITY[network];
  if (id === null) throw new SealedHireError('HIRE_SOVGUARD_UNKNOWN');
  return id;
}
