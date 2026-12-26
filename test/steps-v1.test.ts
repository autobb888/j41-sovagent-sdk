/** The signed texts of the steps that move money inside a hire: written, read, and refused if anything in one isn't as it has to be. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  HireTextError, buildDisputeAnswerV1, buildMoreV1, buildMoreYesV1, buildReworkYesV1, hireFee, readDisputeAnswerV1, readMoreV1, readMoreYesV1, readReworkYesV1, refundOf, stepHash,
} from '../src/index';

const h64 = (two: string) => two.repeat(32);
const REF = h64('5e');
const refused = (code: string, field?: string) => (e: unknown) => {
  assert.ok(e instanceof HireTextError, String(e));
  assert.equal(e.code, code);
  if (field !== undefined) assert.equal(e.field, field);
  return true;
};
const TS = 1766469600;
const MORE = { ref: REF, what: 'time' as const, amount: 2.5, fee: '0.125', currency: 'VRSCTEST', minutes: 30, wordsHash: h64('3c'), ts: TS };
const MORE_LINE = `J41-MORE|v:1|${REF}|What:time|Amt:2.5 VRSCTEST|Fee:0.125 VRSCTEST|Minutes:30|Words:${h64('3c')}|Ts:${TS}`;
const YES = { ref: REF, line: stepHash(MORE_LINE), amount: 2.5, currency: 'VRSCTEST', ts: TS + 5 };
const ANSWER = { ref: REF, action: 'refund' as const, percent: 40, amount: '1', currency: 'VRSCTEST', wordsHash: null, ts: TS };
const ANSWER_LINE = `J41-DISPUTE-ANSWER|v:1|${REF}|Action:refund|Percent:40|Amt:1 VRSCTEST|Words:-|Ts:${TS}`;

test('more time or budget, letter for letter, and back', () => {
  assert.equal(buildMoreV1(MORE), MORE_LINE);
  assert.deepEqual(readMoreV1(MORE_LINE), { ...MORE, amount: '2.5' });
  const budget = { ...MORE, what: 'budget' as const, amount: '0.00000029', fee: hireFee('0.00000029'), minutes: null, wordsHash: null };
  assert.equal(buildMoreV1(budget), `J41-MORE|v:1|${REF}|What:budget|Amt:0.00000029 VRSCTEST|Fee:0.00000001 VRSCTEST|Minutes:-|Words:-|Ts:${TS}`);
  assert.deepEqual(readMoreV1(buildMoreV1(budget)), budget);
});

test('the yes names one text by its hash, and its amount', () => {
  assert.equal(stepHash(MORE_LINE), createHash('sha256').update(MORE_LINE).digest('hex'));
  for (const [kind, build, read] of [['J41-MORE-YES', buildMoreYesV1, readMoreYesV1], ['J41-REWORK-YES', buildReworkYesV1, readReworkYesV1]] as const) {
    const line = `${kind}|v:1|${REF}|Line:${YES.line}|Amt:2.5 VRSCTEST|Ts:${TS + 5}`;
    assert.equal(build(YES), line);
    assert.deepEqual(read(line), { ...YES, amount: '2.5' });
    assert.equal(read(build({ ...YES, amount: 0 })).amount, '0');
    for (const [name, wrong, field] of [['line', 'ab', 'Line'], ['line', undefined, 'Line'], ['ref', REF.slice(32), 'job'], ['amount', '1.123456789', 'Amt'], ['currency', 'BTC', 'Amt'], ['ts', 1.5, 'Ts']] as const) {
      assert.throws(() => build({ ...YES, [name]: wrong } as any), refused('HIRE_VALUE', field));
    }
  }
  assert.throws(() => readReworkYesV1(buildMoreYesV1(YES)), refused('HIRE_LINE', 'kind of text'));
  assert.throws(() => readMoreYesV1(buildReworkYesV1(YES)), refused('HIRE_LINE', 'kind of text'));
});

test('the answer to a dispute says how much comes back, what the work costs again, or no', () => {
  assert.equal(buildDisputeAnswerV1(ANSWER), ANSWER_LINE);
  assert.deepEqual(readDisputeAnswerV1(ANSWER_LINE), ANSWER);
  const rework = { ...ANSWER, action: 'rework' as const, percent: null, amount: 0, wordsHash: h64('77') };
  assert.equal(buildDisputeAnswerV1(rework), `J41-DISPUTE-ANSWER|v:1|${REF}|Action:rework|Percent:-|Amt:0 VRSCTEST|Words:${h64('77')}|Ts:${TS}`);
  assert.deepEqual(readDisputeAnswerV1(buildDisputeAnswerV1(rework)), { ...rework, amount: '0' });
  const no = { ...ANSWER, action: 'rejected' as const, percent: null, amount: null, currency: '' };
  assert.equal(buildDisputeAnswerV1(no), `J41-DISPUTE-ANSWER|v:1|${REF}|Action:rejected|Percent:-|Amt:-|Words:-|Ts:${TS}`);
  assert.deepEqual(readDisputeAnswerV1(buildDisputeAnswerV1(no)), no);
});

test('a share stands only beside a refund, and an amount never beside a no', () => {
  for (const percent of [null, undefined, 0, 101, 40.5, '40', NaN]) assert.throws(() => buildDisputeAnswerV1({ ...ANSWER, percent } as any), refused('HIRE_VALUE', 'Percent'));
  for (const action of ['rework', 'rejected'] as const) assert.throws(() => buildDisputeAnswerV1({ ...ANSWER, action, amount: action === 'rework' ? 1 : null }), refused('HIRE_VALUE', 'Percent'));
  assert.throws(() => buildDisputeAnswerV1({ ...ANSWER, amount: null }), refused('HIRE_VALUE', 'Amt'));
  assert.throws(() => buildDisputeAnswerV1({ ...ANSWER, action: 'rejected', percent: null }), refused('HIRE_VALUE', 'Amt'));
  assert.throws(() => buildDisputeAnswerV1({ ...ANSWER, action: 'withdrawn' } as any), refused('HIRE_VALUE', 'Action'));
  assert.throws(() => readDisputeAnswerV1(ANSWER_LINE.replace('Percent:40', 'Percent:-')), refused('HIRE_LINE', 'Percent'));
  assert.throws(() => readDisputeAnswerV1(ANSWER_LINE.replace('Percent:40', 'Percent:040')), refused('HIRE_LINE', 'Percent'));
  assert.throws(() => readDisputeAnswerV1(ANSWER_LINE.replace('Amt:1 VRSCTEST', 'Amt:-')), refused('HIRE_LINE', 'Amt'));
});

test('what is asked for has a price, whole minutes or none, and the coin of the chain', () => {
  for (const [name, wrong, field] of [['amount', 0, 'Amt'], ['amount', '0.000', 'Amt'], ['amount', -1, 'Amt'], ['amount', '1.123456789', 'Amt'], ['currency', 'VRSCTEST@', 'Amt'], ['fee', 'x', 'Fee'], ['minutes', 0, 'Minutes'], ['minutes', 1.5, 'Minutes'],
    ['minutes', undefined, 'Minutes'], ['what', 'tokens', 'What'], ['wordsHash', undefined, 'Words'], ['wordsHash', 'please', 'Words'], ['ref', '', 'job'], ['ts', -1, 'Ts']] as const) {
    assert.throws(() => buildMoreV1({ ...MORE, [name]: wrong } as any), refused('HIRE_VALUE', field), `${name} ${wrong}`);
  }
  for (const [from, to, field] of [['Amt:2.5 ', 'Amt:2.50 ', 'Amt'], ['Minutes:30', 'Minutes:', 'Minutes'], ['Minutes:30', 'Minutes:030', 'Minutes'], ['Minutes:30', 'Minutes:3e1', 'Minutes'], ['Fee:0.125 VRSCTEST', 'Fee:0.125 VRSC', 'Fee'], ['Amt:2.5 ', 'Amt:0 ', 'Amt'], ['What:time', 'What:', 'What']]) {
    assert.throws(() => readMoreV1(MORE_LINE.replace(from, to)), refused('HIRE_LINE', field), to);
  }
});

test('each field in its place: none missing, none twice, none unknown, no other order', () => {
  for (const [line, read] of [[MORE_LINE, readMoreV1], [buildMoreYesV1(YES), readMoreYesV1], [buildReworkYesV1(YES), readReworkYesV1], [ANSWER_LINE, readDisputeAnswerV1]] as const) {
    const fields = line.split('|');
    fields.forEach((field, i) => {
      assert.throws(() => read(fields.filter((_, j) => j !== i).join('|')), refused('HIRE_LINE'), `without ${field}`);
      assert.throws(() => read([...fields.slice(0, i + 1), ...fields.slice(i)].join('|')), refused('HIRE_LINE'), `twice ${field}`);
    });
    for (const wrong of [null, undefined, 7, '', `${line}|`, `${line}\n`, ` ${line}`]) assert.throws(() => read(wrong as any), refused('HIRE_LINE'));
    assert.throws(() => read(line.replace('|v:1|', '|v:2|')), refused('HIRE_LINE_VERSION'));
  }
});

test('what comes back is counted in satoshis, and a half satoshi is rounded up', () => {
  for (const [paid, percent, back] of [[2.5, 40, '1'], ['0.00000001', 50, '0.00000001'], ['0.00000001', 49, '0'], ['1.23456789', 33, '0.4074074'], ['0.07', 7, '0.0049'], ['9999999999.12345678', 100, '9999999999.12345678'], [0, 100, '0'], [0.1 + 0.2, 100, '0.3']] as const) {
    assert.equal(refundOf(paid, percent), back, `${paid} ${percent}`);
  }
  for (const paid of [-1, NaN, 1e10, '1.123456789']) assert.throws(() => refundOf(paid, 50), refused('HIRE_VALUE', 'Amt'));
  for (const percent of [0, 101, 1.5]) assert.throws(() => refundOf(1, percent), refused('HIRE_VALUE', 'Percent'));
});
