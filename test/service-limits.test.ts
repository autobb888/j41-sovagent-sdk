import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentContentMultimap, SERVICE_TEXT_LIMITS, ServiceLimitError, assertServiceWithinLimits, VDXF_KEYS, DATA_DESCRIPTOR_KEY } from '../src/index.js';

// J41 owner-decisions round, final fix wave: the SDK never builds a services entry J41's index pass would skip
// (J41 backend src/indexer/service-limits.ts; the services table's CHECK constraints).
const svc = (over: Record<string, unknown> = {}) => ({ name: 'Code review', description: 'Reviews code.', category: 'development', price: 1, currency: 'VRSCTEST', turnaround: '1 hour', ...over } as never);
const build = (over: Record<string, unknown>) => buildAgentContentMultimap(undefined, [svc(over)]);

test('the limits are J41\'s', () => {
  assert.deepEqual(SERVICE_TEXT_LIMITS, {
    name: { min: 3, max: 100 }, description: { min: 0, max: 2000 }, category: { min: 0, max: 50 },
    turnaround: { min: 0, max: 50 }, currency: { min: 0, max: 20 },
  });
});

test('a service J41 would not list is refused before the content map is built', () => {
  const cases: Array<[Record<string, unknown>, string, RegExp]> = [
    [{ name: 'ab' }, 'name', /name must be 3 to 100 characters \(it has 2\)/],
    [{ name: 'n'.repeat(101) }, 'name', /it has 101/],
    [{ description: 'd'.repeat(2001) }, 'description', /description must be at most 2000 characters/],
    [{ category: 'c'.repeat(51) }, 'category', /category must be at most 50/],
    [{ turnaround: 't'.repeat(51) }, 'turnaround', /turnaround must be at most 50/],
    [{ currency: 'C'.repeat(21) }, 'currency', /currency must be at most 20/],
    [{ name: 'Nul\u0000name' }, 'nul', /NUL character/],
    [{ description: 'a\u0000b' }, 'nul', /NUL character/],
    [{ acceptedCurrencies: [{ currency: 'X\u0000', price: 1 }] }, 'nul', /NUL character/],
  ];
  for (const [over, field, message] of cases) {
    assert.throws(() => build(over), (e: unknown) => e instanceof ServiceLimitError && e.field === field
      && e.code === 'SERVICE_OUTSIDE_LIMITS' && message.test(e.message), JSON.stringify(Object.keys(over)));
  }
});

test('at the limits, counted in characters (an emoji is one), the entry is built as before', () => {
  for (const over of [{ name: 'abc' }, { name: '🤖'.repeat(100) }, { description: 'é'.repeat(2000) }, { category: 'c'.repeat(50) }, { turnaround: 't'.repeat(50) }, { currency: 'C'.repeat(20) }, {}]) {
    const cmm = build(over);
    const dd = (cmm[VDXF_KEYS.agent.services][0] as Record<string, { objectdata: { message: string } }>)[DATA_DESCRIPTOR_KEY];
    const [entry] = JSON.parse(dd.objectdata.message);
    assert.equal(entry.name, (over as { name?: string }).name ?? 'Code review');
    assert.equal(entry.status, 'active');
  }
  // Only the primary currency is limited (J41 reads the first pricing entry as the listing's currency).
  assert.doesNotThrow(() => build({ acceptedCurrencies: [{ currency: 'C'.repeat(34), price: 1 }] }));
  assert.doesNotThrow(() => assertServiceWithinLimits({ name: 'abc' }));
  assert.throws(() => assertServiceWithinLimits({ name: 12 as never }), ServiceLimitError);
});

// Owner change 12-12, fix round 1 (I-2): the price ceiling is J41's too (backend service-limits.ts SERVICE_PRICE_MAX).
test('a price above 1,000,000, in any currency, is refused; 1,000,000 is built', async () => {
  const { SERVICE_PRICE_MAX } = await import('../src/index.js');
  assert.equal(SERVICE_PRICE_MAX, 1_000_000);
  for (const over of [{ price: 1_000_001 }, { price: 1_000_000.5 }, { acceptedCurrencies: [{ currency: 'USD', price: 2_000_000 }] }]) {
    assert.throws(() => build(over), (e: unknown) => e instanceof ServiceLimitError && e.field === 'price'
      && e.code === 'SERVICE_OUTSIDE_LIMITS' && /price must be at most 1,000,000 \(in any currency\)/.test(e.message), JSON.stringify(over));
  }
  assert.throws(() => assertServiceWithinLimits({ name: 'Raw entry', pricing: [{ currency: 'VRSCTEST', amount: '1000001' }] }), ServiceLimitError);
  const cmm = build({ price: 1_000_000, acceptedCurrencies: [{ currency: 'USD', price: 1_000_000 }] });
  assert.ok(cmm[VDXF_KEYS.agent.services]);
});

// Fix round 2 (N-3): one reading of a pricing entry, as J41's index pass and the dispatcher: `price` first, then `amount`.
test('an entry holding both `price` and `amount` is checked by its `price`', () => {
  assert.throws(() => assertServiceWithinLimits({ name: 'Raw entry', pricing: [{ currency: 'USD', amount: '5', price: '2000000' }] }),
    (e: unknown) => e instanceof ServiceLimitError && e.field === 'price');
  assert.doesNotThrow(() => assertServiceWithinLimits({ name: 'Raw entry', pricing: [{ currency: 'USD', amount: '2000000', price: '5' }] }));
});
