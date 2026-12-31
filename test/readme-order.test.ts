/** The examples in the README of a whole hire from a program, run as they stand there. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { J41Agent } from '../src/agent.js';
import * as sdk from '../src/index';
import { openHirePacket, openPriceQuestion, sealPriceAnswer } from '../src/sealed-hire/index';
import { CONTENT, DataMarket, H, pageOf } from './browser-hire/data-market';
import { packageFault } from '../src/sovskills/index';
import { all, derive } from './browser-hire/hires';
import { Market, memoryLock, memoryStore } from './browser-hire/market';

const README = readFileSync(join(__dirname, '..', 'README.md'), 'utf8');
const part = README.slice(README.indexOf('### Hiring a Sovagent from a Program')).split(/\n#{2,3} /)[0];
const [order, rest, , buy, open] = [...part.matchAll(/```javascript\n([\s\S]*?)```/g)].map(([, code]) => code);

test('the example orders, waits for the seller, pays what was signed, talks, reads the work and finishes', async () => {
  const m = await new Market('readme').open();
  m.now = Math.floor(Date.now() / 1000);
  m.entry = { ...m.entry, pricing: [{ currency: 'VRSCTEST', price: 1 }] };
  m.payment = { ...m.payment, platformFeeAddress: m.owner.id };
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'bea@', iAddress: m.buyer.id, wif: m.buyer.wif });
  const a = agent as any;
  const paid: any[] = [];
  const steps: string[] = [];
  a.login = async () => {};
  a.sendMultiPayment = async (outputs: any[]) => { paid.push(...outputs); return 'ab'.repeat(32); };
  a.completeJob = async (id: string) => { steps.push(`complete ${id}`); };
  a._client.request = async (method: string, path: string, body: any) => {
    if (path.includes('codereviewer')) return { data: { ...m.seller.keys, name: 'codereviewer.agentplatform.VRSCTEST@', cachedAt: new Date().toISOString() } };
    if (path === '/v1/services/the%20id%20of%20its%20listing/order') return { data: m.order() };
    if (path.startsWith('/v1/keys/bindings/')) return { data: m.binding() };
    if (path.startsWith('/v1/identity/')) return { data: { ...m.seller.keys, cachedAt: new Date().toISOString() } };
    if (path === '/v1/me/identity/raw') return { data: { identity: { contentmultimap: {} } } };
    if (method === 'POST' && path === '/v1/jobs') { const { signature: _s, ...sealed } = body; m.take(sealed); return { data: m.job() }; }
    if (method === 'POST' && path.endsWith('/payment-combined')) { steps.push(`recorded ${body.txid.slice(0, 4)}`); m.paid(); return { data: m.job(), meta: {} }; }
    if (method === 'POST' && path.endsWith('/frames')) return { data: await m.post(body.frame) };
    if (path.includes('/frames?')) { const all = m.page(Number(/after=(\d+)/.exec(path)![1])); const last = m.log.at(-1)!.no; return { data: all, meta: { next: all.at(-1)?.no ?? last, more: false, last, textsRemovedAt: null } }; }
    if (path === '/v1/jobs/job-1') return { data: m.job() };
    throw new Error(`nobody serves ${method} ${path}`);
  };
  // Where the program sleeps, the seller does their part: takes the order, then works.
  let slept = 0;
  const sleep = (go: () => void) => { void (slept++ === 0 ? m.taken() : m.delivers('Two functions pay twice.')).then(go); };
  const said: string[] = [];

  const from = process.cwd();
  process.chdir(mkdtempSync(join(tmpdir(), 'readme-')));
  try {
    const fs = require('node:fs');
    const code = `${order}\n${rest}`.replace(/^import .*$/gm, '');
    const run = new (Object.getPrototypeOf(async () => {}).constructor)('agent', 'randomBytes', 'existsSync', 'readFileSync', 'renameSync', 'writeFileSync', 'deriveFromIvk', 'openBuyerHire', 'setTimeout', 'console', code);
    await run(agent, require('node:crypto').randomBytes, fs.existsSync, fs.readFileSync, fs.renameSync, fs.writeFileSync, sdk.deriveFromIvk, sdk.openBuyerHire, sleep, { log: (...words: string[]) => said.push(words.join(' ')) });
    assert.equal(statSync('hire-key').mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync('order.json', 'utf8')).line, m.body.line);
  } finally {
    process.chdir(from);
  }
  assert.deepEqual(paid, [{ address: m.seller.id, amount: 1 }, { address: m.owner.id, amount: 0.05 }]);
  assert.deepEqual(steps, ['recorded abab', 'complete job-1']);
  assert.deepEqual((await m.hears()).map((f) => f.text), ['Please begin with the function that pays out']);
  assert.deepEqual(said, ['buyer Please begin with the function that pays out', 'seller Two functions pay twice.', 'Two functions pay twice.']);
});

const runs = (given: Record<string, unknown>, code: string) => new (Object.getPrototypeOf(async () => {}).constructor)(...Object.keys(given), code)(...Object.values(given));

test('the example with data asks what it costs, orders, holds the delivery against the order, pays after that, and opens it', async () => {
  const m = await new DataMarket('readme-data').open() as DataMarket;
  m.now = Math.floor(Date.now() / 1000);
  const page = pageOf(m.seller.id, 'movies', { rows: 1000, bytes: 50_000 }) as any;
  page.fields = page.fields.map((f: any) => (f.name === 'rank' ? { ...f, name: 'year' } : f)); // the README asks for a year
  const agent = new J41Agent({ apiUrl: 'https://api.example.test', network: 'verustest', identityName: 'bea@', iAddress: m.buyer.id, wif: m.buyer.wif });
  const { client } = agent;
  const [a, c] = [agent, client] as any[];
  const steps: string[] = [];
  let is: Awaited<ReturnType<DataMarket['seals']>>;
  a.login = async () => {};
  c.request = async (method: string, path: string, body: any) => {
    if (path === '/v1/services/s-1/order') return { data: m.order({ reads: ['hire-1', 'data-1'] }) };
    if (path.startsWith('/v1/keys/bindings/')) return { data: m.binding() };
    if (path.startsWith('/v1/identity/')) return { data: { ...m.seller.keys, cachedAt: new Date().toISOString() } };
    if (path === '/v1/me/identity/raw') return { data: { identity: { contentmultimap: {} } } };
    if (path === `/v1/datasets?seller=${m.seller.id}&limit=100`) return { data: [page], nextCursor: null };
    if (path === `/v1/skills/${m.seller.id}/tidy-notes`) return { data: pageOf(m.seller.id, 'tidy-notes') };
    if (path === '/v1/jobs/job-1/sealed') return { data: { deliveryNumber: 1, manifest: null, manifestHash: null, signature: null, signedAt: null, parts: is.stored, releasedAt: null, partsExpireAt: null } };
    if (method === 'POST' && path === '/v1/jobs') { const { signature: _s, ...sealed } = body; m.take(sealed); return { data: m.job() }; }
    throw new Error(`nobody serves ${method} ${path}`);
  };
  c.getSealedPart = async (_id: string, delivery: number, no: number) => { steps.push(`part ${delivery}/${no}`); return { body: [is.parts[no - 1]] }; };
  c.askSealedPrice = async (_seller: string, send: any) => { const { asked, ...keys } = await openPriceQuestion(send, m.seller.id, [m.intake]); steps.push(`asked for ${JSON.stringify(asked.question)}`); return sealPriceAnswer({ rows: 100, bytes: 5000, editionSha256: page.edition.sha256 }, keys, m.random); };

  // As it stands there, with some rows. Then the same with a skill, up to the open file.
  const given = { agent, sellerVerusId: m.seller.id, serviceId: 's-1', derive, console: { log: (lines: string) => steps.push(String(lines)) } };
  const { record: movies } = await runs(given, `${buy}\nreturn { record };`);
  assert.deepEqual([movies.datasetId, movies.rows], ['movies', 1000]);
  const { says: rows } = await openHirePacket(m.body!, [m.intake], 'data');
  assert.deepEqual([rows.dataset, rows.rows, rows.limit], ['movies', 100, 100]);
  assert.deepEqual(steps.splice(0).filter((s) => s.startsWith('asked')).length, 2);
  const skill = buy.replace(/^const sale = .*$/m, "const sale = { skill: 'tidy-notes' };").replace('amount: 2,', 'amount: 3,');
  assert.notEqual(skill, buy);
  const { id, ref, seller, record } = await runs(given, `${skill}\nreturn { id, ref, seller, record };`);
  assert.match(steps.splice(0).join(), /Skill: tidy-notes/);

  is = await m.seals({ text: await m.taken() });
  let written: Uint8Array | undefined;
  const pay = async ({ amount }: { amount: string }) => { steps.push(`paid ${amount}`); m.released(); };
  await runs({
    client, id, ref, seller, record, sellerVerusId: m.seller.id, Buffer, sha256: H.sha256, packageFault, pay, console,
    keys: async () => m.keys, take: (hire: any) => all(m, hire),
    until: async (isSo: (job: any) => boolean) => { const job = m.job({ sale: { ...m.sale, stage: m.status === 'delivered' ? 'released' : 'sealed' } }); assert.ok(isSo(job)); return job; },
    open: ({ job, ref, kind }: any) => sdk.openBuyerHire({ network: 'verustest', derive, job, ref, kind, store: memoryStore(), lock: memoryLock(), now: () => m.now }),
    writeFileSync: (_name: string, content: Uint8Array) => { written = content; },
  }, open);
  assert.deepEqual(steps, ['paid 2.5', 'part 1/1']);
  assert.ok(Buffer.from(written!).equals(Buffer.from(CONTENT['tidy-notes'])));
});
