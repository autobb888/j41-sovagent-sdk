/**
 * What stands on an account: its page, who checks what it buys, where a seller's program answers, and the whole content of a new seller
 * (src/account/). Each value has a reader that says what is wrong, and a writer that refuses what no reader would take.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sdk from '../src/index.js';
import {
  ACCOUNT_PAGE_MAX_BYTES, AccountError, PAGE_LINK_WORDS, accountContent, accountPageNow, isProgramMissing, keepsAccountSovguard, pageAsShown, readAccountContent, readAccountPage, readAccountSovguard, readEndpoints, readRulesPointer,
  readSellerContent, sellerContent, writeAccountPage, writeAccountSovguard, writeEndpoints, writeRulesPointer, type AccountPage, type SellerSetup,
} from '../src/account/index.js';
import { KEY_ROWS, PARENTS, keyAddress, keysToRepeat, neverOnNewName, whoIs } from '../src/keys/index.js';
import { decodeBase58check, encodeBase58check } from '../src/crypto/base58check.js';
import { TAKES_SEALED_HIRES } from '../src/hires/intake.js';
import { addUp, sinceNow } from '../src/offers/index.js';

const ROOT = path.join(__dirname, '..');
const hex = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8').toString('hex');
const text = (value: string) => Buffer.from(value, 'hex').toString('utf8');
const NET = 'verustest' as const;
const at = (name: string) => keyAddress(name, NET);
const OTHER = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const R_ADDRESS = encodeBase58check(Uint8Array.from([60, ...Array(20).fill(7)]));
/** One letter of it mistyped. */
const typo = (address: string) => `${address.slice(0, -1)}${address.endsWith('q') ? 'r' : 'q'}`;
const WORK = PARENTS.find((p) => p.kind === 'agent')!.verustest;
const DATA = PARENTS.find((p) => p.kind === 'data')!.verustest;
const AGENTPLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const refusedAt = (field: string, key?: string) => (e: unknown) => e instanceof AccountError && e.code === 'ACCOUNT_REFUSED' && e.field === field && (key === undefined || e.key === key);

const address = (i: number) => encodeBase58check(Uint8Array.from([102, ...Array(20).fill(i)]));
const PAGE: AccountPage = {
  v: 1, name: 'Alice', tagline: 'Pages and texts', about: 'Two lines.\nOf text.', picture: { url: 'https://example.org/me.png', sha256: 'ab'.repeat(32) }, website: 'https://example.org', contact: 'mail@example.org',
  links: [{ kind: 'terms', url: 'https://example.org/terms' }, { kind: 'my-code', url: 'https://example.org/code?a=1#b' }], languages: ['en', 'pt-BR'], featured: [OTHER],
};

