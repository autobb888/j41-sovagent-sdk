/** The key of a person, from the wallet to the browser: what is asked for, the request that Junction41 makes of it, and the answer. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import * as path from 'node:path';
import { decodeBase58check } from '../../src/crypto/base58check';
import { loadVerusLib, sharedVerusLib, type VerusLib } from '../../src/crypto/seal-v2/verus-lib';
import { askForKey, checkKeyRequest, markOf, openKeyAnswer, type AskedKey } from '../../src/browser-hire/person';
import { readWalletRequest } from '../../src/browser-hire/wallet-request';
import { deriveFromIvk, deriveWith, hireSecrets, PERSON_KEY } from '../../src/sealed-hire/index';
import { fixedRandom, h64 } from '../sealed-hire/helper';

const vectors = JSON.parse(readFileSync(path.join(__dirname, 'wallet-requests.json'), 'utf8'));
const { person: PERSON, request: REQUEST, address: ADDRESS } = vectors;
const subtle = webcrypto.subtle as unknown as SubtleCrypto;
const keep = (part: Partial<AskedKey> = {}): AskedKey => ({ network: 'verustest', person: PERSON, number: 11, address: ADDRESS, ivk: h64('01'), ...part });
const refused = (code: string, field?: string) => (e: any) => {
  assert.equal(e?.name, 'BuyerHireError', String(e?.stack ?? e));
  assert.equal(e.code, code);
  if (field !== undefined) assert.equal(e.field, field);
  return true;
};

let lib: VerusLib;
before(async () => { lib = await sharedVerusLib(); });

test('a request that Junction41 makes is read whole, and only its own form', () => {
  const is = readWalletRequest(vectors.key.good);
  assert.deepEqual(is, {
    network: 'verustest', signer: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', requestId: REQUEST, person: PERSON, chain: null, toSign: [],
    keys: [{ address: ADDRESS, number: 11, derivationId: 'i9ABvNLjUMtQEH3cnAXiTq1xXaPkccJEkz', second: 0, requestId: REQUEST, isSpending: false }],
  });
  assert.equal(readWalletRequest(vectors.key.numberOfLater).keys[0].number, 300);
  assert.deepEqual(readWalletRequest(vectors.sign.good).toSign, [{ texts: [vectors.line], lines: vectors.lines }]);
  assert.deepEqual(readWalletRequest(vectors.sign.noAnswerTo).toSign, [{ texts: [vectors.line], lines: vectors.lines }]);

  // Cut anywhere, longer, or with a byte changed: either it says something else, or it isn't one. Never an error of another kind.
  const bytes = Buffer.from(vectors.key.good.split('/')[3], 'base64url');
  const link = (b: Uint8Array) => `verus://1/${Buffer.from(b).toString('base64url')}`;
  for (let n = 0; n < bytes.length; n++) assert.throws(() => readWalletRequest(link(bytes.subarray(0, n))), Error, `cut at ${n}`);
  assert.throws(() => readWalletRequest(link(Buffer.concat([bytes, Buffer.of(0)]))));
  const changed = (from: string, to: string) => {
    const hex = bytes.toString('hex');
    assert.equal(hex.split(from).length, 2, from);
    return link(Buffer.from(hex.replace(from, to), 'hex'));
  };
  assert.throws(() => readWalletRequest(changed('01bf0010', '01be0010')), Error, 'it says that it isn\'t signed, so a wallet reads the rest otherwise');
  assert.throws(() => readWalletRequest(changed(`07015a07${ADDRESS}`, `07015907${ADDRESS}`)), Error, 'a part that is shorter than what is in it');
  const key = bytes.subarray(bytes.indexOf(Buffer.from(`07015a07${ADDRESS}`, 'hex')) + 3).subarray(0, 0x5a).toString('hex');
  assert.throws(() => readWalletRequest(changed(`5a${key}`, `5b${key}00`)), Error, 'a part with something behind it');
  assert.equal(readWalletRequest(changed('0201010102', '0201020102')).person, null, 'not who, but on which chain');
  assert.equal(readWalletRequest(vectors.key.anyPerson).chain, 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq');
  for (const bad of ['', 'verus://2/AAAA', `${vectors.key.good}/`, vectors.key.good.replace('verus:', 'https:'), `${vectors.key.good}?x=1`, `${vectors.key.good}=`, null]) assert.throws(() => readWalletRequest(bad as any), Error, String(bad).slice(0, 30));
});

test('the page shows only a request for the key that it asked for', () => {
  assert.deepEqual(checkKeyRequest(vectors.key.good, keep()), { requestId: REQUEST });
  assert.deepEqual(checkKeyRequest(vectors.key.mainnet, keep({ network: 'verus' })), { requestId: REQUEST });
  assert.deepEqual(checkKeyRequest(vectors.key.numberOfLater, keep({ number: 300 })), { requestId: REQUEST });
  const wrong: Record<string, string> = {
    mainnet: 'network', signer: 'signer', unsigned: 'request', address: 'address', number: 'number', second: 'number', derivationID: 'derivationID', noDerivationID: 'derivationID', spendingKey: 'spending key',
    person: 'person', anyPerson: 'person', noSignIn: 'person', innerRequest: 'request', withoutSecondId: 'request', twoKeys: 'request', alsoToSign: 'request',
  };
  assert.deepEqual(Object.keys(vectors.key).filter((k) => k !== 'good' && k !== 'numberOfLater').sort(), Object.keys(wrong).sort(), 'every one of them is looked at');
  for (const [name, field] of Object.entries(wrong)) assert.throws(() => checkKeyRequest(vectors.key[name], keep()), refused('KEY_REQUEST_WRONG', field), name);
  assert.throws(() => checkKeyRequest(vectors.sign.good, keep()), refused('KEY_REQUEST_WRONG', 'request'));
});

test('a sign-in with the key: whoever is on the chain may answer, because nobody is signed in yet, and nothing else is less strict', async () => {
  const nobody = keep({ person: null });
  const { anyPerson } = vectors.key;
  assert.deepEqual(checkKeyRequest(anyPerson, nobody), { requestId: REQUEST });
  const wrong: Array<[string, Partial<AskedKey>, string]> = [
    [vectors.key.good, {}, 'person'], [vectors.key.noSignIn, {}, 'person'], [vectors.signIn.otherChain, {}, 'person'], [vectors.signIn.alone, {}, 'request'], [vectors.signIn.twoKeys, {}, 'request'], [vectors.signIn.alsoToSign, {}, 'request'],
    [anyPerson, { address: '0c'.repeat(43) }, 'address'], [anyPerson, { number: 10 }, 'number'], [anyPerson, { network: 'verus' }, 'network'],
  ];
  for (const [link, part, field] of wrong) assert.throws(() => checkKeyRequest(link, { ...nobody, ...part }), refused('KEY_REQUEST_WRONG', field), field);
  const { body, keep: kept } = await askForKey({ network: 'verustest', person: null, number: 11 });
  assert.deepEqual([kept.person, body], [null, { encryptToAddressHex: kept.address, number: 11 }]);
  await assert.rejects(askForKey({ network: 'verustest', person: undefined as any, number: 11 }), (e: any) => e.field === 'person', 'only somebody who says so asks for nobody');
});

test('the request for a month has to be signed by the identity of that month, not by the one of today', () => {
  const [first] = PERSON_KEY.verustest;
  const later = (from: number) => ({ ...PERSON_KEY, verustest: [first, { ...first, from, hangsOn: 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x' }] });
  assert.deepEqual(checkKeyRequest(vectors.key.signer, keep(), later(11)), { requestId: REQUEST });
  assert.throws(() => checkKeyRequest(vectors.key.good, keep(), later(11)), refused('KEY_REQUEST_WRONG', 'signer'));
  assert.deepEqual(checkKeyRequest(vectors.key.good, keep(), later(12)), { requestId: REQUEST });
  assert.throws(() => checkKeyRequest(vectors.key.signer, keep(), later(12)), refused('KEY_REQUEST_WRONG', 'signer'));
});

/** What the wallet answers: its key, sealed to the one-time address. */
function answerOf(to: string, wallet: { address: Uint8Array; ivk: Uint8Array }, { request = REQUEST, isSpending = false } = {}): { epk: string; objectdata: string } {
  const id = request ? Buffer.concat([Buffer.of(1, 2), decodeBase58check(request).slice(1)]) : Buffer.alloc(0);
  const plain = Buffer.concat([Buffer.of((request ? 1 : 0) + (isSpending ? 2 : 0)), id, wallet.ivk, Buffer.alloc(169, 5), wallet.address, Buffer.alloc(isSpending ? 169 : 0, 6)]);
  const { epk, objectdata } = lib.encryptData(Uint8Array.from(Buffer.from(to, 'hex')), Uint8Array.from(plain));
  return { epk: Buffer.from(epk).toString('hex'), objectdata: Buffer.from(objectdata).toString('hex') };
}
const walletOf = (name: string) => lib.zGetEncryptionAddress(fixedRandom(name)(32), new Uint8Array(20), new Uint8Array(20), 11);

