import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VDXF_KEYS } from '../src/onboarding/vdxf.js';
import { buildInboxVdxfAdditions, inboxAllowlistForType } from '../src/inbox/vdxf-gate.js';

const note = JSON.parse(readFileSync(
  '/home/bigbox/code/junction41/src/validation/vdxf-keys.tally-note.json',
  'utf8',
));

test('tally and prose i-addresses are the daemon note', () => {
  assert.equal(note.recordCheck.vdxfid, 'iLbUN8TFvMZR9uaZYY1qBmL99bJE2uYdad');
  assert.equal(VDXF_KEYS.review.tally, note.tally.vdxfid);
  assert.equal(VDXF_KEYS.review.prose, note.prose.vdxfid);
});

test('review allowlist is still only review.record', () => {
  assert.deepEqual([...inboxAllowlistForType('review')], [VDXF_KEYS.review.record]);
});

test('reputation_tally keeps tally and prose hex and drops a buyer key', () => {
  const tallyHex = Buffer.from(JSON.stringify({
    schemaVersion: 1, sellerVerusId: 'iSeller', jobsReviewed: 1, ratingSum: 5, ratingCount: 1,
    ratingCounts: [0, 0, 0, 0, 1], epochId: '2026-10-01', asOf: '2026-10-01T00:00:00.000Z',
  })).toString('hex');
  const proseHex = Buffer.from(JSON.stringify({
    sellerVerusId: 'iSeller', epochId: '2026-10-01', entries: [{ text: 'opted in' }],
  })).toString('hex');
  const additions = buildInboxVdxfAdditions('reputation_tally', {
    vdxfData: {
      [VDXF_KEYS.review.tally]: tallyHex,
      [VDXF_KEYS.review.prose]: proseHex,
      [VDXF_KEYS.review.record]: 'aa',
    },
  }, 'test');
  assert.deepEqual(additions[VDXF_KEYS.review.tally], [tallyHex]);
  assert.deepEqual(additions[VDXF_KEYS.review.prose], [proseHex]);
  assert.equal(additions[VDXF_KEYS.review.record], undefined);
  const parsed = JSON.parse(Buffer.from(additions[VDXF_KEYS.review.tally][0], 'hex').toString('utf8'));
  assert.equal(parsed.buyer, undefined);
  assert.equal(parsed.amount, undefined);
});
