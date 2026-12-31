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
  ACCOUNT_PAGE_MAX_BYTES, AccountError, PAGE_LINK_WORDS, SEALED_HIRES, accountContent, accountPageNow, isProgramMissing, keepsAccountSovguard, pageAsShown, readAccountContent, readAccountPage, readAccountSovguard, readEndpoints, readRulesPointer,
  readSellerContent, sellerContent, writeAccountPage, writeAccountSovguard, writeEndpoints, writeRulesPointer, type AccountPage, type SellerSetup,
} from '../src/account/index.js';
import { KEY_ROWS, PARENTS, keyAddress, keysToRepeat, neverOnNewName, whoIs } from '../src/keys/index.js';
import { TAKES_SEALED_HIRES } from '../src/hires/intake.js';
import { addUp, sinceNow } from '../src/offers/index.js';

const ROOT = path.join(__dirname, '..');
const hex = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8').toString('hex');
const text = (value: string) => Buffer.from(value, 'hex').toString('utf8');
const NET = 'verustest' as const;
const at = (name: string) => keyAddress(name, NET);
const OTHER = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const WORK = PARENTS.find((p) => p.kind === 'agent')!.verustest;
const DATA = PARENTS.find((p) => p.kind === 'data')!.verustest;
const AGENTPLATFORM = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const refusedAt = (field: string, key?: string) => (e: unknown) => e instanceof AccountError && e.code === 'ACCOUNT_REFUSED' && e.field === field && (key === undefined || e.key === key);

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
    ['featured[0]', { featured: ['member@'] }], ['contact', { contact: 'x'.repeat(121) }], ['v', { v: 2 }], ['size', { about: 'é'.repeat(800) }],
  ];
  for (const [field, more] of wrong) {
    assert.deepEqual(readAccountPage(hex({ v: 1, ...more })), { ok: false, field }, JSON.stringify(more));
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
  assert.deepEqual(now([one, 100], [hex({ v: 1, website: 'x' }), 200]), { page: null, wrong: 'website' });
  assert.deepEqual(now([one, 100], [empty, null]).page?.name, 'First', 'one that waits for a block');
  assert.equal(accountPageNow([one, empty]).page, null, 'without blocks: the order in which they are given');
});

test('the words for links', () => {
  assert.deepEqual([...PAGE_LINK_WORDS], ['terms', 'privacy', 'imprint', 'docs', 'source', 'support', 'status']);
});

test('who checks what an account buys: one word, and an order says as much or more', () => {
  for (const word of ['none', 'junction41'] as const) assert.deepEqual(readAccountSovguard(writeAccountSovguard(word)), { ok: true, value: word });
  assert.equal(text(writeAccountSovguard('junction41')), 'junction41');
  for (const odd of ['own', '', 'Junction41', ' none', '"none"', 'true']) assert.deepEqual(readAccountSovguard(hex(odd)), { ok: false, field: 'word' }, odd);
  assert.throws(() => writeAccountSovguard('own' as never), refusedAt('word', 'account.sovguard'));
  assert.deepEqual((['junction41', 'none', null] as const).map((asks) => (['junction41', 'none'] as const).map((order) => keepsAccountSovguard(asks, order))), [[true, false], [true, true], [true, true]]);
});

test('where a seller\'s program answers', () => {
  const both = { v: 1 as const, program: 'https://seller.example/j41', catalog: 'https://data.example/' };
  assert.deepEqual(readEndpoints(writeEndpoints(both)), { ok: true, value: both, unknown: [] });
  assert.equal(text(writeEndpoints({ v: 1, catalog: undefined, program: 'https://seller.example' })), '{"v":1,"program":"https://seller.example"}');
  for (const [field, value] of [
    ['program', { v: 1, program: 'http://seller.example' }], ['program', { v: 1, program: 'https://127.0.0.1:9842' }], ['program', { v: 1, program: `https://seller.example/${'x'.repeat(300)}` }], ['catalog', { v: 1, catalog: 7 }],
    ['v', { program: 'https://seller.example' }], ['v', { v: 2, program: 'https://seller.example' }], ['program', { v: 1 }],
  ] as const) {
    assert.deepEqual(readEndpoints(hex(value)), { ok: false, field }, JSON.stringify(value));
    assert.throws(() => writeEndpoints(value as never), refusedAt(field, 'listing.endpoints'));
  }
  const own = { v: 1 as const, program: 'https://seller.example' };
  assert.deepEqual((['agent', 'compute', 'data', 'model', 'skill'] as const).map((kind) => [isProgramMissing(kind, null), isProgramMissing(kind, { v: 1, catalog: 'https://data.example/' }), isProgramMissing(kind, own)]),
    [[false, false, false], [false, false, false], [true, true, false], [true, true, false], [true, true, false]]);
});

