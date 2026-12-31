/**
 * Offline (daemon-less) verification of a platform job-record witness signature.
 *
 * The witness signature is a CIdentitySignature v2 blob (base64, starts `Ag…`)
 * produced by VerusID `signdata`. It does NOT sign `sha256(JCS(record))`
 * directly: VerusID binds the signing block height + a data prefix into the
 * actually-signed hash. signature-check.ts reconstructs that height/prefix-bound hash
 * exactly the way the daemon does, so verification is pure-JS and needs no verusd.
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
import { CHAIN_ID, checkSigndataBlob, readIdentityBlob, signdataHash, type NetworkName } from './signature-check.js';

export { verifyIdentityMessageOffline, verifySigndataOffline, type IdentityMessageCheck, type NetworkName, type SigndataCheck } from './signature-check.js';

// @ts-ignore - VerusCoin fork, no bundled types
import * as utxolib from '@bitgo/utxo-lib';

const IdentitySignature = utxolib.IdentitySignature;
const networks = utxolib.networks;

/** Witness record / block / response shapes (re-exported via src/index.ts). */
export interface WitnessRecord {
  /** A number in version 1, text in version 2. `readJobReceipt` gives text for both. */
  amount: number | string | null;
  buyerVerusId: string;
  completedAt: string;
  currency: string;
  jobHash: string;
  /** 2 where `offer` is there. */
  schemaVersion: number;
  sellerVerusId: string;
  serviceId: string | null;
  status: string;
  /** SHA-256 of the listing that held. Receipts from before don't have it. */
  offer?: string;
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

/**
 * Stage 1: canonicalize the record (JCS / RFC 8785) and sha256 it.
 * @returns lowercase hex sha256 of `canonicalize(record)`.
 */
export function jcsDatahash(record: unknown): string {
  const jcs = canonicalize(record);
  return crypto.createHash('sha256').update(Buffer.from(jcs, 'utf-8')).digest('hex');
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
  idSig.signHashOffline(Buffer.from(signdataHash(s.network, s.signerIAddress, s.blockHeight, Buffer.from(s.datahashHex, 'hex'))), keyPair);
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
    const blob = readIdentityBlob(witness.signature, signer, witness.signatureHeight, network, 2);
    if (!blob.ok) return { verified: false, reason: blob.reason };

    if (opts.onChain) {
      const then = await keysWhenSigned(signer, witness.signatureHeight, opts.onChain, client, network);
      return then.ok ? checkSigndataBlob(blob, datahashHex, then.primaryAddresses, then.minimumSignatures) : { verified: false, reason: then.reason };
    }

    // Resolve the signer's on-chain primary addresses + multisig threshold.
    const keys = await client.getIdentityKeys(signer);
    // The answer must be about the identity asked for: a keys response is not bound to the request, so a
    // MITM could replay another identity's genuine (platform-signed) one (Task 10 fix round 1, I-1).
    if (!keys || keys.iaddress !== signer) {
      return { verified: false, reason: 'signer_keys_mismatch' };
    }
    return checkSigndataBlob(blob, datahashHex, keys?.primaryAddresses, keys?.minimumSignatures);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { verified: false, reason: `error:${msg}` };
  }
}
