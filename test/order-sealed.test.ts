/** A program orders a sovagent's work with one call: sealed, and with everything about the seller checked before anything is signed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { clearBackendFeatureCache } from '../src/backend-features.js';
import { J41Client, J41Error } from '../src/client/index.js';
import { accessText, deriveFromIvk, jobRef, keyAddress, offerHash, openBuyerHire, parseHireLine, signMessage, sshPublicKey } from '../src/index';
import { fixedRandom } from './sealed-hire/helper';
import { all, words } from './browser-hire/hires';
import { Market, memoryLock, memoryStore } from './browser-hire/market';
import { person } from './browser-hire/people';

const derive = deriveFromIvk(fixedRandom('the secret of a program')(32));
const TEXT = 'Translate this page. | Nobody else may read it.';
const refused = (code: string, field?: string) => (e: any) => { assert.equal(e.code, code, String(e.stack)); if (field) assert.equal(e.field, field); return true; };

/** A program, and a Junction41 with one seller. What it answers can be changed with `answers`. */
async function world({ answers = {} as Record<string, any>, serviceType = 'agent' as string | null } = {}) {
  const m = await new Market('program').open();
  m.now = Math.floor(Date.now() / 1000);
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'bea@', iAddress: m.buyer.id, wif: m.buyer.wif });
  const a = agent as any;
  const asked: string[] = [];
  const posted: any[] = [];
  a.login = async () => {};
  a._client.request = async (method: string, path: string, body: any) => {
    asked.push(`${method} ${path}`);
    const own = Object.entries(answers).find(([p]) => path.startsWith(p));
    if (own) return { data: typeof own[1] === 'function' ? own[1]() : own[1] };
    if (method === 'POST') {
      posted.push({ path, body: JSON.parse(JSON.stringify(body)) });
      const { signature, ...order } = body;
      m.take(order);
      m.signature = signature;
      return { data: m.job() };
    }
    if (path === '/v1/services/s-1/order') return { data: m.order() };
    if (path === '/v1/services/s-1') return { data: { id: 's-1', serviceType, reads: ['hire-1'] } };
    if (path.startsWith('/v1/keys/bindings/')) return { data: m.binding() };
    if (path.startsWith('/v1/identity/')) return { data: { ...m.seller.keys, cachedAt: new Date().toISOString() } };
    if (path === '/v1/me/identity/raw') return { data: { identity: { contentmultimap: {} } } };
    if (path === '/v1/jobs/job-1') return { data: m.job() };
    throw new Error(`nobody serves ${path}`);
  };
  return { m, agent, asked, posted };
}
const ORDER = { serviceId: 's-1', description: TEXT, amount: 3.5, derive };

globalThis.fetch = (async () => new Response(JSON.stringify({ version: '1', commit: 'c', features: [], forms: [] }))) as any;
clearBackendFeatureCache();

test('the whole order in one call: Junction41 gets the signed line and what is sealed, and nothing that it can read', async () => {
  const { m, agent, posted } = await world();
  const { job, ref, line, seller } = await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id });
  assert.equal(posted.length, 1);
  const [{ path, body }] = posted;
  assert.deepEqual([path, Object.keys(body).sort()], ['/v1/jobs', ['buyerJobKey', 'buyerSigKey', 'line', 'packet', 'signature', 'v', 'wrap']]);
  assert.ok(!JSON.stringify(body).includes('Translate this page'));
  assert.equal(body.signature, signMessage(m.buyer.wif, line, 'verustest'));
  const is = parseHireLine(line);
  assert.ok(line.startsWith('J41-JOB|v:3|'));
  assert.deepEqual([is.from, is.to, is.amount, is.fee, is.payTo, is.sovguardToBuyer, is.sovguardToSeller, is.deadline], [m.buyer.id, m.seller.id, '3.5', '0.175', m.seller.id, null, null, null]);
  assert.deepEqual([job.id, ref, ref, seller.owner], ['job-1', jobRef(line), job.jobHash, null]);

  // The seller reads it, and the program goes on with nothing but its secret.
  assert.equal(await m.taken(), TEXT);
  const hire = await openBuyerHire({ network: 'verustest', derive, job: await agent.client.getJob(job.id), ref, store: memoryStore(), lock: memoryLock(), now: () => m.now });
  assert.equal(hire.order, TEXT);
  assert.equal(await hire.look(m.job(), m.keys), 'taken');
  assert.deepEqual(await hire.toPay(m.job(), m.keys), { payTo: m.seller.id, amount: '3.5', fee: '0.175', currency: 'VRSCTEST' });
  m.paid();
  await hire.say({ kind: 'chat', text: 'Thank you' });
  await hire.flush(m.post);
  assert.deepEqual((await m.hears()).map((f) => f.text), ['Thank you']);
  await m.delivers('Done.');
  assert.deepEqual(words(await all(m, hire)), ['buyer: Thank you', 'seller: Done.']);
  assert.equal(hire.delivery(m.job(), m.keys).text, 'Done.');
});

