/**
 * API access through something that signs and shows no key, a node for example. The answer is locked with a key that is made for this one
 * envelope: who signs only signs. Older programs open it as before: test/fixtures/access-one-time-key.json was opened by 2.16.1 and 2.19.0.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import bs58check from 'bs58check';
// @ts-ignore - VerusCoin fork, no TS declarations
import { networks } from '@bitgo/utxo-lib';
import {
  buildAccessRequest, generateEphemeralKeypair, generateKeypair, localKeyHolder, mintAccessEnvelope, openAccessEnvelope, sealAccessEnvelope, signAccessRequest, verifyAccessRequest,
  type AccessEnvelope, type AccessPayload, type AccessRequest, type TextSigner,
} from '../src/index';
import { verifyVerusMessage } from '../src/identity/verus-message';
import { goldenWif, readGoldens } from './helpers/signing-goldens';

const NET = 'verustest' as const;
const SELLER_ID = 'iHTZqgCQmaPLmL1Nz6ZTw3FM9PxYYcaTto';
const seller = generateKeypair(NET);
const buyer = generateKeypair(NET);
const payload: AccessPayload = { apiKey: 'sk-made-up', endpointUrl: 'https://example.com/v1', expiresAt: new Date(Date.now() + 3600_000).toISOString(), models: ['a-model'] };

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const isEmpty = (b: Uint8Array) => b.every((x) => x === 0);
const wifOf = (key: string) => bs58check.encode(Buffer.concat([Buffer.from([networks[NET].wif]), Buffer.from(key, 'hex'), Buffer.from([1])]));
const textOf = (e: AccessEnvelope) => `J41-ACCESS-ENVELOPE|Cipher:${e.ciphertext}|IV:${e.iv}|Tag:${e.authTag}|DispPub:${e.dispatcherEphPub}|Ts:${e.timestamp}|Expires:${e.expiresAt}`;
const keysOf = (address: string) => ({ getAgent: async () => ({}), getIdentityKeys: async () => ({ iaddress: SELLER_ID, primaryAddresses: [address], minimumSignatures: 1 }) });
const open = (e: AccessEnvelope, key: Uint8Array, nonce: string, address = seller.address, now?: number) =>
  openAccessEnvelope(e, key, nonce, { client: keysOf(address), sellerVerusId: SELLER_ID, network: NET, verifyOpts: { now } });

function asked(): { request: AccessRequest; key: Uint8Array } {
  const { privateKey, publicKey } = generateEphemeralKeypair();
  return { request: buildAccessRequest(buyer.wif, SELLER_ID, publicKey, NET), key: privateKey };
}

/** How 2.16.1 and 2.19.0 open an envelope, with the functions of Node.js. */
function openedAsBefore(e: AccessEnvelope, key: Uint8Array, nonce: string, address: string): AccessPayload {
  assert.ok(verifyVerusMessage(textOf(e), address, e.dispatcherSignature), 'the seller signed the whole envelope');
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.setPrivateKey(key);
  const lock = crypto.hkdfSync('sha256', ecdh.computeSecret(Buffer.from(e.dispatcherEphPub, 'hex')), Buffer.from(nonce, 'hex'), 'j41-key-envelope-v1', 32);
  const decipher = crypto.createDecipheriv('aes-256-gcm', new Uint8Array(lock), Buffer.from(e.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(e.authTag, 'hex'));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(e.ciphertext, 'base64')), decipher.final()]).toString('utf8'));
}

interface Watched { random: Array<{ buffer: Uint8Array; was: string }>; locks: Uint8Array[]; wiped: Array<{ buffer: Uint8Array; was: string }> }

/** Runs `fn` and keeps every random buffer, every key of a cipher and every buffer that was set to zero, with what was in it. */
async function watched<T>(fn: (seen: Watched) => T | Promise<T>): Promise<{ answer: T; seen: Watched }> {
  const seen: Watched = { random: [], locks: [], wiped: [] };
  const c = require('node:crypto') as any;
  const { randomBytes, createCipheriv } = c;
  const { fill } = Uint8Array.prototype;
  c.randomBytes = (n: number) => { const buffer = randomBytes(n); seen.random.push({ buffer, was: hex(buffer) }); return buffer; };
  c.createCipheriv = (name: string, key: Uint8Array, ...rest: unknown[]) => { seen.locks.push(key); return createCipheriv(name, key, ...rest); };
  (Uint8Array.prototype as any).fill = function wipe(this: Uint8Array, ...args: [number]) {
    if (args[0] === 0 && args.length === 1) seen.wiped.push({ buffer: this, was: hex(this) });
    return fill.apply(this, args);
  };
  try {
    return { answer: await fn(seen), seen };
  } finally {
    Object.assign(c, { randomBytes, createCipheriv });
    (Uint8Array.prototype as any).fill = fill;
  }
}

