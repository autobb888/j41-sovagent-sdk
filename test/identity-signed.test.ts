/** One answer to "has this VerusID signed this?", by rules/signatures.json, and every place of the SDK that asks says the same. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAccessEnvelopeMessage, buildAccessRequestMessage, buildRequestAccessEnvelope, canonicalBytes, generateKeypair, identitySigned, keysOfAnswer, signDatahashOffline, signMessage, verifyAccessEnvelope,
  OLD_SIGNATURES_UNTIL, verifyAccessRequest, verifyCanonicalSignatures,
} from '../src/index.js';
import { verifyIdentityMessageOffline, verifySigndataOffline } from '../src/identity/witness-verify.js';
import { verifyVerusMessage } from '../src/identity/signature-check.js';
import { coversIdentity } from '../src/sealed-hire/sovguard/identity-signature.js';

const { examples } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules', 'signatures.json'), 'utf8'));

for (const { what, says, ...asked } of examples) {
  test(`rules/signatures.json: ${what}`, () => {
    assert.deepEqual(identitySigned(asked), says === 'ok' ? { ok: true } : { ok: false, why: says });
  });
}

test('signatures that a node made, for two of two and two of three keys', () => {
  const ari = {
    iaddress: 'iG711VyeYrRLBWoH88yMQuB6XFrB6TY2Km', primaryAddresses: ['RFgbPkbeFADR2tMk6sAW9teTKtzTbWnTMT', 'RSCo6N67YCBTv6M2u8XmXbQo63EEqD148v'], minimumSignatures: 2, readAt: 1000,
  };
  const asked = {
    identity: { iaddress: ari.iaddress, keys: ari }, text: 'J41 stage 1C preflight vector', form: 'message' as const, at: { now: 1000 },
    signatures: 'AVW+FAACQR8GkBLBVGmkvnGb94oHoQUYaMfPYim0N+B+71BQNxoTUwz3/f+Fm8jHXKLStnYz2iY7hIplhExgsEYjzPEqC76dQSB9NtFNuChmCkCcN2IiwTMiJ8OX0hXJoSU5Azk5U8iPLVjegeMReVPufy909xW/D5r0phZAx2O+UUSyQI5E0kOO',
  };
  assert.deepEqual(identitySigned(asked), { ok: true });
  assert.deepEqual(identitySigned({ ...asked, at: { height: 1359445 } }), { ok: true });
  assert.deepEqual(identitySigned({ ...asked, at: { height: 1359446 } }), { ok: false, why: 'WRONG_HEIGHT' });
  assert.deepEqual(identitySigned({ ...asked, network: 'verus' }), { ok: false, why: 'TOO_FEW_KEYS' });
});

test('the check of a single key that other places use says the same, also of letters that are no base64', () => {
  let asked = 0;
  for (const { identity: { keys }, text, signatures, says } of examples) {
    if (Array.isArray(signatures) || keys.primaryAddresses.length !== 1 || !(['ok', 'TOO_FEW_KEYS'].includes(says) || /[-_]/.test(signatures))) continue;
    if (Buffer.from(signatures, 'base64').length !== 65) continue;
    assert.equal(verifyVerusMessage(text, keys.primaryAddresses[0], signatures.trim()), says === 'ok', signatures);
    asked += 1;
  }
  assert.ok(asked >= 5, String(asked));
});

test('the checks of a whole VerusID that other places use say the same', () => {
  let asked = 0;
  for (const { identity: { iaddress, keys }, text, signatures, at, says } of examples) {
    // They look at the signature alone: whose keys, revoked, and how old is asked before them.
    if (Array.isArray(signatures) || keys.iaddress !== iaddress || !['ok', 'TOO_FEW_KEYS', 'WRONG_HEIGHT'].includes(says)) continue;
    const signature = signatures.replace(/^dp1:/, '');
    const version = Buffer.from(signature, 'base64')[0];
    if (Buffer.from(signature, 'base64').length === 65) continue;
    const c = {
      signature, signerIAddress: iaddress, primaryAddresses: keys.primaryAddresses, minimumSignatures: keys.minimumSignatures, network: 'verustest' as const,
      datahashHex: createHash('sha256').update(text).digest('hex'),
    };
    const isSigned = says === 'ok';
    if (version === 1) assert.equal(verifyIdentityMessageOffline({ ...c, message: text }).verified, isSigned);
    else {
      assert.equal(verifySigndataOffline({ ...c, signatureHeight: at.height }).verified, isSigned);
      if (says !== 'WRONG_HEIGHT') assert.equal(coversIdentity(c), isSigned);
    }
    asked += 1;
  }
  assert.ok(asked >= 12, String(asked));
});

const ID = 'iG711VyeYrRLBWoH88yMQuB6XFrB6TY2Km';
const OTHER_ID = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const [A, B, NOBODY] = [0, 1, 2].map(() => generateKeypair('verustest'));

/** What a phone gives back: one signature of the whole VerusID, with every key that signed in it. */
function byPhone(text: string, signerIAddress: string, wifs: string[]): string {
  const blobs = wifs.map((wif) => Buffer.from(signDatahashOffline({ wif, signerIAddress, datahashHex: createHash('sha256').update(text).digest('hex'), blockHeight: 1390000, network: 'verustest' }), 'base64'));
  return `dp1:${Buffer.concat([blobs[0].subarray(0, 6), Buffer.from([blobs.length]), ...blobs.map((b) => b.subarray(7))]).toString('base64')}`;
}

