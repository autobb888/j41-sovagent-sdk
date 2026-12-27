/** What others found in a package, the list of those that were withdrawn, and where the files of a package stand. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  RESULTS, RESULT_REASONS, WITHDRAWN_REASONS, buildPackageResult, checkWithdrawn, filesPath, freePackagePath, readPackageResult, withdrawnList, type SignedResult, type Withdrawn,
} from '../src/sovskills/index.js';

const deps = { sha256: (b: Uint8Array) => new Uint8Array(createHash('sha256').update(b).digest()) };
const A = 'ab'.repeat(32);
const B = 'cd'.repeat(32);
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const nothing: SignedResult = { network: 'verustest', package: A, result: 'nothing-found', reason: null, report: null, ts: 1766469600 };
const warning: SignedResult = { network: 'verustest', package: A, result: 'warning', reason: 'sends', report: B, ts: 1766469601 };

test('a result is one line, and reads back as it was written', () => {
  assert.equal(buildPackageResult(nothing), `J41-PACKAGE-RESULT|v:1|Net:verustest|Package:${A}|Result:nothing-found|Reason:-|Report:-|Ts:1766469600`);
  assert.equal(buildPackageResult(warning), `J41-PACKAGE-RESULT|v:1|Net:verustest|Package:${A}|Result:warning|Reason:sends|Report:${B}|Ts:1766469601`);
  for (const p of [nothing, warning, { ...nothing, report: B }, { ...warning, report: null }]) assert.deepEqual(readPackageResult(buildPackageResult(p)), p);
});

test('a result that says two things, or none, is refused', () => {
  const wrong: [string, object][] = [
    ['a warning without a reason', { ...warning, reason: null }],
    ['nothing found, and a reason', { ...nothing, reason: 'sends' }],
    ['another word for a result', { ...nothing, result: 'safe' }],
    ['a name of every object', { ...warning, reason: 'constructor' }],
    ['"other" without a report', { ...warning, reason: 'other', report: null }],
    ['another network', { ...nothing, network: 'btc' }],
    ['a fingerprint in capitals', { ...nothing, package: A.toUpperCase() }],
    ['a report that is no fingerprint', { ...warning, report: 'https://example.com' }],
    ['no time', { ...nothing, ts: Number.NaN }],
    ['half a second', { ...nothing, ts: 1.5 }],
  ];
  for (const [what, p] of wrong) assert.throws(() => buildPackageResult(p as SignedResult), RangeError, what);
  assert.ok(buildPackageResult({ ...warning, reason: 'other' }));
});

test('a text that is not the one way to write it is no result', () => {
  const good = buildPackageResult(warning);
  const bad = [
    '', good + '|', ` ${good}`, good + '\n', good.replace('v:1', 'v:2'), good.replace('Net:', 'net:'), good.replace('|Report:', '|Extra:1|Report:'), good.replace(`|Report:${B}`, ''),
    good.replace('warning', 'nothing-found'), good.replace('sends', 'safe'), good.replace('Ts:1', 'Ts:01'), good.replace(A, A.slice(1)), good.replace('sends', '-'),
  ];
  for (const text of bad) assert.equal(readPackageResult(text), null, JSON.stringify(text));
  for (const x of [null, undefined, 7, [good]]) assert.equal(readPackageResult(x), null);
});

const list: Withdrawn[] = [{ sha256: A, reason: 'harmful', day: '2026-12-26' }, { sha256: B, reason: 'seller', day: '2026-12-25' }];

test('the list of withdrawn packages has one form, whatever the order it is given in', () => {
  const made = withdrawnList({ network: 'verustest', no: 3, list: [...list].reverse(), ts: 1766469600 }, deps);
  assert.deepEqual(made.list, list);
  const hash = createHash('sha256').update(JSON.stringify(list)).digest('hex');
  assert.equal(made.text, `J41-WITHDRAWN|v:1|Net:verustest|No:3|List:${hash}|Ts:1766469600`);
  assert.deepEqual(checkWithdrawn(made, { network: 'verustest', ...deps }), { ok: true, no: 3, ts: 1766469600, list });
  const none = withdrawnList({ network: 'verus', no: 0, list: [], ts: 1 }, deps);
  assert.deepEqual(checkWithdrawn(none, { network: 'verus', ...deps }), { ok: true, no: 0, ts: 1, list: [] });
  for (const p of [{ no: -1 }, { no: 1.5 }, { list: [list[0], list[0]] }, { list: [{ ...list[0], reason: 'because' }] }, { list: [{ ...list[0], day: '2026-13-01' }] }, { network: 'x' }]) {
    assert.throws(() => withdrawnList({ network: 'verustest', no: 3, list, ts: 1, ...p } as never, deps), RangeError, JSON.stringify(p));
  }
});

test('a program takes only the list that the signed text names, and none that is older than its own', () => {
  const made = withdrawnList({ network: 'verustest', no: 3, list, ts: 1766469600 }, deps);
  const why = (answer: unknown, more: object = {}) => {
    const r = checkWithdrawn(answer, { network: 'verustest', ...deps, ...more });
    return r.ok ? 'ok' : r.why;
  };
  assert.equal(why({ ...made, list: [list[0]] }), 'LIST', 'one was left out');
  assert.equal(why({ ...made, list: [{ ...list[0], reason: 'seller' }, list[1]] }), 'LIST', 'another reason');
  assert.equal(why({ ...made, list: [...list].reverse() }), 'LIST', 'another order');
  assert.equal(why({ ...made, list: [{ ...list[0], more: 1 }, list[1]] }), 'LIST', 'something more');
  assert.equal(why({ ...made, no: 4 }), 'TEXT', 'another number');
  assert.equal(why({ ...made, text: made.text.replace('verustest', 'verus') }), 'TEXT', 'another network');
  assert.equal(why({ ...made, text: `${made.text}|` }), 'TEXT');
  assert.equal(why(null), 'TEXT');
  assert.equal(why({ ...made, list: 'none' }), 'LIST');
  assert.equal(why(made, { known: 3 }), 'ok', 'the same one again');
  assert.equal(why(made, { known: 4 }), 'OLDER');
});

test('a list that is older than a program allows is refused with its age, and one from tomorrow says that the clock is wrong', () => {
  const [ts, DAY] = [1766469600, 86400];
  const made = withdrawnList({ network: 'verustest', no: 3, list, ts }, deps);
  const at = (now: number, more: object = {}) => checkWithdrawn(made, { network: 'verustest', ...deps, oldest: 3, now, ...more });
  assert.equal(at(ts).ok, true);
  assert.equal(at(ts + 3 * DAY).ok, true);
  assert.deepEqual(at(ts + 3 * DAY + 1), { ok: false, why: 'STALE', days: 3, ts });
  assert.deepEqual(at(ts + 10.9 * DAY), { ok: false, why: 'STALE', days: 10, ts });
  assert.equal(at(ts - DAY).ok, true);
  assert.deepEqual(at(ts - DAY - 1), { ok: false, why: 'AHEAD', ts });
  assert.deepEqual(at(ts + 10 * DAY, { known: 4 }), { ok: false, why: 'OLDER' }, 'the number says more than the age');
  assert.equal(checkWithdrawn({ ...made, list: [] }, { network: 'verustest', ...deps, oldest: 3, now: ts + 10 * DAY }).ok, false);
  assert.equal(checkWithdrawn(made, { network: 'verustest', ...deps, now: ts + 10 * DAY }).ok, true, 'whoever names no age, as the server that signs it, isn\'t told one');
  assert.equal(checkWithdrawn(made, { network: 'verustest', ...deps, oldest: 3 }).ok, false, 'without `now` it is the clock of this computer');
});

test('where the files of a package stand', () => {
  assert.equal(filesPath(SELLER, 'tidy-notes', 3), `/j41/skills/${SELLER}/tidy-notes/3/files.json`);
  assert.equal(freePackagePath(SELLER, 'tidy-notes', 3), `/j41/skills/${SELLER}/tidy-notes/3/package.zip`);
  for (const [seller, id, no] of [['../x', 'a', 1], [SELLER, '../a', 1], [SELLER, 'a/b', 1], [SELLER, 'a', 0], [SELLER, 'a', 1.5]] as const) assert.throws(() => filesPath(seller, id, no), RangeError);
});

test('the words for each result and reason are plain, and none of them says "safe"', () => {
  for (const words of [RESULTS, RESULT_REASONS, WITHDRAWN_REASONS]) for (const [code, says] of Object.entries(words)) {
    assert.match(code, /^[a-z][a-z_-]{1,30}$/);
    assert.match(says, /^[A-Z][^\n]{10,120}\.$/, says);
    assert.doesNotMatch(says, /\b(?:safe|checked|recommend|trusted|approved)/i);
  }
  assert.deepEqual(Object.keys(WITHDRAWN_REASONS), ['seller', 'harmful', 'rights', 'law']);
});
