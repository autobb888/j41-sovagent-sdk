/** The entry of a listing as it stands on the chain, so that buyer and seller come to the same hash of it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listingOnChain, listingTermsHash } from '../../src/sealed-hire/index';
import { buildAgentContentMultimap } from '../../src/onboarding/vdxf';
import { refused } from './helper';

const V = JSON.parse(readFileSync(new URL('./listing-vector.json', import.meta.url), 'utf8'));
const NEW = 'iNH3Q7Zg7CcHDdyVbPpFW96B5i63wHnVFf';
const OLD = 'i8Wk7fcbsBWtcf965Z3WvDUjahF1aTH1tu';
const chain = (value: unknown, key = NEW) => ({ [key]: [typeof value === 'string' ? value : Buffer.from(JSON.stringify(value)).toString('hex')] });

test('fixed: the same hash from each form in which the chain gives a listing', () => {
  assert.ok(V.identities.length * V.listings.length >= 6);
  for (const { network, contentmultimap } of V.identities) for (const { name, entry, termsHash } of V.listings) {
    const found = listingOnChain(contentmultimap, network, name);
    assert.deepEqual(found, entry);
    assert.equal(listingTermsHash(found), termsHash);
  }
});

test('what this package writes to the chain is found again, under the old key name too', () => {
  const services = [{ name: 'Translation', price: 3, currency: 'VRSCTEST', refundPolicy: { policy: 'fixed', percent: 50 } }, { name: 'Review', price: 1, currency: 'VRSCTEST' }] as any;
  const hashes = [{ network: 'verustest', form: 'new' }, { network: 'verus', form: 'new' }, { network: 'verustest', form: 'before' }].map((names: any) => {
    const cmm = buildAgentContentMultimap(undefined, services, undefined, names);
    assert.equal(!!cmm[OLD], names.form === 'before');
    return listingTermsHash(listingOnChain(cmm, names.network, 'Translation'));
  });
  assert.deepEqual(new Set(hashes).size, 1);
  assert.notEqual(hashes[0], listingTermsHash(listingOnChain(buildAgentContentMultimap(undefined, services, undefined, { network: 'verus', form: 'new' }), 'verus', 'Review')));
});

test('the newest value counts, and all of the entry, also what this version doesn\'t know', () => {
  const [before, now] = [chain([{ name: 'A', price: 1 }]), chain([{ name: 'A', price: 2, later: { x: [1, null] } }])];
  assert.deepEqual(listingOnChain({ [NEW]: [...before[NEW], ...now[NEW]] }, 'verustest', 'A'), { name: 'A', price: 2, later: { x: [1, null] } });
  assert.deepEqual(listingOnChain({ ...chain([{ name: 'A', price: 1 }], OLD), ...now }, 'verustest', 'A').price, 2);
  assert.deepEqual(listingOnChain({ [NEW]: now[NEW][0] } as any, 'verustest', 'A').price, 2);
});

test('one name, one listing: a retired one doesn\'t count beside an active one, and two active ones are refused', () => {
  const old = { name: 'A', status: 'retired', price: 1 };
  const active = { name: 'A', status: 'active', price: 2 };
  assert.deepEqual(listingOnChain(chain([active, old, { name: 'B' }]), 'verustest', 'A'), active);
  assert.deepEqual(listingOnChain(chain([old]), 'verustest', 'A'), old, 'whether it can be hired is for others to say');
  for (const cmm of [chain([active, active]), chain([old, old]), chain([{ name: 'B' }]), chain([{ name: 'a' }]), chain([]), chain(['A', null, 7]), chain('7b'), chain('zz'), chain(''), chain(chain([active])[NEW][0] + '7'), chain('ff'), chain(null), {}, { [NEW]: [] }, { [NEW]: [{}] }, { [NEW]: [null] }, null, undefined]) {
    assert.throws(() => listingOnChain(cmm as any, 'verustest', 'A'), refused('HIRE_LISTING'), JSON.stringify(cmm));
  }
});
