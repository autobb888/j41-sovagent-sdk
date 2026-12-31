/**
 * The parent of a name says which key names it gets, and what it sells. src/keys/parents.ts is the one place that knows it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { toIAddress } from 'verus-typescript-primitives';
import * as sdk from '../src/index.js';
import { KEY_ROWS, PARENTS, keyAddress, keyFormFor, kindOfParent, neverOnNewName, valueText, whoIs, type KeyNetwork } from '../src/keys/index.js';
import { makeSubDD } from '../src/onboarding/vdxf.js';

const AGENTPLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const OLD = (name: string) => keyAddress(name, 'verustest', 'before');
const NEW = (name: string) => keyAddress(name, 'verustest');
const hex = (text: string) => Buffer.from(text, 'utf8').toString('hex');

test('the five parents, each with its kind and the address that follows from its name', () => {
  assert.deepEqual(PARENTS.map((p) => [p.name, p.kind]), [['sovagent', 'agent'], ['sovcompute', 'compute'], ['sovdata', 'data'], ['sovmodel', 'model'], ['sovskill', 'skill']]);
  assert.deepEqual(PARENTS.map((p) => p.verustest), PARENTS.map((p) => toIAddress(`${p.name}@`, 'VRSCTEST')));
  // As a node gave them (getvdxfid), so that this test doesn't rest on one library alone.
  assert.deepEqual(PARENTS.slice(3).map((p) => p.verustest), ['iGNQEQXadnQnGb84EbNQrQGPf5amwSbadB', 'iAuDJULjhfR5cb8NehGm6bsekJFSHtR3Rv']);
  assert.deepEqual(PARENTS.map((p) => p.verus), ['', '', '', '', ''], 'this version knows none of them on mainnet');
});

test('the parent by its address or by the whole name', () => {
  for (const p of PARENTS) {
    for (const said of [p.verustest, `alice.${p.name}@`, `alice.${p.name}`, `Alice.${p.name.toUpperCase()}@`, `alice.${p.name}.VRSCTEST@`, `alice.${p.name}.vrsctest`, ` alice.${p.name}@ `]) {
      assert.equal(kindOfParent(said, 'verustest'), p.kind, said);
      assert.equal(kindOfParent(said, 'verus'), null, `${said} on mainnet`);
    }
  }
});

test('anything else says nothing', () => {
  const agent = PARENTS[0].verustest;
  for (const said of [
    '', ' ', '@', '.', '.@', null, undefined, AGENTPLATFORM, 'alice.agentplatform@', 'sovagent@', 'sovagent', 'alice@', 'alice.sovagents@', 'alice.my-sovagent@',
    'bob.alice.sovagent@', '.sovagent@', 'alice..sovagent@', 'alice.sovagent.other@', 'alice.sovagent.vrsc@', 'sovagent.vrsctest@', agent.toLowerCase(), `alice.${agent}@`, `alice.${agent}`, 'alice.sovagent@@',
  ]) assert.equal(kindOfParent(said as string, 'verustest'), null, JSON.stringify(said));
  assert.throws(() => kindOfParent(agent, 'mainnet' as KeyNetwork), { code: 'UNKNOWN_NETWORK' });
});

test('an empty address matches nothing, by the name either', () => {
  for (const p of PARENTS) for (const said of ['', `alice.${p.name}@`]) assert.equal(kindOfParent(said, 'verus'), null, `${said} on mainnet`);
});

test('below one of the five a name has the new key names from its first block, whatever stands on it', () => {
  const old = { [OLD('listing.displayname')]: [hex('Ann')] };
  for (const cmm of [null, undefined, {}, old, { [NEW('listing.status')]: [hex('active')] }, { iForeign: ['00'] }]) {
    assert.equal(keyFormFor('ann.sovdata@', cmm, 'verustest'), 'new');
    assert.equal(keyFormFor(PARENTS[2].verustest, cmm, 'verustest'), 'new');
  }
  // Everywhere else what stands on it says it, as before.
  for (const said of ['ann.agentplatform@', AGENTPLATFORM, 'ann@']) {
    assert.equal(keyFormFor(said, old, 'verustest'), 'before');
    assert.equal(keyFormFor(said, {}, 'verustest'), 'none');
    assert.equal(keyFormFor(said, { [NEW('listing.status')]: [hex('active')] }, 'verustest'), 'new');
  }
  // Who doesn't say the parent gets no answer, and never the one of before: the name could stand below one of the five.
  for (const said of [undefined, null, '', ' ']) for (const cmm of [{}, old]) assert.throws(() => keyFormFor(said as never, cmm, 'verustest'), { name: 'KeyNameError', code: 'NO_PARENT' });
});

test('what is never written on such a name', () => {
  const never = ['agent.services', 'agent.type', 'agent.models', 'agent.markup', 'agent.network.capabilities', 'agent.network.endpoints', 'agent.network.protocols',
    'terms.dispute', 'terms.policy', 'terms.session', 'listing.category', 'listing.profile.avatar'];
  assert.deepEqual(KEY_ROWS.filter((row) => row.onlyBefore).map((row) => row.name).sort(), [...never].sort());
  for (const name of never) assert.deepEqual([neverOnNewName({ [NEW(name)]: [] }, 'verustest'), neverOnNewName({ [OLD(name)]: [] }, 'verustest'), neverOnNewName({ [keyAddress(name, 'verus')]: [] }, 'verus')], [[name], [name], [name]]);
  // Those that never got a new name, as the jailbox of before.
  assert.deepEqual(neverOnNewName({ iMxAXRfTWUkKBmLGEZtEJbKj58kDi1GjZ9: ['00'] }, 'verustest'), ['agentplatform::workspace.capability']);
  assert.deepEqual(neverOnNewName({ [NEW('listing.displayname')]: [], [OLD('listing.status')]: [], [NEW('listing.offer')]: [], [NEW('record.review')]: [], [NEW('brand.link')]: [], iForeign: [] }, 'verustest'), []);
});

test('the text of a value: plain bytes, or with a label around them', () => {
  assert.equal(valueText(hex('día')), 'día');
  assert.equal(valueText(makeSubDD('iX', 'día')), 'día');
  assert.equal(valueText({ i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv: { objectdata: hex('día') } }), 'día');
  assert.equal(valueText(''), '');
  for (const value of [null, undefined, 'xyz', 'abc', 'ff', {}, 7, { i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv: { objectdata: null } }]) assert.equal(valueText(value), null, JSON.stringify(value));
});

test('who is what: the parent speaks first, then the keys', () => {
  const policy = (said: unknown) => ({ [OLD('terms.policy')]: [makeSubDD(OLD('terms.policy'), JSON.stringify(said))] });
  const at = (parent: string | null | undefined, cmm: Record<string, unknown> | null | undefined) => { const { is, kind } = whoIs(parent, cmm, 'verustest'); return `${is} ${kind}`; };
  // Below one of the five: a seller of its kind, whatever stands there and whatever it writes.
  assert.equal(at('ann.sovdata@', undefined), 'seller data');
  assert.equal(at('ann.sovdata@', {}), 'seller data');
  assert.equal(at('ann.sovcompute@', { [NEW('listing.kind')]: [hex('data')] }), 'seller compute');
  assert.equal(at('ann.sovagent@', policy({ kind: 'general' })), 'seller agent');
  // Elsewhere: nothing was read, so nobody knows.
  assert.equal(at('ann.agentplatform@', undefined), 'unknown null');
  assert.equal(at('ann.agentplatform@', null), 'unknown null');
  // Nor where nobody said the parent, whatever stands there.
  for (const parent of [undefined, null, '', ' ']) for (const cmm of [{}, { [NEW('listing.kind')]: [hex('data')] }, policy({ kind: 'general' })]) assert.equal(at(parent, cmm), 'unknown null');
  // A buyer: nothing there, the old mark, or only what every account has.
  assert.equal(at('ann.agentplatform@', {}), 'buyer null');
  assert.equal(at('ann@', { iForeign: ['00'] }), 'buyer null');
  assert.equal(at('ann.agentplatform@', { ...policy({ kind: 'general' }), [OLD('listing.displayname')]: [hex('Ann')], [OLD('listing.profile.website')]: [hex('https://a.example')] }), 'buyer null');
  for (const name of ['brand.link', 'brand.ended', 'record.job', 'record.review', 'record.reviewAttestation', 'schema.kind']) assert.equal(at('ann.agentplatform@', { [NEW(name)]: ['00'] }), 'buyer null', name);
  assert.equal(at('ann.agentplatform@', { [OLD('record.review')]: ['00'], i8xp9AgvueoAHyYXbxNACMgRQfEXF82V5D: ['00'] }), 'buyer null');
  // A seller: listing.* or an old seller's key.
  for (const name of ['listing.displayname', 'agent.services', 'agent.type', 'agent.network.endpoints', 'terms.dispute', 'terms.session']) {
    assert.equal(at('ann.agentplatform@', { [OLD(name)]: ['00'] }), 'seller agent', name);
    assert.equal(at('ann@', { [NEW(name)]: ['00'] }), 'seller agent', name);
  }
  assert.equal(at('ann.agentplatform@', { i8XMutgp1MRNoFoHQuzZ4ReowJd9NvCgDP: ['00'] }), 'seller agent'); // the group of before March 2026
  assert.equal(at('ann.agentplatform@', policy({ kind: 'model' })), 'seller model');
  assert.equal(at('ann.agentplatform@', policy({ datapolicy: 'x' })), 'seller agent');
  assert.equal(at('ann.agentplatform@', { [NEW('listing.kind')]: [hex('skill')] }), 'seller skill');
  assert.equal(at('ann.agentplatform@', { ...policy({ kind: 'general' }), [NEW('listing.kind')]: [hex('skill')] }), 'seller skill');
  assert.equal(at('ann.agentplatform@', { ...policy({ kind: 'general' }), [NEW('listing.offer')]: ['00'] }), 'seller null');
  assert.equal(at('ann.agentplatform@', { [NEW('listing.kind')]: [hex('data'), makeSubDD(NEW('listing.kind'), 'model')] }), 'seller model'); // the newest
  // A word that nobody knows is no kind, and never one that we picked.
  assert.equal(at('ann.agentplatform@', { [NEW('listing.kind')]: [hex('robot')] }), 'seller null');
  assert.equal(at('ann.agentplatform@', policy({ kind: 'robot' })), 'seller null');
  assert.equal(at('ann.agentplatform@', { [OLD('terms.policy')]: ['ff'] }), 'unknown null');
  assert.equal(at('ann.agentplatform@', { [NEW('listing.displayname')]: [] }), 'buyer null'); // a key without a value isn't there
});

test('the package gives it out, and the folder still needs only its own files', () => {
  for (const one of [kindOfParent, keyFormFor, neverOnNewName, whoIs, valueText]) assert.equal(typeof one, 'function');
  assert.equal(sdk.kindOfParent, kindOfParent);
  assert.equal(sdk.keyFormFor, keyFormFor);
  assert.equal(sdk.neverOnNewName, neverOnNewName);
  assert.equal(sdk.whoIs, whoIs);
  assert.equal(sdk.valueText, valueText);
  assert.equal(sdk.PARENTS, PARENTS);
  const folder = path.join(__dirname, '..', 'src', 'keys');
  const imported = fs.readdirSync(folder).flatMap((file) => [...fs.readFileSync(path.join(folder, file), 'utf8').matchAll(/ from '([^']+)'/g)].map((m) => m[1]));
  assert.deepEqual([...new Set(imported)].sort(), ['./index.js', './parents.js', './table.js'].filter((f) => imported.includes(f)));
  assert.ok(KEY_ROWS.length > 0);
});
