/**
 * Writes test/sealed-hire/sovguard-vectors.json: SovGuard's keys, four questions and their answers, with every random number.
 * SovGuard's copy has the same file, so both ends are held to it.
 *
 *   npx tsx scripts/make-sovguard-vectors.ts
 *
 * The wraps take random numbers of Verus's and ML-KEM's own. So a question is for opening, and another run gives another set.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { openPacketWithKey, parseHireLine, sealFile } from '../src/sealed-hire/index';
import { pieceTag, sealQuestion, type SovguardQuestion } from '../src/sealed-hire/sovguard/question';
import { loadSovguardKeys, openAsk } from '../src/sealed-hire/sovguard/server';
import { fixedRandom } from '../test/sealed-hire/helper';
import { DAY, GUARD_ID, NOW, OWNER, RULES, sealingKey, signingKey } from '../test/sealed-hire/sovguard-helper';

const HIRE = path.join(__dirname, '..', 'test', 'sealed-hire', 'vectors.json');
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const h = (s: string) => Uint8Array.from(Buffer.from(s, 'hex'));

/** Every number that is asked for, in order. */
function recorded(name: string) {
  const next = fixedRandom(`sovguard vectors/${name}`);
  const given: string[] = [];
  return { given, random: (n: number) => { const out = next(n); given.push(hex(out)); return out; } };
}

async function main() {
  const V = JSON.parse(readFileSync(HIRE, 'utf8'));
  const signing = signingKey('sovguard vectors/signing', NOW - DAY);
  const sealing = await sealingKey('sovguard vectors/sealing', signing, NOW - 3600);
  const owner = { identity: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1, network: 'verustest' as const };
  const keys = await loadSovguardKeys({ signing: [signing], sealing: [sealing] }, owner, NOW);

  const file = recorded('file');
  const f = sealFile([Buffer.from('a,b\n1,2\n')], { name: 'Größen.csv', type: 'text/csv' }, { random: file.random });
  const parts: Uint8Array[] = [];
  for await (const p of f.sealed) parts.push(p);
  const sealedFile = Buffer.concat(parts);
  const entry = f.file();

  const message = V.messages.list[0];
  const budget = V.messages.list.find((m: any) => m.kind === 'budget_reason');
  const plain = { file: null, canaries: [], exceptions: [], pass: null };
  const asks: Array<{ q: SovguardQuestion; sealed: string; words: string[] | null; answer: { result: string; code: string } }> = [
    {
      q: { ...plain, what: 'message', sealed: message.hash, key: h(message.key), mode: 'user_chat', canaries: ['blauer Reiher', '秘密'], exceptions: ['https://example.com/logo.png'], pass: 'a pass that nobody looks into' }, sealed: message.frame,
      words: [message.text], answer: { result: 'passed', code: 'checked' },
    },
    {
      q: { ...plain, what: 'order', sealed: parseHireLine(V.line.text).packetHash, key: h(V.order.packetKey), mode: 'untrusted_content' }, sealed: V.order.send.packet,
      words: [openPacketWithKey(parseHireLine(V.line.text), V.order.send.packet, h(V.order.packetKey)).text], answer: { result: 'stopped', code: 'attack' },
    },
    { q: { ...plain, what: 'message', sealed: budget.hash, key: h(budget.key), mode: 'user_chat' }, sealed: budget.frame, words: [budget.text, budget.about.breakdown], answer: { result: 'not_checked', code: 'model_failed' } },
    {
      q: { ...plain, what: 'file', sealed: entry.hash, key: Uint8Array.from(Buffer.from(entry.key, 'base64url')), file: { size: entry.size, name: entry.name, type: entry.type }, mode: 'untrusted_content' }, sealed: sealedFile.toString('base64url'),
      words: null, answer: { result: 'not_checked', code: 'patterns_only' },
    },
  ];
  const questions = [];
  for (const [i, { q, sealed, words, answer }] of asks.entries()) {
    const [asking, answering] = [recorded(`question ${i}`), recorded(`answer ${i}`)];
    const { question, keys: k } = await sealQuestion(q, keys.newest, asking.random);
    const body = q.what === 'file' ? { question, sealed, piece: 0, tag: pieceTag(k, 0, sealedFile) } : { question, sealed };
    const kept = { hash: k.hash, answer: hex(k.answer), piece: hex(k.piece) };
    const asked = await openAsk(body, keys);
    if (q.what === 'file') asked.take(body);
    questions.push({
      asked: { ...q, key: hex(q.key) }, random: asking.given, keys: kept, body, kind: asked.kind, words, content: q.what === 'file' ? hex(Buffer.from('a,b\n1,2\n')) : null,
      answer: { ...answer, rules: RULES, now: NOW + i, random: answering.given, wire: asked.answer({ ...answer, rules: RULES, now: NOW + i, random: answering.random } as any) },
    });
  }
  const kept = (k: typeof signing) => ({ secret: hex(k.secret), key: k.key, binding: k.binding, sig: k.sig });
  const out = {
    note: 'Made by scripts/make-sovguard-vectors.ts of the SDK. The identity is made up; secrets are of no use anywhere. Bytes are hex, sealed things as they travel. `random` lists the random numbers in the order in which they were asked for.',
    now: NOW, owner, kept: { signing: [kept(signing)], sealing: [kept(sealing)] }, list: keys.list, sealingKeyId: hex(keys.newest.keyId), questions,
  };
  writeFileSync(path.join(__dirname, '..', 'test', 'sealed-hire', 'sovguard-vectors.json'), JSON.stringify(out, null, 1) + '\n');
  console.log('wrote test/sealed-hire/sovguard-vectors.json');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