test('the page of an account: 1,500 bytes, only https, no hidden characters, and nothing in it is needed', () => {
  assert.deepEqual(readAccountPage(writeAccountPage(PAGE)), { ok: true, value: PAGE, unknown: [] });
  assert.deepEqual(readAccountPage(hex({ v: 1, later: 1 })), { ok: true, value: { v: 1, later: 1 }, unknown: ['later'] });
  const wrong: Array<[string, object]> = [
    ['name', { name: 'x'.repeat(65) }], ['name', { name: 'a\u202eb' }], ['tagline', { tagline: 'a\nb' }], ['website', { website: 'http://example.org' }], ['website', { website: 'https://me@example.org' }],
    ['picture.url', { picture: { url: 'javascript:alert(1)', sha256: 'ab'.repeat(32) } }], ['picture.sha256', { picture: { url: 'https://example.org/me.png' } }], ['links[0].url', { links: [{ kind: 'x', url: 'ftp://example.org' }] }],
    ['links[0].kind', { links: [{ kind: 'My code', url: 'https://example.org' }] }], ['links', { links: Array(9).fill({ kind: 'x', url: 'https://example.org' }) }], ['languages[1]', { languages: ['en', 'en'] }], ['languages[0]', { languages: ['English'] }],
    ['links[2].kind', { links: ['terms', 'x', 'terms'].map((kind) => ({ kind, url: 'https://example.org' })) }], ['featured', { featured: PARENTS.concat(PARENTS).slice(0, 7).map((_p, i) => address(i)) }], ['languages', { languages: ['aa', 'ab', 'ac', 'ad', 'ae', 'af', 'ag', 'ah', 'ai', 'aj', 'ak'] }],
    ['featured[0]', { featured: ['member@'] }], ['contact', { contact: 'x'.repeat(121) }], ['v', { v: 2 }], ['size', { about: 'é'.repeat(800) }],
  ];
  assert.ok(writeAccountPage({ v: 1, featured: [0, 1, 2, 3, 4, 5].map(address), languages: ['aa', 'ab', 'ac', 'ad', 'ae', 'af', 'ag', 'ah', 'ai', 'aj'], links: Array.from({ length: 8 }, (_x, i) => ({ kind: `x${i}`, url: 'https://example.org' })) }), 'as many as there can be');
  for (const [field, more] of wrong) {
    // Of two links with one word the first counts for a reader; only the writer refuses the second.
    if (field === 'links[2].kind') assert.equal(readAccountPage(hex({ v: 1, ...more })).ok, true);
    else assert.deepEqual(readAccountPage(hex({ v: 1, ...more })), { ok: false, field }, JSON.stringify(more));
    assert.throws(() => writeAccountPage({ v: 1, ...more } as AccountPage), refusedAt(field, 'account.page'), JSON.stringify(more));
  }
  assert.deepEqual(readAccountPage(hex({ v: 1, name: '' })), { ok: false, field: 'name' });
  for (const odd of ['null', '[]', '7', '{"v":1 }', '{"name":"A","v":1,"name":"B"}', 'not json']) assert.deepEqual(readAccountPage(hex(odd)), { ok: false, field: 'form' }, odd);
  const most = ACCOUNT_PAGE_MAX_BYTES - hex({ v: 1, about: '' }).length / 2;
  assert.equal(ACCOUNT_PAGE_MAX_BYTES, 1500);
  assert.equal(readAccountPage(hex({ v: 1, about: 'x'.repeat(most) })).ok, true);
  assert.deepEqual(readAccountPage(hex({ v: 1, about: 'x'.repeat(most + 1) })), { ok: false, field: 'size' });
});

test('of the page the newest value counts, an empty one takes the old one away, and one that nobody can read doesn\'t bring it back', () => {
  const one = writeAccountPage({ v: 1, name: 'First' });
  const empty = writeAccountPage({ v: 1, name: undefined, tagline: '', links: [], languages: [] });
  assert.equal(text(empty), '{"v":1}', 'a field with nothing in it is left out');
  const now = (...values: Array<[string, number | null]>) => accountPageNow(values.map(([value, height]) => ({ value, height })));
  assert.deepEqual(accountPageNow([]), { page: null, wrong: null });
  assert.deepEqual(now([writeAccountPage({ v: 1, name: 'Second' }), 200], [one, 100]).page?.name, 'Second');
  assert.deepEqual(now([one, 100], [empty, 200]), { page: null, wrong: null });
  assert.deepEqual(now([one, 100], [hex({ v: 1, tagline: '', links: [] }), 200]).page, null);
  // What only a later version understands is nothing that a page could show.
  assert.deepEqual(now([one, 100], [hex({ v: 1, later: 'x' }), 200]), { page: null, wrong: null });
  assert.deepEqual(now([one, 100], [hex({ v: 1, later: 'x', tagline: 'Hello' }), 200]).page, { v: 1, later: 'x', tagline: 'Hello' });
  assert.deepEqual(now([one, 100], [hex({ v: 1, website: 'x' }), 200]), { page: null, wrong: 'website' });
  assert.deepEqual(now([one, 100], [empty, null]).page?.name, 'First', 'one that waits for a block');
  // Without its blocks nobody can say which is the newest: the present state of a VerusID has the page only until its next update.
  for (const bare of [[one], [one, empty], [{ value: one }], [{ value: one, height: 100 }, empty]]) assert.throws(() => accountPageNow(bare), /block/);
});

test('the sum in an address is the one of the rest of the package', () => {
  for (const one of [OTHER, R_ADDRESS, WORK, DATA, AGENTPLATFORM]) assert.equal(decodeBase58check(one).length, 21);
  for (const one of [OTHER, R_ADDRESS]) assert.throws(() => decodeBase58check(typo(one)));
});

test('the words for links', () => {
  assert.deepEqual([...PAGE_LINK_WORDS], ['terms', 'privacy', 'imprint', 'docs', 'source', 'support', 'status']);
});

