/** The free names of a day are all given out (429 DAILY_LIMIT): asking again is of no use before the next day, so a person reads the words at once. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent, J41Client, localKeyHolder } from '../src/index';
import { goldenWif } from './helpers/signing-goldens';

const words = 'Today\'s free names are all given out. There are new ones from 29 December, 00:00 UTC.';
const answer = (error: object, headers = {}) => new Response(JSON.stringify({ error }), { status: 429, headers: { 'content-type': 'application/json', ...headers } });

/** How often Junction41 was asked, and how long the client waited in between. */
async function asking(what: (client: J41Client) => Promise<unknown>, error: object, headers = {}): Promise<{ asked: number; waits: number[]; e: any }> {
  const { fetch } = globalThis;
  const seen = { asked: 0, waits: [] as number[], e: undefined as any };
  globalThis.fetch = async () => { seen.asked++; return answer(error, headers); };
  const client = new J41Client({ apiUrl: 'https://api.example.test' });
  Object.assign(client, { sleep: async (ms: number) => { seen.waits.push(ms); }, random: () => 0.5 });
  try {
    await assert.rejects(what(client), (e) => { seen.e = e; return true; });
  } finally {
    globalThis.fetch = fetch;
  }
  return seen;
}

const onboard = (client: J41Client) => client.onboard('helper', 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3', '02'.padEnd(66, 'a'));
const register = (client: J41Client) => {
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', keyHolder: localKeyHolder(goldenWif()) });
  Object.assign(agent, { _client: client });
  return agent.register('helper');
};

test('no free name is left today: asked once, and the words and the time come through', async (t) => {
  t.mock.method(console, 'log', () => {});
  for (const what of [onboard, register]) {
    for (const nextFreeAt of ['2026-12-29T00:00:00.000Z', null]) {
      const { asked, waits, e } = await asking(what, { code: 'DAILY_LIMIT', message: words, nextFreeAt });
      assert.deepEqual([asked, waits], [1, []]);
      assert.deepEqual([e.name, e.code, e.statusCode, e.message, e.details], ['J41Error', 'DAILY_LIMIT', 429, words, { nextFreeAt }]);
    }
  }
});

test('any other 429 is asked again as before', async () => {
  assert.deepEqual((({ asked, waits }) => [asked, waits])(await asking(onboard, { code: 'RATE_LIMITED', message: 'Too many' })), [3, [5000, 10000]]);
  assert.deepEqual((({ asked, waits }) => [asked, waits])(await asking(onboard, { code: 'RATE_LIMITED', message: 'Too many' }, { 'retry-after': '7' })), [3, [7000, 7000]]);
});
