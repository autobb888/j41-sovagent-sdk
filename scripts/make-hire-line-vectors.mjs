/**
 * Writes test/fixtures/hire-line-vectors.json: the line that a buyer signs for a hire, the job's hash, and the lines of
 * the two reviews, as Junction41 makes them. They come out of the backend's own functions, cut out of a commit of it and
 * run as they are. The dispatcher's tests read the same file.
 *
 * Node 22.13 or later: node scripts/make-hire-line-vectors.mjs <path to junction41> <commit>
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

const [repo, commit] = process.argv.slice(2);
if (!repo || !commit) {
  console.error('Usage: node scripts/make-hire-line-vectors.mjs <path to junction41> <commit>');
  process.exit(2);
}
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
const [jobs, reviews] = ['jobs.ts', 'submit-review.ts'].map((name) => git('show', `${commit}:src/api/routes/${name}`));
const cut = (source, name) => stripTypeScriptTypes(new RegExp(`^export (function ${name}\\([^]*?^})$`, 'm').exec(source)[1]);
const NAMES = { generateJobHash: jobs, generateJobRequestMessage: jobs, generateReviewMessage: reviews, generateApiSessionReviewMessageV2: reviews };
const made = new Function('createHash', `${Object.entries(NAMES).map(([name, source]) => cut(source, name)).join('\n')}
return { ${Object.keys(NAMES).join(', ')} };`)(createHash);

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const TERMS = createHash('sha256').update('the terms').digest('hex');
const usual = { sellerVerusId: SELLER, description: 'Translate a page', amount: 2.5, currency: 'VRSCTEST', timestamp: 1765929600 };

/** What is asked for, beside `usual`. */
const hires = {
  'an ordinary one': {},
  'the seller by name': { sellerVerusId: 'shop.agentplatform@' },
  'mainnet': { currency: 'VRSC' },
  'nothing to pay': { amount: 0 },
  'the smallest amount': { amount: 1e-4 },
  'an amount whose fee is rounded': { amount: 0.01 },
  'a third': { amount: 0.3333 },
  'four decimals': { amount: 1234567.8901 },
  'a whole number': { amount: 20000 },
  'line breaks and spaces around it': { description: '  Two\nlines\r\nand a tab\t \n' },
  'other writing, and a mark that turns it': { description: 'Δεδομένα 剧情 🍎 \u202edne' },
  'colons and bars': { description: 'a:b|c|Amt:5.0000 VRSC|Deadline:x|Ts:1|' },
  'the longest description': { description: 'x'.repeat(2000) },
  'a deadline': { deadline: '2026-12-31' },
  'an empty deadline': { deadline: '' },
  'a deadline that looks like the end': { deadline: 'soon|Ts:1|I request this job and agree to pay upon delivery.' },
  'the longest deadline': { deadline: `|${'y'.repeat(99)}` },
  'a time with a fraction': { timestamp: 1765929600.25 },
  'SovGuard asked for': { sovguardEnabled: true },
  'SovGuard off': { sovguardEnabled: false },
  'the usual data terms, written out': { dataTerms: { retention: 'none', allowTraining: false, allowThirdParty: false, requireDeletionAttestation: true } },
  'no data terms named': { dataTerms: {} },
  'one data term': { dataTerms: { allowTraining: true } },
  'every data term another way': { dataTerms: { retention: '30-days', allowTraining: true, allowThirdParty: true, requireDeletionAttestation: false } },
  'kept for the job': { dataTerms: { retention: 'job-duration' } },
  'paid later': { paymentTerms: 'postpay' },
  'paid in two parts': { paymentTerms: 'split' },
  'no fee': { fee: 0 },
  'a fee of its own': { fee: 0.1 },
  'a fee that is written another way': { fee: 1.5e300 },
  'data': { description: 'Dataset hire', datasetTermsHash: TERMS },
};
const reviewed = { agentVerusId: SELLER, rating: 4, message: 'Good work|Rating:1\n🍎', timestamp: 1765929600 };
const REVIEWS = { 'with words': reviewed, 'without words': { ...reviewed, message: '' }, 'no words named': { ...reviewed, message: undefined } };

const vectors = {
  _note: `Made by j41-sovagent-sdk/scripts/make-hire-line-vectors.mjs with the functions of junction41 ${git('rev-parse', '--short=8', commit).trim()}: ${Object.keys(NAMES).join(', ')}.`,
  buyer: BUYER,
  seller: SELLER,
  hires: Object.entries(hires).map(([name, over]) => {
    const asked = { ...usual, ...over };
    return {
      name, asked,
      text: made.generateJobRequestMessage(asked.sellerVerusId, asked.description, asked.amount, asked.currency, asked.deadline, asked.timestamp, asked.sovguardEnabled,
        asked.fee, asked.dataTerms, asked.paymentTerms, asked.datasetTermsHash),
      jobHash: made.generateJobHash(BUYER, SELLER, asked.description, asked.amount, asked.timestamp, asked.datasetTermsHash),
    };
  }),
  reviews: Object.entries(REVIEWS).map(([name, { agentVerusId, rating, message, timestamp }]) => ({
    name, asked: { agentVerusId, rating, message, timestamp }, jobHash: 'a1'.repeat(16), sessionId: 's-41',
    ofJob: made.generateReviewMessage(agentVerusId, 'a1'.repeat(16), message, rating, timestamp),
    ofSession: made.generateApiSessionReviewMessageV2(agentVerusId, 's-41', message, rating, timestamp),
  })),
};
const file = path.join(import.meta.dirname, '..', 'test', 'fixtures', 'hire-line-vectors.json');
writeFileSync(file, `${JSON.stringify(vectors, null, 1)}\n`);
console.log(`${vectors.hires.length} hires and ${vectors.reviews.length} reviews written to ${file}`);