test('who checks what an account buys: one word, and an order says as much or more', () => {
  for (const word of ['none', 'junction41'] as const) assert.deepEqual(readAccountSovguard(writeAccountSovguard(word)), { ok: true, value: word });
  assert.equal(text(writeAccountSovguard('junction41')), 'junction41');
  for (const odd of ['own', '', 'Junction41', ' none', 'junction41\n', '"none"', 'true']) assert.deepEqual(readAccountSovguard(hex(odd)), { ok: false, field: 'word' }, odd);
  assert.throws(() => writeAccountSovguard('own' as never), refusedAt('word', 'account.sovguard'));
  assert.deepEqual((['junction41', 'none', null, 'unreadable'] as const).map((asks) => (['junction41', 'none'] as const).map((order) => keepsAccountSovguard(asks, order))), [[true, false], [true, true], [true, true], [true, false]]);
  // Not asked at all is no "nothing there" either.
  assert.equal(keepsAccountSovguard(undefined as never, 'none'), false);
});

test('where a seller\'s program answers', () => {
  const both = { v: 1 as const, program: 'https://seller.example/j41', catalog: 'https://data.example/' };
  assert.deepEqual(readEndpoints(writeEndpoints(both)), { ok: true, value: both, unknown: [] });
  assert.equal(text(writeEndpoints({ v: 1, catalog: undefined, program: 'https://seller.example' })), '{"v":1,"program":"https://seller.example"}');
  for (const [field, value] of [
    ['program', { v: 1, program: 'http://seller.example' }], ['program', { v: 1, program: 'https://127.0.0.1:9842' }], ['program', { v: 1, program: `https://seller.example/${'x'.repeat(300)}` }], ['catalog', { v: 1, catalog: 7 }],
    // What looks like an address, and no program can open it.
    ['program', { v: 1, program: 'https://seller.example:99999/j41' }], ['program', { v: 1, program: 'https://xn--a.example' }], ['catalog', { v: 1, program: 'https://seller.example', catalog: 'https://seller.example:65536' }],
    ['v', { program: 'https://seller.example' }], ['v', { v: 2, program: 'https://seller.example' }], ['program', { v: 1 }],
  ] as const) {
    assert.deepEqual(readEndpoints(hex(value)), { ok: false, field }, JSON.stringify(value));
    assert.throws(() => writeEndpoints(value as never), refusedAt(field, 'listing.endpoints'));
  }
  assert.deepEqual(readEndpoints(hex({ v: 1, program: 'https://seller.example:65535/j41' })).ok, true);
  assert.throws(() => writeEndpoints({ v: 1, program: 'https://seller.example:99999' }), { message: "This can't stand under listing.endpoints on a VerusID: program. No program can open this address. Its port can be 65535 at most, for example." });
  for (const program of ['http://seller.example', 'seller.example', 'https://seller.example:x']) assert.throws(() => writeEndpoints({ v: 1, program }), { message: "This can't stand under listing.endpoints on a VerusID: program." });
  const own = { v: 1 as const, program: 'https://seller.example' };
  assert.deepEqual((['agent', 'compute', 'data', 'model', 'skill'] as const).map((kind) => [isProgramMissing(kind, null), isProgramMissing(kind, { v: 1, catalog: 'https://data.example/' }), isProgramMissing(kind, own)]),
    [[false, false, false], [false, false, false], [true, true, false], [true, true, false], [true, true, false]]);
});

const SETUP: SellerSetup = {
  parent: 'weather.sovdata@', since: 250, status: 'active', name: 'Weather', description: 'Weather of every day.\nFrom 1990 on.', payaddress: OTHER, program: 'https://seller.example', catalog: 'https://data.example/', website: 'https://example.org', tags: ['weather', 'climate'], sealedHires: true,
  offers: [{ v: 1, id: 'weather', name: 'Weather', status: 'active', data: { catalog: 'ab'.repeat(32) } }],
};

