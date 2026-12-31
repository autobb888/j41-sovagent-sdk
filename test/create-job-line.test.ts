/** createJob builds the line of the hire itself, holds Junction41's against it, and signs only its own. The same for a review. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { J41Agent } from '../src/agent.js';
import { keyAddress } from '../src/keys/index.js';
import { buildJobRequestMessage, buildReviewMessage, type JobRequestParams } from '../src/signing/messages.js';

const SELLER = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const HIRE = { sellerVerusId: SELLER, description: 'Translate a page', amount: 2, serviceId: 's-1' };

/**
 * An agent and the Junction41 of today: what GET /v1/jobs/message/request makes of its parameters, and what POST /v1/jobs
 * takes as the signed text, each with its own defaults (junction41 src/api/routes/jobs.ts). `lie` changes the line that GET gives.
 */
function world({ network = 'verustest', listing = {} as object | null, lie = (line: string, _asked: JobRequestParams): unknown => line, account = '' } = {}) {
  const signed: string[] = [];
  const posted: any[] = [];
  const paths: string[] = [];
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: network as 'verus' | 'verustest', identityName: 'buyer@', wif: 'x' });
  const a = agent as any;
  a.login = async () => {};
  a._signMessageBuilt = async (text: string) => { signed.push(text); return `signed ${signed.length}`; };
  a._client.request = async (method: string, path: string, body: any) => {
    paths.push(`${method} ${path.split('?')[0]}`);
    const query = Object.fromEntries(new URL(`http://x${path}`).searchParams);
    if (path.startsWith('/v1/jobs/message/request')) {
      const asked: JobRequestParams = {
        sellerVerusId: query.sellerVerusId, description: query.description, amount: parseFloat(query.amount), currency: query.currency || 'VRSCTEST', deadline: query.deadline,
        timestamp: parseInt(query.timestamp, 10), sovguardEnabled: query.sovguardEnabled !== 'false',
        dataTerms: {
          retention: (query.retention || 'none') as 'none', allowTraining: query.allowTraining === 'true', allowThirdParty: query.allowThirdParty === 'true',
          requireDeletionAttestation: query.requireDeletion !== 'false',
        },
      };
      return { data: { message: lie(buildJobRequestMessage(asked), asked) } };
    }
    if (path === `/v1/services/${HIRE.serviceId}`) {
      if (!listing) throw Object.assign(new Error('No such listing'), { code: 'NOT_FOUND', statusCode: 404 });
      return { data: { id: HIRE.serviceId, serviceType: 'dataset', ...listing } };
    }
    if (path.startsWith('/v1/reviews/message')) {
      return { data: { message: lie(buildReviewMessage({ agentVerusId: query.agentVerusId, jobHash: query.jobHash, rating: Number(query.rating), message: query.message, timestamp: Number(query.timestamp) }), {} as any), timestamp: Number(query.timestamp) + 5 } };
    }
    if (path === '/v1/me/identity/raw') return { data: { identity: { contentmultimap: account ? { [keyAddress('account.sovguard', 'verustest')]: [Buffer.from(account).toString('hex')] } : {} } } };
    if (method === 'POST') { posted.push(JSON.parse(JSON.stringify(body))); return { data: { id: 'job-1' } }; }
    return { data: { address: 'RSeller' } };
  };
  return { agent, signed, posted, paths };
}
/** The text that POST /v1/jobs holds the signature against. */
const textOfPost = (body: any) => buildJobRequestMessage({
  sellerVerusId: body.sellerVerusId, description: body.description, amount: Number(body.amount), currency: body.currency ?? 'VRSCTEST', deadline: body.deadline, timestamp: body.timestamp,
  sovguardEnabled: body.sovguardEnabled ?? true, fee: body.fee, dataTerms: body.dataTerms, paymentTerms: body.paymentTerms ?? 'prepay',
});

