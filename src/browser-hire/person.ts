/**
 * The key of the person who is signed in, or who signs in with the same scan, from their wallet to this browser: what is asked for, whether the
 * request on the page asks for just that, and the answer. All of it runs in the page's worker, which gives the key to nobody. What it keeps is a key that can derive and that no
 * script can read out.
 */
import { sharedVerusLib } from '../crypto/seal-v2/verus-lib.js';
import { utf8, lp } from '../sealed-hire/format/bytes.js';
import { address } from '../sealed-hire/format/fields.js';
import { PERSON_KEY, personKeyPlace } from '../sealed-hire/format/person-key.js';
import { fresh, type RandomBytes } from '../sealed-hire/given.js';
import { deriveWith, rootKey, type Derive } from '../sealed-hire/person-key.js';
import { SealedHireError } from '../sealed-hire/format/errors.js';
import { CHAIN_OF } from '../sealed-hire/sovguard/identity-signature.js';
import { equalBytes, fromHex, toHex } from '../sovdata/bytes.js';
import { openWalletAnswer } from '../sovdata/wallet-answer.js';
import { decodeBase58check } from '../crypto/base58check.js';
import type { NetworkName } from '../identity/signature-check.js';
import { BuyerHireError } from './errors.js';
import { readWalletRequest } from './wallet-request.js';

/** The months until 2126. */
const NUMBER_MAX = 1200;
const MARK = 'j41/person-key-mark/v1';
const MARK_BYTES = 8;

/** What the worker keeps until the answer is open. `ivk` opens it: it goes nowhere else, and is deleted after that. */
export interface AskedKey {
  network: NetworkName;
  /** Null: whoever signs in with it. The caller learns who that is from the sign-in, and keeps the key as theirs. */
  person: string | null;
  number: number;
  address: string;
  ivk: string;
}

/** A new one-time key, and what goes to Junction41 for it. `number` is personKeyNumber of the time of the hire. */
export async function askForKey(p: { network: NetworkName; person: string | null; number: number; random?: RandomBytes }): Promise<{ body: { encryptToAddressHex: string; number: number }; keep: AskedKey }> {
  const { network, number } = p;
  personKeyPlace(network, number);
  if (number > NUMBER_MAX) throw new SealedHireError('HIRE_VALUE', 'number');
  const person = p.person === null ? null : address('person', p.person);
  const none = new Uint8Array(20);
  const seed = fresh(p.random, 32);
  const { address: to, ivk } = (await sharedVerusLib()).zGetEncryptionAddress(seed, none, none, 0);
  seed.fill(0);
  const keep = { network, person, number, address: toHex(to), ivk: toHex(ivk) };
  ivk.fill(0);
  return { body: { encryptToAddressHex: keep.address, number }, keep };
}

/** Whether the request in this link asks the wallet for the key that was asked for, and for nothing else. `all` is for tests. */
export function checkKeyRequest(deeplink: string, keep: AskedKey, all: typeof PERSON_KEY = PERSON_KEY): { requestId: string } {
  const wrong = (field: string) => new BuyerHireError('KEY_REQUEST_WRONG', field);
  let is;
  try { is = readWalletRequest(deeplink); } catch { throw wrong('request'); }
  const { hangsOn, derivationId } = personKeyPlace(keep.network, keep.number, all);
  if (is.network !== keep.network) throw wrong('network');
  if (is.signer !== hangsOn) throw wrong('signer');
  if (is.person !== keep.person || (keep.person === null && is.chain !== CHAIN_OF[keep.network])) throw wrong('person');
  const [key, other] = is.keys;
  if (!key || other || is.toSign.length) throw wrong('request');
  if (key.isSpending) throw wrong('spending key');
  if (key.address !== keep.address) throw wrong('address');
  if (key.number !== keep.number || key.second !== 0) throw wrong('number');
  if (key.derivationId !== derivationId) throw wrong('derivationID');
  if (key.requestId !== is.requestId) throw wrong('request');
  return { requestId: is.requestId };
}

/** Tells one wallet's key from another's, and nothing more. The same key has the same mark in every browser. */
export async function markOf(derive: Derive): Promise<string> {
  return toHex((await derive(new Uint8Array(32), lp(utf8(MARK)))).subarray(0, MARK_BYTES));
}

/**
 * Opens the wallet's answer. `requestId` is what checkKeyRequest gave for the request that was shown. `root` can't be exported, and can be
 * kept in IndexedDB. Another `mark` than before, for the same person and number, means another wallet.
 */
export async function openKeyAnswer(p: { keep: AskedKey; requestId: string; sealed: { epk: string; objectdata: string }; subtle: Pick<SubtleCrypto, 'importKey' | 'deriveBits'> }): Promise<{ root: CryptoKey; mark: string }> {
  const lib = await sharedVerusLib();
  const oneTime = fromHex(p.keep.ivk);
  let ivk: Uint8Array | null = null;
  try {
    const key = openWalletAnswer(lib, oneTime, { epk: fromHex(p.sealed.epk), objectdata: fromHex(p.sealed.objectdata) });
    ivk = key.ivk;
    if (!key.requestId || !equalBytes(key.requestId, decodeBase58check(p.requestId).slice(1))) throw new BuyerHireError('KEY_ANSWER_WRONG', 'request');
    const bytes = rootKey(ivk);
    try {
      const root = await p.subtle.importKey('raw', new Uint8Array(bytes), 'HKDF', false, ['deriveBits']);
      return { root, mark: await markOf(deriveWith(p.subtle, root)) };
    } finally {
      bytes.fill(0);
    }
  } finally {
    oneTime.fill(0);
    ivk?.fill(0);
  }
}
