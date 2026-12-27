/** Which forms of a signed text count until when, as Junction41's version says, and what a program that signs one of them is told. */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { clearBackendFeatureCache, fetchBackendVersion, J41Client, takesForm, tellFormEnd } from '../src/index.js';
import { JOB } from './fixtures/sale-answers.js';
import { aSignature } from './helpers/a-signature';

const API = 'https://api.example';
const DAY = 86_400_000;
const END = Date.parse('2027-05-02T00:00:00Z');
const answers = (more: object) => (async () => new Response(JSON.stringify({ version: '1', commit: 'c', features: [], ...more }))) as unknown as typeof fetch;
const forms = [{ kind: 'J41-JOB', v: 1, until: '2027-05-02' }, { kind: 'J41-JOB', v: 2, until: null }, { kind: 'J41-HIRE', v: 1, until: null }];

const before = console.error;
let said: any[] = [];
beforeEach(() => { clearBackendFeatureCache(); said = []; console.error = (line: string) => { said.push(JSON.parse(line)); }; });
afterEach(() => { console.error = before; });

test('the version keeps the rules and the forms, and an older Junction41 has none', async () => {
  const now = await fetchBackendVersion(API, answers({ rules: '0', forms }));
  assert.deepEqual([now?.rules, now?.forms], ['0', forms]);
  clearBackendFeatureCache();
  assert.deepEqual(await fetchBackendVersion(API, answers({})), { version: '1', commit: 'c', features: [] });
  assert.equal(await tellFormEnd(API, 'J41-JOB', 1, END, answers({})), null);
});

test('an end within 30 days is said once a day; one that is further away, or none, isn\'t', async () => {
  const at = (now: number, kind = 'J41-JOB', v = 1) => tellFormEnd(API, kind, v, now, answers({ forms }));
  assert.equal(await at(END - 30 * DAY - 1), null);
  assert.equal(await at(END - 30 * DAY, 'J41-JOB', 2), null);
  assert.equal(await at(END, 'J41-HIRE'), null);
  assert.equal(said.length, 0);
  assert.equal(await at(END - 30 * DAY), '2027-05-02');
  assert.equal(await at(END - 29 * DAY - 1), '2027-05-02');
  assert.equal(said.length, 1);
  assert.deepEqual([said[0].event, said[0].kind, said[0].until], ['backend.form-ends', 'J41-JOB', '2027-05-02']);
  await at(END - 29 * DAY);
  assert.equal(said.length, 2);
});

test('a sealed order says the end of the form that its own line has', async () => {
  const until = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
  const ends = [{ kind: 'J41-JOB', v: 1, until: until(2) }, { kind: 'J41-JOB', v: 2, until: until(3) }, { kind: 'J41-JOB', v: 3, until: null }];
  const asked: string[] = [];
  const isFetch = globalThis.fetch;
  let isTaken = true;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const at = new URL(String(url)).pathname;
    asked.push(at);
    if (at === '/v1/version') return new Response(JSON.stringify({ version: '1', commit: 'c', features: [], forms: ends }));
    if (!isTaken) return new Response(JSON.stringify({ error: { code: 'FORM_OVER', message: 'in words' } }), { status: 410 });
    return new Response(JSON.stringify({ data: { ...JOB, sale: null, sealed: { v: 2, accepted: false, sovguard: { toBuyer: null, toSeller: null }, last: 0 } } }));
  }) as typeof fetch;
  try {
    const client = new J41Client({ apiUrl: `${API}/`, sessionToken: 'tok' } as any);
    const order = async (line: string) => { await client.createSealedHire({ line, signature: aSignature(), packet: '{}', wrap: '{}', buyerJobKey: 'k1', buyerSigKey: 'k2' }); await new Promise((r) => { setTimeout(r, 20); }); };
    await order('J41-JOB|v:3|From:…');
    assert.deepEqual([asked, said], [['/v1/jobs', '/v1/version'], []]);
    await order('J41-JOB|v:2|From:…');
    assert.deepEqual(said.map((s) => [s.event, s.kind, s.v, s.until]), [['backend.form-ends', 'J41-JOB', 2, ends[1].until]]);
    await order('J41-JOB|v:2|From:…');
    assert.equal(said.length, 1);
    isTaken = false;
    clearBackendFeatureCache();
    await assert.rejects(order('J41-JOB|v:2|From:…'), { code: 'FORM_OVER' });
    assert.equal(said.length, 1);
  } finally { globalThis.fetch = isFetch; }
});

test('a Junction41 that can\'t be asked, or a day that can\'t be read, says nothing', async () => {
  assert.equal(await tellFormEnd(API, 'J41-JOB', 1, END, (async () => { throw new Error('down'); }) as any), null);
  assert.equal(await tellFormEnd(API, 'J41-JOB', 1, END, answers({ forms: [null, { kind: 'J41-JOB', v: 1, until: 'soon' }] })), null);
  assert.equal(said.length, 0);
});

test('which form a program writes: the one that Junction41 names, and the text of before where it names none', async () => {
  const known = [...forms, { kind: 'J41-BOUNTY', v: 0, until: '2027-05-02' }, { kind: 'J41-BOUNTY', v: 1, until: null }];
  const takes = (kind: string, v: number, more: object) => { clearBackendFeatureCache(); return takesForm(API, kind, v, answers(more)); };
  assert.deepEqual([await takes('J41-BOUNTY', 1, { forms: known }), await takes('J41-BOUNTY', 2, { forms: known }), await takes('J41-BOUNTY', 1, { forms }), await takes('J41-BOUNTY', 1, {})], [true, false, false, false]);
  clearBackendFeatureCache();
  assert.equal(await takesForm(API, 'J41-BOUNTY', 1, (async () => { throw new Error('down'); }) as any), false);
});
