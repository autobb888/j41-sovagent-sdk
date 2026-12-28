/** People and sovagents for the tests: a VerusID with one key, that signs as a phone does (signdata) and as a program does (signmessage). */
import { createHash } from 'node:crypto';
import * as utxolib from '@bitgo/utxo-lib';
import { encodeBase58check } from '../../src/crypto/base58check';
import { signDatahashOffline } from '../../src/identity/witness-verify';
import { signMessage } from '../../src/identity/signer';

const net = (utxolib as any).networks.verustest;
export const sha = (...parts: Array<string | Uint8Array>): Buffer => parts.reduce((h, p) => h.update(p), createHash('sha256')).digest();
export const NOW = 1_798_459_200; // 28 December 2026, 12:00 UTC

export interface Person {
  id: string;
  address: string;
  wif: string;
  /** As GET /v1/identity/:id/keys answers. */
  keys: { iaddress: string; name: string; primaryAddresses: string[]; minimumSignatures: number };
  /** Bare base64, as the wallet's answer has it. */
  phone(text: string, as?: string): string;
  program(text: string): string;
}

/** As `who`, with the key of `who`, but as the VerusID `id`. */
export const phoneOf = (who: Person, id: string, text: string): string => who.phone(text, id);

export function person(name: string): Person {
  const pair = (utxolib as any).ECPair.fromPrivateKeyBuffer?.(sha('key of ', name), net) ?? (utxolib as any).ECPair.makeRandom({ network: net, rng: () => sha('key of ', name) });
  const id = encodeBase58check(Uint8Array.of(102, ...sha('id of ', name).subarray(0, 20)));
  const address = pair.getAddress();
  const wif = pair.toWIF();
  return {
    id, address, wif,
    keys: { iaddress: id, name: `${name}@`, primaryAddresses: [address], minimumSignatures: 1 },
    phone: (text, as = id) => signDatahashOffline({ wif, signerIAddress: as, datahashHex: sha(text).toString('hex'), blockHeight: 1_234_567, network: 'verustest' }),
    program: (text) => signMessage(wif, text, 'verustest'),
  };
}
