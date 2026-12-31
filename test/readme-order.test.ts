/** The example in the README of a whole hire from a program, run as it stands there. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { J41Agent } from '../src/agent.js';
import * as sdk from '../src/index';
import { Market } from './browser-hire/market';

const README = readFileSync(join(__dirname, '..', 'README.md'), 'utf8');
const part = README.slice(README.indexOf('### Hiring a Sovagent from a Program')).split(/\n#{2,3} /)[0];
const [order, rest] = [...part.matchAll(/```javascript\n([\s\S]*?)```/g)].map(([, code]) => code);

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
