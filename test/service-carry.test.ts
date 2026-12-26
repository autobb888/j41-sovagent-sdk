/**
 * A listing that is read from an identity and written back loses nothing: what this version doesn't know is carried and never acted on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { DATA_DESCRIPTOR_KEY, VDXF_KEYS, buildAgentContentMultimap, decodeContentMultimap, makeSubDD } from '../src/onboarding/vdxf.js';
import type { ServiceInput } from '../src/onboarding/finalize.js';

const KEY = VDXF_KEYS.agent.services;
const HASH = 'ab'.repeat(32);
const [A, B] = ['VRSCTEST', 'bridge.vETH'];
const read = (entries: unknown): ServiceInput[] => decodeContentMultimap({ [KEY]: [makeSubDD(KEY, JSON.stringify(entries))] }).services;
const written = (services: ServiceInput[]): string => (buildAgentContentMultimap(undefined, services)[KEY][0] as any)[DATA_DESCRIPTOR_KEY].objectdata.message;
const pricing = (...list: Array<[string, unknown]>) => list.map(([currency, amount]) => ({ currency, amount }));

/** The body that goes to POST /v1/me/services. */
async function posted(service: ServiceInput): Promise<Record<string, any>> {
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', wif: 'x', identityName: 'a@' }) as any;
  agent.login = async () => {};
  let body: any;
  agent._client.request = async (_method: string, _route: string, sent: unknown) => { body = JSON.parse(JSON.stringify(sent)); return { data: { serviceId: 's1' } }; };
  await agent.registerService(service);
  return body;
}

test('a data listing comes back as one, with its catalog', () => {
  const entry = { name: 'Weather', serviceType: 'dataset', catalog: HASH, status: 'active', pricing: pricing([A, '2']) };
  const [svc] = read([entry]);
  assert.deepEqual([svc.serviceType, svc.catalog], ['dataset', HASH]);
  assert.equal(written([svc]), JSON.stringify([entry]));
  for (const serviceType of ['agent', 'api-endpoint', 'gpu-rental', 'one-from-later']) assert.equal(read([{ ...entry, serviceType }])[0].serviceType, serviceType);
  assert.equal(read([{ name: 'Plain' }])[0].serviceType, undefined);
});

test('the list of currencies has the first price too, as Junction41 wants it', async () => {
  const entry = { name: 'Rows', status: 'active', pricing: pricing([A, '5'], [B, '0.01']) };
  const [svc] = read([entry]);
  const both = [{ currency: A, price: 5 }, { currency: B, price: 0.01 }];
  assert.deepEqual([svc.price, svc.currency, svc.acceptedCurrencies], [5, A, both]);
  const body = await posted(svc);
  assert.deepEqual([body.price, body.currency, body.acceptedCurrencies], [5, A, both]);
  assert.equal(written([svc]), JSON.stringify([entry]), 'and written back it stands there once');
  // The same price twice is one price. Two prices in one currency stay two, so that the reader can refuse them.
  assert.deepEqual(read([{ name: 'Twice', pricing: pricing([A, '5'], [A, '5']) }])[0].acceptedCurrencies, [{ currency: A, price: 5 }]);
  assert.deepEqual(read([{ name: 'Two', pricing: pricing([A, '5'], [A, '6']) }])[0].acceptedCurrencies, [{ currency: A, price: 5 }, { currency: A, price: 6 }]);
  assert.equal(read([{ name: 'One', pricing: pricing([A, '5']) }])[0].acceptedCurrencies, undefined);
});

/** Listings that no version of this SDK writes: fields and values of later, of others, or that can't be read. */
const FOREIGN = [
  { name: 'Later', status: 'active', slots: 3, terms: { refund: [1, { of: 'x' }] }, 'a.b': null },
  { status: 'paused', later: true, name: 'Another order' },
  { name: 'Guard', sovguard: 'junction41', privateMode: 'yes', status: 'active' },
  { name: 'Model', serviceType: 'api-endpoint', endpointUrl: 'https://upstream.example', modelPricing: [{ model: 'm', inputTokenRate: 1, outputTokenRate: 2 }], rateLimits: { requestsPerMinute: 1 } },
  { name: 'Prices', pricing: [{ currency: A, price: 9, amount: 1, unit: 'hour' }, { currency: B, amount: '1.50' }, { currency: 'C', amount: '1e2' }] },
  { name: 'No list', price: '3', currency: A },
  { name: 'Unread', catalog: 'not a hash', refundPolicy: '{"policy":"none"}', costBreakdown: '{', resolutionWindow: -1, serviceType: 7 },
];