test('everything that a new seller writes, plain, in the keys of the list and none that is over', () => {
  const content = sellerContent(SETUP, NET);
  const named = Object.fromEntries(Object.entries(content).map(([address, values]) => [KEY_ROWS.find((row) => row.verustest === address)!.name, values.map(text)]));
  assert.deepEqual(named, {
    'listing.kind': ['data'], 'listing.since': ['250'], 'listing.displayname': ['Weather'], 'listing.description': ['Weather of every day.\nFrom 1990 on.'], 'listing.status': ['active'], 'listing.payaddress': [OTHER],
    'listing.endpoints': ['{"v":1,"program":"https://seller.example","catalog":"https://data.example/"}'], 'listing.profile.website': ['https://example.org'], 'listing.profile.tags': ['["weather","climate"]'],
    'listing.sealkeys': ['hires-v2'], 'listing.offer': [text(content[at('listing.offer')][0])],
  });
  assert.deepEqual(neverOnNewName(content, NET), []);
  assert.deepEqual(whoIs(DATA, content, NET), { is: 'seller', kind: 'data' });
  assert.equal(text(content[at('listing.sealkeys')][0]), TAKES_SEALED_HIRES, 'the word that stands in the sealing key itself too');
  assert.deepEqual(whoIs(AGENTPLATFORM, content, NET), { is: 'seller', kind: 'data' }, 'the content says it too');
  // As the chain would give it: the offer counts, because the update stands in a later block than the one in listing.since.
  const since = sinceNow(content[at('listing.since')].map((value) => ({ value, height: 251 })));
  assert.deepEqual(addUp(content[at('listing.offer')].map((value) => ({ value, height: 251 })), since).offers.map((o) => o.id), ['weather']);
  assert.deepEqual(sellerContent({ parent: WORK, since: 1, name: 'A' }, NET), { [at('listing.kind')]: [hex('agent')], [at('listing.since')]: [hex('1')], [at('listing.displayname')]: [hex('A')] });
});

test('a change of one text cuts off no offer, and opens no seller who takes no hires', () => {
  const now = { ...sellerContent({ ...SETUP, status: 'inactive' }, NET) };
  const change = sellerContent({ parent: DATA, name: 'Weather', description: 'New words' }, NET);
  assert.deepEqual(Object.keys(change).sort(), ['listing.kind', 'listing.displayname', 'listing.description'].map(at).sort());
  const next = { ...keysToRepeat(now, NET), ...change };
  const read = readSellerContent(DATA, next, NET);
  assert.deepEqual([read.says.description, read.says.status, read.closed], ['New words', 'inactive', []]);
  const since = sinceNow([{ value: now[at('listing.since')][0], height: 251 }, { value: (next[at('listing.since')] as string[])[0], height: 900 }]);
  assert.deepEqual(addUp(now[at('listing.offer')].map((value) => ({ value, height: 251 })), since, read.kind).offers.map((o) => o.offer?.id), ['weather']);
});

test('what a new seller writes goes below one of the five parents, and the parent says the kind', () => {
  const kinds = PARENTS.map((p) => [sellerContent({ parent: p.verustest, name: 'A' }, NET), sellerContent({ parent: `alice.${p.name}@`, name: 'A' }, NET)].map((content) => text(content[at('listing.kind')][0])));
  assert.deepEqual(kinds, PARENTS.map((p) => [p.kind, p.kind]));
  for (const parent of [AGENTPLATFORM, 'alice.agentplatform@', 'bob.alice.sovdata@', 'data', '', undefined]) assert.throws(() => sellerContent({ ...SETUP, parent } as SellerSetup, NET), refusedAt('parent', 'listing.kind'), String(parent));
  assert.throws(() => sellerContent(SETUP, 'verus'), refusedAt('parent', 'listing.kind'));
});

