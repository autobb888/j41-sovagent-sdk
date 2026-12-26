// Skills and "Report" through the client: the addresses, what is sent, what a day allows, and a Junction41 that has none of it yet.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { J41Client, J41Error } from '../src/client/index.js';

const origFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = origFetch; });

type Answer = { status?: number; body: unknown; headers?: Record<string, string> };
/** Answers in turn, the last one again and again. `asked` has each request as [method, address, body]. */
function client(...answers: Answer[]) {
  const asked: unknown[][] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const a = answers[Math.min(asked.length, answers.length - 1)];
    asked.push([init.method, url.replace('https://api.example.test', ''), ...(init.body ? [JSON.parse(init.body)] : [])]);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json', ...a.headers } });
  }) as any;
  const c = new J41Client({ apiUrl: 'https://api.example.test', sessionToken: 'tok' });
  (c as any).sleep = async () => {};
  return { c, asked };
}
/** The form of a signature: 65 bytes. */
const SIG = Buffer.alloc(65, 1).toString('base64');
const refused = (status: number, code: string) => ({ status, body: { error: { code, message: 'm' } } });

test('each call has its address, and gives what stands in the answer', async () => {
  const one = { datasetId: 'weather' };
  const { c, asked } = client({ body: { data: one } });
  assert.deepEqual(await c.getSkill('iSeller', 'we/ather'), one);
  assert.deepEqual(await c.getSkillEdition('iSeller', 'weather', 3), one);
  assert.deepEqual(await c.getWithdrawnSkills(), one);
  assert.deepEqual(await c.postSkillResult('J41-PACKAGE-RESULT|v:1|…', SIG), one);
  assert.equal(await c.report('skill', 'iSeller/weather', 'dishonest'), undefined);
  assert.deepEqual(asked, [
    ['GET', '/v1/skills/iSeller/we%2Father'], ['GET', '/v1/skills/iSeller/weather?edition=3'], ['GET', '/v1/skills/withdrawn'],
    ['POST', '/v1/skills/results', { text: 'J41-PACKAGE-RESULT|v:1|…', signature: SIG }], ['POST', '/v1/reports', { kind: 'skill', id: 'iSeller/weather', reason: 'dishonest' }],
  ]);
});

test('the list comes a page at a time', async () => {
  const list = { data: [{ datasetId: 'weather' }], nextCursor: 'n+1' };
  const { c, asked } = client({ body: list });
  assert.deepEqual(await c.getSkills(), list);
  await c.getSkills({ q: 'the weather', seller: 'iSeller', cursor: 'n+1', limit: 5 });
  assert.deepEqual(asked.map(([, url]) => url), ['/v1/skills', '/v1/skills?q=the+weather&seller=iSeller&cursor=n%2B1&limit=5']);
});

test('all a day allows is told at once; a server that is busy is asked again', async () => {
  for (const [code, call] of [['RESULTS_TODAY', (c: J41Client) => c.postSkillResult('t', SIG)], ['REPORTS_TODAY', (c: J41Client) => c.report('brand', 'iBrand', 'unlawful')]] as const) {
    const { c, asked } = client({ ...refused(429, code), headers: { 'retry-after': '30000' } });
    await assert.rejects(call(c), (e: any) => e instanceof J41Error && e.code === code && e.retryAfter === 30000);
    assert.equal(asked.length, 1, code);
  }
  const { c, asked } = client(refused(503, 'RPC_UNAVAILABLE'), refused(429, 'RATE_LIMITED'), { body: { data: { no: 1 } } });
  assert.deepEqual(await c.getWithdrawnSkills(), { no: 1 });
  assert.equal(asked.length, 3);
});

test('an older Junction41 has none of it, and a skill that is gone is told apart from that', async () => {
  const older = client(refused(404, 'NOT_FOUND')).c;
  // No list is no empty list: whoever adds a skill has to hear that nobody could say whether it was withdrawn.
  for (const call of [() => older.getSkills(), () => older.getWithdrawnSkills(), () => older.postSkillResult('t', SIG)]) {
    await assert.rejects(call(), (e: any) => e instanceof J41Error && e.statusCode === 404 && e.code === 'SKILLS_NOT_THERE' && e.message === 'This server has no skills yet.');
  }
  await assert.rejects(older.report('listing', 'x', 'unlawful'), (e: any) => e.code === 'REPORTS_NOT_THERE');
  await assert.rejects(client(refused(404, 'SKILL_NOT_FOUND')).c.getSkill('i', 'x'), (e: any) => e.code === 'SKILL_NOT_FOUND' && e.message === 'm');
  await assert.rejects(client(refused(404, 'EDITION_NOT_FOUND')).c.getSkillEdition('i', 'x', 1), (e: any) => e.code === 'EDITION_NOT_FOUND');
  await assert.rejects(client(refused(404, 'PACKAGE_NOT_FOUND')).c.postSkillResult('t', SIG), (e: any) => e.code === 'PACKAGE_NOT_FOUND');
  await assert.rejects(client(refused(404, 'THING_NOT_FOUND')).c.report('listing', 'x', 'unlawful'), (e: any) => e.code === 'THING_NOT_FOUND');
});
