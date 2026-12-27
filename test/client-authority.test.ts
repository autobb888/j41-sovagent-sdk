// The owner of a VerusID says by phone that they may take it back: what is asked for, and when there is an answer to it.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, type J41Error } from '../src/client/index.js';

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

function client(...answers: Array<{ status?: number; body: unknown }>) {
  const asked: unknown[][] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const a = answers[Math.min(asked.length, answers.length - 1)];
    asked.push([init.method, url.replace('https://api.example.test', ''), ...(init.body ? [JSON.parse(init.body)] : [])]);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as any;
  const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return { c, asked };
}
const state = (status: string, more = {}) => ({ body: { data: { status, action: 'authority_grant', ...more } } });
const refused = (status: number, code: string) => ({ status, body: { error: { code, message: 'm' } } });
const SIGNED = { text: 'J41-AUTHORITY|…', signature: 'dp1:x' };
const code = (is: string) => (e: J41Error) => e.code === is;

test('it asks for a code to scan, and names whose VerusID it would be', async () => {
  const given = { challengeId: 'c1', deeplink: 'verus://1/x', expiresAt: 'soon', message: 'J41-AUTHORITY|…', by: 'iB', byName: 'bob@', needsTwoKeys: false };
  const { c, asked } = client({ body: { data: { ...given, action: 'authority_grant', timestamp: 1, lines: [], subjectId: 'iA' } } });
  assert.deepEqual(await c.askAuthority('bob@'), { id: 'c1', deeplink: 'verus://1/x', expiresAt: 'soon', text: 'J41-AUTHORITY|…', by: 'iB', byName: 'bob@', needsTwoKeys: false });
  assert.deepEqual(asked, [['POST', '/v1/action-consent/challenge', { action: 'authority_grant', by: 'bob@' }]]);
});

test('nothing yet while the phone hasn\'t signed, and what it signed afterwards', async () => {
  const waits = client(state('pending'));
  assert.equal(await waits.c.takeAuthority('c1'), null);
  assert.deepEqual(waits.asked, [['GET', '/v1/action-consent/status/c1']]);
  assert.equal(await client(state('confirming')).c.takeAuthority('c1'), null);

  const signed = client(state('awaiting_confirm'), { body: { data: { action: 'authority_grant', updated: true, ...SIGNED, result: {} } } });
  assert.deepEqual(await signed.c.takeAuthority('c/1'), SIGNED);
  assert.deepEqual(signed.asked, [['GET', '/v1/action-consent/status/c%2F1'], ['POST', '/v1/action-consent/confirm/c%2F1']]);
});

test('an answer that got lost is given again', async () => {
  assert.deepEqual(await client(state('completed', SIGNED)).c.takeAuthority('c1'), SIGNED);
});

test('one that ran out or was refused never waits for ever', async () => {
  await assert.rejects(client(state('expired')).c.takeAuthority('c1'), code('AUTHORITY_EXPIRED'));
  await assert.rejects(client(state('refused', { code: 'AUTHORITY_CANT' })).c.takeAuthority('c1'), code('AUTHORITY_CANT'));
  await assert.rejects(client(state('completed')).c.takeAuthority('c1'), code('AUTHORITY_EXPIRED'), 'nothing signed in it');
});

test('a Junction41 that is older says that it can\'t, and why somebody can\'t be it comes through', async () => {
  await assert.rejects(client(refused(400, 'VALIDATION_ERROR')).c.askAuthority('bob@'), code('AUTHORITY_NOT_THERE'));
  await assert.rejects(client(refused(404, 'NOT_FOUND')).c.askAuthority('bob@'), code('AUTHORITY_NOT_THERE'));
  await assert.rejects(client(refused(404, 'AUTHORITY_NOT_FOUND')).c.askAuthority('bob@'), code('AUTHORITY_NOT_FOUND'));
  await assert.rejects(client(refused(409, 'AUTHORITY_CANT')).c.askAuthority('bob@'), code('AUTHORITY_CANT'));
});