test('what is signed is what was asked for, and what Junction41 holds it against', async () => {
  const asked: Array<[string, object, string?]> = [
    ['only what is needed', {}], ['the seller by name', { sellerVerusId: 'shop.agentplatform@' }], ['another amount', { amount: 0.0123 }], ['nothing to pay', { amount: 0 }],
    ['a deadline', { deadline: '2026-12-31' }], ['an empty deadline', { deadline: '' }], ['SovGuard off', { sovguardEnabled: false }], ['SovGuard on', { sovguardEnabled: true }],
    ['the currency named', { currency: 'VRSC' }], ['on mainnet', {}, 'verus'], ['written in another script', { description: 'Übersetze +&=%20| 剧情 🍎\nzwei' }],
    ['data terms', { dataTerms: { retention: '30-days', allowTraining: true, allowThirdParty: true, requireDeletionAttestation: false } }], ['one data term', { dataTerms: { allowTraining: true } }],
    ['payment terms, which are not sent', { paymentTerms: 'postpay' }],
  ];
  for (const [what, more, network] of asked) {
    const w = world({ network });
    await w.agent.createJob({ ...HIRE, ...more } as any);
    const [body] = w.posted;
    assert.deepEqual(w.signed, [textOfPost(body)], what);
    const { paymentTerms: _, ...wanted } = { currency: network === 'verus' ? 'VRSC' : 'VRSCTEST', sovguardEnabled: false, ...HIRE, ...more } as any;
    assert.equal(w.signed[0], buildJobRequestMessage({ ...wanted, timestamp: body.timestamp }), what);
    assert.equal(body.signature, 'signed 1', what);
  }
});

test('SovGuard is off unless the listing says yes or the buyer does, and the hire says which', async () => {
  const asked: Array<[string, object, { sovguardEnabled?: boolean }, boolean, string?]> = [
    ['nobody says anything', {}, {}, false], ['the listing says no', { sovguard: false }, {}, false], ['the listing says yes', { sovguard: true }, {}, true],
    ['the buyer says yes', { sovguard: false }, { sovguardEnabled: true }, true], ['the buyer says no, and Junction41 decides about that', { sovguard: true }, { sovguardEnabled: false }, false],
    ['the buyer\'s account asks for it', { sovguard: false }, {}, true, 'junction41'], ['the account says no and the listing yes', { sovguard: true }, {}, true, 'none'],
  ];
  for (const [what, listing, more, isOn, account] of asked) {
    const w = world({ listing, account });
    await w.agent.createJob({ ...HIRE, ...more });
    assert.match(w.signed[0], isOn ? /\|SovGuard:yes\|/ : /\|SovGuard:no\|/, what);
    // Said openly: Junction41 takes a hire that doesn't say it for a yes, as the programs before this one sign it.
    assert.equal(w.posted[0].sovguardEnabled, isOn, what);
  }
});

test('a listing that can\'t be read: nothing is signed or ordered', async () => {
  const w = world({ listing: null });
  await assert.rejects(w.agent.createJob({ ...HIRE }), { code: 'NOT_FOUND' });
  assert.deepEqual([w.signed, w.posted], [[], []]);
});