test('a request signed through a signer is the one that buildAccessRequest makes', async (t) => {
  const golden = readGoldens().texts.find((x) => x.kind === 'access-request')!;
  const ephPub = Buffer.from(golden.args.ephPubHex, 'hex');
  t.mock.method(Date, 'now', () => golden.args.nowMs);
  t.mock.method(require('node:crypto'), 'randomBytes', () => Buffer.from(golden.args.randomHex, 'hex'));
  const made = await signAccessRequest(localKeyHolder(goldenWif(), NET), golden.args.sellerVerusId, ephPub);
  assert.deepEqual(made, buildAccessRequest(goldenWif(), golden.args.sellerVerusId, ephPub, NET));
  assert.equal(made.buyerSignature, golden.signature);
});

test('who has a VerusID asks in its name, so the seller finds the hire that it has', async () => {
  const BUYER_ID = 'iBfPu8MpFUCwtxPrQHvkLWGbfE6eQaMKdg';
  const { publicKey } = generateEphemeralKeypair();
  const holder = localKeyHolder(buyer.wif, NET);
  const signer = { network: NET, address: holder.address, iAddress: BUYER_ID, signMessage: holder.signMessage };
  const request = await signAccessRequest(signer, SELLER_ID, publicKey);
  assert.equal(request.buyerVerusId, BUYER_ID);
  // As Junction41 answers: an address isn't a VerusID, and has no keys there.
  const client = (address: string) => ({
    getAgent: async () => { throw new Error('404'); },
    getIdentityKeys: async (who: string) => { if (who !== BUYER_ID) throw new Error('404'); return { iaddress: BUYER_ID, primaryAddresses: [address], minimumSignatures: 1 }; },
  });
  for (const oldUntil of [null, 1]) {
    assert.equal(await verifyAccessRequest(request, client(holder.address), NET, { oldUntil }), true, `its key, ${oldUntil}`);
    assert.equal(await verifyAccessRequest(request, client(seller.address), NET, { oldUntil }), false, `another key, ${oldUntil}`);
  }
  const byKey = buildAccessRequest(buyer.wif, SELLER_ID, publicKey, NET, BUYER_ID);
  assert.equal(byKey.buyerVerusId, BUYER_ID);
  assert.equal(await verifyAccessRequest(byKey, client(holder.address), NET), true);
  assert.throws(() => buildAccessRequest(buyer.wif, SELLER_ID, publicKey, NET, 'alice@'), /i-address/);
  for (const iAddress of [undefined, '', 'alice@']) assert.equal((await signAccessRequest({ ...signer, iAddress }, SELLER_ID, publicKey)).buyerVerusId, holder.address, String(iAddress));
});

test('the buyer opens what was locked for them, and each envelope has a key of its own', async () => {
  const { request, key } = asked();
  const signer = localKeyHolder(seller.wif, NET);
  const made = [await sealAccessEnvelope(signer, request, payload), await sealAccessEnvelope(signer, request, payload),
    mintAccessEnvelope(request, seller.wif, payload, NET), mintAccessEnvelope(request, seller.wif, payload, NET)];
  for (const e of made) {
    assert.deepEqual(await open(e, key, request.nonce), payload);
    assert.deepEqual(openedAsBefore(e, key, request.nonce, seller.address), payload);
  }
  assert.equal(new Set([seller.pubkey, ...made.map((e) => e.dispatcherEphPub)]).size, 5, 'none is the seller\'s, none comes twice');
  await assert.rejects(open(made[0], asked().key, request.nonce), 'another buyer');
});

test('the signer sees one text, and is asked for nothing but its signature', async () => {
  const { request, key } = asked();
  const texts: string[] = [];
  const signer: TextSigner = { network: NET, address: seller.address, signMessage: (text) => { texts.push(text); return localKeyHolder(seller.wif, NET).signMessage(text); } };
  const e = await sealAccessEnvelope(signer, request, payload);
  assert.deepEqual(texts, [textOf(e)]);
  assert.deepEqual(await open(e, key, request.nonce), payload);
});

