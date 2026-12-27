/** The agent signs the steps that move money where the hire has signed steps, says yes only to what the other side signed, and does all as before in every other hire. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { keypairFromWIF } from '../src/identity/keypair';
import { signMessage } from '../src/identity/signer';
import { buildDisputeAnswerV1, buildHireV1, buildMoreV1, checkedAnswer, checkedMore, hireFee, hireRef, ownerIn, readDisputeAnswerV1, readMoreV1, readMoreYesV1, readReworkYesV1, stepHash, wordsHash, type MoreV1Facts } from '../src/index';
import { goldenWif } from './helpers/signing-goldens';
import { createHash } from 'node:crypto';
import bs58check from 'bs58check';
// @ts-ignore - VerusCoin fork, no TS declarations
import { networks } from '@bitgo/utxo-lib';

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const WIF = goldenWif();
/** Another key, made up from a word. */
const wifOf = (word: string): string => bs58check.encode(Buffer.concat([Buffer.from([networks.verustest.wif]), createHash('sha256').update(`j41 test ${word}`).digest(), Buffer.from([1])]));
const REF = '5e'.repeat(32);
const JOB = { id: 'job-1', jobHash: REF, buyerVerusId: BUYER, sellerVerusId: SELLER, amount: 0.5, currency: 'VRSCTEST', signedSteps: true };
const now = () => Math.floor(Date.now() / 1000);
const signed = (text: string) => ({ text, signature: signMessage(WIF, text, 'verustest') });
const asks = (more: Partial<MoreV1Facts> = {}, words: string | null = 'One page more') => signed(buildMoreV1({
  ref: REF, what: 'time', amount: '0.12345678', fee: hireFee('0.12345678'), currency: 'VRSCTEST', minutes: 14, wordsHash: words === null ? null : wordsHash(REF, words), ts: now(), ...more,
}));

function world({ who = BUYER, job = {}, extensions = [], budgets = [], dispute = {}, signer }: { who?: string; job?: object; extensions?: any[]; budgets?: any[]; dispute?: any; signer?: any } = {}) {
  const posted: Array<{ path: string; body: any }> = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'me@', iAddress: who, ...(signer ? { signer } : { wif: WIF }), reads: ['hire-1', 'steps-1'] });
  const a = agent as any;
  a.login = async () => {};
  a._client.request = async (method: string, path: string, body: any) => {
    if (method === 'POST') { posted.push({ path, body: JSON.parse(JSON.stringify(body)) }); return { data: { id: 'x', status: 'pending' }, status: 'ok' }; }
    if (path === '/v1/jobs/job-1') return { data: { ...JOB, ...job } };
    if (path.startsWith('/v1/jobs/job-1/extension-invoice')) return { data: { minutes: path.endsWith('=0.12345678') ? 14 : null } };
    if (path === '/v1/jobs/job-1/extensions') return { data: extensions };
    if (path === '/v1/jobs/job-1/budget-requests') return { data: budgets };
    if (path === '/v1/jobs/job-1/dispute') return { dispute };
    if (path.startsWith('/v1/identity/')) {
      const iaddress = path.includes('/me') ? who : decodeURIComponent(path.split('/')[3]);
      return { data: { iaddress, name: iaddress === who ? 'me@' : 'you@', primaryAddresses: [keypairFromWIF(WIF).address], minimumSignatures: 1, cachedAt: new Date().toISOString() } };
    }
    throw new Error(`not expected: ${method} ${path}`);
  };
  return { agent, posted };
}

test('asking: the text has the amount, the fee, the minutes and the hash of the words, and goes where it belongs', async () => {
  for (const [what, route] of [['time', 'extensions'], ['budget', 'budget-request']] as const) {
    const { agent, posted } = world();
    await agent.requestMore('job-1', { what, amount: 0.12345678, reason: 'One page more' });
    assert.equal(posted.length, 1);
    const { path, body: { text, signature, ...rest } } = posted[0];
    assert.deepEqual([path, rest], [`/v1/jobs/job-1/${route}`, { reason: 'One page more' }]);
    const { ts, ...line } = readMoreV1(text);
    assert.deepEqual(line, { ref: REF, what, amount: '0.12345678', fee: hireFee('0.12345678'), currency: 'VRSCTEST', minutes: 14, wordsHash: wordsHash(REF, 'One page more') });
    assert.ok(Math.abs(ts - now()) < 5);
    assert.equal(signature, signMessage(WIF, text, 'verustest'));
  }
});