const clientOf = (list: Array<{ address: string }>, minimumSignatures: number, more = {}) => ({
  getAgent: async () => ({}),
  getIdentityKeys: async () => ({ iaddress: ID, name: 'two@', primaryAddresses: list.map((k) => k.address), minimumSignatures, ...more }),
});

test('a request for access counts when the whole VerusID signed it', async () => {
  const now = 1766469600;
  const request = { buyerVerusId: ID, sellerVerusId: OTHER_ID, ephemeralPubKey: '02'.padEnd(66, 'a'), nonce: '0123456789abcdef0123456789abcdef', timestamp: now };
  const text = buildAccessRequestMessage(request);
  const says = (buyerSignature: string, client = clientOf([A, B], 2)) => verifyAccessRequest({ ...request, buyerSignature }, client, 'verustest', { now });
  assert.equal(await says(byPhone(text, ID, [A.wif, B.wif])), true);
  assert.equal(await says(byPhone(text, ID, [A.wif]), clientOf([A], 1)), true);
  assert.equal(await says(signMessage(A.wif, text), clientOf([A], 1)), true);
  assert.equal(await says(byPhone(text, OTHER_ID, [A.wif, B.wif])), false);
  assert.equal(await says(byPhone(`${text} `, ID, [A.wif, B.wif])), false);
  assert.equal(await says(byPhone(text, ID, [NOBODY.wif, B.wif])), false);
  assert.equal(await says(byPhone(text, ID, [A.wif, B.wif]), clientOf([A, B], 2, { iaddress: OTHER_ID })), false);
  assert.equal(await says(byPhone(text, OTHER_ID, [A.wif, B.wif]), clientOf([A, B], 2, { iaddress: OTHER_ID })), false);
});

test('an answer with a key counts when the whole VerusID signed it', async () => {
  const now = 1766469600;
  const envelope = { ciphertext: 'AAEC', iv: '0b'.repeat(12), authTag: '0c'.repeat(16), dispatcherEphPub: '02'.padEnd(66, 'a'), timestamp: now, expiresAt: new Date((now + 3600) * 1000).toISOString() };
  const text = buildAccessEnvelopeMessage(envelope);
  const says = (dispatcherSignature: string, client = clientOf([A, B], 2), seller = ID) => verifyAccessEnvelope({ ...envelope, dispatcherSignature } as never, client, seller, 'verustest', { now });
  assert.equal(await says(byPhone(text, ID, [A.wif, B.wif])), true);
  assert.equal(await says(byPhone(text, ID, [A.wif, B.wif]), undefined, 'two@'), true);
  assert.equal(await says(signMessage(A.wif, text), clientOf([A], 1)), true);
  assert.equal(await says(byPhone(text, OTHER_ID, [A.wif, B.wif])), false);
  assert.equal(await says(byPhone(text, ID, [NOBODY.wif, B.wif])), false);
});

test('there is a day on which the older signatures end', () => {
  assert.equal(OLD_SIGNATURES_UNTIL, Date.UTC(2027, 3, 1) / 1000);
});

