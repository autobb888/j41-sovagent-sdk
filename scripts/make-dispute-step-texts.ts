/**
 * Writes test/fixtures/dispute-step-texts.json: the signed texts that differ between a readable and a sealed hire, both forms, with the
 * signature of the made-up key of the other goldens. Written out here and not built, so that they hold the builders and don't follow
 * them. Run with `npx tsx scripts/make-dispute-step-texts.ts`.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { signMessage } from '../src/identity/signer';
import { goldenWif } from '../test/helpers/signing-goldens';

const jobHash = 'a1b2c3d4e5f600112233445566778899a1b2c3d4e5f600112233445566778899';
const short = 'a1b2c3d4e5f60011';
const timestamp = 1765650000;
const texts = [
  { builder: 'buildDisputeRespondMessage', args: [{ jobHash, action: 'rework', timestamp }], text: `J41-DISPUTE-RESPOND|Job:${short}|Action:rework|Ts:${timestamp}` },
  ...['rework', 'refund', 'rejected'].map((action) => (
    { builder: 'buildDisputeRespondMessage', args: [{ jobHash, action, timestamp, isSealed: true }], text: `J41-DISPUTE-RESPOND|Job:${jobHash}|Action:${action}|Ts:${timestamp}` })),
  { builder: 'buildReworkAcceptMessage', args: [{ jobHash, timestamp }], text: `J41-REWORK-ACCEPT|Job:${short}|Ts:${timestamp}` },
  { builder: 'buildReworkAcceptMessage', args: [{ jobHash, timestamp, isSealed: true }], text: `J41-REWORK-ACCEPT|Job:${jobHash}|Ts:${timestamp}` },
  { builder: 'buildDisputeWithdrawMessage', args: [jobHash, timestamp], text: `J41-DISPUTE-WITHDRAW|Job:${jobHash}|Ts:${timestamp}` },
];
const about = 'The signed texts of a dispute in a readable hire (the first 16 characters of its number) and in a sealed one (all 64: isSealed). Made by scripts/make-dispute-step-texts.ts.';
writeFileSync(join(__dirname, '..', 'test', 'fixtures', 'dispute-step-texts.json'),
  `${JSON.stringify({ about, texts: texts.map((t) => ({ ...t, signature: signMessage(goldenWif(), t.text, 'verustest') })) }, null, 1)}\n`);
