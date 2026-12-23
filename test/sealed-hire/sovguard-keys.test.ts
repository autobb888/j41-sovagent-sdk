/** Who vouches for SovGuard's keys: the VerusID for the signing key, the signing key for the sealing key. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ed25519 } from '@noble/curves/ed25519';
import bs58check from 'bs58check';
import { buildKeyBindingText } from '../../src/signing/contract-messages';
import { jcsDatahash, verifySigndataOffline } from '../../src/identity/witness-verify';
import { decodeSealPublicKey } from '../../src/contracts/wire';
import { ANY_SOVGUARD, pickKeys, readSealingBinding, readSigningBinding, sealingText, type KeyList } from '../../src/sealed-hire/sovguard/bindings';
import { coversIdentity } from '../../src/sealed-hire/sovguard/identity-signature';
import { makeSealingKey, makeSigningKey } from '../../src/sealed-hire/sovguard/make-keys';
import { changed, fixedRandom, hex, refused } from './helper';
import { DAY, GUARD_ID, identitySigns, NOW, OTHER_ID, OWNER, sealingKey, signingKey, STRANGER } from './sovguard-helper';

const sha = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex');
const pub = ({ key, binding, sig }: any) => ({ key, binding, sig });
const list = (signing: any[], sealing: any[]): KeyList => ({ v: 1, signing: signing.map(pub), sealing: sealing.map(pub) });
const signedBy = (addresses = [OWNER.address], minimumSignatures = 1) => (text: string, sig: string) =>
  verifySigndataOffline({ datahashHex: sha(text), signature: sig, signerIAddress: GUARD_ID, primaryAddresses: addresses, minimumSignatures, network: 'verustest' }).verified;

test('the next signing key: a secret, its public half, and the exact text that the VerusID signs', () => {
  const k = makeSigningKey({ identity: GUARD_ID, from: NOW, random: fixedRandom('k') });
  assert.equal(k.secret.length, 32);
  assert.equal(k.text, `J41-KEY-V2|sovguard-sig|j41-seal-v2|${GUARD_ID}|-|${NOW}|${sha(Buffer.from(k.key, 'base64url'))}|sealed-check|${NOW + 90 * DAY}|${NOW}`);
  assert.equal(k.datahash, sha(k.text!));
  assert.deepEqual(readSigningBinding(k.text!), { owner: GUARD_ID, epoch: NOW, keyHash: sha(Buffer.from(k.key, 'base64url')), exp: NOW + 90 * DAY, from: NOW });
  assert.notDeepEqual(makeSigningKey({ identity: GUARD_ID, from: NOW }).secret, makeSigningKey({ identity: GUARD_ID, from: NOW }).secret);
  // One's own SovGuard has no VerusID: its owner gives the public half to the programs, and nothing is signed.
  assert.deepEqual([makeSigningKey({ identity: null, from: NOW }).text, makeSigningKey({ identity: null, from: NOW }).datahash], [null, null]);
  for (const bad of [{ identity: 'sovguard@', from: NOW }, { identity: GUARD_ID, from: 1.5 }, { identity: GUARD_ID, from: NOW, days: 101 }, { identity: GUARD_ID, from: NOW, days: 0 }]) {
    assert.throws(() => makeSigningKey(bad as any), refused('HIRE_VALUE'));
  }
});

test('a sealing key: signed by the signing key, for a week and a day', async () => {
  const signing = signingKey('sig', NOW);
  const k = await makeSealingKey({ signing, now: NOW + DAY, random: fixedRandom('kem') });
  const { verusAddress, ek } = decodeSealPublicKey(k.key);
  // The same text as every other key binding of the suite.
  assert.equal(k.binding, buildKeyBindingText({
    kind: 'sovguard-kem', suite: 'j41-seal-v2', owner: GUARD_ID, scope: sha(Buffer.from(signing.key, 'base64url')), epoch: NOW + DAY, addr: hex(verusAddress), ekHash: sha(ek), caps: 'sealed-check',
    exp: NOW + 9 * DAY, ts: NOW + DAY,
  }));
  assert.equal(readSealingBinding(k.binding!)!.signer, sha(Buffer.from(signing.key, 'base64url')));
  // It never counts longer than the key that vouches for it.
  const late = await makeSealingKey({ signing, now: NOW + 87 * DAY });
  assert.equal(readSealingBinding(late.binding!)!.exp, NOW + 90 * DAY);
  await assert.rejects(makeSealingKey({ signing, now: NOW + 90 * DAY }), refused('HIRE_VALUE', 'signing'));
  await assert.rejects(makeSealingKey({ signing, now: NOW - 1 }), refused('HIRE_VALUE', 'signing'));
  const own = makeSigningKey({ identity: null, from: NOW, random: fixedRandom('own') });
  const forOwn = await makeSealingKey({ signing: { ...own, binding: null, sig: null }, now: NOW + 400 * DAY });
  assert.equal(readSealingBinding(forOwn.binding!)!.owner, 'own');
});

test('the address that all sealing keys are made for is nobody\'s: it comes from a text', () => {
  assert.equal(ANY_SOVGUARD, bs58check.encode(Buffer.concat([Buffer.from([102]), createHash('sha256').update('j41/v2/sovguard').digest().subarray(0, 20)])));
});

test('a binding has one form', () => {
  const text = makeSigningKey({ identity: GUARD_ID, from: NOW }).text!;
  assert.ok(readSigningBinding(text));
  for (const bad of [`${text}|x`, `${text}\n`, text.replace('V2', 'V3'), text.replace('sovguard-sig', 'sovguard-kem'), text.replace('|-|', '||'), text.replace('sealed-check', 'other'), text.replace(`|${NOW}|`, `|0${NOW}|`), '', null, {}]) {
    assert.equal(readSigningBinding(bad as any), null, String(bad));
    assert.equal(readSealingBinding(bad as any), null, String(bad));
  }
});

async function scene() {
  const now = signingKey('now', NOW - 80 * DAY);
  const next = signingKey('next', NOW - 80 * DAY + 82 * DAY);
  const old = await sealingKey('old', now, NOW - 7 * DAY - 3600);
  const fresh = await sealingKey('fresh', now, NOW - 3600);
  return { now, next, old, fresh, trust: { identity: GUARD_ID, pinned: [now.key, next.key], signedByIdentity: signedBy(), now: NOW, seen: { signing: 0, sealing: 0 } } };
}
const byHand = (binding: string, secret: Uint8Array) => ({ binding, sig: Buffer.from(ed25519.sign(Buffer.from(binding), secret)).toString('base64url') });
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e: any) {
    return e.code;
  }
  return 'taken';
};

test('the newest sealing key that is in force is taken, with the key that vouches for it', async () => {
  const s = await scene();
  const got = pickKeys(list([s.now, s.next], [s.old, s.fresh]), s.trust);
  assert.equal(got.signer, s.now.key);
  assert.deepEqual(got.sealing.ek, decodeSealPublicKey(s.fresh.key).ek);
  assert.equal(got.until, NOW - 3600 + 8 * DAY);
  assert.deepEqual(got.seen, { signing: NOW - 80 * DAY, sealing: NOW - 3600 });
  // On the day of overlap the old one still counts, for a program that has seen nothing newer.
  assert.deepEqual(pickKeys(list([s.now], [s.old]), s.trust).sealing.ek, decodeSealPublicKey(s.old.key).ek);
  // While the next signing key counts too, a sealing key of either is taken.
  const later = { ...s.trust, now: NOW + 3 * DAY };
  const byNext = await sealingKey('by next', s.next, NOW + 3 * DAY);
  assert.equal(pickKeys(list([s.now, s.next], [s.fresh, byNext]), later).signer, s.next.key);
  assert.equal(pickKeys(list([s.now, s.next], [s.fresh]), later).signer, s.now.key);
  // Entries that this program doesn't know don't stand in the way of one that is right.
  assert.equal(pickKeys(list([signingKey('a third one', NOW), s.now], [s.fresh]), s.trust).signer, s.now.key);
});

test('a sealing key that is said to last longer than the key that vouches for it ends with that one', async () => {
  const s = await scene();
  const { trust } = s;
  const b = { ...readSealingBinding(s.fresh.binding!)!, epoch: NOW + 6 * DAY, from: NOW + 6 * DAY, exp: NOW + 14 * DAY };
  const long = { key: s.fresh.key, ...byHand(sealingText(b), s.now.secret) };
  assert.equal(pickKeys(list([s.now], [long]), { ...trust, now: NOW + 7 * DAY }).until, NOW + 10 * DAY);
});

test('half of a sealing key swapped is a swapped key', async () => {
  const s = await scene();
  const other = await sealingKey('other', s.now, NOW - 3600);
  const [mine, theirs] = [s.fresh, other].map((k) => Buffer.from(k.key, 'base64url'));
  for (const key of [Buffer.concat([theirs.subarray(0, 43), mine.subarray(43)]), Buffer.concat([mine.subarray(0, 43), theirs.subarray(43)])]) {
    assert.equal(code(() => pickKeys(list([s.now], [{ ...s.fresh, key: key.toString('base64url') }]), s.trust)), 'keys_signature');
  }
});

test('a swapped, foreign or unsigned key is refused, each with its reason', async () => {
  const s = await scene();
  const { trust } = s;
  const evil = signingKey('evil', NOW - DAY);
  const byEvil = await sealingKey('by evil', evil, NOW - 3600);
  const other = await sealingKey('other', s.now, NOW - 3600);
  const no = (l: any, t = trust) => code(() => pickKeys(l, t));
  // Junction41 names a key of its own, even one that the identity signed: the program has the keys fixed.
  assert.equal(no(list([evil], [byEvil])), 'keys_unknown');
  // The sealing key is swapped under a right binding, or its binding is changed, or it is signed by somebody else.
  assert.equal(no(list([s.now], [{ ...s.fresh, key: other.key }])), 'keys_signature');
  assert.equal(no(list([s.now], [{ ...s.fresh, binding: s.fresh.binding!.replace(`|${NOW - 3600 + 8 * DAY}|`, `|${NOW - 3600 + 8 * DAY - 1}|`) }])), 'keys_signature');
  assert.equal(no(list([s.now], [{ ...s.fresh, sig: byEvil.sig }])), 'keys_signature');
  assert.equal(no(list([s.now], [byEvil])), 'keys_signature');
  // The right key, but the identity's signature is missing, is over something else, or comes from another key or identity.
  assert.equal(no(list([{ ...s.now, sig: evil.sig }], [s.fresh])), 'keys_signature');
  assert.equal(no(list([{ ...s.now, sig: null }], [s.fresh])), 'keys_form');
  assert.equal(no(list([{ ...s.now, sig: identitySigns(s.now.binding!, STRANGER.wif) }], [s.fresh])), 'keys_signature');
  assert.equal(no(list([{ ...s.now, sig: identitySigns(s.now.binding!, OWNER.wif, OTHER_ID) }], [s.fresh])), 'keys_signature');
  assert.equal(no(list([{ ...s.now, binding: evil.binding, sig: evil.sig }], [s.fresh])), 'keys_signature');
  // The identity has another key now, or needs two: that is how a signing key is withdrawn.
  assert.equal(no(list([s.now], [s.fresh]), { ...trust, signedByIdentity: signedBy([STRANGER.address]) }), 'keys_signature');
  assert.equal(no(list([s.now], [s.fresh]), { ...trust, signedByIdentity: signedBy([OWNER.address, STRANGER.address], 2) }), 'keys_signature');
  const foreign = makeSigningKey({ identity: OTHER_ID, from: NOW - 80 * DAY, random: fixedRandom('now') });
  assert.equal(foreign.key, s.now.key);
  assert.equal(no(list([{ key: foreign.key, binding: foreign.text, sig: identitySigns(foreign.text!, OWNER.wif) }], [s.fresh])), 'keys_signature');
});

test('a key that is over, not yet in force, or older than one seen before is refused', async () => {
  const s = await scene();
  const l = list([s.now, s.next], [s.old, s.fresh]);
  const at = (now: number, seen = s.trust.seen, keys = l) => code(() => pickKeys(keys, { ...s.trust, now, seen }));
  assert.equal(at(NOW + 7 * DAY), 'taken');
  assert.equal(at(NOW - 3600 + 8 * DAY - 1), 'taken');
  assert.equal(at(NOW - 3600 + 8 * DAY), 'keys_over');
  assert.equal(at(NOW + 10 * DAY), 'keys_over');
  assert.equal(at(NOW - 81 * DAY), 'keys_over');
  // An old one served again: the program has seen a newer one.
  const seen = pickKeys(l, s.trust).seen;
  assert.equal(at(NOW, seen), 'taken');
  assert.equal(at(NOW, seen, list([s.now], [s.old])), 'keys_old');
  assert.equal(at(NOW, { signing: NOW - 79 * DAY, sealing: 0 }), 'keys_old');
  // The signing key is over, although a sealing key under it isn't.
  const short = signingKey('now', NOW - 80 * DAY, 80);
  const under = { ...(await sealingKey('fresh', s.now, NOW - 3600)) };
  assert.equal(at(NOW, undefined, list([short], [under])), 'keys_over');
});

test('no key counts for longer than it may, whoever signed it', async () => {
  const s = await scene();
  const { ed25519 } = await import('@noble/curves/ed25519');
  const long = s.fresh.binding!.replace(`|${NOW - 3600 + 8 * DAY}|`, `|${NOW - 3600 + 8 * DAY + 1}|`);
  assert.equal(code(() => pickKeys(list([s.now], [{ ...s.fresh, binding: long, sig: Buffer.from(ed25519.sign(Buffer.from(long), s.now.secret)).toString('base64url') }]), s.trust)), 'keys_form');
  const text = s.now.binding!.replace(`|${NOW + 10 * DAY}|`, `|${NOW + 21 * DAY}|`);
  assert.notEqual(text, s.now.binding);
  assert.equal(code(() => pickKeys(list([{ ...s.now, binding: text, sig: identitySigns(text) }], [s.fresh]), s.trust)), 'keys_form');
});

test('a list of keys has one form and a length', async () => {
  const s = await scene();
  const good = list([s.now], [s.fresh]);
  const no = (l: any) => code(() => pickKeys(l, s.trust));
  assert.equal(no(good), 'taken');
  for (const bad of [null, [], 'x', {}, { ...good, v: 2 }, { ...good, more: 1 }, { ...good, signing: [] }, { ...good, sealing: [] }, { ...good, sealing: {} }, { ...good, signing: Array(9).fill(pub(s.now)) }, { ...good, sealing: [{ ...pub(s.fresh), x: 1 }] },
    { ...good, sealing: [null] }, { ...good, sealing: [{ ...pub(s.fresh), sig: 5 }] }, { ...good, sealing: [{ ...pub(s.fresh), key: 'x' }] }]) assert.equal(no(bad), 'keys_form', JSON.stringify(bad)?.slice(0, 80));
});

test('one\'s own SovGuard: the key that its owner gave, and no VerusID', async () => {
  const own = makeSigningKey({ identity: null, from: NOW, random: fixedRandom('own') });
  const kept = { secret: own.secret, key: own.key, binding: null, sig: null };
  const sealing = await makeSealingKey({ signing: kept, now: NOW, random: fixedRandom('own kem') });
  const trust = { identity: null, pinned: [own.key], signedByIdentity: () => assert.fail('no identity is asked'), now: NOW, seen: { signing: 0, sealing: 0 } };
  assert.equal(pickKeys(list([kept], [sealing]), trust).signer, own.key);
  // Nothing of Junction41's SovGuard counts for one's own, and the other way round.
  const s = await scene();
  assert.equal(code(() => pickKeys(list([s.now], [s.fresh]), trust)), 'keys_unknown');
  assert.equal(code(() => pickKeys(list([s.now], [s.fresh]), { ...trust, pinned: [s.now.key] })), 'keys_signature');
  assert.equal(code(() => pickKeys(list([kept], [sealing]), { ...s.trust, pinned: [own.key] })), 'keys_form');
  // A key of small order would let anybody sign.
  const none = Buffer.alloc(32);
  none[0] = 1;
  assert.equal(code(() => pickKeys(list([kept], [sealing]), { ...trust, pinned: [none.toString('base64url')] })), 'keys_unknown');
});

test('SovGuard itself can see whether the identity signed: the same answer as the check of the programs', () => {
  const golden = JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'witness-golden.json'), 'utf8'));
  const text = signingKey('now', NOW).binding!;
  const two = [OWNER.address, STRANGER.address];
  /** The signatures of both keys in one, as an identity with two keys gives it. */
  const blobs = [OWNER, STRANGER].map((k) => Buffer.from(identitySigns(text, k.wif), 'base64'));
  const both = Buffer.concat([blobs[0].subarray(0, 6), Buffer.from([2]), blobs[0].subarray(7), blobs[1].subarray(7)]).toString('base64');
  const cases = [
    { datahashHex: sha(text), signature: identitySigns(text), signerIAddress: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1 },
    { datahashHex: sha(text), signature: identitySigns(text), signerIAddress: GUARD_ID, primaryAddresses: two, minimumSignatures: 1 },
    { datahashHex: sha(text), signature: identitySigns(text), signerIAddress: GUARD_ID, primaryAddresses: two, minimumSignatures: 2 },
    { datahashHex: sha(text), signature: identitySigns(text), signerIAddress: GUARD_ID, primaryAddresses: [OWNER.address, OWNER.address], minimumSignatures: 2 },
    { datahashHex: sha(`${text} `), signature: identitySigns(text), signerIAddress: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1 },
    { datahashHex: sha(text), signature: identitySigns(text), signerIAddress: OTHER_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1 },
    { datahashHex: sha(text), signature: identitySigns(text, STRANGER.wif), signerIAddress: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1 },
    { datahashHex: sha(text), signature: 'AgUAAA==', signerIAddress: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1 },
    { datahashHex: sha(text), signature: changed(identitySigns(text), 60), signerIAddress: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1 },
    { datahashHex: sha(text), signature: both, signerIAddress: GUARD_ID, primaryAddresses: two, minimumSignatures: 2 },
    // A real signature of verusd.
    { datahashHex: jcsDatahash(golden.record), signature: golden.witness.signature, signerIAddress: golden.witness.signedBy, primaryAddresses: golden._signerAddresses, minimumSignatures: 1 },
  ];
  const answers = cases.map((c) => coversIdentity({ ...c, network: 'verustest' }));
  assert.deepEqual(answers, cases.map((c) => verifySigndataOffline({ ...c, network: 'verustest' }).verified));
  assert.deepEqual(answers, [true, true, false, false, false, false, false, false, false, true, true]);
  assert.equal(coversIdentity({ ...cases[0], network: 'verus' }), false);
});
