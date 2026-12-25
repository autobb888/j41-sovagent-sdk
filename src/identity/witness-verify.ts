/**
 * Offline (daemon-less) verification of a platform job-record witness signature.
 *
 * The witness signature is a CIdentitySignature v2 blob (base64, starts `Ag…`)
 * produced by VerusID `signdata`. It does NOT sign `sha256(JCS(record))`
 * directly: VerusID binds the signing block height + a data prefix into the
 * actually-signed hash. This module reconstructs that height/prefix-bound hash
 * exactly the way the daemon does and verifies it with `@bitgo/utxo-lib`'s
 * `IdentitySignature.verifyHashOffline`, so verification is pure-JS and needs no
 * verusd.
 *
 * The bound hash (CIdentitySignature v2, hashType SHA256) is:
 *
 *   sha256( chainId || heightLE(4) || identity || varslice("Verus signed data:\n") || datahash )
 *
 * where `datahash = sha256(JCS(record))` is used directly as the `_msgHash`
 * (signdata over an externally supplied data hash — the daemon does NOT re-hash
 * it through the message-varslice path). This was settled empirically against
 * the golden vector: the recovered R-address matches agentplatform@'s on-chain
 * primaryAddresses only under this interpretation.
 *
 * MAINTAINER NOTE: this pairs with the DAEMON's `signdata` (signature over a hash),
 * NOT with the SDK's `signChallenge`/`signMessageOffline` (which wrap a UTF-8
 * challenge through `hashMessage`). The two constructions differ on purpose — do
 * NOT "align" this verifier with `signChallenge`; that would break it (it would
 * then recover a different, wrong address). The golden vector is the regression gate.
 *
 * TRUST ROOT: the signer's primary addresses come from `client.getIdentityKeys()`
 * (the identity's on-chain keys), never from the witness blob — so `verified:true`
 * is exactly as trustworthy as that channel. On mainnet the client enforces
 * `J41_PLATFORM_SIGNER` over the getIdentityKeys response; on testnet it is trusted.
 * WHOSE signature counts is pinned: Junction41's identity of the network (platform-identity.ts), never
 * the one that the witness names. The keys are looked up by that i-address, and the answer must name it.
 * Keys are the CURRENT primaries: after a key
 * rotation, older witnesses no longer verify here, except with `onChain`: a record that is on chain already is
 * checked with the keys of its `signatureHeight`, if it was mined before they changed (keys-when-signed.ts).
 */

import * as crypto from 'crypto';
import { canonicalize } from 'json-canonicalize';
import { keysWhenSigned, type IdentityHistorySource, type OnChainRecord } from './keys-when-signed.js';
import { namesPlatform, platformIAddressOf } from './platform-identity.js';

// @ts-ignore - VerusCoin fork, no bundled types
import * as utxolib from '@bitgo/utxo-lib';

const IdentitySignature = utxolib.IdentitySignature;
const networks = utxolib.networks;
// fromBase58Check lives on the address module of the lib
// @ts-ignore
const { fromBase58Check } = require('@bitgo/utxo-lib/dist/src/address');

/** Witness record / block / response shapes (re-exported via src/index.ts). */
export interface WitnessRecord {
  amount: number;
  buyerVerusId: string;
  completedAt: string;
  currency: string;
  jobHash: string;
  schemaVersion: number;
  sellerVerusId: string;
  serviceId: string | null;
  status: string;
}

export interface WitnessBlock {
  schemaVersion: number;
  signedBy: string;
  signedByName: string;
  signature: string;
  signatureHeight: number;
  algorithm: string;
}

export interface JobWitnessResponse {
  record: WitnessRecord;
  witness: WitnessBlock;
}

/** Minimal shape of the client used by {@link verifyWitness}. */
export interface IdentityKeysResolver {
  getIdentityKeys(idOrName: string): Promise<{
    iaddress: string;
    name: string;
    primaryAddresses: string[];
    minimumSignatures: number;
    cachedAt?: string;
    platformSignature?: string;
  }>;
  /** Asked only for a record that is on chain (`onChain`). */
  getIdentityHistory?: IdentityHistorySource;
}

export type NetworkName = 'verus' | 'verustest';

/**
 * The system chain-id (VerusID "signdata" binds this into the hash).
 * Mirrors `signChallenge` in `verus-sign.ts`.
 */
const CHAIN_ID: Record<NetworkName, string> = {
  verustest: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq',
  // DEFAULT_VERUS_CHAINID — mainnet VRSC system i-address
  verus: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV',
};

const VERUS_DATA_SIGNATURE_PREFIX_STRING = 'Verus signed data:\n';

