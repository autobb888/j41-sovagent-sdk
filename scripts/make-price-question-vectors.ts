/**
 * Writes test/sealed-hire/price-question-vectors.json: one sealed question for a price and four answers to it, with every random number that went into
 * them. scripts/make-rules.mjs puts them into rules/hire-kinds.json for other programs.
 *
 *   npx tsx scripts/make-price-question-vectors.ts
 *
 * Everything comes out the same each time, but for the wrap: Verus's encryption and ML-KEM take random numbers of their own. So `wrap` is for opening.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { generateSealKeys } from '../src/crypto/seal-v2/index';
import { hkdf32 } from '../src/crypto/seal-v2/primitives';
import { sealPriceAnswer, sealPriceQuestion, type PriceAnswer } from '../src/sealed-hire/index';
import { lp, utf8 } from '../src/sealed-hire/format/bytes';
import { canonicalJson, type Question } from '../src/sovdata/index';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';

function recorded(name: string) {
  const given: string[] = [];
  const random = (n: number) => {
    const out = new Uint8Array(createHash('sha512').update(`j41 price question vectors/${name}/${given.length}`).digest().subarray(0, n));
    given.push(hex(out));
    return out;
  };
  return { random, given };
}

async function main() {
  const intakeSecret = recorded('intake').random(32);
  const scope = { fromIAddr: SELLER, toIAddr: SELLER, index: 1 };
  const intake = await generateSealKeys(intakeSecret, scope);
  const question: Question = {
    buy: 'rows', where: [{ field: 'city', op: 'in', value: ['Köln', 'Lagos'] }, { field: 'price', op: 'gte', value: 12.5 }], q: 'flat', sort: { field: 'price', dir: 'desc' }, limit: 100,
  };
  const says = { dataset: 'city-prices', edition: 4, question };
  const record = { rows: 5000, bytes: 700000, edition: { sha256: createHash('sha256').update('an edition').digest('hex') } };
  const asked = recorded('question');
  const { send, keep } = await sealPriceQuestion({ ...says, to: SELLER, intakeKey: intake.pub, random: asked.random });
  const { hireNonce } = JSON.parse(send.packet).h;
  const count = { rows: 80, bytes: 9120, editionSha256: record.edition.sha256 };
  const answers = ([count, count, { code: 'DATASET_NO_ROWS' }, { code: 'DATASET_EDITION_CHANGED' }] as PriceAnswer[]).map((answer, i) => {
    const { random, given } = recorded(`answer ${i}`);
    return { random: given, says: answer, text: canonicalJson(answer), wire: sealPriceAnswer(answer, keep, random) };
  });
  const out = {
    note: 'Made by scripts/make-price-question-vectors.ts. Bytes are hex, sealed things base64url as they travel. `random` lists the random numbers in the order in which they were asked for.',
    seller: SELLER,
    intake: { secret: hex(intakeSecret), scope, keyId: hex(intake.pub.keyId) },
    question: { random: asked.given, says, text: canonicalJson({ ...says, v: 1 }), kHire: hex(keep.kHire), key: hex(hkdf32('j41/v2/question', keep.kHire, lp(utf8(hireNonce)))), ...send, hash: keep.hash },
    record,
    answerKey: hex(hkdf32('j41/v2/answer', keep.kHire, lp(utf8(keep.hash)))),
    answers,
  };
  writeFileSync(path.join(__dirname, '..', 'test', 'sealed-hire', 'price-question-vectors.json'), JSON.stringify(out, null, 1) + '\n');
  console.log('wrote test/sealed-hire/price-question-vectors.json');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
