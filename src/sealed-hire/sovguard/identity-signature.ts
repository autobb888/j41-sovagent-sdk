/**
 * Whether a VerusID signed a hash (verusd's `signdata` with a datahash): for SovGuard's own start, whose settings name the
 * identity's addresses, and for the programs that ask, which take them from the chain. verifySigndataOffline has to say the
 * same, and a test holds both to it. This one is here because the other takes a package that SovGuard and Junction41 shouldn't
 * carry.
 *
 * The signature is: version 2, hash type 5 (SHA-256), height (4 bytes, little-endian), a count, and for each key a length and
 * 65 bytes. Signed is SHA-256 over chain, height, identity, "Verus signed data:\n" after its length, and the hash.
 */
import { secp256k1 } from '@noble/curves/secp256k1';
import { ripemd160 } from '@noble/hashes/legacy.js';
import bs58check from 'bs58check';
import { concat, sha256, toHex, utf8 } from '../format/bytes.js';

export const CHAIN_OF = Object.freeze({ verustest: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', verus: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV' });
const HEAD = 7;
const EACH = 66;
const MARK = utf8('Verus signed data:\n');

export interface IdentitySigned {
  /** 64 hex digits. */
  datahashHex: string;
  /** base64. */
  signature: string;
  signerIAddress: string;
  primaryAddresses: readonly string[];
  minimumSignatures: number;
  network: keyof typeof CHAIN_OF;
}

const hash160 = (address: string): Uint8Array => Uint8Array.from(bs58check.decode(address)).slice(-20);

export function coversIdentity(c: IdentitySigned): boolean {
  try {
    const blob = Uint8Array.from(Buffer.from(c.signature, 'base64'));
    const count = blob[6];
    if (blob[0] !== 2 || blob[1] !== 5 || !(count > 0) || blob.length !== HEAD + count * EACH || !/^[0-9a-f]{64}$/.test(c.datahashHex)) return false;
    if (!Number.isInteger(c.minimumSignatures) || c.minimumSignatures < 1) return false;
    const signed = sha256(concat(
      hash160(CHAIN_OF[c.network]), blob.subarray(2, 6), hash160(c.signerIAddress), Uint8Array.of(MARK.length), MARK, Uint8Array.from(Buffer.from(c.datahashHex, 'hex')),
    ));
    const wanted = new Set(c.primaryAddresses.map((a) => toHex(hash160(a))));
    const found = new Set<string>();
    for (let i = 0; i < count; i++) {
      const at = HEAD + i * EACH;
      const [length, head] = [blob[at], blob[at + 1]];
      if (length !== 65 || head < 27 || head > 34) return false;
      const point = secp256k1.Signature.fromCompact(blob.subarray(at + 2, at + EACH)).addRecoveryBit((head - 27) & 3).recoverPublicKey(signed);
      const address = toHex(ripemd160(sha256(point.toRawBytes(true))));
      if (wanted.has(address)) found.add(address);
    }
    return found.size >= c.minimumSignatures;
  } catch {
    return false;
  }
}
