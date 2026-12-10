/**
 * Final review C I-1 (ruling F9): the SDK refuses exactly the statement text the backend refuses, before any request,
 * and refuses to sign a served message whose text holds such a character. The probe table is the backend's
 * (wt-j41-ar test/authenticity/statement-message.test.ts), and both repos pin the pattern's source, so a change on one
 * side fails a test there until the other side carries it too.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  AUTHENTICITY_STATEMENT_FORBIDDEN, authenticityStatementTextForbidden, checkStatementMessage, normalizeStatementTextForCheck,
} from '../src/authenticity/statement.js';
import { J41Agent } from '../src/agent.js';
import { J41Error } from '../src/client/index.js';

/** = backend STATEMENT_FORBIDDEN_CHARACTERS.source (pinned in the backend's statement-message.test.ts too). */
const BACKEND_PATTERN_SOURCE = '[^\\P{Cc}\\n\\r\\t]|[\\p{Cf}\\p{Co}\\u2028\\u2029\\u00AD\\u061C\\u180E\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\uFEFF\\u{E0000}-\\u{E007F}]';

const PROBES: [string, string][] = [
  ['U+000B VT', '\u000B'], ['U+000C FF', '\u000C'], ['U+001B ESC', '\u001B'], ['U+007F DEL', '\u007F'],
  ['U+0080', '\u0080'], ['U+0085 NEL', '\u0085'], ['U+009B CSI', '\u009B'], ['U+009F', '\u009F'],
  ['U+00AD soft hyphen', '­'], ['U+061C Arabic letter mark', '؜'], ['U+180E Mongolian vowel separator', '᠎'],
  ['U+200B', '​'], ['U+200D ZWJ', '‍'], ['U+200E LRM', '‎'], ['U+200F RLM', '‏'],
  ['U+202A', '‪'], ['U+202E RLO', '‮'], ['U+2060 WJ', '⁠'], ['U+2066 LRI', '⁦'], ['U+206F', '⁯'],
  ['U+FEFF BOM', '﻿'], ['U+2028 LS', ' '], ['U+2029 PS', ' '],
  ['U+E0000', '\u{E0000}'], ['U+E0001 language tag', '\u{E0001}'], ['U+E0041 tag A', '\u{E0041}'], ['U+E007F cancel tag', '\u{E007F}'],
  ['U+E000 private use', ''], ['U+F8FF private use', ''], ['U+F0000 plane-15 private use', '\u{F0000}'],
  ['U+110BD Kaithi number sign (Cf)', '\u{110BD}'], ['U+1D173 musical format (Cf)', '\u{1D173}'],
  ['U+FFF9 specials', '￹'], ['lone high surrogate', '\uD800'], ['lone low surrogate', '\uDC00'],
];
const GOOD = ['日本語のテキスト', 'مرحبا بالعالم', 'שלום', 'café', 'é', '❤️', 'naïve – “quoted” …', 'x²+y²', 'emoji 😀 ok', 'a\nb\tc\r\nd\re'];

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const IDENT = 'i' + 'A'.repeat(33);
const DIGEST = 'a'.repeat(64);
function served(text: string) {
  const message = [
    'Junction41 Authenticity Statement', '='.repeat(27), `Identity: ${IDENT}`, 'Target: flag f-1', 'Rule: R1_shared_funder_reviews',
    `Evidence: ${DIGEST}`, `Statement-SHA256: ${sha(text)}`, `Statement: ${text}`, 'Timestamp: 1700000000', '',
    'This statement is public and permanent: it cannot be edited or removed.',
  ].join('\n');
  return { message, timestamp: 1700000000, text, target: { kind: 'flag', id: 'f-1', ruleId: 'R1_shared_funder_reviews' }, evidenceDigest: DIGEST };
}

describe('authenticity statement text (final review C I-1, ruling F9)', () => {
  it('pins the same pattern as the backend', () => {
    assert.equal(AUTHENTICITY_STATEMENT_FORBIDDEN.source, BACKEND_PATTERN_SOURCE);
    assert.equal(AUTHENTICITY_STATEMENT_FORBIDDEN.flags, 'u');
  });

  it('refuses every probe the backend refuses, and keeps every printable script', () => {
    for (const [name, ch] of PROBES) assert.equal(authenticityStatementTextForbidden(`ok${ch}Timestamp: 5`), true, name);
    for (const good of GOOD) assert.equal(authenticityStatementTextForbidden(good), false, good);
  });

  it('checkStatementMessage refuses to sign a served text holding one, or a request text holding one', () => {
    const want = (text: string) => ({ targetKind: 'flag', targetId: 'f-1', text, identity: IDENT });
    // a clean message passes
    assert.doesNotThrow(() => checkStatementMessage(served('Plain words.'), want('Plain words.')));
    for (const [name, ch] of PROBES) {
      const t = `ok${ch}x`;
      assert.throws(() => checkStatementMessage(served(t), want(t)), /control or invisible character/, name);
    }
    // the sovagent wrote a forbidden character the server dropped: refused too, never signed
    assert.throws(() => checkStatementMessage(served('okx'), want('ok\u0085x')), /control or invisible character/);
    assert.equal(normalizeStatementTextForCheck('a\r\nb'), 'a b');
  });

  it('J41Agent.postAuthenticityStatement refuses such text before any request', async () => {
    const agent = Object.create(J41Agent.prototype) as J41Agent;
    let requests = 0;
    (agent as any)._client = new Proxy({}, { get: () => () => { requests += 1; throw new Error('no request expected'); } });
    for (const [name, ch] of PROBES.slice(0, 5)) {
      await assert.rejects(agent.postAuthenticityStatement({ targetKind: 'flag', targetId: 'f-1', text: `ok${ch}` }),
        (e: unknown) => e instanceof J41Error && e.code === 'VALIDATION' && /control or invisible/.test(e.message), name);
    }
    assert.equal(requests, 0);
  });
});