test('in a hire without signed steps, and for what costs nothing, asking and the yes stay as they were', async () => {
  for (const [job, amount] of [[{ signedSteps: false }, 1], [{ signedSteps: undefined }, 1], [{}, 0]] as const) {
    const { agent, posted } = world({ job, extensions: [{ id: 'e', amount }], budgets: [{ id: 'b', amount }] });
    await agent.requestMore('job-1', { what: 'time', amount, reason: 'r', estimatedTokens: 5 });
    await agent.requestMore('job-1', { what: 'budget', amount, reason: 'r' });
    await agent.approveMore('job-1', { what: 'time', id: 'e' });
    await agent.approveMore('job-1', { what: 'budget', id: 'b' });
    assert.deepEqual(posted, [
      { path: '/v1/jobs/job-1/extensions', body: { amount, reason: 'r', estimatedTokens: 5 } }, { path: '/v1/jobs/job-1/budget-request', body: { amount, reason: 'r' } },
      { path: '/v1/jobs/job-1/extensions/e/approve', body: {} }, { path: '/v1/jobs/job-1/budget-request/b/approve', body: {} },
    ]);
  }
});

test('the yes names the text of the other side and its amount', async () => {
  for (const [who, what, route] of [[SELLER, 'time', 'extensions'], [BUYER, 'budget', 'budget-request']] as const) {
    const ask = asks({ what });
    const row = { id: 'r-1', amount: 0.12345678, reason: 'One page more', signed: ask };
    const { agent, posted } = world({ who, extensions: [row], budgets: [row] });
    await agent.approveMore('job-1', { what, id: 'r-1', maxAmount: 0.13 });
    assert.equal(posted[0].path, `/v1/jobs/job-1/${route}/r-1/approve`);
    const { ts: _ts, ...yes } = readMoreYesV1(posted[0].body.text);
    assert.deepEqual(yes, { ref: REF, line: stepHash(ask.text), amount: '0.12345678', currency: 'VRSCTEST' });
    assert.equal(posted[0].body.signature, signMessage(WIF, posted[0].body.text, 'verustest'));
  }
});

test('nothing is said yes to that the other side didn\'t sign like that', async () => {
  const good = asks();
  const cases: Array<[string, any]> = [
    ['another amount beside it', { amount: 1 }], ['other words beside it', { reason: 'Two pages more' }], ['another hire', { signed: asks({ ref: '6e'.repeat(32) }) }], ['another fee', { signed: asks({ fee: '0.1' }) }],
    ['a budget where time was asked for', { signed: asks({ what: 'budget' }) }], ['another signature', { signed: { ...good, signature: asks({ ts: 5 }).signature } }], ['another coin', { signed: asks({ currency: 'VRSC' }) }],
  ];
  for (const [what, more] of cases) {
    const { agent, posted } = world({ who: SELLER, extensions: [{ id: 'r-1', amount: 0.12345678, reason: 'One page more', signed: good, ...more }] });
    await assert.rejects(agent.approveMore('job-1', { what: 'time', id: 'r-1' }), { code: 'STEP_NOT_SIGNED' }, what);
    assert.equal(posted.length, 0, what);
  }
  const { agent, posted } = world({ who: SELLER, extensions: [{ id: 'r-1', amount: 0.12345678, reason: 'One page more', signed: null }, { id: 'r-2', amount: 2, signed: good }] });
  await assert.rejects(agent.approveMore('job-1', { what: 'time', id: 'r-1' }), { code: 'HIRE_LINE' });
  await assert.rejects(agent.approveMore('job-1', { what: 'time', id: 'r-2', maxAmount: 1 }), { code: 'REQUEST_IS_MORE' });
  await assert.rejects(agent.approveMore('job-1', { what: 'time', id: 'r-3' }), { code: 'NOT_FOUND' });
  assert.equal(posted.length, 0);
});

