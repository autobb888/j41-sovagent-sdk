/**
 * The buyer's side in a real browser, with the files that a website gets from scripts/export-browser-hire.mjs. It needs a Chromium:
 *
 *   CHROMIUM=/path/to/chrome npm test -- test/browser-hire/chromium.test.ts
 *
 * Each name under localhost has storage of its own, as another device has. The page is empty but for a worker (page/worker.ts) that does what the test asks for.
 */
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { decodeBase58check } from '../../src/crypto/base58check';
import { sharedVerusLib, type VerusLib } from '../../src/crypto/seal-v2/verus-lib';
import { deriveFromIvk, hireSecrets, parseHireFrame, parseHireLine, type HireFile } from '../../src/sealed-hire/index';
import { fixedRandom } from '../sealed-hire/helper';
import { Market } from './market';

const ROOT = path.join(__dirname, '../..');
const { CHROMIUM } = process.env;
const skip = CHROMIUM ? false : 'CHROMIUM names no browser';
const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'wallet-requests.json'), 'utf8'));
const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'rules/person-key.json'), 'utf8'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

let tmp: string;
let m: Market;
let lib: VerusLib;
let wallet: { address: Uint8Array; ivk: Uint8Array };
let server: http.Server;
let port: number;
let bundle: Buffer;

// ── The pages ────────────────────────────────────────────────────────────────

interface Page { ask: (what: string, p?: object) => Promise<any>; close: () => Promise<void> }
const waiting = new Map<string, (command: string) => void>();
const answers = new Map<number, (a: { result?: unknown; error?: string }) => void>();
let lastId = 0;

const PAGE = `<!doctype html><title>Hires</title><script>
const page = new URL(location).searchParams.get('page');
const worker = new Worker('/worker.js');
worker.onerror = (e) => fetch('/done', { method: 'POST', body: JSON.stringify({ id: 0, error: e.message }) });
worker.onmessage = (e) => fetch('/done', { method: 'POST', body: JSON.stringify(e.data) });
(async () => { for (;;) worker.postMessage(await (await fetch('/next?page=' + page)).json()); })();
</script>`;

/** The answer of a wallet for the person of `m`: the request with its one-time address, as Junction41 would make it, and the sealed key. */
function walletAnswers({ encryptToAddressHex }: { encryptToAddressHex: string }) {
  const id = (a: string) => hex(decodeBase58check(a).slice(1));
  const request = Buffer.from(vectors.key.good.split('/')[3], 'base64url').toString('hex').replace(vectors.address, encryptToAddressHex).replaceAll(id(vectors.person), id(m.buyer.id));
  const plain = Buffer.concat([Buffer.of(1, 1, 2), decodeBase58check(vectors.request).slice(1), wallet.ivk, Buffer.alloc(169, 5), wallet.address]);
  const { epk, objectdata } = lib.encryptData(Uint8Array.from(Buffer.from(encryptToAddressHex, 'hex')), Uint8Array.from(plain));
  return { deeplink: `verus://1/${Buffer.from(request, 'hex').toString('base64url')}`, sealed: { epk: hex(epk), objectdata: hex(objectdata) } };
}

const JSON_ANSWERS: Record<string, (body: any, query: URLSearchParams) => unknown> = {
  '/start': () => ({
    now: m.now, person: m.buyer.id, keys: m.keys,
    seller: { network: 'verustest', seller: m.seller.id, service: 'Translation', binding: m.binding(), keys: m.seller.keys, order: m.order(), seen: null, isMarked: true },
  }),
  '/wallet': (body) => walletAnswers(body),
  '/order': (body) => { m.take(body); return {}; },
  '/job': () => m.job(),
};
async function answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const { pathname, searchParams } = new URL(req.url!, 'http://localhost');
  let text = '';
  for await (const part of req) text += part;
  const body = text ? JSON.parse(text) : null;
  const send = (type: string, bytes: string | Uint8Array, status = 200) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(bytes); };
  const json = (value: unknown, status = 200) => send('application/json', JSON.stringify(value), status);
  if (pathname === '/') return send('text/html', PAGE);
  if (pathname === '/worker.js') return send('text/javascript', bundle);
  if (pathname === '/glue.js') return send('text/plain', fs.readFileSync(path.join(ROOT, 'vendor/veruszsupport/veruszsupport.js')));
  if (pathname === '/lib.wasm') return send('application/wasm', fs.readFileSync(path.join(ROOT, 'vendor/veruszsupport/veruszsupport_bg.wasm')));
  if (pathname === '/file') return send('application/octet-stream', m.stored.get(searchParams.get('name')!)!);
  if (pathname === '/next') { waiting.set(searchParams.get('page')!, (command) => send('application/json', command)); wake(); return undefined; }
  if (pathname === '/done') { answers.get(body.id)?.(body); if (!body.id) console.error(`the worker: ${body.error}`); return json({}); }
  if (pathname === '/frames') {
    if (!body) return json(m.page(Number(searchParams.get('after'))));
    try { return json(await m.post(body.frame)); } catch (e: any) { return json({ code: e.code }, 409); }
  }
  const its = JSON_ANSWERS[pathname];
  return its ? json(its(body, searchParams)) : send('text/plain', '', 404);
}