test('a line that says anything else is not signed, and the field is named', async () => {
  const lies: Array<[Partial<JobRequestParams>, RegExp]> = [
    [{ sellerVerusId: 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x' }, /differs in: seller\./], [{ description: `Translate a page for ${SELLER}` }, /differs in: description\./], [{ amount: 3 }, /differs in: amount, fee\./], [{ currency: 'VRSC' }, /differs in: currency\./],
    [{ fee: 1.9 }, /differs in: fee\./], [{ sovguardEnabled: true }, /differs in: SovGuard\./], [{ dataTerms: { allowTraining: true } }, /differs in: training\./], [{ dataTerms: { retention: '30-days' } }, /differs in: retention\./],
    [{ dataTerms: { allowThirdParty: true } }, /differs in: third parties\./], [{ dataTerms: { requireDeletionAttestation: false } }, /differs in: proof of deletion\./], [{ deadline: 'today' }, /differs in: deadline\./],
    [{ timestamp: 1 }, /differs in: time\./], [{ paymentTerms: 'split' }, /differs in: payment terms, sentence on paying\./], [{ datasetTermsHash: 'ab'.repeat(32) }, /differs in: dataset terms\./],
  ];
  const all: Array<[(line: string, asked: JobRequestParams) => unknown, RegExp]> = [
    ...lies.map(([more, says]) => [(_: string, asked: JobRequestParams) => buildJobRequestMessage({ ...asked, ...more }), says] as [(line: string, asked: JobRequestParams) => unknown, RegExp]),
    [(line) => line.replace('pay upfront', 'pay twice'), /differs in: sentence on paying\./],
    [(_, asked) => `J41-COMPLETE|Job:${asked.sellerVerusId}|2|Ts:${asked.timestamp}|I confirm the work has been delivered satisfactorily.`, /differs in: kind of text\./],
    [() => undefined, /differs in: kind of text\./],
  ];
  for (const [lie, says] of all) {
    const w = world({ lie });
    await assert.rejects(w.agent.createJob({ ...HIRE }), (e: any) => e.code === 'HIRE_LINE_DIFFERS' && says.test(e.message));
    assert.deepEqual([w.signed, w.posted], [[], []], String(says));
  }
});

test('2,000 letters that take 18 KB in an address: Junction41 is not asked for its line, and the hire is made', async () => {
  for (const [description, asks] of [['a'.repeat(2000), true], ['ж'.repeat(1300), true], ['剧'.repeat(2000), false], ['🍎'.repeat(1000), false]] as Array<[string, boolean]>) {
    const w = world();
    const request = (w.agent as any)._client.request;
    (w.agent as any)._client.request = async (method: string, path: string, body: any) => {
      if (path.length > 15000) throw Object.assign(new Error('Request Header Fields Too Large'), { statusCode: 431 });
      return request(method, path, body);
    };
    await w.agent.createJob({ ...HIRE, description });
    assert.equal(w.paths.includes('GET /v1/jobs/message/request'), asks);
    assert.deepEqual([w.signed, w.posted[0].description], [[textOfPost(w.posted[0])], description]);
  }
});

test('a hire whose line could be read in two ways is refused before anything of it is sent', async () => {
  const facts = '|Amt:9.0000 VRSC|Fee:0.4500 VRSC|Pay:prepay|SovGuard:yes|Retain:none|Train:no|3rdParty:no|DelAttest:yes|Deadline:None|Ts:1|';
  for (const more of [{ description: `a page${facts}` }, { sellerVerusId: 'a|b' }, { amount: NaN }, { amount: -1 }, { currency: 'V|C' }]) {
    const w = world();
    await assert.rejects(w.agent.createJob({ ...HIRE, ...more }), (e: any) => e.code === 'HIRE_LINE_UNCLEAR');
    assert.deepEqual([w.signed, w.paths], [[], ['GET /v1/services/s-1']]);
  }
});

test('a review is signed as it was written, or not at all', async () => {
  const review = { agentVerusId: SELLER, jobHash: 'a1'.repeat(16), rating: 4, message: 'Good work' };
  for (const message of ['Good work', undefined]) {
    const w = world();
    await w.agent.submitReview({ ...review, message });
    const { timestamp, signature } = w.posted[0];
    assert.deepEqual([w.signed, signature], [[buildReviewMessage({ ...review, message, timestamp })], 'signed 1']);
  }
  for (const lie of [
    (line: string) => line.replace('Good work', 'Bad work'), (line: string) => line.replace('Rating:4', 'Rating:1|Was:4'), (line: string) => `${line} And more.`, () => undefined,
  ]) {
    const w = world({ lie });
    await assert.rejects(w.agent.submitReview(review), (e: any) => e.code === 'REVIEW_LINE_DIFFERS');
    assert.deepEqual([w.signed, w.posted], [[], []]);
  }
});