test('the seller\'s answer has the sum in it, and in a sealed hire no words', async () => {
  const { agent, posted } = world({ who: SELLER });
  await agent.respondToDispute('job-1', { action: 'refund', refundPercent: 33, message: 'Sorry' });
  await agent.respondToDispute('job-1', { action: 'rework', reworkCost: 0.25, message: 'Again' });
  await agent.respondToDispute('job-1', { action: 'rejected', message: 'No' });
  const read = posted.map(({ body }) => { const { ts: _ts, ref: _ref, currency: _c, ...line } = readDisputeAnswerV1(body.text); return line; });
  assert.deepEqual(read, [
    { action: 'refund', percent: 33, amount: '0.165', wordsHash: wordsHash(REF, 'Sorry') }, { action: 'rework', percent: null, amount: '0.25', wordsHash: wordsHash(REF, 'Again') }, { action: 'rejected', percent: null, amount: null, wordsHash: wordsHash(REF, 'No') },
  ]);
  assert.deepEqual(posted.map(({ body }) => Object.keys(body).sort().join()), Array(3).fill('message,signature,text'));
  const sealed = world({ who: SELLER, job: { sealed: {} } });
  await sealed.agent.respondToDispute('job-1', { action: 'rework', wordsCommit: 'ab'.repeat(32) });
  assert.equal(readDisputeAnswerV1(sealed.posted[0].body.text).wordsHash, 'ab'.repeat(32));
  await assert.rejects(world({ who: SELLER }).agent.respondToDispute('job-1', { action: 'refund', message: 'x' }), { code: 'HIRE_VALUE' });
});

test('the buyer\'s yes to a rework names the answer; an answer without a text gets the yes of before', async () => {
  const answer = signed(buildDisputeAnswerV1({ ref: REF, action: 'rework', percent: null, amount: 0.25, currency: 'VRSCTEST', wordsHash: wordsHash(REF, 'Again'), ts: now() }));
  const dispute = { action: 'rework', rework_cost: '0.25', response: 'Again', answer_text: answer.text, response_signature: answer.signature };
  const { agent, posted } = world({ dispute });
  await agent.acceptRework('job-1', { maxCost: 0.25 });
  assert.equal(posted[0].path, '/v1/jobs/job-1/dispute/rework-accept');
  const { ts: _ts, ...yes } = readReworkYesV1(posted[0].body.text);
  assert.deepEqual(yes, { ref: REF, line: stepHash(answer.text), amount: '0.25', currency: 'VRSCTEST' });
  await assert.rejects(agent.acceptRework('job-1', { maxCost: 0.2 }), { code: 'REWORK_COSTS_MORE' });
  for (const more of [{ rework_cost: '0.5' }, { response: 'Other' }, { response_signature: 'x' }]) await assert.rejects(world({ dispute: { ...dispute, ...more } }).agent.acceptRework('job-1'), { code: 'STEP_NOT_SIGNED' });
  const phone = world({ dispute: { ...dispute, answer_text: null } });
  await phone.agent.acceptRework('job-1');
  assert.deepEqual(Object.keys(phone.posted[0].body).sort(), ['signature', 'timestamp']);
});

test('an answer whose sum isn\'t its share of the price isn\'t taken, nor a request of somebody else', async () => {
  const keysOf = async (iaddress: string) => ({ iaddress, name: 'x@', primaryAddresses: [keypairFromWIF(WIF).address], minimumSignatures: 1, cachedAt: new Date().toISOString() }) as any;
  const refund = (amount: string) => signed(buildDisputeAnswerV1({ ref: REF, action: 'refund', percent: 40, amount, currency: 'VRSCTEST', wordsHash: null, ts: now() }));
  assert.equal((await checkedAnswer(JOB, { signed: refund('0.2') }, keysOf)).percent, 40);
  await assert.rejects(checkedAnswer(JOB, { signed: refund('0.02') }, keysOf), { code: 'STEP_NOT_SIGNED' });
  assert.equal((await checkedMore(JOB, BUYER, { signed: asks(), reason: 'One page more' }, keysOf)).minutes, 14);
  await assert.rejects(checkedMore(JOB, 'iSomebodyElse', { signed: asks(), reason: 'One page more' }, keysOf), { code: 'STEP_NOT_SIGNED', message: /neither side/ });
});

