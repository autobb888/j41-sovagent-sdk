/** createJob signs the new order where both programs read it, and the seller's program takes only what the buyer signed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { J41Client } from '../src/client/index.js';
import { keypairFromWIF } from '../src/identity/keypair';
import { signMessage } from '../src/identity/signer';
import { buildHireV1, checkedOrder, checkedOrderFacts, hireFee, hireRef, keyAddress, listingTermsHash, offerHash, readHireAcceptV1, readHireV1, wordsHash, writeOffer, type OrderFacts } from '../src/index';
import { goldenWif } from './helpers/signing-goldens';

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const PAY_TO = 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3';
const WIF = goldenWif();
const ENTRY = { name: 'Code review', price: 0.1, currency: 'VRSCTEST' };
const FACTS: OrderFacts = { seller: SELLER, service: 'Code review', form: 'entry', termsHash: listingTermsHash(ENTRY), value: JSON.stringify(ENTRY), payTo: PAY_TO, currency: 'VRSCTEST', sovguardToSeller: null, reads: ['hire-1'] };
const HIRE = { sellerVerusId: SELLER, description: 'Look at this | please 🌍', amount: 0.12345678, serviceId: 's-1' };
const keys = (iaddress: string) => ({ data: { iaddress, name: iaddress === SELLER ? 'shop.agentplatform@' : 'buyer@', primaryAddresses: [keypairFromWIF(WIF).address], minimumSignatures: 1, cachedAt: new Date().toISOString() } });

/** An agent, and a Junction41 whose listing's seller reads what `reads` says. */
function world({ reads = ['hire-1'] as string[] | null, own = ['hire-1'] as string[] | null, facts = {} as Partial<OrderFacts>, iAddress = BUYER, account = '' } = {}) {
  const posted: Array<{ path: string; body: any }> = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'buyer@', iAddress, wif: WIF, reads: own ?? undefined });
  const a = agent as any;
  a.login = async () => {};
  a._client.request = async (method: string, path: string, body: any, opts: any) => {
    if (method === 'POST') {
      posted.push({ path, body: JSON.parse(JSON.stringify(body)) });
      const answer = { id: 'job-1', jobHash: body.line ? hireRef(body.line) : 'old' };
      if (opts?.check && !opts.check(answer)) throw new Error('the answer is not about this hire');
      return { data: answer };
    }
    if (path === '/v1/me/identity/raw') return { data: { identity: { contentmultimap: account ? { [keyAddress('account.sovguard', 'verustest')]: [Buffer.from(account).toString('hex')] } : {} } } };
    if (path === '/v1/services/s-1/order') return { data: { ...FACTS, ...facts } };
    if (path === '/v1/services/s-1') return { data: { id: 's-1', serviceType: 'gpu-rental', ...(reads ? { reads } : {}) } };
    if (path.startsWith('/v1/identity/shop')) return keys(SELLER);
    if (path.startsWith('/v1/identity/')) return keys(decodeURIComponent(path.split('/')[3]));
    if (path.startsWith('/v1/jobs/message/request')) return { data: {} };
    return { data: { address: PAY_TO } };
  };
  return { agent, posted };
}

test('the word goes out with every request, and only when the program says it', async () => {
  const said = (config: object) => (new J41Client({ apiUrl: 'https://api.example.test', ...config } as any) as any).saysWhatItIs['X-J41-Reads'];
  assert.equal(said({}), undefined);
  assert.equal(said({ reads: [] }), undefined);
  assert.equal(said({ reads: ['hire-1', 'steps-1', 'hire-1'] }), 'hire-1 steps-1');
  assert.equal(said({ reads: ['hire-1', 'Hire', 'x', 'a\r\nCookie: x', 7] }), 'hire-1');
  assert.equal((new J41Agent({ apiUrl: 'https://api.example.test', reads: ['hire-1'] }).client as any).saysWhatItIs['X-J41-Reads'], 'hire-1');
});

test('where both read it, the new order is signed: the seller by address, all eight decimals, the listing of now', async () => {
  for (const sellerVerusId of [SELLER, 'shop.agentplatform@']) {
    const { agent, posted } = world();
    await agent.createJob({ ...HIRE, sellerVerusId });
    assert.equal(posted.length, 1);
    const { line, words, signature, ...rest } = posted[0].body;
    assert.deepEqual([posted[0].path, words, rest], ['/v1/jobs', HIRE.description, {}]);
    const { hireNonce, ts, ...read } = readHireV1(line);
    assert.deepEqual(read, {
      from: BUYER, to: SELLER, service: 'Code review', form: 'entry', termsHash: FACTS.termsHash, wordsHash: wordsHash(hireNonce, HIRE.description), amount: '0.12345678', fee: hireFee('0.12345678'),
      currency: 'VRSCTEST', payTo: PAY_TO, sovguardToBuyer: null, sovguardToSeller: null, saleTermsHash: null, bountyHash: null,
    });
    assert.ok(Math.abs(ts - Date.now() / 1000) < 5);
    assert.equal(signature, signMessage(WIF, line, 'verustest'));
  }
  const [one, two] = await Promise.all([world(), world()].map(async (w) => { await w.agent.createJob(HIRE); return readHireV1(w.posted[0].body.line).hireNonce; }));
  assert.notEqual(one, two);
});

