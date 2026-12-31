/** The order of before in its newer form, `J41-HIRE|v:1`: no new hire is made with it, and a seller's program goes on with those that are there, if they are what the buyer signed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { J41Client } from '../src/client/index.js';
import { keypairFromWIF } from '../src/identity/keypair';
import { signMessage } from '../src/identity/signer';
import { buildHireV1, checkedOrder, checkedOrderFacts, hireFee, hireRef, listingTermsHash, newOrder, offerHash, readHireAcceptV1, readHireV1, wordsHash, writeOffer, type OrderFacts } from '../src/index';
import { goldenWif } from './helpers/signing-goldens';

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const PAY_TO = 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3';
const WIF = goldenWif();
const ENTRY = { name: 'Code review', price: 0.1, currency: 'VRSCTEST' };
const FACTS: OrderFacts = { seller: SELLER, service: 'Code review', form: 'entry', termsHash: listingTermsHash(ENTRY), value: JSON.stringify(ENTRY), payTo: PAY_TO, currency: 'VRSCTEST', sovguardToSeller: null, reads: ['hire-1'] };
const WORDS = 'Look at this | please 🌍';
const keys = (iaddress: string) => ({ data: { iaddress, name: iaddress === SELLER ? 'shop.agentplatform@' : 'buyer@', primaryAddresses: [keypairFromWIF(WIF).address], minimumSignatures: 1, cachedAt: new Date().toISOString() } });

/** An agent, and a Junction41 that keeps what it gets. */
function world() {
  const posted: Array<{ path: string; body: any }> = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'shop@', iAddress: SELLER, wif: WIF });
  const a = agent as any;
  a.login = async () => {};
  a._client.request = async (method: string, path: string, body: any) => {
    if (method === 'POST') posted.push({ path, body: JSON.parse(JSON.stringify(body)) });
    return path.startsWith('/v1/identity/') ? keys(decodeURIComponent(path.split('/')[3])) : { data: { id: 'job-1' } };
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

test('what Junction41 says of a listing has to fit together', () => {
  const other = { name: 'Code review', price: 5 };
  const offer = writeOffer({ v: 1, id: 'code-review', name: 'Code review', status: 'active', price: [{ currency: 'VRSCTEST', amount: '1' }], agent: { length: '60m' } } as any);
  const cases: Array<[string, Partial<OrderFacts>]> = [
    ['another seller', { seller: BUYER }], ['the hash of another text', { value: JSON.stringify(other) }], ['another listing', { service: 'Another' }], ['no text', { value: null }], ['no hash', { termsHash: null }],
    ['on no chain, with a hash', { form: 'none' }], ['an offer under another id', { form: 'offer', service: 'x', value: offer, termsHash: offerHash(offer) }], ['not an offer', { form: 'offer', service: 'x', value: '7b7d', termsHash: offerHash('7b7d') }],
  ];
  for (const [what, facts] of cases) assert.throws(() => checkedOrderFacts({ ...FACTS, ...facts }, SELLER), { code: 'ORDER_FACTS_WRONG' }, what);
  assert.equal(checkedOrderFacts({ ...FACTS, form: 'offer', service: 'code-review', value: offer, termsHash: offerHash(offer) }, SELLER).form, 'offer');
  assert.equal(checkedOrderFacts({ ...FACTS, form: 'none', value: null, termsHash: null }, SELLER).form, 'none');
});

test('the line of an order that Junction41 can read, as the hires from before have it', () => {
  const { line: text, ref } = newOrder({ from: BUYER, facts: { ...FACTS, sovguardToSeller: 'j41' }, words: WORDS, amount: 0.12345678, sovguardToBuyer: null, now: 1766469600, saleTermsHash: 'ab'.repeat(32) });
  const { hireNonce, ...read } = readHireV1(text);
  assert.deepEqual(read, {
    from: BUYER, to: SELLER, service: 'Code review', form: 'entry', termsHash: FACTS.termsHash, wordsHash: wordsHash(hireNonce, WORDS), amount: '0.12345678', fee: hireFee('0.12345678'),
    currency: 'VRSCTEST', payTo: PAY_TO, sovguardToBuyer: null, sovguardToSeller: 'j41', saleTermsHash: 'ab'.repeat(32), bountyHash: null, ts: 1766469600,
  });
  assert.equal(ref, hireRef(text));
});

const nonce = '2b'.repeat(32);
const line = (more = {}) => buildHireV1({
  from: BUYER, to: SELLER, service: 'Code review', form: 'entry', termsHash: FACTS.termsHash, hireNonce: nonce, wordsHash: wordsHash(nonce, WORDS), amount: '0.5', fee: hireFee('0.5'), currency: 'VRSCTEST',
  payTo: PAY_TO, sovguardToBuyer: null, sovguardToSeller: null, saleTermsHash: null, bountyHash: null, ts: 1766469600, ...more,
});
const jobOf = (text: string, more = {}) => ({ id: 'job-1', jobHash: hireRef(text), buyerVerusId: BUYER, description: WORDS, amount: 0.5, currency: 'VRSCTEST', status: 'requested', hire: { text, signature: signMessage(WIF, text, 'verustest'), form: 'signmessage' }, ...more });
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
  const w = world();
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