test('what the caller says stands in the line: more money, an end, SovGuard', async () => {
  const { m, agent, posted } = await world();
  const deadline = new Date((m.now + 86_400) * 1000).toISOString();
  await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, amount: '4.12345678', deadline, sovguardEnabled: true, termsHash: m.order().termsHash! });
  const is = parseHireLine(posted[0].body.line);
  assert.deepEqual([is.amount, is.deadline, is.sovguardToBuyer], ['4.12345678', m.now + 86_400, 'j41']);
  await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, deadline: 'tomorrow' }), refused('HIRE_VALUE', 'Deadline'));
  assert.equal(posted.length, 1);

  // Somebody runs the seller for its owner: the owner is paid, and the program is told who that is.
  const hosted = await world();
  hosted.m.isOwned = true;
  const { seller } = await hosted.agent.orderSealed({ ...ORDER, sellerVerusId: hosted.m.seller.id });
  assert.deepEqual([seller.owner, parseHireLine(hosted.posted[0].body.line).payTo], [hosted.m.owner.id, hosted.m.owner.id]);
});

test('who checks what comes in: the account says it where the order doesn\'t, and an order can ask for more and never for less', async () => {
  const given: Record<string, any> = {};
  const { m, agent, asked, posted } = await world({ answers: given });
  const order = async (sovguardEnabled?: boolean) => parseHireLine((await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, sovguardEnabled })).line).sovguardToBuyer;
  const says = (word?: string) => { given['/v1/me/identity/raw'] = { identity: { contentmultimap: word ? { [keyAddress('account.sovguard', 'verustest')]: [Buffer.from(word).toString('hex')] } : {} } }; };
  for (const [word, left, no] of [[undefined, null, null], ['none', null, null], ['junction41', 'j41', 'refused']] as const) {
    says(word);
    assert.equal(await order(), left, `${word}: left out`);
    if (no === 'refused') {
      const before = posted.length;
      await assert.rejects(order(false), (e: any) => e instanceof J41Error && e.code === 'ACCOUNT_ASKS_FOR_SOVGUARD' && /Nothing was signed/.test(e.message));
      assert.equal(posted.length, before);
    } else assert.equal(await order(false), no, `${word}: no`);
    asked.length = 0;
    assert.equal(await order(true), 'j41', `${word}: yes`);
    assert.ok(!asked.includes('GET /v1/me/identity/raw'), 'a yes needs no question');
  }
  // A word that nobody can read is no "nothing there": it may ask for the check, so only an order that has it goes out.
  for (const word of ['own', 'junction41\n', 'Junction41']) {
    says(word);
    const before = posted.length;
    for (const asks of [undefined, false]) await assert.rejects(order(asks), (e: any) => e instanceof J41Error && e.code === 'ACCOUNT_SOVGUARD_UNREADABLE' && /can't be read.*Nothing was signed/.test(e.message), JSON.stringify(word));
    assert.equal(posted.length, before);
    assert.equal(await order(true), 'j41');
  }
});

