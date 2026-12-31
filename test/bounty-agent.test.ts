/** The agent posts a bounty with its signed line and awards it with a sealed hire for each winner. */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { J41Client } from '../src/client/index.js';
import { localKeyHolder } from '../src/identity/key-holder';
import { signMessage } from '../src/identity/signer';
import { awardDiffers, bountyWords, deriveFromIvk, isTextOfBounty, keyAddress, newBounty, openHirePacket, openBuyerHire, parseHireLine, readBountyV1 } from '../src/index';
import { Market, memoryLock, memoryStore } from './browser-hire/market';
import { person } from './browser-hire/people';

const [PAT, ANN, BOB] = ['Pat', 'Ann', 'Bob'].map(person);
const POSTER = PAT.id;
const WIF = PAT.wif;
const derive = deriveFromIvk(new Uint8Array(32).fill(9));
const now = () => Math.floor(Date.now() / 1000);
const LINE = newBounty({ from: POSTER, title: 'A logo', words: 'Round.', amount: 5, currency: 'VRSCTEST', winners: 2, endsAt: null, now: now() - 9000 }).line;
const BOUNTY = {
  id: 'b-1', poster_verus_id: POSTER, title: 'A logo', description: 'Round.', amount: '5', currency: 'VRSCTEST', max_claimants: 2, line: LINE as string | null | undefined,
  applications: [{ id: 'a-1', applicant_verus_id: ANN.id, service_id: 's-1' }, { id: 'a-2', applicant_verus_id: BOB.id, service_id: 's-2' }],
};
const markets = [ANN, BOB].map((seller) => new Market(`of ${seller.id}`, { buyer: PAT, seller }));
before(async () => { for (const m of markets) { await m.open(); m.now = now(); } });
const READS = ['hire-1', 'steps-1', 'job-4'];
const winner = (i: number, reads = READS) => ({ applicantId: `a-${i + 1}`, applicant: markets[i].seller.id, serviceId: `s-${i + 1}`, order: markets[i].order({ reads }) });
let WINNERS: Array<ReturnType<typeof winner>>;
before(() => { WINNERS = [winner(0), winner(1)]; });

function world({ bounty = BOUNTY as object, orders = { line: LINE as string | null, winners: WINNERS as unknown[], refused: [] as unknown[] }, done = {}, key = { wif: WIF } as object, account = '' } = {}) {
  const sent: Array<{ method: string; path: string; body: any }> = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'pat@', iAddress: POSTER, ...key });
  const a = agent as any;
  a.login = async () => {};
  a._client.request = async (method: string, path: string, body: any) => {
    sent.push({ method, path, body: body && JSON.parse(JSON.stringify(body)) });
    const seller = markets.find((m) => path.includes(m.seller.id));
    if (path.startsWith('/v1/keys/bindings/')) return { data: seller!.binding() };
    if (path.startsWith('/v1/identity/')) return { data: { ...seller!.seller.keys, cachedAt: new Date().toISOString() } };
    if (path.startsWith('/v1/bounties/b-1/orders?')) return { data: orders };
    if (path === '/v1/bounties/b-1/select') return { data: { bountyId: 'b-1', status: 'awarded', jobsCreated: ['j-1'], totalCost: 5, ...done } };
    if (path === '/v1/bounties/b-1') return { data: bounty };
    if (path === '/v1/me/identity/raw') return { data: { identity: { contentmultimap: account ? { [keyAddress('account.sovguard', 'verustest')]: [Buffer.from(account).toString('hex')] } : {} } } };
    return { data: { id: 'b-1', status: 'open' } };
  };
  return { agent, sent, posted: () => sent.filter(({ method }) => method === 'POST') };
}

