/**
 * The check of a signature of Verus without a node, with @noble alone, so that it runs in a browser too: signmessage of one
 * address, and signmessage and signdata of a VerusID.
 *
 * A VerusID's signature is a CIdentitySignature: version (1 or 2), in version 2 the hash type (5, SHA-256), the block height
 * (4 bytes, little-endian), a count, and for each key 65 bytes after their length. What is signed:
 *
 *   signmessage of an address    sha256(prefix ‖ sha256(length ‖ text))
 *   version 1, signmessage       sha256(prefix ‖ chain ‖ height ‖ identity ‖ sha256(length ‖ text))
 *   version 2, signdata          sha256(chain ‖ height ‖ identity ‖ prefix ‖ hash)
 *
 * The prefix is "Verus signed data:\n" after its length. It isn't Bitcoin's double hash: see src/rpc/misc.cpp of VerusCoin.
 *
 * TRUST ROOT: whose signature it has to be, and the addresses and the number of keys of that VerusID, come from the caller, never from
 * the signature. test/signature-check.test.ts holds this to @bitgo/utxo-lib, byte for byte.
 */
import { secp256k1 } from '@noble/curves/secp256k1';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { decodeBase58check } from '../crypto/base58check.js';

export type NetworkName = 'verus' | 'verustest';

/** The i-address of the chain, which is part of what is signed. */
export const CHAIN_ID: Readonly<Record<NetworkName, string>> = Object.freeze({
  verustest: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq',
  verus: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV',
});
/** The first byte of an R-address. */
const R_ADDRESS = 60;
const HASH_SHA256 = 5;
const HEX64 = /^[0-9a-f]{64}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** After its length: 1 byte below 253, else a marker and 2 or 4 bytes. */
function sized(b: Uint8Array): Uint8Array {
  const n = b.length;
  if (n > 0xffffffff) throw new Error('message too long');
  const size = n < 0xfd ? [n] : n <= 0xffff ? [0xfd, n & 255, n >>> 8] : [0xfe, n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
  return concat(Uint8Array.from(size), b);
}

const PREFIX = sized(new TextEncoder().encode('Verus signed data:\n'));
const messageHash = (message: string): Uint8Array => sha256(sized(new TextEncoder().encode(message)));
const hash160 = (b: Uint8Array): Uint8Array => ripemd160(sha256(b));
const equal = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** As Buffer.from(text, 'base64') reads it. The caller has tested the letters: one that is none would count as a / here. */
function fromBase64(text: string): Uint8Array {
  const letters = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((letters.length * 3) / 4));
  let left = 0;
  let bits = 0;
  let at = 0;
  for (const c of letters) {
    left = ((left << 6) | LETTERS.indexOf(c)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (left >> bits) & 255;
    }
  }
  return out;
}

/** The hash of the key that made this signature: a byte from 27 to 34, then r and s. Throws when there is none. */
function signerOf(signature: Uint8Array, signed: Uint8Array, isCompressed: boolean): Uint8Array {
  const head = signature[0];
  if (signature.length !== 65 || head < 27 || head > 34) throw new Error('Invalid signature parameter');
  const point = secp256k1.Signature.fromCompact(signature.subarray(1)).addRecoveryBit((head - 27) & 3).recoverPublicKey(signed);
  return hash160(point.toRawBytes(isCompressed));
}

/** What signmessage signs with the key of an address. */
export const magicHash = (message: string): Uint8Array => sha256(concat(PREFIX, messageHash(message)));

/** Whether the key of this R-address signed the text (signmessage). False for anything that can't be read. */
export function verifyVerusMessage(message: string, address: string, signatureB64: string): boolean {
  if (!message || !address || typeof signatureB64 !== 'string' || !BASE64.test(signatureB64)) return false;
  try {
    const signature = fromBase64(signatureB64);
    const signer = signerOf(signature, magicHash(message), ((signature[0] - 27) & 4) !== 0);
    return equal(signer, decodeBase58check(address).slice(-20));
  } catch {
    return false;
  }
}

/** One `signdata` signature of a VerusID over a hash. */
export interface SigndataCheck {
  /** Lowercase hex sha256 the signer passed to `signdata` as `datahash`. */
  datahashHex: string;
  /** The CIdentitySignature v2 blob, base64. */
  signature: string;
  /** The i-address of the identity that signed; bound into the signed hash. */
  signerIAddress: string;
  /** The signer's on-chain primary R-addresses and threshold (the trust root; never from the blob). */
  primaryAddresses: string[];
  minimumSignatures: number;
  /** When given, must equal the height embedded in the blob. */
  signatureHeight?: number | null;
  network: NetworkName;
}

/** One `signmessage` signature of a VerusID (version 1) over a text. */
export interface IdentityMessageCheck extends Omit<SigndataCheck, 'datahashHex'> {
  message: string;
}

export interface SignatureVerdict { verified: boolean; reason?: string }

/** A signature that was read: nothing of it is checked yet. */
export interface IdentityBlob { ok: true; version: 1 | 2; height: Uint8Array; signatures: Uint8Array[]; chain: Uint8Array; identity: Uint8Array }

