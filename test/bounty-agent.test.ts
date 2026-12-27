/** The agent posts a bounty with its signed line and awards it with an order for each winner, and does both in the form of before where Junction41 is older. */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { clearBackendFeatureCache } from '../src/backend-features.js';
import { signMessage } from '../src/identity/signer';
import { bountyHash, bountyWords, buildBountyAwardMessage, isTextOfBounty, listingTermsHash, newBounty, readBountyV1, readHireV1, wordsHash } from '../src/index';
import { goldenWif } from './helpers/signing-goldens';

const API = 'https://api.example.test';
const POSTER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const [ONE, TWO] = ['iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW', 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg'];
const WIF = goldenWif();
const ENTRY = { name: 'Logos', price: 1, currency: 'VRSCTEST' };
const order = (seller: string, more = {}) => ({ seller, service: 'Logos', form: 'entry', termsHash: listingTermsHash(ENTRY), value: JSON.stringify(ENTRY), payTo: seller, currency: 'VRSCTEST', sovguardToSeller: null, reads: ['hire-1'], ...more });
const LINE = newBounty({ from: POSTER, title: 'A logo', words: 'Round.', amount: 5, currency: 'VRSCTEST', winners: 2, endsAt: null, now: 1766460000 }).line;
const BOUNTY = {
  id: 'b-1', poster_verus_id: POSTER, title: 'A logo', description: 'Round.', amount: '5', currency: 'VRSCTEST', max_claimants: 2, line: LINE as string | null | undefined,
  applications: [{ id: 'a-1', applicant_verus_id: ONE, service_id: 's-1' }, { id: 'a-2', applicant_verus_id: TWO, service_id: 's-2' }],
};
const WINNERS = [{ applicantId: 'a-1', applicant: ONE, serviceId: 's-1', order: order(ONE) }, { applicantId: 'a-2', applicant: TWO, serviceId: 's-2', order: order(TWO) }];

const real = globalThis.fetch;
let forms: unknown[] | undefined;
beforeEach(() => { clearBackendFeatureCache(); forms = [{ kind: 'J41-BOUNTY', v: 1, until: null }]; globalThis.fetch = (async () => new Response(JSON.stringify({ version: '1', commit: 'c', features: [], ...(forms ? { forms } : {}) }))) as any; });
afterEach(() => { globalThis.fetch = real; });

function world({ bounty = BOUNTY as object, orders = { line: LINE as string | null, winners: WINNERS as unknown[], refused: [] as unknown[] } } = {}) {
  const sent: Array<{ method: string; path: string; body: any }> = [];
  const agent = new J41Agent({ apiUrl: API, network: 'verustest', identityName: 'poster@', iAddress: POSTER, wif: WIF });
  const a = agent as any;
  a.login = async () => {};
  a._client.request = async (method: string, path: string, body: any) => {
    sent.push({ method, path, body: body && JSON.parse(JSON.stringify(body)) });
    if (path.startsWith('/v1/bounties/b-1/orders?')) return { data: orders };
    if (path === '/v1/bounties/b-1/select') return { data: { bountyId: 'b-1', status: 'awarded', jobsCreated: ['j-1'], totalCost: 5 } };
    if (path === '/v1/bounties/b-1') return { data: bounty };
    return { data: { id: 'b-1', status: 'open' } };
  };
  return { agent, sent, posted: () => sent.filter(({ method }) => method === 'POST') };
}

test('a bounty is posted with its line, and nothing that stands in the line is said a second time', async () => {
  const { agent, posted } = world();
  const end = '2099-01-01T00:00:00.000Z';
  assert.equal((await agent.postBounty({ title: ' A logo ', description: 'Round.\n', amount: 0.12345678, maxClaimants: 3, applicationDeadline: end, category: 'design' })).id, 'b-1');
  const [{ path, body: { line, signature, ...rest } }] = posted();
  assert.deepEqual([path, rest], ['/v1/bounties', { title: 'A logo', description: 'Round.', category: 'design' }]);
  const { nonce: _n, titleHash: _t, wordsHash: _w, ts, ...said } = readBountyV1(line);
  assert.deepEqual(said, { from: POSTER, amount: '0.12345678', currency: 'VRSCTEST', winners: 3, endsAt: Date.parse(end) / 1000 });
  assert.ok(Math.abs(ts - Date.now() / 1000) < 5);
  assert.equal(isTextOfBounty(readBountyV1(line), 'A logo', 'Round.'), true);
  assert.equal(signature, signMessage(WIF, line, 'verustest'));
});

test('an older Junction41 gets the bounty in the form of before', async () => {
  forms = undefined;
  const { agent, posted } = world();
  await agent.postBounty({ title: 'A logo', description: 'Round.', amount: 5 });
  assert.deepEqual([posted()[0].body.line, posted()[0].body.amount, posted()[0].body.currency], [undefined, 5, 'VRSCTEST']);
});

test('every winner is hired with an order of their own, all signed in one go', async () => {
  const { agent, posted, sent } = world();
  const done = await agent.awardBounty('b-1', ['a-1', 'a-2']);
  assert.deepEqual([done?.jobsCreated, done?.refused], [['j-1'], []]);
  assert.ok(sent.some(({ path }) => path === '/v1/bounties/b-1/orders?applicantIds=a-1%2Ca-2'));
  const [{ body }] = posted();
  assert.deepEqual(Object.keys(body), ['orders']);
  assert.deepEqual(body.orders.map((one: any) => one.applicantId), ['a-1', 'a-2']);
  assert.deepEqual(done?.orders, body.orders.map(({ applicantId, line }: any) => ({ applicantId, line })), 'what was signed here, to hold the hires against');
  for (const [i, { line, signature }] of body.orders.entries()) {
    const read = readHireV1(line);
    assert.deepEqual([read.from, read.to, read.amount, read.bountyHash], [POSTER, [ONE, TWO][i], '5', bountyHash(LINE)]);
    assert.equal(read.wordsHash, wordsHash(read.hireNonce, bountyWords('A logo', 'Round.')));
    assert.equal(signature, signMessage(WIF, line, 'verustest'));
  }
});

test('who can\'t be hired any more is named before anything is signed, and the others go on', async () => {
  const gone = { applicantId: 'a-2', applicant: TWO, code: 'AGENT_OFFLINE', message: 'It is switched off.' };
  const w = world({ orders: { line: LINE, winners: [WINNERS[0]], refused: [gone] } });
  const seen: unknown[] = [];
  const done = await w.agent.awardBounty('b-1', ['a-1', 'a-2'], { look: async (facts) => { seen.push(facts.refused); assert.equal(w.posted().length, 0); return true; } });
  assert.deepEqual([seen, done?.refused, w.posted()[0].body.orders.length], [[[gone]], [gone], 1]);

  const no = world({ orders: { line: LINE, winners: [WINNERS[0]], refused: [gone] } });
  assert.equal(await no.agent.awardBounty('b-1', ['a-1', 'a-2'], { look: () => false }), null);
  assert.equal(no.posted().length, 0);

  const nobody = world({ orders: { line: LINE, winners: [], refused: [gone] } });
  await assert.rejects(nobody.agent.awardBounty('b-1', ['a-2']), { code: 'NO_WINNER' });
  assert.equal(nobody.posted().length, 0);
});

test('a winner with an older program is awarded beside the orders, in the text of before', async () => {
  const { agent, posted } = world({ orders: { line: LINE, winners: [WINNERS[0], { ...WINNERS[1], order: order(TWO, { reads: [] }) }], refused: [] } });
  const done = await agent.awardBounty('b-1', ['a-1', 'a-2']);
  const [{ body }] = posted();
  assert.deepEqual(done?.orders, [{ applicantId: 'a-1', line: body.orders[0].line }], 'the other has none');
  assert.deepEqual([body.orders.length, body.applicantIds, body.listings], [1, ['a-2'], [{ applicantId: 'a-2', serviceId: 's-2', termsHash: listingTermsHash(ENTRY) }]]);
  assert.equal(body.signature, signMessage(WIF, buildBountyAwardMessage('b-1', [TWO], body.timestamp), 'verustest'));
});

test('an older Junction41 is awarded as before, without asking it for orders', async () => {
  const { line: _none, ...older } = BOUNTY;
  const { agent, posted, sent } = world({ bounty: older });
  await agent.awardBounty('b-1', ['a-2']);
  assert.ok(!sent.some(({ path }) => path.includes('/orders')));
  const [{ body }] = posted();
  assert.deepEqual([body.orders, body.applicantIds, body.signature], [undefined, ['a-2'], signMessage(WIF, buildBountyAwardMessage('b-1', [TWO], body.timestamp), 'verustest')]);
  await assert.rejects(agent.awardBounty('b-1', ['a-9']), { code: 'INVALID_APPLICANTS' });
});

test('an answer about somebody who wasn\'t chosen is signed for nobody', async () => {
  const { agent, posted } = world();
  await assert.rejects(agent.awardBounty('b-1', ['a-1']), { code: 'BOUNTY_DIFFERS' });
  assert.equal(posted().length, 0);
});
