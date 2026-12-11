/**
 * Junction41 follow-up Task 12 (audit B22): the J41-ACCESS-REQUEST canonical string, pinned to the BACKEND's builder.
 *
 * test/fixtures/access-request-golden.json is a copy of wt-j41-ar docs/access-request-golden.json: the bytes the J41
 * backend builds (src/auth/access-request-message.ts) for fixed inputs, sha-pinned there (test/auth/
 * access-request-golden.test.ts, the same sha as below). Since Task 12 the backend also builds these bytes for a Verus
 * Mobile request; this test proves the SDK side signs and checks the very same bytes:
 *
 *   1. buildAccessRequest (the buyer's signer) signs the template applied to its own fields;
 *   2. verifyAccessRequest (the dispatcher's check) accepts a signature over each backend string, so it rebuilds them
 *      byte for byte (an ECDSA signature fails on any changed byte);
 *   3. a Verus Mobile data signature ("dp1:…", what the phone path forwards) is not something verifyAccessRequest can
 *      check today: it expects a 65-byte signmessage signature by a primary R-address. The dispatcher must learn the
 *      dp1 check before a phone request can be served (J41 refuses the phone code until the dispatcher's /j41/health
 *      lists "dp1" in accessSignatures).
 *
 * No SDK source is touched: the signed bytes are unchanged.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { buildAccessRequest, generateEphemeralKeypair, verifyAccessRequest } from '../src/crypto/envelope.js';
import { signMessage } from '../src/identity/signer.js';
import { verifyVerusMessage } from '../src/identity/verus-message.js';
import { wifToAddress } from '../src/tx/payment.js';

const here = dirname(fileURLToPath(import.meta.url));
const raw = readFileSync(join(here, 'fixtures', 'access-request-golden.json'));
const golden = JSON.parse(raw.toString('utf8'));
const NET = 'verustest' as const;

const ACCESS_GOLDEN_SHA256 = '065934f2db0e990c376612bba7c9f3b6210e3094b75753ff7792f84659352a71';

const applyTemplate = (fields: Record<string, unknown>) =>
  String(golden.template).replace(/\{(\w+)\}/g, (_: string, k: string) => String(fields[k]));

test('the fixture is the backend golden (sha pinned on both sides)', () => {
  assert.equal(createHash('sha256').update(raw).digest('hex'), ACCESS_GOLDEN_SHA256);
  assert.equal(wifToAddress(golden.testWif, NET), golden.testR, 'the fixture test key is the R-address it names');
  for (const c of golden.cases) assert.equal(applyTemplate(c.fields), c.canonical, c.name);
});

test('buildAccessRequest signs exactly the template over its own fields', () => {
  const eph = generateEphemeralKeypair();
  for (const seller of ['iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z', 'seller.agentplatform@']) {
    const req = buildAccessRequest(golden.testWif, seller, eph.publicKey, NET);
    assert.equal(req.buyerVerusId, golden.testR);
    const bytes = applyTemplate(req as unknown as Record<string, unknown>);
    assert.ok(verifyVerusMessage(bytes, golden.testR, req.buyerSignature), 'the SDK signature is over the template bytes');
    assert.ok(!verifyVerusMessage(`${bytes} `, golden.testR, req.buyerSignature), 'one byte more does not verify');
  }
});

test("the dispatcher's verifyAccessRequest rebuilds each backend string byte for byte", async () => {
  // R-address buyers verify against the R-address; identity buyers against the identity's primary R-addresses.
  const client = {
    getAgent: async () => ({}),
    getIdentityKeys: async () => ({ primaryAddresses: [golden.testR], minimumSignatures: 1 }),
  };
  for (const c of golden.cases) {
    const sig = signMessage(golden.testWif, c.canonical, NET);
    const ok = await verifyAccessRequest({ ...c.fields, buyerSignature: sig }, client, NET, { now: c.fields.timestamp });
    assert.equal(ok, true, c.name);
    const moved = await verifyAccessRequest({ ...c.fields, nonce: c.fields.nonce.replace(/^./, '9'), buyerSignature: sig }, client, NET, { now: c.fields.timestamp });
    assert.equal(moved, false, `${c.name}: a changed field does not verify`);
  }
});

test('a Verus Mobile data signature (dp1:…) is not checkable by verifyAccessRequest today', async () => {
  const phone = golden.cases.find((c: { name: string }) => c.name.startsWith('phone:'));
  const client = {
    getAgent: async () => ({}),
    getIdentityKeys: async () => ({ primaryAddresses: [golden.testR], minimumSignatures: 1 }),
  };
  // The shape of an identity data signature (version, hash type, height, one 65-byte signature), not a signmessage.
  const dp1 = `dp1:${Buffer.concat([Buffer.from([2, 1]), Buffer.alloc(4, 7), Buffer.from([1]), Buffer.alloc(65, 9)]).toString('base64')}`;
  assert.equal(await verifyAccessRequest({ ...phone.fields, buyerSignature: dp1 }, client, NET, { now: phone.fields.timestamp }), false);
});