/** What a signdata signature over `hash` is made with. */
export function signdataHash(network: NetworkName, identity: string, height: number, hash: Uint8Array): Uint8Array {
  const four = new Uint8Array(4);
  new DataView(four.buffer).setUint32(0, height, true);
  return boundHash({ chain: decodeBase58check(CHAIN_ID[network]).slice(1), identity: decodeBase58check(identity).slice(1), height: four }, hash);
}

const boundHash = (b: Pick<IdentityBlob, 'chain' | 'height' | 'identity'>, hash: Uint8Array): Uint8Array => sha256(concat(b.chain, b.height, b.identity, PREFIX, hash));
const failed = (e: unknown): { ok: false; reason: string } => ({ ok: false, reason: `error:${e instanceof Error ? e.message : String(e)}` });

/** Reads a signature: of this version, with one key at least, and of this block when `signatureHeight` is a number. */
export function readIdentityBlob(signature: unknown, signerIAddress: string, signatureHeight: unknown, network: NetworkName, version: 1 | 2): IdentityBlob | { ok: false; reason: string } {
  try {
    if (typeof signature !== 'string' || !BASE64.test(signature)) return { ok: false, reason: 'malformed_signature' };
    if (!Object.prototype.hasOwnProperty.call(CHAIN_ID, network)) return { ok: false, reason: 'unknown_network' };
    const blob = fromBase64(signature);
    let at = 0;
    const take = (n: number): Uint8Array => {
      if (n > blob.length - at) throw new Error('The signature is cut short');
      at += n;
      return blob.slice(at - n, at);
    };
    const [said] = take(1);
    if (said !== 1 && said !== 2) throw new Error('Unsupported version');
    if (said === 2 && take(1)[0] !== HASH_SHA256) throw new Error('Unsupported hashtype');
    const height = take(4);
    const signatures = Array.from({ length: take(1)[0] }, () => {
      const [size] = take(1);
      if (size >= 0xfd) throw new Error('Invalid signature parameter');
      return take(size);
    });
    if (said !== version) return { ok: false, reason: 'unsupported_signature_version' };
    if (signatures.length === 0) return { ok: false, reason: 'no_signatures' };
    if (typeof signatureHeight === 'number' && new DataView(height.buffer).getUint32(0, true) !== signatureHeight) return { ok: false, reason: 'height_mismatch' };
    return { ok: true, version, height, signatures, chain: decodeBase58check(CHAIN_ID[network]).slice(1), identity: decodeBase58check(signerIAddress).slice(1) };
  } catch (e) {
    return failed(e);
  }
}

/** Whether as many different keys of these as are asked for made one of the signatures. */
function enoughOf(blob: IdentityBlob, signed: Uint8Array, primaryAddresses: unknown, minimumSignatures: unknown): SignatureVerdict {
  const addresses: string[] = Array.isArray(primaryAddresses) ? primaryAddresses : [];
  if (addresses.length === 0) return { verified: false, reason: 'no_signer_addresses' };
  const minimum = typeof minimumSignatures === 'number' && minimumSignatures > 0 ? minimumSignatures : 1;
  const signers = blob.signatures.flatMap((signature) => {
    try { return [signerOf(signature, signed, true)]; } catch { return []; }
  });
  const isSigner = (address: string): boolean => {
    try {
      const raw = decodeBase58check(address);
      return raw.length === 21 && raw[0] === R_ADDRESS && signers.some((s) => equal(s, raw.subarray(1)));
    } catch { return false; }
  };
  const { size } = new Set(addresses.filter(isSigner));
  return size >= minimum ? { verified: true } : { verified: false, reason: `insufficient_signatures: ${size}/${minimum}` };
}

/** signdata over a hash. `blob` was read with version 2. */
export function checkSigndataBlob(blob: IdentityBlob, datahashHex: string, primaryAddresses: unknown, minimumSignatures: unknown): SignatureVerdict {
  if (!HEX64.test(datahashHex)) return { verified: false, reason: 'malformed_datahash' };
  const hash = Uint8Array.from({ length: 32 }, (_, i) => parseInt(datahashHex.slice(i * 2, i * 2 + 2), 16));
  return enoughOf(blob, boundHash(blob, hash), primaryAddresses, minimumSignatures);
}

/**
 * Whether a VerusID signed this hash with signdata, by at least `minimumSignatures` different keys of `primaryAddresses`. Never throws;
 * whatever isn't a genuine signature is `{ verified: false, reason }`.
 */
export function verifySigndataOffline(c: SigndataCheck): SignatureVerdict {
  const blob = readIdentityBlob(c.signature, c.signerIAddress, c.signatureHeight, c.network, 2);
  return blob.ok ? checkSigndataBlob(blob, c.datahashHex, c.primaryAddresses, c.minimumSignatures) : { verified: false, reason: blob.reason };
}

/** The same for signmessage of a VerusID over a text. Never throws. */
export function verifyIdentityMessageOffline(c: IdentityMessageCheck): SignatureVerdict {
  const blob = readIdentityBlob(c.signature, c.signerIAddress, c.signatureHeight, c.network, 1);
  if (!blob.ok) return { verified: false, reason: blob.reason };
  if (typeof c.message !== 'string') return { verified: false, reason: 'malformed_message' };
  return enoughOf(blob, sha256(concat(PREFIX, blob.chain, blob.height, blob.identity, messageHash(c.message))), c.primaryAddresses, c.minimumSignatures);
}
