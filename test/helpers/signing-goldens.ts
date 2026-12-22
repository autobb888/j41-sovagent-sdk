/**
 * The calls behind test/fixtures/signing-goldens.json: scripts/make-signing-goldens.ts made the file with them on the
 * code of ebdde83, and test/signing-goldens.test.ts makes every entry again. The stored signatures are never made again:
 * if one no longer comes out, the code is wrong.
 */
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import bs58check from 'bs58check';
// @ts-ignore - VerusCoin fork, no TS declarations
import { networks } from '@bitgo/utxo-lib';

import { signMessage } from '../../src/identity/signer';
import { signDatahashOffline } from '../../src/identity/witness-verify';
import { buildIdentityUpdateTx } from '../../src/identity/update';
import { buildPayment, buildMultiPayment, type MultiPaymentResult } from '../../src/tx/payment';
import { buildAccessRequest, mintAccessEnvelope } from '../../src/crypto/envelope';
import { generateAttestationPayload, signAttestation } from '../../src/privacy/attestation';
import { canonicalize } from 'json-canonicalize';
import * as signing from '../../src/signing/messages';

export type Network = 'verus' | 'verustest';

/** The private key of all goldens: made up, holds nothing, and written nowhere but as this sentence. */
export const GOLDEN_KEY: Buffer = crypto.createHash('sha256').update('junction41 signing door golden key').digest();

export function goldenWif(network: Network = 'verustest'): string {
  return bs58check.encode(Buffer.concat([Buffer.from([networks[network].wif]), GOLDEN_KEY, Buffer.from([1])]));
}

export interface GoldenText { kind: string; args?: any; text: string; signature?: string; refused?: string }
export interface GoldenBound { network: Network; signerIAddress: string; datahashHex: string; blockHeight: number; signature: string }
export interface GoldenTransaction { kind: string; params: any; rawhex: string; txid: string }
export interface GoldenIdentity { kind: string; params: any; rawhex: string }
export interface Goldens { texts: GoldenText[]; bound: GoldenBound[]; transactions: GoldenTransaction[]; identities: GoldenIdentity[] }

export const GOLDENS_FILE = join(__dirname, '..', 'fixtures', 'signing-goldens.json');
export const readGoldens = (): Goldens => JSON.parse(readFileSync(GOLDENS_FILE, 'utf8'));

/** Runs `fn` with the clock and the random bytes standing still: the access texts hold both. */
function atFixed<T>(fixed: { nowMs: number; randomHex: string }, fn: () => T): T {
  const c = require('node:crypto') as typeof import('node:crypto');
  const { randomBytes } = c;
  const { now } = Date;
  Date.now = () => fixed.nowMs;
  (c as any).randomBytes = (n: number) => {
    const b = Buffer.from(fixed.randomHex, 'hex');
    if (b.length !== n) throw new Error(`fixed random bytes: ${n} asked, ${b.length} given`);
    return b;
  };
  try { return fn(); } finally { Date.now = now; (c as any).randomBytes = randomBytes; }
}

/** The text of an entry and what the code signs for it, made by the code that makes it in earnest. */
export function makeText(kind: string, args: any, text?: string): { text: string; signature: string } {
  const wif = goldenWif();
  if (kind.startsWith('build')) {
    const built = (signing as any)[kind](...args) as string;
    return { text: built, signature: signMessage(wif, built, 'verustest') };
  }
  if (kind === 'access-request') {
    const r = atFixed(args, () => buildAccessRequest(wif, args.sellerVerusId, Buffer.from(args.ephPubHex, 'hex'), 'verustest'));
    return {
      text: `J41-ACCESS-REQUEST|Buyer:${r.buyerVerusId}|Seller:${r.sellerVerusId}|EphPub:${r.ephemeralPubKey}|Nonce:${r.nonce}|Ts:${r.timestamp}`,
      signature: r.buyerSignature,
    };
  }
  if (kind === 'access-envelope') {
    const e = atFixed(args, () => mintAccessEnvelope(args.request, wif, args.payload, 'verustest'));
    return {
      text: `J41-ACCESS-ENVELOPE|Cipher:${e.ciphertext}|IV:${e.iv}|Tag:${e.authTag}|DispPub:${e.dispatcherEphPub}|Ts:${e.timestamp}|Expires:${e.expiresAt}`,
      signature: e.dispatcherSignature,
    };
  }
  if (kind.startsWith('deletion-attestation')) {
    const payload = generateAttestationPayload(args);
    return { text: canonicalize(payload), signature: signAttestation(payload, wif, 'verustest').signature };
  }
  return { text: text as string, signature: signMessage(wif, text as string, 'verustest') };
}

export function makeBound(b: Omit<GoldenBound, 'signature'>): string {
  return signDatahashOffline({ wif: goldenWif(b.network), signerIAddress: b.signerIAddress, datahashHex: b.datahashHex, blockHeight: b.blockHeight, network: b.network });
}

/** `buildMultiPayment` for a kind that starts with "multi", else `buildPayment`. */
export function makeTransaction(kind: string, params: any): MultiPaymentResult {
  const build = (kind.startsWith('multi') ? buildMultiPayment : buildPayment) as (p: any) => MultiPaymentResult;
  return build({ ...params, wif: goldenWif(params.network), returnDetails: true });
}

/**
 * What to build a stored identity update with. The one on mainnet is from before a key had the network in its name: it writes
 * testnet's old key, which an update now refuses (test/update-other-network.test.ts). Such a key can only go along with the
 * whole content, on an identity that has it. That makes the same transaction, so the stored bytes hold as they are.
 *
 * They are also from before an update paid for its content (`identityUpdateFee`): they have the fee of then.
 */
export function identityParams(given: any): any {
  const params = { fee: 10_000, ...given };
  if (params.network !== 'verus') return params;
  const { identityData, vdxfAdditions } = params;
  return { ...params, clearContentmultimap: true, identityData: { ...identityData, identity: { ...identityData.identity, contentmultimap: vdxfAdditions } } };
}

export function makeIdentity(params: any): string {
  return buildIdentityUpdateTx({ ...identityParams(params), wif: goldenWif(params.network) });
}
