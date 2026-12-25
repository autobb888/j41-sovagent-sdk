/**
 * The price of a listing on chain, as Junction41 reads it (its src/indexer/service-pricing.ts). Two programs that read the same
 * listing have to see the same price. The expected prices are what Junction41's own function gives for these lists.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VDXF_KEYS, buildAgentContentMultimap, decodeContentMultimap, makeSubDD, moveToNewKeys } from '../src/onboarding/vdxf.js';
import type { ServiceInput } from '../src/onboarding/finalize.js';

const C = 'VRSCTEST';
const onChain = (services: unknown): Record<string, any[]> => ({
  [VDXF_KEYS.agent.displayName]: [makeSubDD(VDXF_KEYS.agent.displayName, 'Ann')],
  [VDXF_KEYS.agent.services]: [makeSubDD(VDXF_KEYS.agent.services, typeof services === 'string' ? services : JSON.stringify(services))],
});
const read = (services: unknown): ServiceInput[] => decodeContentMultimap(onChain(services)).services;
/** All prices of one listing, the first one first. */
const prices = (pricing: unknown, more = {}) => {
  const [s] = read([{ name: 'svc', pricing, ...more }]);
  assert.equal(s.name, 'svc');
  const first = s.price === undefined ? [] : [{ currency: s.currency, price: s.price }];
  if (s.acceptedCurrencies) assert.deepEqual(s.acceptedCurrencies.slice(0, 1), first);
  return s.acceptedCurrencies ?? first;
};
const only = (price: number, currency = C) => [{ currency, price }];

test('`price` counts before `amount`', () => {
  assert.deepEqual(prices([{ currency: C, price: 9, amount: 1 }]), only(9));
  assert.deepEqual(prices([{ currency: C, amount: 1 }]), only(1));
  assert.deepEqual(prices([{ currency: C, price: null, amount: 1 }]), []);
});

test('a price is a plain decimal, or the short form of a very small number', () => {
  for (const [written, price] of [['1', 1], [' 0.05 ', 0.05], [5, 5], [0.0000001, 1e-7], ['1.5e-7', 1.5e-7]] as const) {
    assert.deepEqual(prices([{ currency: C, price: written }]), only(price), String(written));
  }
  for (const written of ['1e2', '0x10', '', ' ', true, -1, '-1', '5abc', '01', '.5', 'Infinity', '1e-3', [5], {}]) {
    assert.deepEqual(prices([{ currency: C, price: written }]), [], JSON.stringify(written));
  }
});

test('an entry that isn\'t valid is skipped, and the next one counts', () => {
  assert.deepEqual(prices([{ currency: C, price: -1 }, { currency: C, price: 5 }]), only(5));
  assert.deepEqual(prices([null, 'x', { price: 3 }, { currency: 7, price: 3 }, { currency: 'A', price: 1 }, { currency: 'B', price: '' }, { currency: C, price: 2 }]),
    [...only(1, 'A'), ...only(2)]);
});

test('zero is a price only for a model and for data', () => {
  for (const serviceType of ['api-endpoint', 'dataset']) assert.deepEqual(prices([{ currency: C, amount: '0' }], { serviceType }), only(0));
  for (const serviceType of ['agent', 'gpu-rental', undefined, 'unknown']) assert.deepEqual(prices([{ currency: C, amount: '0' }], { serviceType }), []);
  assert.deepEqual(prices([{ currency: C, amount: '0' }, { currency: C, amount: '4' }]), only(4));
});

test('without a list the older `price` beside the name counts, by the same rule', () => {
  for (const pricing of [undefined, []]) {
    assert.deepEqual(prices(pricing, { price: '3', currency: C }), only(3));
    assert.deepEqual(prices(pricing, { price: '1e2', currency: C }), []);
  }
  assert.deepEqual(prices([{ currency: C, price: -1 }], { price: 3, currency: C }), []);
});

test('services that can\'t be read are no services, and the profile is still read', () => {
  for (const broken of ['[{"name":"svc"', '[{"name":"svc"}] x', 'null', '7', '[null,7,"x"]']) {
    const { profile, services } = decodeContentMultimap(onChain(broken));
    assert.deepEqual([profile.name, services], ['Ann', []], broken);
  }
  const [s] = read([{ name: 'svc', pricing: [{ currency: C, price: 1 }], refundPolicy: '{', costBreakdown: '{' }]);
  assert.deepEqual([s.name, s.price], ['svc', 1]);
});

test('what the reader refuses still moves to the new names as it stands on chain', () => {
  const odd = JSON.stringify([{ name: 'svc', pricing: [{ currency: C, price: '1e2' }, { currency: C, price: 9, amount: 1 }], refundPolicy: '{' }]);
  const contentmultimap = { ...buildAgentContentMultimap({ name: 'Ann', type: 'autonomous', description: 'd' }), ...onChain(odd) };
  const id = 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg';
  const identity = {
    version: 3, flags: 0, minimumsignatures: 1, primaryaddresses: ['RLYfmiW9oguuzs9fDmQUk6yLc6kGkarSoZ'], name: 'ann', identityaddress: id,
    parent: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', systemid: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', contentmap: {}, contentmultimap,
    revocationauthority: id, recoveryauthority: id, timelock: 0,
  };
  const { contentmultimap: moved } = moveToNewKeys({ identity, network: 'verustest' });
  assert.ok(JSON.stringify(moved).includes(JSON.stringify(odd)));
});