/** varint-length-prefixed encoding of a buffer (matches utxo-lib writeVarSlice for <0xfd). */
function varSlice(buf: Buffer): Buffer {
  const len = buf.length;
  if (len < 0xfd) {
    return Buffer.concat([Buffer.from([len]), buf]);
  }
  if (len <= 0xffff) {
    const head = Buffer.alloc(3);
    head.writeUInt8(0xfd, 0);
    head.writeUInt16LE(len, 1);
    return Buffer.concat([head, buf]);
  }
  const head = Buffer.alloc(5);
  head.writeUInt8(0xfe, 0);
  head.writeUInt32LE(len, 1);
  return Buffer.concat([head, buf]);
}

const PREFIX_VARSLICE = varSlice(Buffer.from(VERUS_DATA_SIGNATURE_PREFIX_STRING, 'utf-8'));

/**
 * Stage 1: canonicalize the record (JCS / RFC 8785) and sha256 it.
 * @returns lowercase hex sha256 of `canonicalize(record)`.
 */
export function jcsDatahash(record: unknown): string {
  const jcs = canonicalize(record);
  return crypto.createHash('sha256').update(Buffer.from(jcs, 'utf-8')).digest('hex');
}

/**
 * Reconstruct the CIdentitySignature v2 height/prefix-bound hash that the
 * signer actually signed for a `signdata` over `datahash`.
 */
function boundHash(
  chainIdStr: string,
  identityStr: string,
  blockHeight: number,
  datahash: Buffer,
): Buffer {
  const chainId: Buffer = Buffer.from(fromBase58Check(chainIdStr).hash);
  const identity: Buffer = Buffer.from(fromBase58Check(identityStr).hash);
  const heightBuf = Buffer.alloc(4);
  heightBuf.writeUInt32LE(blockHeight, 0);
  return crypto
    .createHash('sha256')
    .update(chainId)
    .update(heightBuf)
    .update(identity)
    .update(PREFIX_VARSLICE)
    .update(datahash)
    .digest();
}

/** The offline check of one `signdata` signature over a datahash (shared by verifyWitness and verifyAuthenticitySnapshot). */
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

type ParsedSigndata = { ok: true; idSig: any; chainIdStr: string } | { ok: false; reason: string };

/**
 * Parse a CIdentitySignature v2 blob for `signerIAddress` (no key lookup): version 2, at least one
 * signature, and the embedded height equal to `signatureHeight` when that is a number.
 */
function parseSigndata(signature: unknown, signerIAddress: string, signatureHeight: unknown, network: NetworkName, version: 1 | 2 = 2): ParsedSigndata {
  try {
    if (typeof signature !== 'string' || signature === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(signature)) {
      return { ok: false, reason: 'malformed_signature' };
    }
    const chainIdStr = CHAIN_ID[network];
    if (!chainIdStr) return { ok: false, reason: 'unknown_network' };
    const networkObj = network === 'verustest' ? networks.verustest : networks.verus;
    // fromBuffer is an *instance* method that reads version/hashType/blockHeight/signatures from
    // the buffer; chainId + identity are supplied by us (they are not serialized into the blob).
    const idSig = new IdentitySignature(networkObj);
    idSig.fromBuffer(Buffer.from(signature, 'base64'), 0, chainIdStr, signerIAddress);
    if (idSig.version !== version) return { ok: false, reason: 'unsupported_signature_version' };
    if (!idSig.signatures || idSig.signatures.length === 0) return { ok: false, reason: 'no_signatures' };
    // Cross-check the embedded block height against the witness metadata.
    if (typeof signatureHeight === 'number' && idSig.blockHeight !== signatureHeight) {
      return { ok: false, reason: 'height_mismatch' };
    }
    return { ok: true, idSig, chainIdStr };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: `error:${msg}` };
  }
}

