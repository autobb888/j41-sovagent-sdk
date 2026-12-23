/**
 * Writes test/sealed-hire/sovguard-vectors.json: SovGuard's keys, four questions and their answers, with every random number.
 * SovGuard's copy has the same file, so both ends are held to it.
 *
 *   npx tsx scripts/make-sovguard-vectors.ts
 *
 * The wraps take random numbers of Verus's and ML-KEM's own. So a question is for opening, and another run gives another set.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { filledContent, sealPiece, wordsBytes } from '../src/sealed-hire/sovguard/content';
import { sealQuestion, type SovguardQuestion } from '../src/sealed-hire/sovguard/question';
import { loadSovguardKeys, openAsk } from '../src/sealed-hire/sovguard/server';
import { fixedRandom } from '../test/sealed-hire/helper';
import { DAY, GUARD_ID, NOW, OWNER, RULES, sealingKey, signingKey } from '../test/sealed-hire/sovguard-helper';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** Every number that is asked for, in order. */
function recorded(name: string) {
  const next = fixedRandom(`sovguard vectors/${name}`);
  const given: string[] = [];
  return { given, random: (n: number) => { const out = next(n); given.push(hex(out)); return out; } };
}

async function main() {
  const signing = signingKey('sovguard vectors/signing', NOW - DAY);
  const sealing = await sealingKey('sovguard vectors/sealing', signing, NOW - 3600);
  const owner = { identity: GUARD_ID, primaryAddresses: [OWNER.address], minimumSignatures: 1, network: 'verustest' as const };
  const keys = await loadSovguardKeys({ signing: [signing], sealing: [sealing] }, owner, NOW);

  const plain = { file: null, canaries: [], exceptions: [], pass: null };
  const file = Buffer.from('a,b\n1,2\n');
  type Of = Omit<SovguardQuestion, 'hash' | 'size'>;
  const asks: Array<{ of: Of; words: string[] | null; answer: { result: string; code: string } }> = [
    {
      of: { ...plain, what: 'message', mode: 'user_chat', canaries: ['blauer Reiher', '秘密'], exceptions: ['https://example.com/logo.png'], pass: 'a pass that nobody looks into' },
      words: ['Bitte bis morgen. 🜁'], answer: { result: 'passed', code: 'checked' },
    },
    { of: { ...plain, what: 'order', mode: 'untrusted_content' }, words: ['Summarise "this"\nin one line.'], answer: { result: 'stopped', code: 'attack' } },
    { of: { ...plain, what: 'delivery', mode: 'user_chat' }, words: ['Und Bilder.', '', '4 × 0.5'], answer: { result: 'not_checked', code: 'model_failed' } },
    { of: { ...plain, what: 'file', file: { name: 'Größen.csv', type: 'text/csv' }, mode: 'untrusted_content' }, words: null, answer: { result: 'not_checked', code: 'patterns_only' } },
  ];
  const questions = [];
  for (const [i, { of, words, answer }] of asks.entries()) {
    const content = words ? wordsBytes(words) : file;
    const q = { ...of, hash: createHash('sha256').update(content).digest('hex'), size: content.length };
    const [asking, answering] = [recorded(`question ${i}`), recorded(`answer ${i}`)];
    const { question, keys: k } = await sealQuestion(q, keys.newest, asking.random);
    const filled = Buffer.concat([content, Buffer.alloc(filledContent(content.length) - content.length)]);
    const body = { question, piece: 0, sealed: Buffer.from(sealPiece(k, 0, filled)).toString('base64url') };
    const kept = { hash: k.hash, content: hex(k.content), answer: hex(k.answer) };
    const asked = await openAsk(body, keys);
    asked.take(body);
    questions.push({
      asked: q, random: asking.given, keys: kept, body, words, content: hex(content),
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