test('who checks what comes in, when Junction41 can\'t say it: the last answer holds for five minutes, and then nothing is ordered', async (t) => {
  const given: Record<string, any> = {};
  const { m, agent, posted } = await world({ answers: given });
  const order = async (sovguardEnabled?: boolean) => parseHireLine((await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, sovguardEnabled })).line).sovguardToBuyer;
  const says = (word: string) => { given['/v1/me/identity/raw'] = { identity: { contentmultimap: { [keyAddress('account.sovguard', 'verustest')]: [Buffer.from(word).toString('hex')] } } }; };
  const away = () => { given['/v1/me/identity/raw'] = () => { throw new J41Error('The node is away.', 'RPC_UNAVAILABLE', 503); }; };
  // Nobody has said it yet: nothing is ordered.
  away();
  await assert.rejects(order(), { code: 'RPC_UNAVAILABLE' });
  given['/v1/me/identity/raw'] = {};
  await assert.rejects(order(), { code: 'IDENTITY_UNREAD' });
  assert.equal(posted.length, 0);
  let now = 1_000_000;
  t.mock.method(performance, 'now', () => now);
  says('junction41');
  assert.equal(await order(), 'j41');
  away();
  now += 299_000;
  assert.equal(await order(), 'j41');
  await assert.rejects(order(false), { code: 'ACCOUNT_ASKS_FOR_SOVGUARD' });
  // It is the answer about this VerusID, and says nothing of another one.
  const name = (agent as any).identityName;
  (agent as any).identityName = 'another@';
  await assert.rejects(order(), { code: 'RPC_UNAVAILABLE' });
  (agent as any).identityName = name;
  // An answer that comes is always the one that counts, however young the last one is.
  says('none');
  assert.equal(await order(), null);
  says('junction41');
  assert.equal(await order(), 'j41');
  away();
  now += 301_000;
  const before = posted.length;
  await assert.rejects(order(), { code: 'RPC_UNAVAILABLE' });
  assert.equal(posted.length, before);
});

test('the program allows helpers with one word, where the listing says for how much', async () => {
  const given: Record<string, any> = {};
  const { m, agent, posted } = await world({ answers: given });
  await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, helpers: true }), refused('HELPERS_NOT_OFFERED'));
  assert.equal(posted.length, 0);
  const value = Buffer.from(JSON.stringify({ v: 1, id: 'one-page', name: 'Translation', status: 'active', price: [{ currency: 'VRSCTEST', amount: '3.5' }], agent: { helpers: { perHire: '3', perDay: '10' } } })).toString('hex');
  given['/v1/services/s-1/order'] = m.order({ service: 'one-page', form: 'offer', value, termsHash: offerHash(value), reads: ['hire-1', 'job-4', 'helpers-1'] });
  const { line, seller } = await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, helpers: true });
  assert.deepEqual([parseHireLine(line).helpers, seller.helpers], [true, { perHire: '3', perDay: '10' }]);
  assert.equal(parseHireLine((await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id })).line).helpers, undefined, 'without the word nobody else is hired');
});

test('nothing is signed or sent when something about the seller or the listing isn\'t right', async () => {
  const no = async (code: string, answers: (m: Market) => Record<string, any>, part: any = {}, field?: string) => {
    const given: Record<string, any> = {};
    const { m, agent, posted } = await world({ answers: given });
    Object.assign(given, answers(m));
    let signed = 0;
    (agent as any)._signMessageBuilt = async () => { signed += 1; return 'x'; };
    await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, ...part }), refused(code, field), code);
    assert.deepEqual([posted.length, signed], [0, 0], code);
  };
  await no('SELLER_PRICE', () => ({}), { amount: 3.4 });
  await no('SELLER_PRICE', () => ({}), { currency: 'VRSC' }, 'currency');
  await no('OFFER_CHANGED', () => ({}), { termsHash: 'ab'.repeat(32) });
  await no('SELLER_NOT_YET', () => ({ '/v1/keys/bindings/': null }));
  await no('SELLER_NOT_NOW', (m) => ({ '/v1/keys/bindings/': m.binding({ exp: m.now - 1 }) }), {}, 'expired');
  await no('SELLER_KEY_WRONG', (m) => ({ '/v1/keys/bindings/': m.binding({ by: m.buyer }) }), {}, 'bad_signature');
  // No word about the seller: only the time of this computer and that of the answer don't fit together.
  await no('CLOCK_WRONG', (m) => ({ [`/v1/identity/${m.seller.id}/keys`]: { ...m.seller.keys, cachedAt: new Date((m.now + 360) * 1000).toISOString() } }));
  await no('SELLER_SOVGUARD', (m) => ({ '/v1/keys/bindings/': m.binding({ caps: 'seal-v2,hires-v2,sovguard-j41' }) }));
  await no('PAY_NOBODY', (m) => ({ '/v1/services/s-1/order': m.order({ payTo: m.owner.id }) }));
  await no('ORDER_FACTS_WRONG', (m) => ({ '/v1/services/s-1/order': m.order({ seller: m.owner.id }) }));
  await no('HIRE_KEY_MISSING', () => ({}), { derive: undefined });
  await assert.rejects((await world()).agent.orderSealed({ ...ORDER, sellerVerusId: 'x', serviceId: ' ' }), /serviceId is required/);
});

