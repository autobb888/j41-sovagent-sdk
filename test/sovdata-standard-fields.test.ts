// The two columns that mean the same in every dataset: what counts as one, which values fit, and the first second of a day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD_FIELDS, checkQuestion, firstSecondOf, isStandardField, standardFieldProblem } from '../src/sovdata/index.js';

const NOW = 1_798_300_000;

test('they count by name and type: one that is called the same and has another type is a column like any other', () => {
  assert.deepEqual(Object.entries(STANDARD_FIELDS).map(([name, { type }]) => [name, type]), [['source_url', 'string'], ['observed_at', 'number']]);
  assert.equal(isStandardField({ name: 'observed_at', type: 'number' }), true);
  for (const field of [{ name: 'observed_at', type: 'string' }, { name: 'source_url', type: 'enum', values: ['a'] }, { name: 'price', type: 'number' }, { name: 'constructor', type: 'string' }] as const) {
    assert.equal(isStandardField(field as never), false, field.name);
  }
});

test('source_url: an address on the web', () => {
  for (const good of ['https://example.com', 'http://example.com:8080/a?b=c#d', 'HTTPS://example.com/ä', undefined, null]) assert.equal(standardFieldProblem('source_url', good, NOW), null, String(good));
  for (const bad of ['example.com', 'ftp://example.com', 'https://', 'https://user:key@example.com/', 'https://exa mple.com', 'javascript:alert(1)', '', 7, `https://example.com/${'a'.repeat(2048)}`]) {
    assert.match(standardFieldProblem('source_url', bad, NOW) ?? '', /no address on the web/, String(bad).slice(0, 40));
  }
});

test('observed_at: whole seconds, and not ahead of today', () => {
  for (const good of [0, NOW, NOW + 86400, -1, undefined, null]) assert.equal(standardFieldProblem('observed_at', good, NOW), null, String(good));
  for (const bad of ['2026-12-26', String(NOW), NOW + 0.5, NaN, true]) assert.match(standardFieldProblem('observed_at', bad, NOW) ?? '', /no whole number of seconds/, String(bad));
  assert.match(standardFieldProblem('observed_at', NOW * 1000, NOW) ?? '', /not in milliseconds/);
});

test('the first second of a day, and a question for what is new since then', () => {
  assert.equal(firstSecondOf('1970-01-01'), 0);
  assert.equal(firstSecondOf('2026-12-26'), 1798243200);
  for (const bad of ['2026-02-30', '2026-13-01', '26-12-26', 'today', '', '2026-12-26T00:00:00Z']) assert.equal(firstSecondOf(bad), null, bad);
  const asked = { buy: 'rows', where: [{ field: 'observed_at', op: 'gte', value: firstSecondOf('2026-12-26') }] };
  assert.equal(checkQuestion(asked, [{ name: 'observed_at', type: 'number' }]).ok, true);
});