/** Count the distinct primary addresses that signed the bound hash; verified when they reach the threshold. */
function checkParsed(
  parsed: { idSig: any; chainIdStr: string },
  datahashHex: string,
  signerIAddress: string,
  primaryAddressesIn: unknown,
  minimumSignatures: unknown,
): { verified: boolean; reason?: string } {
  try {
    if (!/^[0-9a-f]{64}$/.test(datahashHex)) return { verified: false, reason: 'malformed_datahash' };
    const primaryAddresses: string[] = Array.isArray(primaryAddressesIn) ? primaryAddressesIn : [];
    const minSigs = typeof minimumSignatures === 'number' && minimumSignatures > 0 ? minimumSignatures : 1;
    if (primaryAddresses.length === 0) {
      return { verified: false, reason: 'no_signer_addresses' };
    }

    // Reconstruct the actually-signed hash and verify each signature against
    // each primary address. verifyHashOffline(hash, signingAddress) returns an
    // array<boolean> (one per embedded signature) for the given address.
    const { idSig, chainIdStr } = parsed;
    const hash = boundHash(chainIdStr, signerIAddress, idSig.blockHeight, Buffer.from(datahashHex, 'hex'));

    // Count distinct primary addresses that produced a valid signature.
    // utxo-lib's verifyHashOffline does `console.log(e)` on a failed recovery
    // (expected for tampered inputs / non-matching addresses); silence it so a
    // legitimate `verified:false` does not spam the caller's stderr.
    const matchedAddresses = new Set<string>();
    const origConsoleLog = console.log;
    console.log = () => {};
    try {
      for (const addr of primaryAddresses) {
        const results: boolean[] = idSig.verifyHashOffline(hash, addr);
        if (Array.isArray(results) && results.some((r) => r === true)) {
          matchedAddresses.add(addr);
        }
      }
    } finally {
      console.log = origConsoleLog;
    }

    if (matchedAddresses.size >= minSigs) {
      return { verified: true };
    }
    return {
      verified: false,
      reason: `insufficient_signatures: ${matchedAddresses.size}/${minSigs}`,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { verified: false, reason: `error:${msg}` };
  }
}

/** One VerusID `signmessage` signature (a CIdentitySignature v1 blob) over a text, to check offline. */
export interface IdentityMessageCheck {
  message: string;
  /** The CIdentitySignature v1 blob, base64, as verusd's `signmessage` returns it for an identity. */
  signature: string;
  signerIAddress: string;
  /** The signer's primary R-addresses and threshold at the height checked (the trust root; never from the blob). */
  primaryAddresses: string[];
  minimumSignatures: number;
  /** When given, must equal the height embedded in the blob. */
  signatureHeight?: number | null;
  network: NetworkName;
}

/**
 * Verify an identity's `signmessage` signature offline: parse the v1 blob, check each embedded signature against
 * each primary address with utxo-lib's verifyMessageOffline, and require `minimumSignatures` distinct addresses
 * (the rule verifySigndataOffline applies). Never throws.
 */
export function verifyIdentityMessageOffline(c: IdentityMessageCheck): { verified: boolean; reason?: string } {
  const parsed = parseSigndata(c.signature, c.signerIAddress, c.signatureHeight, c.network, 1);
  if (!parsed.ok) return { verified: false, reason: parsed.reason };
  if (typeof c.message !== 'string') return { verified: false, reason: 'malformed_message' };
  const primaryAddresses: string[] = Array.isArray(c.primaryAddresses) ? c.primaryAddresses : [];
  if (primaryAddresses.length === 0) return { verified: false, reason: 'no_signer_addresses' };
  const minSigs = typeof c.minimumSignatures === 'number' && c.minimumSignatures > 0 ? c.minimumSignatures : 1;
  const matched = new Set<string>();
  const origConsoleLog = console.log;
  console.log = () => {};
  try {
    for (const addr of primaryAddresses) {
      const results: boolean[] = parsed.idSig.verifyMessageOffline(c.message, addr);
      if (Array.isArray(results) && results.some((r) => r === true)) matched.add(addr);
    }
  } catch (e) {
    return { verified: false, reason: `error:${e instanceof Error ? e.message : String(e)}` };
  } finally {
    console.log = origConsoleLog;
  }
  if (matched.size >= minSigs) return { verified: true };
  return { verified: false, reason: `insufficient_signatures: ${matched.size}/${minSigs}` };
}

/**
 * Verify one VerusID `signdata` signature over a datahash, fully offline: parse the
 * CIdentitySignature v2 blob, rebuild the height/prefix-bound hash, recover the signer of each
 * embedded signature and require at least `minimumSignatures` distinct `primaryAddresses`.
 *
 * @returns `{ verified: true }` only on a genuine match; otherwise `{ verified: false, reason }`.
 *          Never throws.
 */
export function verifySigndataOffline(c: SigndataCheck): { verified: boolean; reason?: string } {
  const parsed = parseSigndata(c.signature, c.signerIAddress, c.signatureHeight, c.network);
  if (!parsed.ok) return { verified: false, reason: parsed.reason };
  return checkParsed(parsed, c.datahashHex, c.signerIAddress, c.primaryAddresses, c.minimumSignatures);
}

/** CIdentitySignature hashType SHA256 (utxo-lib identity_signature.js; verusd reports it as hashtype 5). */
const HASH_SHA256 = 5;

/** The inputs of one offline `signdata` signature over a datahash. */
export interface SigndataSign {
  /** The signing key's WIF; one of the identity's primary addresses. */
  wif: string;
  /** The i-address of the identity that signs; bound into the signed hash. */
  signerIAddress: string;
  /** Lowercase hex sha256, the `datahash` verusd's `signdata` takes. */
  datahashHex: string;
  /** The chain height bound into the signature (verusd uses its tip); verifiers check the identity at this height. */
  blockHeight: number;
  network: NetworkName;
}

/**
 * Sign a datahash offline as verusd's `signdata {address: <identity>, datahash}` does: a CIdentitySignature v2 blob
 * (hashType SHA256) over the height/prefix-bound hash, base64. verifySigndataOffline and verusd's `verifysignature`
 * accept it. One key signs; an identity needing more signatures needs each key's blob merged (not done here).
 */
export function signDatahashOffline(s: SigndataSign): string {
  if (typeof s.datahashHex !== 'string' || !/^[0-9a-f]{64}$/.test(s.datahashHex)) throw new Error('signDatahashOffline: datahash must be 64 lowercase hex');
  if (!Number.isInteger(s.blockHeight) || s.blockHeight < 0 || s.blockHeight > 0xffffffff) throw new Error('signDatahashOffline: bad block height');
  const chainIdStr = Object.prototype.hasOwnProperty.call(CHAIN_ID, s.network) ? CHAIN_ID[s.network] : undefined;
  if (!chainIdStr) throw new Error('signDatahashOffline: unknown network');
  const networkObj = s.network === 'verustest' ? networks.verustest : networks.verus;
  const keyPair = utxolib.ECPair.fromWIF(s.wif, networkObj);
  const idSig = new IdentitySignature(networkObj, 2, HASH_SHA256, s.blockHeight, [], chainIdStr, s.signerIAddress);
  idSig.signHashOffline(boundHash(chainIdStr, s.signerIAddress, s.blockHeight, Buffer.from(s.datahashHex, 'hex')), keyPair);
  return Buffer.from(idSig.toBuffer()).toString('base64');
}

/**
 * Stage 2: cryptographically verify a platform witness signature, fully offline.
 *
 * It has to be the signature of Junction41's identity: `opts.platformIAddress`, else J41_PLATFORM_IADDRESS, else the one of the
 * network. Another signer is `signer_mismatch`, and where none of the three is known (mainnet) it is `platform_iaddress_unpinned`.
 * A witness that has the name `agentplatform@` in place of the i-address is checked against that i-address as well.
 *
 * Reconstructs the JCS datahash, parses the CIdentitySignature v2 blob, rebuilds
 * the height/prefix-bound hash, recovers the signer for each embedded signature,
 * and confirms that at least `minimumSignatures` of the identity's on-chain
 * `primaryAddresses` (from `client.getIdentityKeys`) signed it.
 *
 * With `opts.onChain` it is the keys that the signer had at `witness.signatureHeight`, for a record that stands on
 * chain. Never use that for a record that is still to be written.
 *
 * @returns `{ verified: true }` only on a genuine match; otherwise
 *          `{ verified: false, reason }`.
 */
export async function verifyWitness(
  record: WitnessRecord | unknown,
  witness: WitnessBlock,
  client: IdentityKeysResolver,
  network: NetworkName = 'verustest',
  opts: { onChain?: OnChainRecord; platformIAddress?: string } = {},
): Promise<{ verified: boolean; reason?: string }> {
  try {
    if (witness.algorithm !== 'verusid-signdata-sha256') {
      return { verified: false, reason: 'unsupported_algorithm' };
    }

    if (!Object.prototype.hasOwnProperty.call(CHAIN_ID, network)) return { verified: false, reason: 'unknown_network' };
    const signer = opts.platformIAddress ?? platformIAddressOf(network);
    if (!signer) return { verified: false, reason: 'platform_iaddress_unpinned' };
    if (!namesPlatform(witness.signedBy, signer)) return { verified: false, reason: 'signer_mismatch' };

    const datahashHex = jcsDatahash(record);

    // Parse the blob before any lookup.
    const parsed = parseSigndata(witness.signature, signer, witness.signatureHeight, network);
    if (!parsed.ok) return { verified: false, reason: parsed.reason };

    if (opts.onChain) {
      const then = await keysWhenSigned(signer, witness.signatureHeight, opts.onChain, client, network);
      return then.ok ? checkParsed(parsed, datahashHex, signer, then.primaryAddresses, then.minimumSignatures) : { verified: false, reason: then.reason };
    }

    // Resolve the signer's on-chain primary addresses + multisig threshold.
    const keys = await client.getIdentityKeys(signer);
    // The answer must be about the identity asked for: a keys response is not bound to the request, so a
    // MITM could replay another identity's genuine (platform-signed) one (Task 10 fix round 1, I-1).
    if (!keys || keys.iaddress !== signer) {
      return { verified: false, reason: 'signer_keys_mismatch' };
    }
    return checkParsed(parsed, datahashHex, signer, keys?.primaryAddresses, keys?.minimumSignatures);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { verified: false, reason: `error:${msg}` };
  }
}