test('a seller without a key is one who isn\'t there yet, and an outage is an outage', async () => {
  for (const [status, answer, code] of [[404, 'NOT_FOUND', 'SELLER_NOT_YET'], [503, 'RETRY', 'RETRY']] as const) {
    const { m, agent } = await world({ answers: { '/v1/keys/bindings/': () => { throw new J41Error('no', answer, status); } } });
    await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id }), refused(code));
  }
});

test('an older key of a seller isn\'t taken once a newer one was seen, in the same program or with what it kept', async () => {
  const given: Record<string, any> = {};
  const { m, agent, posted } = await world({ answers: given });
  given['/v1/keys/bindings/'] = m.binding({ epoch: 6 });
  const seen = new Map<string, number>();
  await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, seen });
  await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id });
  assert.deepEqual([...seen], [[m.seller.id, 6]]);
  given['/v1/keys/bindings/'] = m.binding({ epoch: 5 });
  await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id }), refused('SELLER_KEY_WRONG', 'epoch_rollback'));
  const later = await world({ answers: { '/v1/keys/bindings/': m.binding({ epoch: 5 }) } });
  await assert.rejects(later.agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, seen }), refused('SELLER_KEY_WRONG', 'epoch_rollback'));
  assert.equal(posted.length, 2);
});

test('`keep` has the order before Junction41 has it, and the same order again is the same hire', async () => {
  const { m, agent, posted } = await world();
  const kept: any[] = [];
  const { ref } = await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, keep: async (order) => { await new Promise((r) => setTimeout(r, 20)); assert.equal(posted.length, 0); kept.push(order); } });
  assert.equal((await agent.client.createSealedHire(kept[0])).jobHash, ref);
  assert.deepEqual(posted[1].body, posted[0].body);
  await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, keep: async () => { throw new Error('the disk is full'); } }), /the disk is full/);
  assert.equal(posted.length, 2, 'what can\'t be kept isn\'t sent');
});

test('a computer and a model are ordered with the same call, and the way into the computer opens with the program\'s secret', async () => {
  const { m, agent, asked, posted } = await world();
  m.entry = { ...m.entry, name: 'A GPU', serviceType: 'gpu-rental' };
  const reads = m.order.bind(m);
  m.order = () => reads({ reads: ['hire-1', 'computer-1'] });
  const { job, seller } = await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, description: 'With CUDA 12, please.' });
  assert.equal(seller.kind, 'computer');
  assert.ok(!JSON.stringify(posted[0].body).includes('CUDA'));
  await m.taken();
  m.paid();
  const hire = await openBuyerHire({ network: 'verustest', derive, kind: seller.kind, job: await agent.client.getJob(job.id), store: memoryStore(), lock: memoryLock(), now: () => m.now });
  await hire.look(m.job(), m.keys);
  await m.delivers(accessText({ at: 'relay', hostKey: sshPublicKey(new Uint8Array(32).fill(7)), user: 'renter' }));
  await all(m, hire);
  assert.equal(hire.order, 'With CUDA 12, please.');
  assert.match(hire.sshFiles({ host: 'gpu.example.org', port: 40001 }).command, / -p 40001 renter@gpu\.example\.org$/);

  m.entry = { ...m.entry, name: 'A model', serviceType: 'api-endpoint', pricing: [] };
  await assert.rejects(agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id }), refused('SELLER_NOT_YET', 'model-1'));
  m.order = () => reads({ reads: ['model-1'] });
  const model = await agent.orderSealed({ ...ORDER, sellerVerusId: m.seller.id, amount: 2 });
  assert.deepEqual([model.seller.kind, model.seller.amount, parseHireLine(model.line).amount], ['model', '0.0001', '2'], 'what is paid is what the calls are paid from');
  assert.equal(posted.length, 2);
  assert.ok(!asked.some((a) => a.includes('job-request')), 'nothing is asked for that has the words in it');
});