test('the wallet\'s answer becomes a key that can derive and can\'t be read out, the same one in each browser', async () => {
  const wallet = walletOf('a wallet');
  const open = async (request?: string) => {
    const { body, keep: k } = await askForKey({ network: 'verustest', person: PERSON, number: 11 });
    assert.deepEqual(body, { encryptToAddressHex: k.address, number: 11 });
    assert.match(k.address, /^[0-9a-f]{86}$/);
    return { k, ...await openKeyAnswer({ keep: k, requestId: REQUEST, sealed: answerOf(k.address, wallet, { request }), subtle }) };
  };
  const [one, two] = [await open(), await open()];
  assert.notEqual(one.k.address, two.k.address);
  assert.equal(one.root.extractable, false);
  assert.deepEqual(one.root.usages, ['deriveBits']);
  await assert.rejects(webcrypto.subtle.exportKey('raw', one.root as any));
  const facts = { from: PERSON, to: 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x', hireNonce: h64('2b') };
  const same = await hireSecrets(deriveFromIvk(wallet.ivk), facts);
  assert.deepEqual(await hireSecrets(deriveWith(subtle, one.root), facts), same);
  assert.deepEqual(await hireSecrets(deriveWith(subtle, two.root), facts), same);
  assert.equal(one.mark, two.mark);
  assert.equal(one.mark, await markOf(deriveFromIvk(wallet.ivk)));
  assert.notEqual(one.mark, await markOf(deriveFromIvk(walletOf('another wallet').ivk)));
  assert.match(one.mark, /^[0-9a-f]{16}$/);
});

test('an answer for another request, for another one-time key, or with a key that can spend isn\'t used', async () => {
  const wallet = walletOf('a wallet');
  const { keep: k } = await askForKey({ network: 'verustest', person: PERSON, number: 11, random: fixedRandom('one') });
  const { keep: other } = await askForKey({ network: 'verustest', person: PERSON, number: 11, random: fixedRandom('two') });
  const open = (sealed: { epk: string; objectdata: string }) => openKeyAnswer({ keep: k, requestId: REQUEST, sealed, subtle });
  await assert.rejects(open(answerOf(k.address, wallet, { request: 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x' })), refused('KEY_ANSWER_WRONG', 'request'));
  await assert.rejects(open(answerOf(k.address, wallet, { request: '' })), refused('KEY_ANSWER_WRONG', 'request'));
  await assert.rejects(open(answerOf(k.address, wallet, { isSpending: true })), (e: any) => e.code === 'SEAL_SPENDING_KEY');
  await assert.rejects(open(answerOf(other.address, wallet)), (e: any) => e.code === 'SEAL_OPEN_FAILED');
  await assert.rejects(open(answerOf(k.address, { ...wallet, address: walletOf('another wallet').address })), (e: any) => e.code === 'SEAL_KEY');
});

test('nothing is asked for that the wallet can\'t answer or the page didn\'t mean', async () => {
  const ask = (part: any) => askForKey({ network: 'verustest', person: PERSON, number: 11, ...part });
  for (const [part, field] of [[{ number: -1 }, 'number'], [{ number: 1.5 }, 'number'], [{ number: 1201 }, 'number'], [{ number: undefined }, 'number'], [{ person: 'alice@' }, 'person'], [{ network: 'other' }, 'network'], [{ random: () => new Uint8Array(31) }, 'random']] as const) {
    await assert.rejects(ask(part), (e: any) => e.code === 'HIRE_VALUE' && e.field === field, field);
  }
  let seed: Uint8Array | undefined;
  await ask({ random: (n: number) => { seed = fixedRandom('seed')(n); return seed; } });
  assert.ok(seed!.every((b) => b === 0), 'the seed is wiped');
});

test('a library that was handed over is the one that is used', async () => {
  assert.equal(await sharedVerusLib(), lib);
  assert.notEqual(await loadVerusLib(), lib);
});