test('SovGuard: the listing speaks for the seller, and the buyer only for themselves, in the order or on their VerusID', async () => {
  for (const [listing, buyer, toSeller, toBuyer, account] of [[null, undefined, null, null], ['j41', undefined, 'j41', null], [null, true, null, 'j41'], ['j41', false, 'j41', null], [null, undefined, null, 'j41', 'junction41'], ['j41', undefined, 'j41', null, 'none']] as const) {
    const { agent, posted } = world({ facts: { sovguardToSeller: listing }, account });
    await agent.createJob({ ...HIRE, sovguardEnabled: buyer });
    const line = readHireV1(posted[0].body.line);
    assert.deepEqual([line.sovguardToSeller, line.sovguardToBuyer], [toSeller, toBuyer]);
  }
  const { agent, posted } = world({ account: 'junction41' });
  await assert.rejects(agent.createJob({ ...HIRE, sovguardEnabled: false }), { code: 'ACCOUNT_ASKS_FOR_SOVGUARD' });
  assert.deepEqual(posted, []);
});

test('where one of them doesn\'t read it, or the order has a deadline or data terms, everything stays in the old form', async () => {
  for (const [what, w, more] of [
    ['the seller says nothing', world({ reads: [] }), {}], ['an older Junction41', world({ reads: null }), {}], ['this program', world({ own: null }), {}],
    ['a deadline', world(), { deadline: 'tomorrow' }], ['data terms', world(), { dataTerms: { allowTraining: true } }],
  ] as const) {
    await w.agent.createJob({ ...HIRE, termsHash: 'x', ...more }).catch((e) => assert.equal(e.code, 'HIRE_LINE_DIFFERS', what)); // the old way asks for the old line
    assert.ok(w.posted.every(({ body }) => body.line === undefined), what);
  }
});

test('nothing is signed when what Junction41 says of the listing doesn\'t fit together', async () => {
  const other = { name: 'Code review', price: 5 };
  const offer = writeOffer({ v: 1, id: 'code-review', name: 'Code review', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: { length: '60m' } } as any);
  const cases: Array<[string, Partial<OrderFacts>]> = [
    ['another seller', { seller: BUYER }], ['the hash of another text', { value: JSON.stringify(other) }], ['another listing', { service: 'Another' }], ['no text', { value: null }], ['no hash', { termsHash: null }],
    ['on no chain, with a hash', { form: 'none' }], ['an offer under another id', { form: 'offer', service: 'x', value: offer, termsHash: offerHash(offer) }], ['not an offer', { form: 'offer', service: 'x', value: '7b7d', termsHash: offerHash('7b7d') }],
  ];
  for (const [what, facts] of cases) {
    const { agent, posted } = world({ facts });
    await assert.rejects(agent.createJob(HIRE), { code: 'ORDER_FACTS_WRONG' }, what);
    assert.equal(posted.length, 0, what);
  }
  assert.equal(checkedOrderFacts({ ...FACTS, form: 'offer', service: 'code-review', value: offer, termsHash: offerHash(offer) }, SELLER).form, 'offer');
  assert.equal(checkedOrderFacts({ ...FACTS, form: 'none', value: null, termsHash: null }, SELLER).form, 'none');
});

test('whoever says which terms they read signs no others', async () => {
  const { agent, posted } = world();
  await assert.rejects(agent.createJob({ ...HIRE, termsHash: '0'.repeat(64) }), { code: 'OFFER_CHANGED', detail: FACTS.termsHash });
  assert.equal(posted.length, 0);
  await agent.createJob({ ...HIRE, termsHash: FACTS.termsHash! });
  assert.equal(posted.length, 1);
});

const nonce = '2b'.repeat(32);
const line = (more = {}) => buildHireV1({
  from: BUYER, to: SELLER, service: 'Code review', form: 'entry', termsHash: FACTS.termsHash, hireNonce: nonce, wordsHash: wordsHash(nonce, HIRE.description), amount: '0.5', fee: hireFee('0.5'), currency: 'VRSCTEST',
  payTo: PAY_TO, sovguardToBuyer: null, sovguardToSeller: null, saleTermsHash: null, bountyHash: null, ts: 1766469600, ...more,
});
const jobOf = (text: string, more = {}) => ({ id: 'job-1', jobHash: hireRef(text), buyerVerusId: BUYER, description: HIRE.description, amount: 0.5, currency: 'VRSCTEST', status: 'requested', hire: { text, signature: signMessage(WIF, text, 'verustest'), form: 'signmessage' }, ...more });
const keysOf = async (id: string) => keys(id).data;