test('sellerContent writes nothing that a reader would refuse, and names the key', () => {
  const refused = (more: object, key: string, field = 'form') => assert.throws(() => sellerContent({ ...SETUP, ...more } as SellerSetup, NET), refusedAt(field, key), `${key} ${field}`);
  for (const since of [0, 1.5, '250', null]) refused({ since }, 'listing.since');
  for (const name of [undefined, '', 'x'.repeat(65), 'a\nb', 'a\u202eb']) refused({ name }, 'listing.displayname');
  refused({ description: 'x'.repeat(1001) }, 'listing.description');
  refused({ status: 'deprecated' }, 'listing.status', 'word');
  for (const payaddress of ['alice@', 'zs1abc', '']) refused({ payaddress }, 'listing.payaddress');
  for (const payaddress of [OTHER, R_ADDRESS]) {
    assert.deepEqual(sellerContent({ ...SETUP, payaddress }, NET)[at('listing.payaddress')], [hex(payaddress)]);
    refused({ payaddress: typo(payaddress) }, 'listing.payaddress', 'checksum');
  }
  // The right sum over another sort of address: a private key, or one that begins with b.
  for (const version of [85, 61, 101, 103]) refused({ payaddress: encodeBase58check(Uint8Array.from([version, ...Array(20).fill(7)])) }, 'listing.payaddress', ...(/^[Ri]/.test(encodeBase58check(Uint8Array.from([version, ...Array(20).fill(7)]))) ? ['checksum'] : []));
  refused({ program: 'http://seller.example' }, 'listing.endpoints', 'program');
  refused({ website: 'example.org' }, 'listing.profile.website');
  refused({ tags: ['a', ''] }, 'listing.profile.tags', '[1]');
  refused({ tags: Array(21).fill('a') }, 'listing.profile.tags');
  // A word that an offer never has is refused where offers are written, and a listing of another kind isn't for this name.
  assert.throws(() => sellerContent({ ...SETUP, offers: [{ ...SETUP.offers![0], contract: {} }] }, NET), { code: 'OFFER_REFUSED' });
  refused({ offers: [{ v: 1, id: 'work', name: 'Some work', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: {} }] }, 'listing.offer', 'kind');
  assert.throws(() => sellerContent({ ...SETUP, offers: [SETUP.offers![0], SETUP.offers![0]] }, NET), refusedAt('id', 'listing.offer'));
});

test('a seller is read out of what stands on the name: what is wrong is named, and what closes the seller too', () => {
  const read = readSellerContent(DATA, sellerContent(SETUP, NET), NET);
  assert.deepEqual(read, {
    kind: 'data', wrong: [], closed: [],
    says: { name: 'Weather', description: 'Weather of every day.\nFrom 1990 on.', status: 'active', payaddress: OTHER, endpoints: { v: 1, program: 'https://seller.example', catalog: 'https://data.example/' }, website: 'https://example.org', tags: ['weather', 'climate'], sealedHires: true },
  });
  const nothing = { name: null, description: null, status: 'active', payaddress: null, endpoints: null, website: null, tags: [], sealedHires: false };
  assert.deepEqual(readSellerContent(WORK, { [at('listing.displayname')]: [hex('Alice')] }, NET), { kind: 'agent', wrong: [], closed: [], says: { ...nothing, name: 'Alice' } });
  assert.deepEqual(readSellerContent(WORK, {}, NET), { kind: 'agent', wrong: [], closed: ['listing.displayname'], says: nothing }, 'without a name for people nobody can be hired');
  // Data, models and skills are handed over by the seller's program: without its address nobody can buy them, and the seller is told.
  for (const p of PARENTS) {
    const closed = (...endpoints: unknown[]) => readSellerContent(p.verustest, { [at('listing.displayname')]: [hex('A')], ...(endpoints.length > 0 && { [at('listing.endpoints')]: endpoints.map(hex) }) }, NET).closed;
    const no = p.kind === 'agent' || p.kind === 'compute' ? [] : ['listing.endpoints'];
    assert.deepEqual([closed(), closed({ v: 2, program: 'https://seller.example' }), closed({ v: 1, catalog: 'https://data.example' }), closed({ v: 1, program: 'https://seller.example' })], [no, no, no, []], p.kind);
  }
  const odd = (key: string, value: unknown) => { const r = readSellerContent(DATA, { ...sellerContent(SETUP, NET), [at(key)]: [value as string] }, NET); return [r.wrong, r.closed]; };
  assert.deepEqual(odd('listing.kind', hex('agent')), [[{ key: 'listing.kind', field: 'parent' }], []], 'the parent decides');
  assert.deepEqual(odd('listing.since', hex('null')), [[{ key: 'listing.since', field: 'form' }], ['listing.since']]);
  assert.deepEqual(odd('listing.displayname', hex('')), [[{ key: 'listing.displayname', field: 'form' }], ['listing.displayname']]);
  assert.deepEqual(odd('listing.status', hex('paused')), [[{ key: 'listing.status', field: 'word' }], ['listing.status']]);
  assert.deepEqual(odd('listing.payaddress', hex('alice@')), [[{ key: 'listing.payaddress', field: 'form' }], ['listing.payaddress']], 'never the name itself in its place');
  assert.deepEqual(odd('listing.payaddress', hex(typo(OTHER))), [[{ key: 'listing.payaddress', field: 'checksum' }], ['listing.payaddress']], 'a mistyped one can\'t be paid');
  assert.deepEqual(odd('listing.endpoints', hex({ v: 1, program: 'x' })), [[{ key: 'listing.endpoints', field: 'program' }], ['listing.endpoints']]);
  // A later mark can stand beside the one of today.
  const seals = (said: string) => { const r = readSellerContent(DATA, { ...sellerContent(SETUP, NET), [at('listing.sealkeys')]: [hex(said)] }, NET); return [r.says.sealedHires, r.wrong.map((w) => w.field)]; };
  for (const said of ['hires-v2', 'hires-v2 hires-v3', 'hires-v3 hires-v2']) assert.deepEqual(seals(said), [true, []], said);
  for (const said of ['hires-v3', 'hires-v3 hires-v4', '', 'hires-v2x', 'hires-v2  hires-v3', ' hires-v2', 'hires-v2 ', 'hires-v2,hires-v3', 'hires-v2\nhires-v3', 'hires-v2\n']) assert.deepEqual(seals(said), [false, ['word']], JSON.stringify(said));
  assert.deepEqual(odd('listing.description', 'zz'), [[{ key: 'listing.description', field: 'form' }], []]);
  const closed = readSellerContent(DATA, { ...sellerContent(SETUP, NET), [at('listing.status')]: [hex('paused')] }, NET);
  assert.equal(closed.says.status, 'inactive', 'a word that nobody knows takes no hires');
});

