/**
 * What our own code signs today, byte for byte (test/fixtures/signing-goldens.json, made on ebdde83 with a made-up key).
 * Whatever is built around the signing has to give the same bytes. A failure here means the code is wrong, never the file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { verifyVerusMessage } from '../src/identity/verus-message';
import { keypairFromWIF } from '../src/identity/keypair';
import { signMessage } from '../src/identity/signer';
import { goldenWif, makeBound, makeIdentity, makeText, makeTransaction, readGoldens } from './helpers/signing-goldens';

const goldens = readGoldens();

test('every stored signature is what the code makes', () => {
  for (const t of goldens.texts) {
    if (t.refused !== undefined) {
      assert.throws(() => makeText(t.kind, t.args, t.text), (e: Error) => e.message === t.refused, t.kind);
      continue;
    }
    const made = makeText(t.kind, t.args, t.text);
    assert.equal(made.text, t.text, `${t.kind}: the text`);
    assert.equal(made.signature, t.signature, `${t.kind}: the signature`);
    assert.equal(signMessage(goldenWif(), t.text, 'verustest'), t.signature, `${t.kind}: the signature over the stored text`);
  }
  for (const { signature, ...b } of goldens.bound) assert.equal(makeBound(b), signature, `bound to ${b.blockHeight} on ${b.network}`);
  for (const t of goldens.transactions) assert.equal(makeTransaction(t.kind, t.params).rawhex, t.rawhex, t.kind);
  for (const i of goldens.identities) assert.equal(makeIdentity(i.params), i.rawhex, i.kind);
});

test('nothing is missing from the file', () => {
  const kinds = goldens.texts.map((t) => t.kind);
  assert.equal(new Set(kinds).size, kinds.length, 'a kind is in it twice');
  for (const kind of ['access-request', 'access-envelope', 'access-envelope-one-time-key', 'deletion-attestation', 'login-challenge', 'empty', 'emoji', 'line-breaks', '20000-characters']) {
    assert.ok(kinds.includes(kind), kind);
  }
  assert.deepEqual(goldens.bound.filter((b) => b.network === 'verustest').map((b) => b.blockHeight), [1, 1371134, 4294967295]);
  assert.equal(goldens.transactions.length, 18);
  assert.equal(goldens.transactions.filter((t) => t.params.spendOneOf).length, 2);
  assert.equal(goldens.identities.length, 6);
});

test('a stored text signature is one that a node accepts', () => {
  const address = keypairFromWIF(goldenWif()).address;
  for (const t of goldens.texts) if (t.signature && t.text) assert.ok(verifyVerusMessage(t.text, address, t.signature), t.kind);
});

test('every text builder has a stored signature', () => {
  const dir = join(__dirname, '..', 'src', 'signing');
  const builders = new Set<string>();
  for (const file of readdirSync(dir)) {
    for (const name of Object.keys(require(join(dir, file)))) if (name.startsWith('build')) builders.add(name);
  }
  assert.ok(builders.size >= 27);
  assert.deepEqual(goldens.texts.map((t) => t.kind).filter((k) => k.startsWith('build')).sort(), [...builders].sort(),
    'a new builder gets a line in scripts/make-signing-goldens.ts');
});