test('a hire is what its buyer signed, or it isn\'t taken', async () => {
  const text = line();
  assert.equal((await checkedOrder(jobOf(text), SELLER, keysOf)).amount, '0.5');
  const other = signMessage(goldenWif(), `${text} `, 'verustest');
  for (const [what, job, seller] of [
    ['for another seller', jobOf(line({ to: BUYER }))], ['of another buyer', jobOf(text, { buyerVerusId: SELLER })], ['another number', jobOf(text, { jobHash: '0'.repeat(64) })], ['other words', jobOf(text, { description: 'Pay me' })],
    ['another currency', jobOf(text, { currency: 'VRSC' })], ['a signature of another text', jobOf(text, { hire: { text, signature: other } })], ['no signature', jobOf(text, { hire: { text, signature: '' } })],
    ['asked by another sovagent', jobOf(text), BUYER],
  ] as const) await assert.rejects(checkedOrder(job as any, seller ?? SELLER, keysOf), { code: 'HIRE_NOT_SIGNED' }, what);
  await assert.rejects(checkedOrder(jobOf(text), SELLER, async (id) => ({ ...keys(id).data, primaryAddresses: [PAY_TO] })), { code: 'HIRE_NOT_SIGNED' }, 'keys of now');
  await assert.rejects(checkedOrder(jobOf(text, { hire: undefined }), SELLER, keysOf), { code: 'HIRE_LINE' });
});

test('the order of a bounty\'s winner names the bounty, and no other order names one', async () => {
  const [plain, won] = [line(), line({ bountyHash: 'ab'.repeat(32) })];
  assert.equal((await checkedOrder(jobOf(won, { bountyId: 'b-1' }), SELLER, keysOf)).bountyHash, 'ab'.repeat(32));
  assert.equal((await checkedOrder(jobOf(plain, { bountyId: null }), SELLER, keysOf)).bountyHash, null);
  await assert.rejects(checkedOrder(jobOf(plain, { bountyId: 'b-1' }), SELLER, keysOf), { code: 'HIRE_NOT_SIGNED' });
  await assert.rejects(checkedOrder(jobOf(won, { bountyId: null }), SELLER, keysOf), { code: 'HIRE_NOT_SIGNED' });
});

async function taken(job: object, signer?: object) {
  const w = world({ iAddress: SELLER });
  const errors: Error[] = [];
  const a = w.agent as any;
  w.agent.on('error', (e: Error) => errors.push(e));
  if (signer) { a.signer = signer; a.keyHolder = null; }
  a.handler = { onJobRequested: async () => 'accept' };
  a.running = true;
  a._client.getMyJobs = async () => ({ data: [job] });
  await a.checkForJobs();
  return { posted: w.posted, errors };
}

test('the agent takes a new order with the new text, over its number', async () => {
  const job = jobOf(line());
  const { posted: [{ path, body }], errors } = await taken(job);
  assert.deepEqual(errors, []);
  assert.equal(path, '/v1/jobs/job-1/accept');
  assert.equal(readHireAcceptV1(body.text).ref, job.jobHash);
  assert.equal(body.signature, signMessage(WIF, body.text, 'verustest'));
  for (const wrong of [jobOf(line(), { amount: 5 }), jobOf(line(), { description: 'Pay me' })]) {
    const no = await taken(wrong);
    assert.deepEqual([no.posted, no.errors.length], [[], 1]);
  }
});

test('a signer elsewhere has to give the new text for this hire, or nothing is sent', async () => {
  const job = jobOf(line());
  const text = `J41-HIRE-ACCEPT|v:1|${job.jobHash}|Ts:1766469700`;
  const signer = (message: string) => ({ signBrokered: async () => ({ message, signature: 's', timestamp: 1 }) });
  assert.deepEqual((await taken(job, signer(text))).posted.map((p) => p.body), [{ text, signature: 's' }]);
  for (const other of [text.replace(job.jobHash, '0'.repeat(64)), `J41-ACCEPT|Job:${job.jobHash}|Buyer:${BUYER}|Amt:0.5 VRSCTEST|Ts:1|I accept this job and commit to delivering the work.`]) {
    const no = await taken(job, signer(other));
    assert.deepEqual([no.posted, no.errors.length], [[], 1]);
  }
});
