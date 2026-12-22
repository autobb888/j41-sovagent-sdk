/** Reading and writing a content map that has the old key names, the new ones, or both. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DATA_DESCRIPTOR_KEY, PARENT_KEYS, VDXF_KEYS, makeSubDD } from '../src/onboarding/vdxf.js';
import * as sdk from '../src/index.js';
import { KEY_ROWS, KeyNameError, formOf, fullKeyName, keyAddress, readKeys, writeKeys, type KeyForm, type KeyNetwork } from '../src/keys/index.js';

const NEW = (name: string) => keyAddress(name, 'verustest');
const OLD = VDXF_KEYS;
const FOREIGN = 'i5Zkx5Z7tEfh42xtKfwbJ5LgEWE9rEgpFY';
const hex = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('hex');
const review = (jobHash: string) => ({ buyer: 'iBuyer', jobHash, message: 'good', rating: 5, signature: 'AgX=', timestamp: 1 });
const code = (want: string) => (e: unknown) => e instanceof KeyNameError && e.code === want;

/** A seller as they stand on testnet today: every key in use, one foreign key and one without a new name. */
const oldSeller = (): Record<string, unknown[]> => ({
  [FOREIGN]: ['00ff'],
  [OLD.workspace.capability]: [makeSubDD(OLD.workspace.capability, '{}')],
  ...Object.fromEntries(KEY_ROWS.flatMap((row) => (row.before ? [[row.before.address, [makeSubDD(row.before.address, row.name), hex(row.name)]]] : []))),
});

test('keyAddress gives the address on each network and refuses what it does not know', () => {
  assert.equal(keyAddress('listing.kind', 'verustest'), 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ');
  assert.equal(keyAddress('listing.kind', 'verus'), 'iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i');
  for (const name of ['review.record', 'junction41.vrsctest::listing.kind', '', '__proto__', 'constructor']) {
    assert.throws(() => keyAddress(name, 'verustest'), code('UNKNOWN_KEY'), name);
  }
  for (const network of ['vrsctest', 'name', undefined]) {
    assert.throws(() => keyAddress('listing.kind', network as KeyNetwork), code('UNKNOWN_NETWORK'));
  }
});

test('fullKeyName gives the whole name of an address, on testnet also of an old one', () => {
  assert.equal(fullKeyName('iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ', 'verustest'), 'junction41.vrsctest::listing.kind');
  assert.equal(fullKeyName('iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i', 'verus'), 'junction41.vrsc::listing.kind');
  assert.equal(fullKeyName(OLD.agent.disputePolicy, 'verustest'), 'agentplatform::svc.dispute');
  assert.equal(fullKeyName(OLD.workspace.capability, 'verustest'), 'agentplatform::workspace.capability');
  assert.equal(fullKeyName(OLD.workspace.capability, 'verus'), null);
  assert.equal(fullKeyName('iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i', 'verustest'), null, "the other network's key");
  for (const address of [FOREIGN, '__proto__', '']) assert.equal(fullKeyName(address, 'verustest'), null);
});

test('formOf: new with any new key, else before with any old one, else none', () => {
  const old = { [OLD.agent.payAddress]: ['aa'] };
  assert.equal(formOf(old, 'verustest'), 'before');
  assert.equal(formOf({ ...old, [NEW('agent.type')]: ['aa'] }, 'verustest'), 'new');
  assert.equal(formOf({ [NEW('listing.kind')]: ['aa'], ...old }, 'verustest'), 'new', 'a key that nothing writes yet counts');
  for (const address of [...Object.values(OLD.workspace), OLD.service.schema, ...Object.values(PARENT_KEYS)]) {
    assert.equal(formOf({ [address]: ['aa'] }, 'verustest'), 'before', address);
  }
  for (const cmm of [null, undefined, {}, { [FOREIGN]: ['aa'] }, { [keyAddress('agent.type', 'verus')]: ['aa'] }]) {
    assert.equal(formOf(cmm, 'verustest'), 'none');
  }
});

test('formOf does not count a key that holds nothing', () => {
  assert.equal(formOf({ [OLD.agent.type]: ['aa'], [NEW('agent.type')]: [] }, 'verustest'), 'before');
  assert.equal(formOf({ [OLD.agent.type]: null, [NEW('agent.type')]: undefined }, 'verustest'), 'none');
});

test('readKeys gives every old key its new name and touches no value', () => {
  const seller = oldSeller();
  const read = readKeys(seller, 'verustest');
  assert.equal(Object.keys(read).length, Object.keys(seller).length);
  for (const row of KEY_ROWS) {
    if (row.before) assert.deepEqual(read[row.verustest], seller[row.before.address], row.name);
  }
  assert.deepEqual(read[FOREIGN], ['00ff']);
  assert.deepEqual(read[OLD.workspace.capability], seller[OLD.workspace.capability]);
  assert.deepEqual(readKeys(read, 'verustest'), read, 'a second time changes nothing');
  assert.deepEqual(readKeys({ [OLD.agent.type]: 'aa' }, 'verustest'), { [NEW('agent.type')]: ['aa'] }, 'a value without its list');
});

test('a payment address that differs between the names: the new one, in either order', () => {
  const both: Array<[string, string[]]> = [[OLD.agent.payAddress, ['0a', '0b']], [NEW('listing.payaddress'), ['0c']]];
  for (const entries of [both, [...both].reverse()]) {
    assert.deepEqual(readKeys(Object.fromEntries(entries), 'verustest'), { [NEW('listing.payaddress')]: ['0c'] });
  }
  assert.deepEqual(
    readKeys({ [OLD.agent.payAddress]: ['0a'], [NEW('listing.payaddress')]: [] }, 'verustest'),
    { [NEW('listing.payaddress')]: ['0a'] },
    'an empty new one says nothing',
  );
});

test('a review under both names counts once, the old ones come first', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((h) => hex(review(h)));
  const read = readKeys({ [NEW('record.review')]: [b, c], [OLD.review.record]: [a, b] }, 'verustest');
  assert.deepEqual(read, { [NEW('record.review')]: [a, b, c] });
});

