/**
 * Writes test/fixtures/signing-goldens.json: what the code of ebdde83 signs with a made-up key, for every kind of text, for
 * signatures bound to a height, for payments and for identity updates. Run with `npx tsx scripts/make-signing-goldens.ts`.
 *
 * It only ever ADDS. An entry that is already in the file stays as it is, and if the code now gives something else for it
 * nothing is written: then the code is wrong, not the file. A new text builder gets a line in `texts` below.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
// @ts-ignore - VerusCoin fork, no TS declarations
import * as utxolib from '@bitgo/utxo-lib';

import { keypairFromWIF } from '../src/identity/keypair';
import { buildP2IDScript } from '../src/tx/payment';
import { keyAddress } from '../src/keys';
import { VDXF_KEYS, makeSubDD } from '../src/onboarding/vdxf';
import {
  GOLDENS_FILE, goldenWif, makeBound, makeIdentity, makeText, makeTransaction, readGoldens,
  type Goldens, type Network,
} from '../test/helpers/signing-goldens';
import { withOutput } from '../test/helpers/spent-output';

const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, '..', 'test', 'fixtures', name), 'utf8'));

const R = keypairFromWIF(goldenWif(), 'verustest').address;
const PUBKEY = keypairFromWIF(goldenWif(), 'verustest').pubkey;
const ID = 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg'; // the identity of test/fixtures/identity-raw.json
const OTHER_ID = 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z';
const OTHER_R = 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3';
const JOB = 'a1b2c3d4e5f600112233445566778899a1b2c3d4e5f600112233445566778899';
const TS = 1765650000;

// --- Texts -------------------------------------------------------------------------------------------------------------

const contract = (builder: string) => {
  const entry = fixture('contract-text-goldens.json').texts.find((t: any) => t.builder === builder);
  if (!entry) throw new Error(`no values for ${builder}`);
  return [entry.params];
};

const texts: Array<{ kind: string; args?: any; text?: string }> = [
  { kind: 'buildAcceptMessage', args: [{ jobHash: JOB, buyerVerusId: OTHER_ID, amount: 2.5, currency: 'VRSCTEST', timestamp: TS }] },
  { kind: 'buildDeliverMessage', args: [{ jobHash: JOB, deliveryHash: 'cd'.repeat(32), timestamp: TS }] },
  { kind: 'buildDisputeRespondMessage', args: [{ jobHash: JOB, action: 'rework', timestamp: TS }] },
  { kind: 'buildReworkAcceptMessage', args: [{ jobHash: JOB, timestamp: TS }] },
  { kind: 'buildDisputeWithdrawMessage', args: [JOB, TS] },
  { kind: 'buildCompleteMessage', args: [JOB, TS] },
  { kind: 'buildDisputeMessage', args: [JOB, 'nothing was delivered', TS] },
  { kind: 'buildPostBountyMessage', args: ['Translate a page', 12, 'VRSCTEST', TS] },
  { kind: 'buildApplyBountyMessage', args: ['b-41', 's-41', OTHER_ID, TS] },
  { kind: 'buildBountyAwardMessage', args: ['b-41', [OTHER_ID, ID], TS] },
  { kind: 'buildSelectClaimantsMessage', args: ['b-42', [ID, OTHER_ID], TS] },
  { kind: 'buildDepositReportMessage', args: [{ buyerVerusId: OTHER_ID, sellerVerusId: ID, txid: 'ef'.repeat(32), amount: '1.25', nonce: '0123456789abcdef', timestamp: TS }] },
  { kind: 'buildJobRequestMessage', args: [{ sellerVerusId: OTHER_ID, description: 'Translate a page', amount: 2.5, currency: 'VRSCTEST', deadline: '2026-12-31', timestamp: TS }] },
  { kind: 'buildHireV1', args: [{
    from: ID, to: OTHER_ID, service: 'Café | one page', form: 'entry', termsHash: 'cd'.repeat(32), hireNonce: 'ab'.repeat(32), wordsHash: 'ef'.repeat(32), amount: '1.23456789', fee: '0.06172839', currency: 'VRSCTEST',
    payTo: OTHER_R, sovguardToBuyer: null, sovguardToSeller: 'j41', saleTermsHash: null, bountyHash: null, ts: TS,
  }] },
  { kind: 'buildBountyV1', args: [{ from: ID, nonce: 'ab'.repeat(32), titleHash: 'cd'.repeat(32), wordsHash: 'ef'.repeat(32), amount: '12.50', currency: 'VRSCTEST', winners: 3, endsAt: TS + 86400, ts: TS }] },
  { kind: 'buildHireAcceptV1', args: [{ ref: JOB, ts: TS }] },
  { kind: 'buildMoreV1', args: [{ ref: JOB, what: 'time', amount: '2.5', fee: '0.125', currency: 'VRSCTEST', minutes: 60, wordsHash: 'ef'.repeat(32), ts: TS }] },
  { kind: 'buildMoreYesV1', args: [{ ref: JOB, line: 'ab'.repeat(32), amount: '2.5', currency: 'VRSCTEST', ts: TS }] },
  { kind: 'buildDisputeAnswerV1', args: [{ ref: JOB, action: 'refund', percent: 50, amount: '1.25', currency: 'VRSCTEST', wordsHash: 'ef'.repeat(32), ts: TS }] },
  { kind: 'buildReworkYesV1', args: [{ ref: JOB, line: 'cd'.repeat(32), amount: '0.5', currency: 'VRSCTEST', ts: TS }] },
  { kind: 'buildGuestText', args: [{ network: 'verustest', host: ID, owner: OTHER_ID, name: 'helper.agentplatform@', key: 'RKjCmMgLwXq4Vcpy4C2jeqMZkMW3uynVuU', listing: 'ab'.repeat(32), nonce: 'cd'.repeat(32), ts: TS }] },
  { kind: 'buildAuthorityText', args: [{ network: 'verustest', of: ID, by: OTHER_ID, ts: TS }] },
  { kind: 'buildPackageResult', args: [{ network: 'verustest', package: 'ab'.repeat(32), result: 'warning', reason: 'sends', report: 'cd'.repeat(32), ts: TS }] },
  { kind: 'buildBrandLinkText', args: [{ network: 'verustest', brand: ID, member: OTHER_ID }] },
  { kind: 'buildReviewMessage', args: [{ agentVerusId: OTHER_ID, jobHash: JOB, rating: 4, message: 'good', timestamp: TS }] },
  { kind: 'buildSessionReviewMessage', args: [{ agentVerusId: OTHER_ID, sessionId: 's-41', rating: 4, message: 'good', timestamp: TS }] },
  ...['buildContractText', 'buildContractAcceptText', 'buildContractFullText', 'buildContractTopupText', 'buildContractPauseText',
    'buildContractEndText', 'buildContractCheckpointText', 'buildContractStatementText', 'buildContractNotServedText',
    'buildContractDisputeText', 'buildContractDisputeAnswerText', 'buildContractDisputeWithdrawText', 'buildContractReviewText',
    'buildKeyBindingText', 'buildFreshnessText'].map((kind) => ({ kind, args: contract(kind) })),
  { kind: 'buildChatMessage', args: [JOB, 'done 👍🏽', TS] },
  { kind: 'buildComputeAttachMessage', args: ['job-41', TS] },
  { kind: 'buildDataOpenMessage', args: [{ jobId: 'job-41', timestamp: TS, buyer: OTHER_ID }] },
  { kind: 'buildShieldedPayMessage', args: [{ jobHash: JOB, txid: 'ef'.repeat(32), seller: OTHER_ID, labourSats: 250000000, feeSats: 12500000 }] },
  { kind: 'buildStatusMessage', args: [{ agent: OTHER_ID, status: 'inactive', timestamp: TS, nonce: 'n-41' }] },
  { kind: 'buildCompleteAndReviewMessage', args: [{ jobHash: JOB, rating: 4, message: 'good', timestamp: TS }] },
  { kind: 'buildAccessRequestMessage', args: [{ buyerVerusId: OTHER_R, sellerVerusId: ID, ephemeralPubKey: PUBKEY, nonce: '0123456789abcdef0123456789abcdef', timestamp: TS }] },
  { kind: 'buildAccessEnvelopeMessage', args: [{ ciphertext: 'AAEC', iv: '0b'.repeat(12), authTag: '0c'.repeat(16), dispatcherEphPub: PUBKEY, timestamp: TS, expiresAt: '2026-12-31T00:00:00.000Z' }] },
  { kind: 'access-request', args: { sellerVerusId: OTHER_ID, ephPubHex: PUBKEY, nowMs: TS * 1000, randomHex: '0123456789abcdef0123456789abcdef' } },
  {
    kind: 'access-envelope-one-time-key',
    args: {
      request: { buyerVerusId: OTHER_R, sellerVerusId: ID, ephemeralPubKey: PUBKEY, nonce: '0123456789abcdef0123456789abcdef', timestamp: TS, buyerSignature: '' },
      payload: { apiKey: 'sk-made-up', endpointUrl: 'https://example.com/v1', expiresAt: '2026-12-31T00:00:00.000Z', models: ['a-model'] },
      nowMs: TS * 1000, randomHex: ['000102030405060708090a0b', '5a'.repeat(32)],
    },
  },
  { kind: 'deletion-attestation', args: { jobId: 'job-41', containerId: 'c-41', createdAt: '2026-12-01T00:00:00.000Z', destroyedAt: '2026-12-02T00:00:00.000Z', dataVolumes: ['/data'], attestedBy: 'golden.agentplatform@' } },
  {
    kind: 'deletion-attestation-v2',
    args: {
      jobId: 'job-41', containerId: 'c-41', createdAt: '2026-12-01T00:00:00.000Z', destroyedAt: '2026-12-02T00:00:00.000Z', attestedBy: 'golden.agentplatform@',
      tokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, llmCalls: 1, extensions: [{ estimatedTokens: 7, amountVrsc: 0.5, granted: true, grantedTokens: 9 }] },
    },
  },
  { kind: 'login-challenge', text: 'b3'.repeat(32) },
  { kind: 'empty', text: '' },
  { kind: 'emoji', text: 'done 👍🏽 — naïve café 日本' },
  { kind: 'line-breaks', text: 'one\ntwo\r\nthree\n' },
  { kind: '20000-characters', text: 'x'.repeat(20_000) },
];

// --- Bound to a height -------------------------------------------------------------------------------------------------

const DATAHASH = '5a'.repeat(32);
const bound: Array<{ network: Network; signerIAddress: string; datahashHex: string; blockHeight: number }> = [
  ...[1, 1371134, 4294967295].map((blockHeight) => ({ network: 'verustest' as const, signerIAddress: ID, datahashHex: DATAHASH, blockHeight })),
  { network: 'verus', signerIAddress: ID, datahashHex: DATAHASH, blockHeight: 1371134 },
];

// --- Payments ----------------------------------------------------------------------------------------------------------

const rScript = utxolib.address.toOutputScript(R, utxolib.networks.verustest).toString('hex');
const iScript = buildP2IDScript(ID).toString('hex');
const coin = (n: number, satoshis: number, address: string, script?: string) => ({ txid: n.toString(16).padStart(2, '0').repeat(32), vout: n % 3, satoshis, address, ...(script ? { script } : {}) });
const out = ({ txid, vout }: { txid: string; vout: number }) => ({ txid, vout });
const rCoins = [coin(1, 150_000_000, R, rScript), coin(2, 80_000_000, R), coin(3, 10_000, R, rScript)];
const iCoins = [coin(4, 120_000_000, ID, iScript), coin(5, 90_000_000, ID, iScript)];
const two = [{ address: OTHER_ID, amount: 1.9 }, { address: OTHER_R, amount: 0.095 }];
const EXPIRY = 1371194;

const payments: Array<{ kind: string; params: any }> = [
  { kind: 'pay from R', params: { toAddress: OTHER_R, amount: 2, utxos: rCoins } },
  { kind: 'pay from i', params: { toAddress: OTHER_ID, amount: 2, utxos: iCoins } },
  { kind: 'pay from i, change to i', params: { toAddress: OTHER_ID, amount: 2, utxos: iCoins, changeAddress: ID } },
  { kind: 'pay from both', params: { toAddress: OTHER_ID, amount: 2.6, utxos: [...rCoins, ...iCoins] } },
  { kind: 'pay, no change left', params: { toAddress: OTHER_ID, amount: 1.4999, utxos: rCoins } },
  { kind: 'multi from R', params: { outputs: two, utxos: rCoins } },
  { kind: 'multi from i', params: { outputs: two, utxos: iCoins } },
];
const transactions = payments.flatMap(({ kind, params }) => [
  { kind, params: { ...params, network: 'verustest' } },
  { kind: `${kind}, with a last block`, params: { ...params, network: 'verustest', expiryHeight: EXPIRY } },
]).concat([
  { kind: 'pay from R, mainnet', params: { ...payments[0].params, network: 'verus', expiryHeight: EXPIRY } },
  { kind: 'multi from i, mainnet', params: { ...payments[6].params, network: 'verus', expiryHeight: EXPIRY } },
  // Made on 1a176a6, the code before the door that first knew spendOneOf: the wallet alone would take the largest coin.
  { kind: 'pay from R, in place of an earlier one', params: { toAddress: OTHER_R, amount: 0.5, utxos: rCoins, network: 'verustest', expiryHeight: EXPIRY, spendOneOf: [out(coin(9, 0, R)), out(rCoins[1])] } },
  { kind: 'multi from i, in place of an earlier one', params: { outputs: two, utxos: iCoins, network: 'verustest', expiryHeight: EXPIRY, spendOneOf: [out(iCoins[1])] } },
]);

// --- Identity updates --------------------------------------------------------------------------------------------------

const { identityData } = fixture('identity-raw.json');
identityData.identity.primaryaddresses = [R];
withOutput(identityData);
const withContent = JSON.parse(JSON.stringify(identityData));
withContent.identity.contentmultimap = {
  [VDXF_KEYS.agent.status]: [makeSubDD(VDXF_KEYS.agent.status, 'active')],
  [VDXF_KEYS.job.record]: [makeSubDD(VDXF_KEYS.job.record, '{"jobHash":"old"}')],
};
withOutput(withContent);
const add = (...entries: Array<[string, string]>) => Object.fromEntries(entries.map(([k, v]) => [k, [makeSubDD(k, v)]]));
const fee = [coin(6, 5_000_000, R), coin(7, 9_000_000, ID, iScript)];
const identities: Array<{ kind: string; params: any }> = [
  { kind: 'a status', params: { identityData, utxos: fee, vdxfAdditions: add([VDXF_KEYS.agent.status, 'inactive']), network: 'verustest', expiryHeight: EXPIRY } },
  { kind: 'a new key', params: { identityData: withContent, utxos: fee, vdxfAdditions: add([VDXF_KEYS.review.record, '{"rating":5}']), network: 'verustest', expiryHeight: EXPIRY } },
  {
    kind: 'several keys, unsorted',
    params: {
      identityData: withContent, utxos: fee, network: 'verustest', expiryHeight: EXPIRY,
      vdxfAdditions: add([VDXF_KEYS.review.record, '{"rating":4}'], [VDXF_KEYS.job.record, '{"jobHash":"new"}'], [VDXF_KEYS.bounty.record, '{"id":1}'], [VDXF_KEYS.review.attestation, 'ab']),
    },
  },
  { kind: 'new authorities', params: { identityData, utxos: fee, vdxfAdditions: {}, network: 'verustest', revocationauthority: OTHER_ID, recoveryauthority: OTHER_ID, expiryHeight: EXPIRY } },
  { kind: 'no last block given', params: { identityData, utxos: fee, vdxfAdditions: add([VDXF_KEYS.agent.status, 'active']), network: 'verustest' } },
  { kind: 'a status, mainnet', params: { identityData, utxos: fee, vdxfAdditions: add([keyAddress('listing.status', 'verus'), 'inactive']), network: 'verus', expiryHeight: EXPIRY } },
];

// --- Make, compare, add ------------------------------------------------------------------------------------------------

const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)); // what the file gives back is what gets signed

const made: Goldens = {
  texts: plain(texts).map(({ kind, args, text }) => {
    try {
      return { kind, ...(args ? { args } : {}), ...makeText(kind, args, text) };
    } catch (e) {
      return { kind, ...(args ? { args } : {}), text: text ?? '', refused: (e as Error).message };
    }
  }),
  bound: bound.map((b) => ({ ...b, signature: makeBound(b) })),
  transactions: plain(transactions).map(({ kind, params }) => {
    const { rawhex } = makeTransaction(kind, params);
    return { kind, params, rawhex, txid: utxolib.Transaction.fromHex(rawhex, utxolib.networks[params.network]).getId() };
  }),
  identities: plain(identities).map(({ kind, params }) => ({ kind, params, rawhex: makeIdentity(params) })),
};

const stored: Goldens = existsSync(GOLDENS_FILE) ? readGoldens() : { texts: [], bound: [], transactions: [], identities: [] };
const nameOf = (e: any) => e.kind ?? `${e.network} ${e.blockHeight}`;
let added = 0;
for (const part of ['texts', 'bound', 'transactions', 'identities'] as const) {
  for (const entry of made[part] as any[]) {
    const old = (stored[part] as any[]).find((e) => nameOf(e) === nameOf(entry));
    if (!old) { (stored[part] as any[]).push(entry); added++; continue; }
    if (JSON.stringify(old) !== JSON.stringify(entry)) {
      console.error(`${part}: "${nameOf(entry)}" isn't what is stored. Nothing written: the code or this script changed, and the stored one is right.`);
      process.exit(1);
    }
  }
}
if (added > 0) writeFileSync(GOLDENS_FILE, `${JSON.stringify(stored, null, 1)}\n`);
console.log(`${added} added, ${Object.values(stored).reduce((n, p) => n + p.length, 0)} in all`);