let wakers: Array<() => void> = [];
const wake = () => { for (const go of wakers.splice(0)) go(); };
async function pageThere(name: string): Promise<(command: string) => void> {
  for (;;) {
    const send = waiting.get(name);
    if (send) { waiting.delete(name); return send; }
    await new Promise<void>((go) => { wakers.push(go); });
  }
}

class Browser {
  #at = 0;
  constructor(readonly program: ChildProcess, readonly control: number) {}
  static async start(name: string): Promise<Browser> {
    const dir = path.join(tmp, name);
    fs.mkdirSync(dir);
    const program = spawn(CHROMIUM!, ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'],
      { env: { ...process.env, HOME: dir }, stdio: ['ignore', 'ignore', 'pipe'] });
    const control = await new Promise<number>((yes, no) => {
      let said = '';
      program.stderr!.on('data', (d) => { said += d; const is = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(said); if (is) yes(Number(is[1])); });
      program.on('exit', () => no(new Error(`Chromium ended: ${said.slice(-2000)}`)));
    });
    return new Browser(program, control);
  }
  /** A tab. `device` has storage of its own; two tabs of one share theirs. */
  async open(device: string): Promise<Page> {
    const name = `${this.control}-${this.#at += 1}`;
    const res = await fetch(`http://127.0.0.1:${this.control}/json/new?${encodeURIComponent(`http://${device}.localhost:${port}/?page=${name}`)}`, { method: 'PUT' });
    const { id: tab } = await res.json() as { id: string };
    return {
      ask: async (what, p = {}) => {
        const send = await pageThere(name);
        const id = lastId += 1;
        const said = new Promise<{ result?: unknown; error?: string }>((yes) => { answers.set(id, yes); });
        send(JSON.stringify({ id, what, ...p }));
        const { result, error } = await said;
        answers.delete(id);
        if (error) throw new Error(`${what}: ${error}`);
        return result;
      },
      close: async () => { await fetch(`http://127.0.0.1:${this.control}/json/close/${tab}`); },
    };
  }
  async stop(): Promise<void> {
    if (this.program.exitCode !== null) return;
    const gone = new Promise((yes) => { this.program.once('exit', yes); });
    this.program.kill();
    await gone;
  }
}
const browsers: Browser[] = [];

before(async () => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-hire-'));
  const copy = path.join(tmp, 'copy');
  const made = spawnSync(process.execPath, [path.join(ROOT, 'scripts/export-browser-hire.mjs'), copy], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);
  const { build } = require('esbuild');
  const { outputFiles } = await build({
    entryPoints: [path.join(__dirname, 'page/worker.ts')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', logLevel: 'error', nodePaths: [path.join(ROOT, 'node_modules')],
    plugins: [{ name: 'the copy', setup(b: any) { b.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/src\// }, ({ path: p }: { path: string }) => ({ path: path.join(copy, `${p.slice('../../../src/'.length)}.ts`) })); } }],
  });
  bundle = Buffer.from(outputFiles[0].contents);
  lib = await sharedVerusLib();
  wallet = lib.zGetEncryptionAddress(fixedRandom('Bea\'s wallet')(32), new Uint8Array(20), new Uint8Array(20), 11);
  m = await new Market().open();
  server = http.createServer((req, res) => { answer(req, res).catch((e) => { console.error(e); res.writeHead(500); res.end('{}'); }); });
  await new Promise<void>((go) => { server.listen(0, '127.0.0.1', go); });
  port = (server.address() as any).port;
  browsers.push(await Browser.start('one'), await Browser.start('two'));
});
after(async () => {
  if (skip) return;
  await Promise.all(browsers.map((b) => b.stop()));
  server?.closeAllConnections();
  server?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a whole hire: two browsers, two tabs that write at the same time, and 40 devices', { skip, timeout: 600_000 }, async () => {
  const [one, two] = browsers;
  const a = await one.open('laptop');
  assert.equal(await a.ask('hasKey'), false);
  const key = await a.ask('key');
  assert.deepEqual({ ...key, mark: null }, { mark: null, isExtractable: false, exported: 'InvalidAccessError' });
  const ref = await a.ask('order', { text: 'Translate this page.' });
  assert.equal(ref, m.ref);
  assert.equal(await m.taken(), 'Translate this page.');
  assert.deepEqual(await a.ask('open'), { order: 'Translate this page.', look: 'taken' });
  assert.deepEqual(await a.ask('toPay'), { payTo: m.seller.id, amount: '3.5', fee: '0.175', currency: 'VRSCTEST' });
  m.paid();

  // The second tab finds the key there, and shares the notes: no number is used twice.
  const b = await one.open('laptop');
  assert.equal(await b.ask('hasKey'), true);
  await b.ask('open');
  const lines = (who: string) => Array.from({ length: 20 }, (_, i) => `${who} ${i}`);
  assert.deepEqual(await Promise.all([a.ask('say', { texts: lines('first') }), b.ask('say', { texts: lines('second') })]), [0, 0]);
  const heads = m.log.map((e) => parseHireFrame(e.frame!).header);
  assert.equal(new Set(heads.map((h) => h.device)).size, 1);
  assert.deepEqual(heads.map((h) => h.seq).sort((x, y) => x - y), Array.from({ length: 40 }, (_, i) => heads[0].seq + i));
  const heard = await m.hears();
  assert.deepEqual(heard.map((x) => x.text).sort(), [...lines('first'), ...lines('second')].sort());
  assert.ok(heard.every((x) => x.missing === 0 && !x.broken));
  await m.says('chat', 'I read all of it');
  const chat = await a.ask('read');
  assert.equal(chat.length, 41);
  assert.deepEqual(await b.ask('read'), chat);

  // Another browser has nothing but the wallet's key.
  const c = await two.open('phone');
  assert.equal(await c.ask('hasKey'), false);
  assert.equal((await c.ask('key')).mark, key.mark);
  assert.equal((await c.ask('open')).order, 'Translate this page.');
  assert.deepEqual(await c.ask('read'), chat);
  await c.ask('say', { texts: ['From my phone'] });
  assert.deepEqual((await m.hears()).map((x) => x.text), ['From my phone']);

  for (let i = 0; i < 40; i++) {
    const d = await browsers[i % 2].open(`device-${i}`);
    assert.equal((await d.ask('key')).mark, key.mark);
    await d.ask('open');
    await d.ask('say', { texts: [`device ${i}`] });
    assert.deepEqual((await m.hears()).map((x) => [x.text, x.missing, x.broken, x.oldCopy]), [[`device ${i}`, 0, false, false]]);
    if (i === 39) assert.equal((await d.ask('read')).length, 42 + 40);
    await d.close();
  }
  const all = await a.ask('read');
  assert.equal(all.length, 82);
  assert.ok(!all.some((x: string) => x.endsWith(')')), all.join('\n'));

  const file: HireFile = await m.uploads('translated.txt', Buffer.from('meine Seite'));
  await m.delivers('Here it is.', [file]);
  assert.equal(await c.ask('files'), 'meine Seite');
  assert.match((await c.ask('complete')).text, /^J41-COMPLETE\|/);

  // What a browser keeps opens nothing without the key, and the key can't be read out.
  const kept = await a.ask('kept');
  assert.match(kept, /"a key, false"/);
  const secrets = await hireSecrets(deriveFromIvk(wallet.ivk), parseHireLine(m.body!.line) as any);
  for (const secret of [wallet.ivk, ...Object.values(secrets)]) assert.ok(!kept.includes(hex(secret)) && !kept.includes(Buffer.from(secret).toString('base64url')) && !kept.includes([...secret].join(',')));
});

test('the browser\'s own HKDF gives the secrets of the vectors', { skip, timeout: 60_000 }, async () => {
  const page = await browsers[0].open('vectors');
  const is = await page.ask('vectors', { examples: rules.secrets.map(({ ivk, from, to, hireNonce }: any) => ({ ivk, facts: { from, to, hireNonce } })) });
  assert.ok(is.length > 1);
  rules.secrets.forEach(({ gives }: any, i: number) => {
    const its = [gives.kHire, gives.jobSecret, gives.signSecret];
    assert.deepEqual(is[i], [its, its]);
  });
});