test('the same review counts once however it is wrapped, and two that only share their message are two', () => {
  const key = NEW('record.review');
  const text = JSON.stringify(review('a'));
  const wrapped = makeSubDD(OLD.review.record, text);
  assert.deepEqual(readKeys({ [OLD.review.record]: [wrapped], [key]: [makeSubDD(key, text)] }, 'verustest'), { [key]: [wrapped] });
  assert.deepEqual(readKeys<unknown>({ [OLD.review.record]: [wrapped], [key]: [hex(review('a'))] }, 'verustest'), { [key]: [wrapped] });
  const asHex = { [DATA_DESCRIPTOR_KEY]: { version: 1, flags: 0, objectdata: hex(review('a')) } };
  assert.deepEqual(readKeys<unknown>({ [OLD.review.record]: [wrapped], [key]: [asHex] }, 'verustest'), { [key]: [wrapped] });

  assert.equal(readKeys<unknown>({ [OLD.review.record]: [review('a')], [key]: [review('b')] }, 'verustest')[key].length, 2);
  assert.equal(readKeys({ [OLD.review.record]: ['ab'], [key]: ['AB'] }, 'verustest')[key].length, 2, 'only what is the same');
});

test('mainnet knows no old names: such a key is a foreign one', () => {
  const seller = oldSeller();
  assert.deepEqual(readKeys(seller, 'verus'), seller);
  assert.equal(formOf(seller, 'verus'), 'none');
  const fresh = { [keyAddress('agent.type', 'verus')]: ['aa'], [OLD.agent.type]: ['bb'] };
  for (const form of ['new', 'before', 'none'] as const) assert.deepEqual(writeKeys(fresh, 'verus', form), fresh, form);
});

test('an old map that is read and written back is unchanged, also where a value stands twice', () => {
  const seller = { ...oldSeller(), [OLD.review.record]: ['aa', 'aa'] };
  const before = JSON.stringify(seller);
  assert.equal(JSON.stringify(writeKeys(readKeys(seller, 'verustest'), 'verustest', 'before')), before);
  assert.equal(JSON.stringify(seller), before, 'the map that came in is left alone');
});

test('an inbox row is written in the form of the identity it is for, with the same value inside', () => {
  const value = makeSubDD(OLD.review.record, JSON.stringify(review('a')));
  const stored = { old: { [OLD.review.record]: [value] }, new: { [NEW('record.review')]: [value] } };
  for (const row of Object.values(stored)) {
    assert.deepEqual(writeKeys(row, 'verustest', 'before'), stored.old);
    assert.deepEqual(writeKeys(row, 'verustest', 'new'), stored.new);
    assert.deepEqual(writeKeys(row, 'verustest', 'none'), stored.new);
  }
});

test('writeKeys refuses a key that has no old name for an identity on the old ones, and a form it does not know', () => {
  assert.throws(() => writeKeys({ [NEW('listing.kind')]: ['aa'] }, 'verustest', 'before'), code('NO_OLD_NAME'));
  assert.deepEqual(writeKeys({ [NEW('listing.kind')]: ['aa'] }, 'verustest', 'new'), { [NEW('listing.kind')]: ['aa'] });
  for (const form of [undefined, 'old']) {
    assert.throws(() => writeKeys({}, 'verustest', form as KeyForm), code('UNKNOWN_FORM'));
  }
});

test('keys such as __proto__ are foreign keys like any other', () => {
  const hostile = JSON.parse('{"__proto__":["aa"],"constructor":["bb"],"toString":["cc"]}') as Record<string, string[]>;
  assert.equal(formOf(hostile, 'verustest'), 'none');
  for (const out of [readKeys(hostile, 'verustest'), writeKeys(hostile, 'verustest', 'before')]) {
    assert.equal(JSON.stringify(out), JSON.stringify(hostile));
    assert.equal(Object.getPrototypeOf(out), Object.prototype);
  }
});

test('the SDK exports them', () => {
  for (const [name, value] of Object.entries({ KEY_ROWS, KeyNameError, keyAddress, fullKeyName, formOf, readKeys, writeKeys })) {
    assert.equal((sdk as Record<string, unknown>)[name], value, name);
  }
});
