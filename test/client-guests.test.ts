// Hosted sovagents through the client: the addresses, what is sent, and a Junction41 that has none of it yet.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, J41Error } from '../src/client/index.js';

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
const SIG = Buffer.alloc(72, 1).toString('base64');
const refused = (status: number, code: string) => ({ status, body: { error: { code, message: 'm' } } });

test('each call has its address, and gives what stands in the answer', async () => {
  const { c, asked } = client({ body: { data: { id: 'g1' } } });
  const offer = { text: 'J41-GUEST|…', signature: SIG, listing: 'ab' };
  assert.deepEqual(await c.offerToRun(offer), { id: 'g1' });
  await c.myGuests('owner');
  await c.agreeToHost('a/b', SIG);
  await c.endHosting('g1');
  await c.runItMyself('g1', { text: 't', signature: SIG });
  await c.passedOn('g/1', 'ab'.repeat(32));
  assert.deepEqual(asked, [
    ['POST', '/v1/guests', offer], ['GET', '/v1/me/guests?as=owner'], ['POST', '/v1/guests/a%2Fb/agree', { signature: SIG }], ['POST', '/v1/guests/g1/end'], ['POST', '/v1/guests/g1/own', { text: 't', signature: SIG }],
    ['POST', '/v1/guests/g%2F1/passed-on', { txid: 'ab'.repeat(32) }],
  ]);
});

test('a name is registered for its owner with the id of the agreement in both steps, and everybody else sends what they did', async () => {
  const { c, asked } = client({ body: { status: 'challenge' } });
  await c.onboard('olive', 'R1', '02', 'agent', 'g1');
  await c.onboardWithSignature('olive', 'R1', '02', 'c', 't', SIG, 'agent', 'g1');
  await c.onboard('olive', 'R1', '02');
  await c.onboardWithSignature('olive', 'R1', '02', 'c', 't', SIG);
  assert.deepEqual(asked.map(([, , body]) => (body as any).guestId), ['g1', 'g1', undefined, undefined]);
  assert.deepEqual(asked[2][2], { name: 'olive', address: 'R1', pubkey: '02', kind: 'agent' });
});

test('an older Junction41 has none of it, and an agreement or an owner that isn\'t there is told apart from that', async () => {
  await assert.rejects(client(refused(404, 'NOT_FOUND')).c.myGuests('host'), (e: any) => e instanceof J41Error && e.code === 'HOSTING_NOT_THERE');
  await assert.rejects(client(refused(404, 'GUEST_NOT_FOUND')).c.endHosting('x'), (e: any) => e.code === 'GUEST_NOT_FOUND');
  await assert.rejects(client(refused(404, 'OWNER_NOT_FOUND')).c.offerToRun({ text: 't', signature: SIG, listing: 'ab' }), (e: any) => e.code === 'OWNER_NOT_FOUND');
});

test('the same text is the same offer, so it is sent again when the server is busy', async () => {
  const { c, asked } = client(refused(502, 'BAD_GATEWAY'), { body: { data: { id: 'g1' } } });
  assert.deepEqual(await c.offerToRun({ text: 't', signature: SIG, listing: 'ab' }), { id: 'g1' });
  assert.equal(asked.length, 2);
});