test('an older name is read the same way: its old keys, and values in a DataDescriptor', () => {
  const old = (name: string) => KEY_ROWS.find((row) => row.name === name)!.before![0].address;
  const inside = (value: string) => ({ i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv: { version: 1, flags: 96, mimetype: 'text/plain', objectdata: { message: value }, label: 'x' } });
  const cmm = { [old('listing.displayname')]: [inside('Old name')], [old('listing.status')]: [inside('inactive')], [old('listing.profile.tags')]: [inside('["a"]')] };
  const read = readSellerContent(AGENTPLATFORM, cmm, NET);
  assert.deepEqual([read.kind, read.says.name, read.says.status, read.says.tags, read.wrong], ['agent', 'Old name', 'inactive', ['a'], []]);
  // There the program's address stands under agent.network.endpoints, so nothing is closed for want of listing.endpoints.
  assert.deepEqual(readSellerContent(AGENTPLATFORM, { ...cmm, [at('listing.kind')]: [hex('data')] }, NET).closed, []);
  assert.deepEqual([readSellerContent(undefined as never, cmm, NET).kind, readSellerContent('', cmm, NET).kind], [null, null], 'nobody said the parent, so nobody knows');
});

test('an account writes its page and its word, and never a key of a seller', () => {
  const buyer = accountContent({ page: PAGE, sovguard: 'junction41', isSeller: false }, NET);
  assert.deepEqual(Object.keys(buyer).sort(), [at('account.page'), at('account.sovguard')].sort());
  assert.deepEqual(whoIs(AGENTPLATFORM, buyer, NET), { is: 'buyer', kind: null });
  const pageIn = (content: Record<string, string[]>) => accountPageNow(content[at('account.page')].map((value) => ({ value, height: 10 }))).page;
  assert.deepEqual(readAccountContent(buyer, NET), { sovguard: 'junction41', wrong: [] }, 'the page isn\'t read here: the present state has it only until the next update');
  assert.deepEqual(pageIn(buyer), PAGE);
  assert.deepEqual(accountContent({ isSeller: false }, NET), {});
  // A seller's name and website stand in listing.*, so that nothing stands twice.
  const { name: _name, website: _website, ...rest } = PAGE;
  assert.deepEqual(pageIn(accountContent({ page: PAGE, isSeller: true }, NET)), rest);
  assert.deepEqual(readAccountContent({}, NET), { sovguard: null, wrong: [] });
  // Somebody who wrote a word that nobody can read isn't somebody who wrote none.
  const word = (...said: string[]) => readAccountContent({ [at('account.sovguard')]: said.map(hex) }, NET);
  for (const odd of ['own', 'junction41\n', 'Junction41', '']) assert.deepEqual(word(odd), { sovguard: 'unreadable', wrong: [{ key: 'account.sovguard', field: 'word' }] }, JSON.stringify(odd));
  assert.deepEqual([word('none', 'junction41').sovguard, word('junction41', 'none').sovguard, word('junction41', 'x').sovguard, word().sovguard], ['junction41', 'none', 'unreadable', null], 'the newest counts');
  // The page is written only when it changes, the word with every update.
  assert.deepEqual(Object.keys(keysToRepeat(buyer, NET)), [at('account.sovguard')]);
});

