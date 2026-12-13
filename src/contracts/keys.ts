/**
 * Stage 1C: the contract key and key confirmation (stage map §3.1).
 *
 *   K_contract = HKDF-SHA256(salt "j41/v2/contract", ikm K_grant ‖ s, info lp(contractNonce, Ref))
 *   keyConfirm = HMAC-SHA256(K_contract, "j41/v2/confirm" ‖ contractNonce ‖ role)
 *
 * K_grant (32 bytes) is the buyer's, carried to the seller in the intake wrap; s (32 bytes) is the seller's, carried
 * back in the accept wrap. contractNonce and Ref are lowercase hex as they appear in the signed texts. The direction
 * keys come from deriveDirectionKeys(K_contract) (seal-v2).
 */
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha256';
import { hkdf32, lp, utf8Bytes } from '../crypto/seal-v2/primitives';

const HEX64 = /^[0-9a-f]{64}$/;

export type ContractRole = 'buyer' | 'seller';

function need32(name: string, v: Uint8Array): void {
  if (!(v instanceof Uint8Array) || v.length !== 32) throw new Error(`${name} must be 32 bytes`);
}

export function deriveContractKey(p: { kGrant: Uint8Array; s: Uint8Array; contractNonce: string; ref: string }): Uint8Array {
  need32('kGrant', p.kGrant);
  need32('s', p.s);
  if (typeof p.contractNonce !== 'string' || !HEX64.test(p.contractNonce)) throw new Error('contractNonce must be 64 lowercase hex');
  if (typeof p.ref !== 'string' || !HEX64.test(p.ref)) throw new Error('ref must be 64 lowercase hex');
  const ikm = new Uint8Array(64);
  ikm.set(p.kGrant, 0);
  ikm.set(p.s, 32);
  return hkdf32('j41/v2/contract', ikm, lp(utf8Bytes(p.contractNonce), utf8Bytes(p.ref)));
}

export function keyConfirm(kContract: Uint8Array, contractNonce: string, role: ContractRole): Uint8Array {
  need32('kContract', kContract);
  if (role !== 'buyer' && role !== 'seller') throw new Error('role must be buyer or seller');
  return hmac(sha256, kContract, utf8Bytes(`j41/v2/confirm${contractNonce}${role}`));
}
