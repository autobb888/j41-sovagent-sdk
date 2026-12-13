/**
 * Stage 1B Task 2: countUnits (map §3.4). Buyer and seller count units with this one function, so a seller cannot
 * bill more than the buyer can recount. It counts message contents and the returned text, and nothing else.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countUnits, TOKENIZERS } from '../src/contracts/units.js';
import { SUPPORTED_TOKENIZERS } from '../src/contracts/terms.js';

test('j41-utf8-4 is ceil(UTF-8 bytes / 4) per message content, and for the response', () => {
  const r = countUnits('j41-utf8-4', [{ role: 'system', content: 'abcd' }, { role: 'user', content: 'abcde' }], 'xyz');
  assert.deepEqual(r, { unitsIn: 3, unitsOut: 1 });
});

test('multi-byte characters count by their UTF-8 bytes', () => {
  assert.deepEqual(countUnits('j41-utf8-4', [{ role: 'user', content: 'é' }], 'éé€'), { unitsIn: 1, unitsOut: 2 });
});

test('only text parts of array contents count; roles, names and other fields never do', () => {
  const messages = [
    { role: 'user', name: 'a-very-long-name-that-must-not-count', content: [
      { type: 'text', text: 'abcdefgh' }, { type: 'image_url', image_url: { url: 'https://example.com/a-long-url.png' } },
    ] },
    { role: 'assistant', content: null, tool_calls: [{ id: 'x', function: { name: 'f', arguments: '{"a":1}' } }] },
  ];
  assert.deepEqual(countUnits('j41-utf8-4', messages as any, ''), { unitsIn: 2, unitsOut: 0 });
});

test('the same input always gives the same count', () => {
  const m = [{ role: 'user', content: 'hello world '.repeat(100) }];
  assert.deepEqual(countUnits('j41-utf8-4', m, 'ok'), countUnits('j41-utf8-4', m, 'ok'));
});

test('an unknown tokenizer throws', () => {
  assert.throws(() => countUnits('cl100k_base', [], ''), /tokenizer/);
});

test('the implemented tokenizers are exactly the supported list', () => {
  assert.deepEqual(Object.keys(TOKENIZERS).sort(), [...SUPPORTED_TOKENIZERS].sort());
});