test('what this version does not know, or reads another way, is written back as it stood', () => {
  assert.equal(written(read(FOREIGN)), JSON.stringify(FOREIGN));
  // Also when the program keeps what it read in a file.
  assert.equal(written(JSON.parse(JSON.stringify(read(FOREIGN)))), JSON.stringify(FOREIGN));
});

test('a change is written, and the rest of the listing stays', () => {
  const [later, , guard, , prices, noList] = read(FOREIGN);
  assert.deepEqual(JSON.parse(written([{ ...later, description: 'new', status: 'inactive' }])), [{ ...FOREIGN[0], description: 'new', status: 'inactive' }]);
  assert.deepEqual(JSON.parse(written([{ ...guard, sovguard: true, category: 'x' }])), [{ ...FOREIGN[2], sovguard: true, category: 'x' }]);
  assert.deepEqual(JSON.parse(written([{ ...guard, sovguard: undefined }])), [{ name: 'Guard', privateMode: 'yes', status: 'active' }]);
  // A new price takes the place of the old list, and no currency is in it with two prices.
  assert.deepEqual(JSON.parse(written([{ ...prices, price: 7 }]))[0].pricing, pricing([A, '7'], [B, '1.5']));
  const [twice] = read([{ name: 'Twice', status: 'active', pricing: pricing([A, '5'], [A, '5']) }]);
  assert.deepEqual(JSON.parse(written([{ ...twice, price: 9 }]))[0].pricing, pricing([A, '9']));
  assert.deepEqual(JSON.parse(written([{ ...noList, price: 4 }])), [{ name: 'No list', pricing: pricing([A, '4']) }]);
});

test('what this version does not know reaches nobody as if it did', async () => {
  const [later, , , model] = read(FOREIGN);
  assert.deepEqual(await posted(later), { name: 'Later' });
  assert.deepEqual(await posted(model), { name: 'Model', serviceType: 'api-endpoint' }, 'the address of the machine behind it is not sent on');
  for (const name of ['endpointUrl', 'modelPricing', 'rateLimits', 'slots']) assert.equal(name in model || name in later, false, name);
});

test('a listing that this version knows whole is read and written as before', () => {
  const known: ServiceInput = {
    name: 'Known', serviceType: 'dataset', catalog: HASH, description: 'd', category: 'c', price: 5, currency: A, turnaround: '1 hour', paymentTerms: 'prepay',
    privateMode: false, sovguard: true, resolutionWindow: 72, refundPolicy: { policy: 'fixed', percent: 50 }, status: 'active',
  };
  const bytes = `[{"name":"Known","serviceType":"dataset","catalog":"${HASH}","status":"active","description":"d","category":"c","pricing":[{"currency":"${A}","amount":"5"}],`
    + '"turnaround":"1 hour","paymentTerms":"prepay","privateMode":false,"sovguard":true,"resolutionWindow":72,"refundPolicy":{"policy":"fixed","percent":50}}]';
  assert.equal(written([known]), bytes);
  const [svc] = read(JSON.parse(bytes));
  assert.deepEqual(svc, known);
  assert.equal(written([svc]), bytes);
});

test('a new listing says each price once, also where the list has the first one as well', () => {
  const priced = (price: number, ...list: Array<[string, unknown]>) => JSON.parse(written([{ name: 'New', price, currency: A, acceptedCurrencies: list.map(([currency, p]) => ({ currency, price: p as number })) }]))[0].pricing;
  assert.deepEqual(priced(5, [A, 5], [B, 1]), pricing([A, '5'], [B, '1']));
  assert.deepEqual(priced(5, [A, 5]), pricing([A, '5']));
  assert.deepEqual(priced(0.5, [B, 1], [A, '0.50'], [B, 1]), pricing([A, '0.5'], [B, '1']), 'the same number is the same price');
});

