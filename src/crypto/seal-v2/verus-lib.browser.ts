/**
 * verus-lib.ts for a browser. Nothing is loaded here: the page takes the library's file, holds it against its hash
 * (VERUS_LIB_SHA256), starts it behind the checks of src/sovdata/verus-raw.ts, and hands it over once with useVerusLib.
 *
 * Whoever bundles this package for a browser gets this file in place of the other one ("browser" in package.json).
 */
import { SealError } from './errors';
import type { VerusLib } from '../../sovdata/verus-raw';

export { maskEncryptionIndex, type RawVerusLib, type VerusLib } from '../../sovdata/verus-raw';

let given: VerusLib | undefined;

export function useVerusLib(lib: VerusLib): void {
  given = lib;
}

export async function sharedVerusLib(): Promise<VerusLib> {
  if (!given) throw new SealError('SEAL_LIB', 'The Verus library isn\'t there yet: hand it over with useVerusLib first.');
  return given;
}
