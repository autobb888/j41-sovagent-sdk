/**
 * Verus message signing/verification on @noble/curves — matching the
 * Verus daemon's `signmessage`/`verifymessage` exactly.
 *
 * IMPORTANT: this is NOT the Bitcoin magic-hash construction. Verus uses a
 * different algorithm (single SHA-256, message is pre-hashed, prefix is
 * properly varint-length-prefixed). See src/rpc/misc.cpp in VerusCoin:
 *
 *     ss << strMessage;                       // varint(msg.len) || msg
 *     uint256 msgHash = ss.GetHash();          // SHA-256 (single)
 *     ss.Reset();
 *     ss << verusDataSignaturePrefix;          // varint(19) || "Verus signed data:\n"
 *     ss << msgHash;                           // raw 32 bytes
 *     finalHash = ss.GetHash();                // SHA-256 (single)
 *     pubkey.RecoverCompact(finalHash, 65-byte sig)
 *
 * Earlier SDK versions inherited bitcoinjs-message's Bitcoin-style sha256d
 * with the @bitgo/utxo-lib's wrong-length `\x15` prefix byte and were
 * cross-incompatible with verusd. Fixed here; see test/verus-message-compat.test.ts
 * for verusd-spec vectors.
 */
import { secp256k1 } from '@noble/curves/secp256k1';
import bs58check from 'bs58check';
import { magicHash } from './signature-check.js';

export { magicHash, verifyVerusMessage } from './signature-check.js';

/** Decode a WIF into { privateKey, compressed }. */
function decodeWif(wif: string): { privateKey: Uint8Array; compressed: boolean } {
  const decoded: Buffer = bs58check.decode(wif);
  if (decoded.length !== 33 && decoded.length !== 34) {
    throw new Error(`Invalid WIF length: ${decoded.length}`);
  }
  return { privateKey: new Uint8Array(decoded.slice(1, 33)), compressed: decoded.length === 34 };
}

/**
 * Sign a message in the Verus `verifymessage` format. Output is base64 of the
 * 65-byte recoverable signature: [header][r(32)][s(32)] where
 * header = recoveryId + 27 + (compressed ? 4 : 0).
 */
export function signVerusMessage(wif: string, message: string): string {
  const { privateKey, compressed } = decodeWif(wif);
  const privBuf = Buffer.from(privateKey);
  try {
    const h = magicHash(message);
    const sig = secp256k1.sign(h, privateKey, { lowS: true }); // RFC6979 deterministic + low-S
    const header = sig.recovery + 27 + (compressed ? 4 : 0);
    const out = Buffer.concat([Buffer.from([header]), Buffer.from(sig.toCompactRawBytes())]);
    return out.toString('base64');
  } finally {
    privateKey.fill(0);
    privBuf.fill(0);
  }
}
