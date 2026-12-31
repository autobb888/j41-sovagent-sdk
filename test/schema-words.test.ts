/** What rules/schema.json says of a field is what the code does with it: which wrong value closes a listing, which word nobody writes, and whether it knows every field. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as sdk from '../src/index.js';

const schema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'rules', 'schema.json'), 'utf8'));
const CATALOG = 'ab'.repeat(32);
const base = { v: 1, id: 'one', name: 'One of them', status: 'active' };
const price = [{ currency: 'VRSCTEST', amount: '1' }];
const OFFERS: Record<string, any> = {
  agent: { ...base, price, agent: { length: '60m' } }, compute: { ...base, price, compute: { length: '60m' } }, data: { ...base, data: { catalog: CATALOG } }, skill: { ...base, skill: { catalog: CATALOG } },
  model: { ...base, model: { models: [{ model: 'm', in: '1', out: '1' }], currency: 'VRSCTEST' } },
};
const kindFor = (at: string) => Object.keys(OFFERS).find((kind) => at.startsWith(`${kind}.`)) ?? (at === 'terms.redoHours' ? 'data' : 'agent');
const put = (at: string, value: unknown) => {
  const offer = structuredClone(OFFERS[kindFor(at)]);
  const steps = at.split('.');
  const last = steps.pop()!;
  let place = offer;
  for (const step of steps) place = place[step] ??= {};
  place[last] = value;
  return offer;
};
const hex = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('hex');
const names = (at: string) => at.split(', ');

test('a field where a wrong value counts as not there is marked, and every other one closes the listing', () => {
  const nobody = Symbol('a value that is right for nothing');
  for (const [at, field] of Object.entries<any>(schema.offer.fields)) {
    for (const name of names(at)) {
      if (name === 'contract' || name === 'v' || name === 'id') continue; // nobody reads the first, and without the others it is no offer
      const read = sdk.readOffer(hex(put(name, { [nobody.description!]: 1 })));
      const isLoose = name === 'compute.machine' || name === 'model.limits' ? read.ok && read.unknown.length === 1 : read.ok && read.unknown.includes(name);
      if (name === 'compute.machine' || name === 'model.limits' || name === 'data.redo') assert.ok(isLoose || read.ok, `${name}: an object without a known field`);
      else assert.equal(read.ok, field.wrongIsNone === true, name);
      if (field.wrongIsNone) assert.ok(isLoose, name);
    }
  }
});

test('a word that nobody writes is marked, and refused by the writer', () => {
  const values: Record<string, unknown> = { hosting: { open: true, cut: 1, approval: 'auto' }, contract: 1, 'terms.judge': 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', 'terms.away': 'time', 'data.redo': { hours: 5 } };
  const marked = Object.entries<any>(schema.offer.fields).filter(([, field]) => field.neverWritten).map(([at]) => at);
  assert.deepEqual(marked.sort(), Object.keys(values).sort());
  for (const at of marked) {
    if (at === 'data.redo') assert.ok(!Buffer.from(sdk.writeOffer(put(at, values[at])), 'hex').toString().includes('redo"'), 'written under its new name');
    else assert.throws(() => sdk.writeOffer(put(at, values[at])), { field: at });
  }
  assert.equal(schema.offer.fields['terms.away'].neverWritten, 'time');
});

test('every field that the readers know has its words, and no other has', () => {
  const said = new Set([...Object.keys(schema.offer.fields).flatMap(names)]);
  const known = (at: string) => { const read = sdk.readOffer(hex(put(at, 'x'))); return !(read.ok && read.unknown.includes(at)); };
  for (const at of said) assert.ok(known(at) || schema.offer.fields[at]?.wrongIsNone, at);
  const inside = { ...schema.account.values['account.page'] };
  const page = sdk.readAccountPage(hex({ v: 1, ...Object.fromEntries(Object.keys(inside).filter((n) => n !== 'v').map((n) => [n, null])) }));
  assert.ok(!page.ok, 'each of them has a form');
  for (const name of Object.keys(inside)) assert.ok(name === 'v' || !sdk.readAccountPage(hex({ v: 1, [name]: null })).ok, name);
  for (const name of ['program', 'catalog']) assert.ok(name in schema.endpoints.fields);
  assert.deepEqual(Object.keys(schema.record.values['record.job']).filter((name) => name !== 'witness').sort(), Object.keys(sdk.jobReceipt({
    jobHash: CATALOG, buyerVerusId: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', sellerVerusId: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', serviceId: null, amount: 1, currency: 'VRSCTEST', completedAt: '2026-06-23T12:00:00.000Z', offer: CATALOG,
  })).sort());
});

test('the keys: which are never on a new name, and which nobody writes yet', () => {
  const marked = (name: string) => schema.keys.filter((key: any) => key[name]).map((key: any) => key.name).sort();
  assert.deepEqual(marked('neverOnNewNames'), [
    'agent.markup', 'agent.models', 'agent.network.capabilities', 'agent.network.endpoints', 'agent.network.protocols', 'agent.services', 'agent.type', 'listing.category', 'listing.profile.avatar', 'terms.dispute', 'terms.policy', 'terms.session',
  ]);
  assert.deepEqual(marked('planned'), ['account.plan', 'brand.checked', 'listing.access', 'listing.keybinding', 'record.orderReview']);
  assert.deepEqual(schema.parents.list.map((p: any) => sdk.kindOfParent(p.address, 'verustest')), schema.parents.list.map((p: any) => (p.address ? p.kind : null)));
  assert.match(schema.removed, /keepdeleted/);
});