test('after the day on which the older signatures end, what a whole VerusID or an address itself signed goes on counting', async () => {
  const now = 1766469600;
  const request = { buyerVerusId: ID, sellerVerusId: OTHER_ID, ephemeralPubKey: '02'.padEnd(66, 'a'), nonce: '0123456789abcdef0123456789abcdef', timestamp: now };
  const envelope = { ciphertext: 'AAEC', iv: '0b'.repeat(12), authTag: '0c'.repeat(16), dispatcherEphPub: '02'.padEnd(66, 'a'), timestamp: now, expiresAt: new Date((now + 3600) * 1000).toISOString() };
  const [asks, answers] = [buildAccessRequestMessage(request), buildAccessEnvelopeMessage(envelope)];
  for (const oldUntil of [null, now, now - 1]) {
    const opts = { now, oldUntil };
    const asked = (buyerSignature: string, client: ReturnType<typeof clientOf>, more = {}) => verifyAccessRequest({ ...request, ...more, buyerSignature }, client, 'verustest', opts);
    const answered = (dispatcherSignature: string, client: ReturnType<typeof clientOf>) => verifyAccessEnvelope({ ...envelope, dispatcherSignature } as never, client, ID, 'verustest', opts);
    for (const [says, text] of [[asked, asks], [answered, answers]] as const) {
      assert.equal(await says(signMessage(A.wif, text), clientOf([A], 1)), true, `one key, ${oldUntil}`);
      assert.equal(await says(signMessage(B.wif, text), clientOf([A, B], 1)), true, `one of two is enough, ${oldUntil}`);
      assert.equal(await says(byPhone(text, ID, [A.wif, B.wif]), clientOf([A, B], 2)), true, `two keys, ${oldUntil}`);
      assert.equal(await says(signMessage(NOBODY.wif, text), clientOf([A], 1)), false, `a stranger, ${oldUntil}`);
    }
    const own = { ...request, buyerVerusId: A.address };
    assert.equal(await asked(signMessage(A.wif, buildAccessRequestMessage(own)), clientOf([], 1), own), true, `an address, ${oldUntil}`);
    assert.equal(await asked(signMessage(B.wif, buildAccessRequestMessage(own)), clientOf([], 1), own), false, `another address, ${oldUntil}`);
  }
});

test('the keys of an answer that names nobody are those of the i-address that was asked for, and of no name', () => {
  const answer = { primaryAddresses: [A.address], minimumSignatures: 1 };
  assert.equal(keysOfAnswer(answer, ID, 5).iaddress, ID);
  assert.equal(keysOfAnswer(answer, 'two@', 5).iaddress, '');
  assert.equal(keysOfAnswer({ ...answer, iaddress: OTHER_ID }, ID, 5).iaddress, OTHER_ID);
  const asked = (iaddress: string) => identitySigned({ identity: { iaddress, keys: keysOfAnswer(answer, iaddress, 5) }, text: 'a', signatures: signMessage(A.wif, 'a'), form: 'step', at: { now: 5 } });
  assert.deepEqual(asked(ID), { ok: true });
  for (const name of ['two@', 'iname@', '', 'i']) assert.deepEqual(asked(name), { ok: false, why: 'WRONG_IDENTITY' }, name);
});

test('a canonical request is signed by a list of single keys, each counted once, with the keys of its buyer', async () => {
  const envelope = buildRequestAccessEnvelope({ buyerIAddress: ID, sellerIAddress: OTHER_ID, ephemeralPubKey: '02'.padEnd(66, 'a') });
  const text = canonicalBytes(envelope).toString('utf8');
  const [a, b] = [A, B].map((k) => signMessage(k.wif, text));
  const says = (signatures: string[], more = {}) => verifyCanonicalSignatures(envelope, signatures, clientOf([A, B], 2, more), 'verustest');
  assert.equal(await says([a, b]), true);
  assert.equal(await says([a, a]), false);
  assert.equal(await says([`${a}\n`, ` ${b}`]), true);
  assert.equal(await says([a, `${a}\n`]), false, 'one key in two spellings is one key');
  assert.equal(await says([a, b], { iaddress: OTHER_ID }), false);
  assert.equal(await says([a, b], { cachedAt: new Date(Date.now() - 30_000).toISOString() }), true);
  assert.equal(await says([a, b], { cachedAt: new Date(Date.now() - 3_600_000).toISOString() }), false);
});