test('a signature by the key of the envelope says nothing about who made it', async () => {
  const { request, key } = asked();
  const { answer: e, seen } = await watched(() => sealAccessEnvelope(localKeyHolder(seller.wif, NET), request, payload));
  const once = localKeyHolder(wifOf(seen.random.find((r) => r.buffer.length === 32)!.was), NET);
  assert.equal(once.publicKey, e.dispatcherEphPub);
  const stranger = localKeyHolder(generateKeypair(NET).wif, NET);
  for (const by of [once, stranger]) {
    await assert.rejects(open({ ...e, dispatcherSignature: await by.signMessage(textOf(e)) }, key, request.nonce), /failed signature verification against the expected seller/);
  }
  const other = asked();
  const another = await sealAccessEnvelope(localKeyHolder(seller.wif, NET), other.request, payload);
  await assert.rejects(open({ ...e, dispatcherEphPub: another.dispatcherEphPub }, key, request.nonce), /failed signature verification/, 'the key is part of what is signed');
});

/** What must be gone: the one-time key, what both sides worked out, and the key of the cipher. */
function nothingLeft({ random, locks, wiped }: Watched, buyersKey: Uint8Array): void {
  const [once] = random.filter((r) => r.buffer.length === 32);
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.setPrivateKey(Buffer.from(once.was, 'hex'));
  const x = ecdh.computeSecret(publicOf(buyersKey)).toString('hex');
  assert.ok(isEmpty(once.buffer), 'where the one-time key was made');
  assert.ok(wiped.some((w) => w.was === once.was && w.buffer !== once.buffer), 'the one-time key that was used');
  assert.ok(wiped.some((w) => w.buffer.length === 65 && w.was.slice(2, 66) === x), 'the shared point');
  assert.ok(wiped.some((w) => w.was === x), 'its half that counts');
  assert.equal(locks.length, 1);
  assert.ok(isEmpty(locks[0]), 'the key of the cipher');
  for (const w of wiped) assert.ok(isEmpty(w.buffer));
}
function publicOf(key: Uint8Array): Buffer {
  const ecdh = crypto.createECDH('secp256k1');
  ecdh.setPrivateKey(key);
  return ecdh.getPublicKey();
}

test('the one-time key and what comes out of it are gone before anybody is asked to sign', async () => {
  const { request, key } = asked();
  let isAsked = 0;
  await watched((seen) => sealAccessEnvelope({
    network: NET, address: seller.address,
    signMessage: async (text) => { isAsked++; nothingLeft(seen, key); return localKeyHolder(seller.wif, NET).signMessage(text); },
  }, request, payload));
  assert.equal(isAsked, 1);
  const { seen } = await watched(() => mintAccessEnvelope(request, seller.wif, payload, NET));
  nothingLeft(seen, key);
});

test('a request with a key that is none: refused, nobody is asked to sign, and the one-time key is gone', async () => {
  const signer: TextSigner = { network: NET, address: seller.address, signMessage: async () => assert.fail('asked') };
  await watched(async (seen) => {
    await assert.rejects(sealAccessEnvelope(signer, { ...asked().request, ephemeralPubKey: '02'.padEnd(66, 'f') }, payload), (e: Error) => e.name !== 'AssertionError');
    const made = seen.random.filter((r) => r.buffer.length === 32).at(-1)!;
    assert.ok(isEmpty(made.buffer) && seen.wiped.some((w) => w.was === made.was && w.buffer !== made.buffer));
  });
});

test('whoever signs can\'t be reached: no request, no envelope, and the error is theirs', async () => {
  const away = Object.assign(new Error('The node doesn\'t answer.'), { code: 'NODE_AWAY', isSignerAway: true });
  const { request } = asked();
  for (const signMessage of [async () => { throw away; }, () => { throw away; }]) {
    const signer: TextSigner = { network: NET, address: seller.address, signMessage };
    for (const answer of [() => sealAccessEnvelope(signer, request, payload), () => signAccessRequest(signer, SELLER_ID, generateEphemeralKeypair().publicKey)]) {
      let made: Promise<unknown> | undefined;
      assert.doesNotThrow(() => { made = answer(); });
      await assert.rejects(made!, (e) => e === away);
    }
  }
});

test('an envelope that 2.16.1 and 2.19.0 opened is still opened, and a new one is made the same way', async () => {
  const kept = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'access-one-time-key.json'), 'utf8'));
  const { envelope, request, payload: inside, sellerAddress, sellerPublicKey } = kept;
  const key = crypto.createHash('sha256').update(kept.buyersKeyIsTheSha256Of).digest();
  assert.deepEqual(openedAsBefore(envelope, key, request.nonce, sellerAddress), inside);
  assert.deepEqual(await open(envelope, key, request.nonce, sellerAddress, envelope.timestamp), inside);
  assert.notEqual(envelope.dispatcherEphPub, sellerPublicKey);
  const { request: mine } = asked();
  assert.deepEqual(Object.keys(await sealAccessEnvelope(localKeyHolder(seller.wif, NET), mine, payload)).sort(), Object.keys(envelope).sort());
});