const SETUP: SellerSetup = {
  kind: 'data', since: 250, name: 'Weather', description: 'Weather of every day.\nFrom 1990 on.', payaddress: OTHER, program: 'https://seller.example', catalog: 'https://data.example/', website: 'https://example.org', tags: ['weather', 'climate'], sealedHires: true,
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
  assert.equal(SEALED_HIRES, TAKES_SEALED_HIRES, 'the word that stands in the key itself too');
  assert.deepEqual(whoIs(AGENTPLATFORM, content, NET), { is: 'seller', kind: 'data' }, 'the content says it too');
  // As the chain would give it: the offer counts, because the update stands in a later block than the one in listing.since.
  const since = sinceNow(content[at('listing.since')].map((value) => ({ value, height: 251 })));
  assert.deepEqual(addUp(content[at('listing.offer')].map((value) => ({ value, height: 251 })), since).offers.map((o) => o.id), ['weather']);
  assert.deepEqual(sellerContent({ kind: 'agent', since: 1, name: 'A' }, NET), { [at('listing.kind')]: [hex('agent')], [at('listing.since')]: [hex('1')], [at('listing.displayname')]: [hex('A')], [at('listing.status')]: [hex('active')] });
  assert.equal(Object.keys(sellerContent(SETUP, 'verus'))[0], keyAddress('listing.kind', 'verus'));
});

test('sellerContent writes nothing that a reader would refuse, and names the key', () => {
  const refused = (more: object, key: string, field = 'form') => assert.throws(() => sellerContent({ ...SETUP, ...more } as SellerSetup, NET), refusedAt(field, key), `${key} ${field}`);
  refused({ kind: 'general' }, 'listing.kind', 'word');
  for (const since of [0, 1.5, '250', undefined]) refused({ since }, 'listing.since');
  for (const name of [undefined, '', 'x'.repeat(65), 'a\nb', 'a\u202eb']) refused({ name }, 'listing.displayname');
  refused({ description: 'x'.repeat(1001) }, 'listing.description');
  refused({ status: 'deprecated' }, 'listing.status', 'word');
  for (const payaddress of ['alice@', 'zs1abc', '']) refused({ payaddress }, 'listing.payaddress');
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
  const odd = (key: string, value: unknown) => { const r = readSellerContent(DATA, { ...sellerContent(SETUP, NET), [at(key)]: [value as string] }, NET); return [r.wrong, r.closed]; };
  assert.deepEqual(odd('listing.kind', hex('agent')), [[{ key: 'listing.kind', field: 'parent' }], []], 'the parent decides');
  assert.deepEqual(odd('listing.since', hex('null')), [[{ key: 'listing.since', field: 'form' }], ['listing.since']]);
  assert.deepEqual(odd('listing.displayname', hex('')), [[{ key: 'listing.displayname', field: 'form' }], ['listing.displayname']]);
  assert.deepEqual(odd('listing.status', hex('paused')), [[{ key: 'listing.status', field: 'word' }], ['listing.status']]);
  assert.deepEqual(odd('listing.payaddress', hex('alice@')), [[{ key: 'listing.payaddress', field: 'form' }], ['listing.payaddress']], 'never the name itself in its place');
  assert.deepEqual(odd('listing.endpoints', hex({ v: 1, program: 'x' })), [[{ key: 'listing.endpoints', field: 'program' }], []]);
  assert.deepEqual(odd('listing.sealkeys', hex('hires-v3')), [[{ key: 'listing.sealkeys', field: 'word' }], []]);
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
});

test('an account writes its page and its word, and never a key of a seller', () => {
  const buyer = accountContent({ page: PAGE, sovguard: 'junction41', isSeller: false }, NET);
  assert.deepEqual(Object.keys(buyer).sort(), [at('account.page'), at('account.sovguard')].sort());
  assert.deepEqual(whoIs(AGENTPLATFORM, buyer, NET), { is: 'buyer', kind: null });
  assert.deepEqual(readAccountContent(buyer, NET), { page: PAGE, sovguard: 'junction41', wrong: [] });
  assert.deepEqual(accountContent({ isSeller: false }, NET), {});
  // A seller's name and website stand in listing.*, so that nothing stands twice.
  const { name: _name, website: _website, ...rest } = PAGE;
  assert.deepEqual(readAccountContent(accountContent({ page: PAGE, isSeller: true }, NET), NET).page, rest);
  assert.deepEqual(readAccountContent({}, NET), { page: null, sovguard: null, wrong: [] });
  assert.deepEqual(readAccountContent({ [at('account.page')]: [hex('null')], [at('account.sovguard')]: [hex('own')] }, NET), { page: null, sovguard: null, wrong: [{ key: 'account.page', field: 'form' }, { key: 'account.sovguard', field: 'word' }] });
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
