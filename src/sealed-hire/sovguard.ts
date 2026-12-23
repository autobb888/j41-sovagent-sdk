/**
 * The VerusID of the SovGuard that Junction41 runs. It signs the key that a program seals a message for, and its answers. The
 * program knows it from here and doesn't ask Junction41 for it: else Junction41 could name an identity of its own and read
 * what is sent to it.
 */
import type { KeyNetwork } from '../keys/table.js';
import { SealedHireError } from './format/errors.js';

/** i-addresses. Null: SovGuard has no identity on this network yet. */
export const SOVGUARD_IDENTITY: Readonly<Record<KeyNetwork, string | null>> = Object.freeze({ verustest: null, verus: null });

export function sovguardIdentity(network: KeyNetwork): string {
  if (!Object.prototype.hasOwnProperty.call(SOVGUARD_IDENTITY, String(network))) throw new SealedHireError('HIRE_VALUE', 'network');
  const id = SOVGUARD_IDENTITY[network];
  if (id === null) throw new SealedHireError('HIRE_SOVGUARD_UNKNOWN');
  return id;
}