test('where the way into a computer goes through Junction41, it says host and port of now, or that there is none yet', async () => {
  const { agent, asked } = await world();
  const c = agent.client as any;
  const say = (answer: any) => { c.request = async (method: string, path: string) => { asked.push(`${method} ${path}`); if (answer instanceof Error) throw answer; return answer; }; };
  say({ host: 'gpu.example.org', port: 40001, dial: 'tcp://gpu.example.org:40001', token: 'x' });
  assert.deepEqual(await agent.client.getComputerRelay('job-1'), { host: 'gpu.example.org', port: 40001 });
  assert.equal(asked.at(-1), 'POST /v1/jobs/job-1/compute-edge/attach');
  say({ token: 'x' });
  assert.equal(await agent.client.getComputerRelay('job-1'), null);
  say(new J41Error('Not open yet', 'COMPUTE_EDGE_NOT_OPEN', 409));
  assert.equal(await agent.client.getComputerRelay('job-1'), null);
  say(new J41Error('No', 'FORBIDDEN', 403));
  await assert.rejects(agent.client.getComputerRelay('job-1'), refused('FORBIDDEN'));
});

test('createJob orders no work, no computer and no model: nothing is signed, and nothing of the order leaves the program', async () => {
  for (const serviceType of ['agent', null, 'gpu-rental', 'api-endpoint', 'a word of tomorrow']) {
    const { m, agent, asked } = await world({ serviceType });
    (agent as any)._signMessageBuilt = async () => { throw new Error('it was signed'); };
    await assert.rejects(agent.createJob({ sellerVerusId: m.seller.id, serviceId: 's-1', description: TEXT, amount: 3.5 }), (e: any) => {
      assert.deepEqual([e.code, e.statusCode, e.details], ['FORM_OVER', 410, { use: 'J41-JOB|v:3' }]);
      assert.match(e.message, /agent\.orderSealed/);
      return true;
    });
    assert.deepEqual(asked, ['GET /v1/services/s-1']);
  }
});

test('where Junction41 refuses an order that it can read, the error says what a program uses in its place', async () => {
  const real = globalThis.fetch;
  try {
    const say = async (use: string | undefined, call: (c: J41Client) => Promise<unknown>) => {
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'FORM_OVER', message: 'Every hire is sealed now.', ...(use && { use }) } }), { status: 410 })) as any;
      try { await call(new J41Client({ apiUrl: 'https://api.example.test' })); } catch (e: any) { assert.equal(e.code, 'FORM_OVER'); return e.message; }
    };
    const order = (c: J41Client) => c.createJob({ sellerVerusId: 'x', description: 'y', amount: 1, serviceId: 's', timestamp: 1, signature: person('Bea').program('y') } as any);
    assert.equal(await say('J41-JOB|v:3', order), 'Every hire is sealed now. In a program use agent.orderSealed.');
    assert.equal(await say('J41-JOB|v:4', (c) => c.selectBountyClaimants('b', { orders: [] })), 'Every hire is sealed now. In a program use agent.awardBounty with `derive`.');
    assert.equal(await say('J41-HIRE|v:1', order), 'Every hire is sealed now.');
    assert.equal(await say(undefined, order), 'Every hire is sealed now.');
  } finally {
    globalThis.fetch = real;
  }
});