test('two prices in one currency stay two, since it is not for this program to say which one holds, and it says so', (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const said = () => { const texts = warn.mock.calls.map((c) => String(c.arguments[0])); warn.mock.resetCalls(); return texts; };
  const priced = (more: Partial<ServiceInput>) => JSON.parse(written([{ name: 'New', price: 5, currency: A, ...more }, { name: 'Other', price: 1, currency: B }]))[0].pricing;
  assert.deepEqual(priced({ acceptedCurrencies: [{ currency: A, price: 6 }, { currency: B, price: 1 }] }), pricing([A, '5'], [A, '6'], [B, '1']));
  const [text, ...others] = said();
  assert.equal(others.length, 0);
  assert.match(text, /"New".*VRSCTEST.* 5 and 6\..*`price`.*`acceptedCurrencies`/);
  priced({ acceptedCurrencies: [{ currency: B, price: 1 }, { currency: B, price: 2 }] });
  assert.match(said().join(), /bridge\.vETH.* 1 and 2\./);
  // A listing from before that stands so on the chain can still be changed in all else.
  const entry = { name: 'Old', status: 'active', description: 'd', pricing: pricing([A, '0.001'], [A, '0.01']) };
  assert.deepEqual(JSON.parse(written([{ ...read([entry])[0], description: 'new' }])), [{ ...entry, description: 'new' }]);
  assert.equal(said().length, 1);
  // Nothing to say: one price, the same price twice, and data whose catalog has the prices.
  priced({ acceptedCurrencies: [{ currency: A, price: 5 }, { currency: B, price: 1 }] });
  written(read([{ name: 'Twice', pricing: pricing([A, '5'], [A, '5.0']) }]));
  priced({ serviceType: 'dataset', catalog: HASH, acceptedCurrencies: [{ currency: A, price: 6 }] });
  assert.deepEqual(said(), []);
});

test('of a listing that was read, a new price in the list alone is refused: it would be lost', () => {
  const [svc] = read([{ name: 'Rows', status: 'active', pricing: pricing([A, '5'], [B, '1']) }]);
  const list = (a: number, b = 1) => [{ currency: A, price: a }, { currency: B, price: b }];
  for (const change of [{ acceptedCurrencies: list(7) }, { price: 6, acceptedCurrencies: list(7) }]) {
    const { price } = { ...svc, ...change };
    assert.throws(() => written([{ ...svc, ...change }]), (e: any) => e.code === 'PRICE_SAID_TWICE' && e.message.includes('"Rows"') && e.message.includes(`\`price\` says ${price} VRSCTEST`)
      && e.message.includes('`acceptedCurrencies` says 7'));
  }
  const prices = (change: Partial<ServiceInput>) => JSON.parse(written([{ ...svc, ...change }]))[0].pricing;
  assert.deepEqual(prices({ price: 7 }), pricing([A, '7'], [B, '1']), 'the list as it was read says nothing against the new price');
  assert.deepEqual(prices({ price: 7, acceptedCurrencies: list(7, 2) }), pricing([A, '7'], [B, '2']));
  assert.deepEqual(prices({ acceptedCurrencies: list(5, 2) }), pricing([A, '5'], [B, '2']));
  assert.deepEqual(prices({ acceptedCurrencies: [{ currency: B, price: 2 }] }), pricing([A, '5'], [B, '2']));
});

test('a listing that has its price twice on the chain keeps its bytes, and so its hash, until its prices change', () => {
  const entry = { name: 'Old', status: 'active', description: 'd', pricing: pricing([A, '5'], [A, '5'], [B, '1']) };
  const [svc] = read([entry]);
  assert.equal(written([svc]), JSON.stringify([entry]));
  const [{ pricing: kept, description }] = JSON.parse(written([{ ...svc, description: 'new' }]));
  assert.deepEqual([kept, description], [entry.pricing, 'new']);
  assert.deepEqual(JSON.parse(written([{ ...svc, price: 7 }]))[0].pricing, pricing([A, '7'], [B, '1']));
});
