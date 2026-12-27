/** Which names nobody can take is Junction41's to say. This package looks only at the form of a name, and shows the answer. */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { J41Agent, RESERVED_NAMES, finalizeOnboarding, validateAgentName } from '../src/index.js';

process.env.J41_ALLOW_INSECURE = '1'; // the made-up Junction41 below speaks plain http
const NO = { code: 'RESERVED_NAME', message: 'This name is reserved. Choose another one.' };

/** A made-up Junction41 that says no to every name, and notes what it was asked. */
async function saysNo(t: { after: (fn: () => void) => void }) {
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      asked.push(`${req.method} ${req.url} ${body ? JSON.parse(body).name : ''}`);
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: NO }));
    });
  });
  await new Promise<void>((go) => { server.listen(0, '127.0.0.1', go); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked };
}

it('a name is looked at for its form, and for nothing else', () => {
  assert.deepEqual(['', 'ab', 'a'.repeat(65), 'two words', 'name@'].map((name) => validateAgentName(name) === null), [false, false, false, false, false]);
  assert.deepEqual(['test', 'my-agent', 'My.Agent_1', 'a'.repeat(64)].map(validateAgentName), [null, null, null, null]);
  assert.equal(RESERVED_NAMES.length, 0, 'still there for whoever imports it');
});

it('register: Junction41\'s no comes as it was said, with its code', async (t) => {
  const { url, asked } = await saysNo(t);
  const agent = new J41Agent({ apiUrl: url, network: 'verustest' } as ConstructorParameters<typeof J41Agent>[0]);
  await assert.rejects(agent.register('test'), { ...NO, statusCode: 400 });
  assert.deepEqual(asked, ['POST /v1/onboard test']);
});

it('the questions of finalizeOnboarding: the same for the name of a profile', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const statePath = path.join(dir, 'finalize-state.json');
  fs.writeFileSync(statePath, JSON.stringify({ mode: 'interactive', stage: 'indexed', identity: 'x@', iAddress: 'iX', startedAt: '', updatedAt: '', notes: [] }));
  const given: string[] = [];
  const agent = { registerWithJ41: async ({ name }: { name: string }) => { given.push(name); throw Object.assign(new Error(NO.message), { code: NO.code, statusCode: 400 }); } };
  const prompt = async (question: string, otherwise = '') => (question.startsWith('Agent name') ? 'test' : question.startsWith('Description (') ? 'It does what is asked.' : otherwise);
  await assert.rejects(finalizeOnboarding({ agent, statePath, mode: 'interactive', hooks: { prompt } } as unknown as Parameters<typeof finalizeOnboarding>[0]), NO);
  assert.deepEqual(given, ['test']);
});

it('the command line asks Junction41 for the name that was typed, and shows its answer', async (t) => {
  const { url, asked } = await saysNo(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-names-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '..', 'bin', 'j41.js')], { cwd: dir, env: { ...process.env, J41_API_URL: url } });
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
  let said = '';
  let question = ''; // what was written since the last answer
  const answerTo = (q: string) => (/\n {2}> $/.test(q) ? '2' : /Agent name[^\n]*$/.test(q) ? 'test' : /Description \(10[^\n]*$/.test(q) ? 'It does what is asked.' : '');
  child.stdout.on('data', (c) => {
    said += c;
    question += c;
    if (!/(?:: |> )$/.test(question)) return;
    child.stdin.write(`${answerTo(question)}\n`);
    question = '';
  });
  child.stderr.on('data', (c) => { said += c; });
  await new Promise((done) => { child.on('close', done); });
  clearTimeout(timer);
  assert.deepEqual(asked, ['POST /v1/onboard test'], said);
  assert.match(said, /❌ This name is reserved\. Choose another one\.\n/);
});