test('a bounty is posted with its line, and nothing that stands in the line is said a second time', async () => {
  const end = '2099-01-01T00:00:00.000Z';
  for (const key of [{ wif: WIF }, { keyHolder: localKeyHolder(WIF) }]) {
    const { agent, posted } = world({ key });
    assert.equal((await agent.postBounty({ title: ' A logo ', description: 'Round.\n', amount: 0.12345678, maxClaimants: 3, applicationDeadline: end, category: 'design' })).id, 'b-1');
    const [{ path, body: { line, signature, ...rest } }] = posted();
    assert.deepEqual([path, rest], ['/v1/bounties', { title: 'A logo', description: 'Round.', category: 'design' }]);
    const { nonce: _n, titleHash: _t, wordsHash: _w, ts, ...said } = readBountyV1(line);
    assert.deepEqual(said, { from: POSTER, amount: '0.12345678', currency: 'VRSCTEST', winners: 3, endsAt: Date.parse(end) / 1000 });
    assert.ok(Math.abs(ts - Date.now() / 1000) < 5);
    assert.equal(isTextOfBounty(readBountyV1(line), 'A logo', 'Round.'), true);
    assert.equal(signature, signMessage(WIF, line, 'verustest'));
  }
});

test('every winner gets a sealed hire of their own, all signed in one go, and nothing in it can be read', async () => {
  const { agent, posted, sent } = world();
  const done = await agent.awardBounty('b-1', ['a-1', 'a-2'], { derive });
  assert.deepEqual([done?.jobsCreated, done?.refused], [['j-1'], []]);
  assert.ok(sent.some(({ path }) => path === '/v1/bounties/b-1/orders?applicantIds=a-1%2Ca-2'));
  const [{ body }] = posted();
  assert.deepEqual(Object.keys(body), ['orders'], 'no award that Junction41 can read stands beside them');
  assert.deepEqual(done?.orders.map(({ applicantId, line }) => ({ applicantId, line })), body.orders.map(({ applicantId, line }: any) => ({ applicantId, line })), 'what was signed here, to hold the hires against');
  for (const [i, order] of body.orders.entries()) {
    const m = markets[i];
    assert.deepEqual(Object.keys(order).sort(), ['applicantId', 'buyerJobKey', 'buyerSigKey', 'line', 'packet', 'signature', 'v', 'wrap']);
    assert.deepEqual([order.applicantId, order.v, order.signature], [`a-${i + 1}`, 2, signMessage(WIF, order.line, 'verustest')]);
    const line = parseHireLine(order.line);
    assert.deepEqual([line.from, line.to, line.service, line.sovguardToBuyer, awardDiffers(line, LINE)], [POSTER, m.seller.id, 'Translation', null, null]);
    assert.equal((await openHirePacket(order, [m.intake])).text, bountyWords('A logo', 'Round.'));

    // The poster opens the hire with the same key as any other.
    const { applicantId: _, signature: _s, ...sealed } = order;
    m.take(sealed);
    assert.equal(m.ref, done!.orders[i].ref);
    assert.equal((await openBuyerHire({ network: 'verustest', derive, job: m.job(), ref: m.ref, store: memoryStore(), lock: memoryLock(), now })).order, bountyWords('A logo', 'Round.'));
  }
  const on = world();
  await on.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, sovguardEnabled: true });
  assert.equal(parseHireLine(on.posted()[0].body.orders[0].line).sovguardToBuyer, 'j41');
  const asks = world({ account: 'junction41' });
  await asks.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive });
  assert.deepEqual(asks.posted()[0].body.orders.map((one: any) => parseHireLine(one.line).sovguardToBuyer), ['j41', 'j41'], 'the account asks for it');
  const no = world({ account: 'junction41' });
  await assert.rejects(no.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, sovguardEnabled: false }), { code: 'ACCOUNT_ASKS_FOR_SOVGUARD' });
  assert.deepEqual(no.posted(), []);
});

test('the question before the award is about sealed orders, whatever else this program reads', async () => {
  const real = globalThis.fetch;
  const said: unknown[] = [];
  globalThis.fetch = (async (_url: string, init: any) => { said.push(init.headers['X-J41-Reads']); return new Response(JSON.stringify({ data: { line: LINE, winners: [], refused: [] } })); }) as any;
  try {
    const plain = new J41Client({ apiUrl: 'https://api.example.test' });
    await plain.getBountyOrders('b-1', ['a-1']);
    await plain.getBounty('b-1');
    await new J41Client({ apiUrl: 'https://api.example.test', reads: ['hire-1', 'job-4'] }).getBountyOrders('b-1', ['a-1']);
  } finally {
    globalThis.fetch = real;
  }
  assert.deepEqual(said, ['job-4', undefined, 'hire-1 job-4']);
});