test('somebody runs the seller for its owner: money back and more money count only with the owner\'s signature', async () => {
  const OTHER = wifOf('owner');
  const OWNER = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
  const keysOf = async (iaddress: string) => ({ iaddress, name: 'x@', primaryAddresses: [keypairFromWIF(iaddress === OWNER ? OTHER : WIF).address], minimumSignatures: 1, cachedAt: new Date().toISOString() }) as any;
  const orderFor = (payTo: string) => buildHireV1({
    from: BUYER, to: SELLER, service: 'Work', form: 'entry', termsHash: 'ef'.repeat(32), hireNonce: 'ab'.repeat(32), wordsHash: 'cd'.repeat(32), amount: 0.5, fee: hireFee(0.5), currency: 'VRSCTEST', payTo,
    sovguardToBuyer: null, sovguardToSeller: null, saleTermsHash: null, bountyHash: null, ts: now(),
  } as any);
  const order = orderFor(OWNER);
  const job = { ...JOB, jobHash: hireRef(order), hire: { text: order } };
  assert.equal(ownerIn(job), OWNER);
  const says = (more: object, wif: string, ref = job.jobHash) => { const text = buildDisputeAnswerV1({ ref, action: 'rework', percent: null, amount: 0, currency: 'VRSCTEST', wordsHash: null, ts: now(), ...more } as any); return { signed: { text, signature: signMessage(wif, text, 'verustest') } }; };
  const refund = { action: 'refund', percent: 40, amount: '0.2' };
  for (const money of [refund, { amount: 0.25 }]) {
    assert.equal((await checkedAnswer(job, says(money, OTHER), keysOf)).currency, 'VRSCTEST');
    await assert.rejects(checkedAnswer(job, says(money, WIF), keysOf), { code: 'STEP_NOT_SIGNED' });
  }
  // A no and the work again for nothing are the host's too.
  for (const free of [{}, { action: 'rejected', amount: null }]) for (const wif of [WIF, OTHER]) assert.ok(await checkedAnswer(job, says(free, wif), keysOf));
  await assert.rejects(checkedAnswer(job, says({}, wifOf('nobody')), keysOf), { code: 'STEP_NOT_SIGNED' });
  // An order that isn't this hire's names nobody, and then the seller's signature is the only one.
  const wrong = { ...JOB, hire: { text: order } };
  assert.equal(ownerIn(wrong), null);
  await assert.rejects(checkedAnswer(wrong, says(refund, OTHER, REF), keysOf), { code: 'STEP_NOT_SIGNED' });
  assert.ok(await checkedAnswer(wrong, says(refund, WIF, REF), keysOf));
  // Nor does one that pays the seller, at whatever address.
  for (const payTo of [SELLER, keypairFromWIF(WIF).address]) {
    const own = { ...JOB, jobHash: hireRef(orderFor(payTo)), hire: { text: orderFor(payTo) } };
    assert.equal(ownerIn(own), null);
    assert.ok(await checkedAnswer(own, says(refund, WIF, own.jobHash), keysOf));
  }
  for (const hire of [undefined, null, { text: 'J41-JOB|To:x' }]) assert.equal(ownerIn({ ...JOB, hire }), null);
});

test('a remote signer sees the whole text, and nothing is sent when it signs another one', async () => {
  const seen: any[] = [];
  const signer = (change: (t: string) => string) => ({ signMessage: async () => { throw new Error('not for this'); }, signBrokered: async (req: any) => { seen.push(req); return { message: change(req.text), signature: 'sig', timestamp: 0 }; } });
  const good = world({ who: SELLER, signer: signer((t) => t) });
  await good.agent.requestMore('job-1', { what: 'budget', amount: 1 });
  assert.deepEqual(seen[0], { type: 'step', jobId: 'job-1', text: good.posted[0].body.text });
  const bad = world({ who: SELLER, signer: signer((t) => t.replace('Amt:1 ', 'Amt:2 ')) });
  await assert.rejects(bad.agent.requestMore('job-1', { what: 'budget', amount: 1 }), { code: 'STEP_NOT_SIGNED' });
  assert.equal(bad.posted.length, 0);
});