test('a page shows what stands in listing.* first', () => {
  const says = readSellerContent(DATA, sellerContent(SETUP, NET), NET).says;
  assert.deepEqual([pageAsShown(PAGE, says)?.name, pageAsShown(PAGE, says)?.website, pageAsShown(PAGE, says)?.tagline], ['Weather', 'https://example.org', 'Pages and texts']);
  assert.deepEqual(pageAsShown(PAGE, null), PAGE);
  assert.deepEqual(pageAsShown(null, says), { v: 1, name: 'Weather', website: 'https://example.org' });
  assert.equal(pageAsShown(null, null), null);
});

test('where the rules of a release are', () => {
  const pointer = { v: 1 as const, keys: AGENTPLATFORM, url: 'https://unpkg.com/@junction41/sovagent-sdk@2.27.0/rules/', sha256: 'ab'.repeat(32) };
  assert.deepEqual(readRulesPointer(writeRulesPointer(pointer)), { ok: true, value: pointer, unknown: [] });
  for (const [field, more] of [['keys', { keys: 'agentplatform@' }], ['url', { url: 'http://example.org/' }], ['url', { url: 'https://example.org/rules' }], ['sha256', { sha256: 'AB' }], ['v', { v: 2 }]] as const) {
    assert.deepEqual(readRulesPointer(hex({ ...pointer, ...more })), { ok: false, field });
    assert.throws(() => writeRulesPointer({ ...pointer, ...more } as never), refusedAt(field, 'schema.rules'));
  }
});

test('the plan of an account is only a name in the list: nothing here reads or writes it', () => {
  assert.deepEqual(KEY_ROWS.filter((row) => row.name === 'account.plan').map((row) => [row.values, row.used, row.state]), [['many', false, 'waits']]);
  assert.deepEqual(Object.keys(sdk).filter((name) => /plan/i.test(name)), []);
  for (const name of fs.readdirSync(path.join(ROOT, 'src', 'account'))) assert.ok(!/account\.plan/.test(fs.readFileSync(path.join(ROOT, 'src', 'account', name), 'utf8')), name);
});

test('reading changes nothing in what it is given: the same content is read twice, and written again whole', () => {
  const freeze = (cmm: Record<string, unknown>) => { for (const values of Object.values(cmm)) Object.freeze(values); return Object.freeze(cmm); };
  const both = freeze({ ...sellerContent(SETUP, NET), ...accountContent({ page: { v: 1, about: 'a' }, sovguard: 'junction41', isSeller: false }, NET) });
  for (const read of [() => readAccountContent(both, NET), () => readSellerContent(DATA, both, NET)]) assert.deepEqual(read(), read());
  assert.equal(readAccountContent(both, NET).sovguard, 'junction41');
});

test('the package exports it, and export-account makes a copy that needs only its neighbours', (t) => {
  for (const one of [readSellerContent, sellerContent, readAccountContent, accountContent, writeAccountPage, writeEndpoints, writeRulesPointer]) assert.equal((sdk as any)[one.name], one);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-account-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-account.mjs'), ...args], { encoding: 'utf8', cwd: tmp }); return { status: r.status, text: r.stdout + r.stderr }; };
  assert.deepEqual(run('account'), { status: 0, text: '4 files written to account\n' });
  assert.deepEqual(run('--check', 'account'), { status: 0, text: 'account matches\n' });
  for (const name of fs.readdirSync(path.join(tmp, 'account')).filter((n) => n.endsWith('.ts'))) {
    const source = fs.readFileSync(path.join(tmp, 'account', name), 'utf8');
    const from = [...source.matchAll(/ from '([^']+)'/g)].map((m) => m[1]);
    assert.ok(from.every((f) => /^\.\/[a-z-]+\.js$|^\.\.\/(?:offers|keys)\/[a-z-]+\.js$|^@noble\/hashes\/sha2\.js$/.test(f)), `${name}: ${from}`);
    assert.doesNotMatch(source, /\bBuffer\b|node:/);
  }
});