test('who can\'t be hired is named before anything is signed, by Junction41 or by this program, and the others go on', async () => {
  const gone = { applicantId: 'a-2', applicant: BOB.id, code: 'AGENT_OFFLINE', message: 'It is switched off.' };
  const w = world({ orders: { line: LINE, winners: [WINNERS[0]], refused: [gone] } });
  const seen: unknown[] = [];
  const done = await w.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, look: async (facts) => { seen.push(facts.refused); assert.equal(w.posted().length, 0); return true; } });
  assert.deepEqual([seen, done?.refused, w.posted()[0].body.orders.length], [[[gone]], [gone], 1]);

  // A program that can't take a sealed award isn't awarded in another way.
  const old = world({ orders: { line: LINE, winners: [WINNERS[0], winner(1, ['hire-1', 'steps-1'])], refused: [] }, done: { refused: [{ ...gone, applicantId: 'a-1' }] } });
  let shown: any;
  const some = await old.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, look: (facts) => { shown = facts; return true; } });
  assert.deepEqual([shown.winners.map((one: any) => one.applicantId), shown.refused.map((one: any) => [one.applicantId, one.code])], [['a-1'], [['a-2', 'SELLER_NO_BOUNTY']]]);
  assert.deepEqual([old.posted()[0].body.orders.map((one: any) => one.applicantId), some?.refused.map((one) => one.code)], [['a-1'], ['SELLER_NO_BOUNTY', 'AGENT_OFFLINE']]);

  const no = world({ orders: { line: LINE, winners: [WINNERS[0]], refused: [gone] } });
  assert.equal(await no.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, look: () => false }), null);
  assert.equal(no.posted().length, 0);

  const nobody = world({ orders: { line: LINE, winners: [winner(0, [])], refused: [gone] } });
  await assert.rejects(nobody.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive }), (e: any) => {
    assert.deepEqual([e.code, e.details.refused.map((one: any) => one.code)], ['NO_WINNER', ['AGENT_OFFLINE', 'SELLER_NO_BOUNTY']]);
    return true;
  });
  assert.equal(nobody.posted().length, 0);
});

test('the time in the orders is that of the signature, however long somebody looked', async (t) => {
  const { agent, posted } = world();
  const begin = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: begin });
  await agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, look: () => { t.mock.timers.setTime(begin + 300_000); return true; } });
  assert.equal(parseHireLine(posted()[0].body.orders[0].line).ts, Math.floor((begin + 300_000) / 1000));

  const late = world();
  t.mock.timers.setTime(begin);
  await assert.rejects(late.agent.awardBounty('b-1', ['a-1', 'a-2'], { derive, look: () => { t.mock.timers.setTime(begin + 3_600_000); return true; } }), { code: 'SELLER_UNREAD' });
  assert.equal(late.posted().length, 0, 'what was looked at is too old, so nothing is signed for some of them alone');
});

test('nothing is signed without a key for the hires, for a bounty without a line, or about somebody who wasn\'t chosen', async () => {
  const no = async (code: string, w: ReturnType<typeof world>, ids: string[], opts: any = { derive }) => {
    (w.agent as any)._signMessageBuilt = async () => { throw new Error('it was signed'); };
    await assert.rejects(w.agent.awardBounty('b-1', ids, opts), { code });
    assert.equal(w.posted().length, 0);
  };
  await no('HIRE_KEY_MISSING', world(), ['a-1', 'a-2'], null);
  await no('HIRE_KEY_MISSING', world(), ['a-1', 'a-2'], { look: () => true });
  await no('BOUNTY_HAS_NO_LINE', world({ bounty: { ...BOUNTY, line: null }, orders: { line: null, winners: WINNERS, refused: [] } }), ['a-1', 'a-2']);
  await no('BOUNTY_DIFFERS', world(), ['a-1']);
  await no('BOUNTY_DIFFERS', world({ bounty: { ...BOUNTY, amount: '50' } }), ['a-1', 'a-2']);
  await no('NO_WINNER', world(), ['a-1', 'a-2'], { derive, seen: new Map(markets.map((m) => [m.seller.id, 99])) }); // newer keys of them were seen before
});
