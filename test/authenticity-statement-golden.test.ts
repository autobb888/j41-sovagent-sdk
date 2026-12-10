/**
 * The authenticity statement message: the SDK never builds it (the server does, and the SDK signs the
 * bytes it served), but it checks those bytes before signing. This test pins the SDK's expectation of
 * the format to the BACKEND's own output:
 *
 *   - authenticity-statement-golden.json: buildStatementMessage + normalizeAuthenticityText output from
 *     the backend (junction41 src/authenticity/statement-message.ts) for fixed inputs, including a text the
 *     backend normalizes (whitespace, `$`, backticks, quotes) and a non-ASCII one.
 *   - authenticity-view-golden.json: the backend's view golden (docs/authenticity-view-golden.json, sha-pinned
 *     there too), whose statements carry the signedMessage the backend rebuilt.
 *
 * The ONLY client-side construction of the message is `expectedBytes` below, and it exists to be compared
 * with the backend's bytes. If the backend changes the format, this test fails here and the SDK's check
 * (checkStatementMessage) must be updated in the same change.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { checkStatementMessage, normalizeStatementTextForCheck } from '../src/authenticity/statement.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (f: string) => readFileSync(join(here, 'fixtures', f));
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

const STATEMENT_GOLDEN_SHA256 = '37ee2db0e12adc93a6e49647e2b8456c38d1ca5024ee1cbfb51e5ff16cb67806';
const VIEW_GOLDEN_SHA256 = '72ec3f995edb88624bc9c2f9a361150924a03a688b5ff8f96a91cd7417d94ae0';

const statementGolden = JSON.parse(read('authenticity-statement-golden.json').toString('utf8'));
const viewGolden = JSON.parse(read('authenticity-view-golden.json').toString('utf8'));

/** Test-only: the bytes the SDK expects for these fields. Compared with the backend's output, never used to sign. */
function expectedBytes(p: { identity: string; targetKind: string; targetId: string; ruleId: string; evidenceDigest: string; text: string; timestamp: number }): string {
  return [
    'Junction41 Authenticity Statement',
    '='.repeat(27),
    `Identity: ${p.identity}`,
    `Target: ${p.targetKind} ${p.targetId}`,
    `Rule: ${p.ruleId}`,
    `Evidence: ${p.evidenceDigest}`,
    `Statement-SHA256: ${sha256(Buffer.from(p.text, 'utf8'))}`,
    `Statement: ${p.text}`,
    `Timestamp: ${p.timestamp}`,
    '',
    'This statement is public and permanent: it cannot be edited or removed.',
  ].join('\n');
}

/** What POST /v1/me/authenticity/statements/message serves for a golden case. */
function served(c: any) {
  return {
    message: c.message,
    timestamp: c.timestamp,
    text: c.text,
    target: { kind: c.targetKind, id: c.targetId, ruleId: c.ruleId },
    evidenceDigest: c.evidenceDigest,
  };
}

describe('authenticity statement golden (backend bytes)', () => {
  it('the fixtures are the sha-pinned backend goldens', () => {
    assert.equal(sha256(read('authenticity-statement-golden.json')), STATEMENT_GOLDEN_SHA256);
    assert.equal(sha256(read('authenticity-view-golden.json')), VIEW_GOLDEN_SHA256);
  });

  it("the SDK's expected bytes equal the backend's statement message for every fixed input", () => {
    assert.equal(statementGolden.cases.length, 3);
    for (const c of statementGolden.cases) {
      assert.equal(expectedBytes(c), c.message, c.name);
      assert.equal(sha256(Buffer.from(c.message, 'utf8')), c.messageSha256, c.name);
      assert.equal(sha256(Buffer.from(c.text, 'utf8')), c.textSha256, c.name);
    }
  });

  it("the SDK's expected bytes equal every signedMessage in the backend's view golden", () => {
    const statements = [
      ...viewGolden.public.data.flags.flatMap((f: any) => f.statements),
      ...viewGolden.party.data.flags.flatMap((f: any) => f.statements),
    ];
    assert.ok(statements.length >= 2);
    for (const s of statements) {
      const ruleId = /\nRule: (\S+)\n/.exec(s.signedMessage)![1];
      const timestamp = Date.parse(s.signedAt) / 1000;
      assert.equal(expectedBytes({ identity: s.signedBy, targetKind: s.targetKind, targetId: s.targetId, ruleId, evidenceDigest: s.evidenceDigest, text: s.text, timestamp }), s.signedMessage);
    }
  });

  it("the SDK's text comparison normalizes exactly as the backend does", () => {
    for (const c of statementGolden.cases) {
      assert.equal(normalizeStatementTextForCheck(c.rawText), c.text, c.name);
    }
  });

  it('checkStatementMessage accepts every backend-produced message for its own fields', () => {
    for (const c of statementGolden.cases) {
      assert.doesNotThrow(() => checkStatementMessage(served(c), { identity: c.identity, targetKind: c.targetKind, targetId: c.targetId, text: c.rawText }), c.name);
      // Without a known identity, any i-address-shaped identity line is accepted.
      assert.doesNotThrow(() => checkStatementMessage(served(c), { targetKind: c.targetKind, targetId: c.targetId, text: c.rawText }), c.name);
    }
  });
});

describe('checkStatementMessage refuses bytes that do not bind what was asked', () => {
  const c = statementGolden.cases[1];
  const want = { identity: c.identity, targetKind: c.targetKind, targetId: c.targetId, text: c.rawText };
  const lines = (c.message as string).split('\n');
  const withLine = (i: number, v: string) => ({ ...served(c), message: [...lines.slice(0, i), v, ...lines.slice(i + 1)].join('\n') });

  const cases: Array<[string, any, any?]> = [
    ['another identity', served(c), { ...want, identity: 'iOtherIdentity1111111111111111111' }],
    ['identity line rewritten', withLine(2, 'Identity: iOtherIdentity1111111111111111111')],
    ['another target id asked', served(c), { ...want, targetId: 'flag-other' }],
    ['another target kind asked', served(c), { ...want, targetKind: 'warning' }],
    ['target line rewritten', withLine(3, 'Target: flag flag-other')],
    ['served target object disagrees', { ...served(c), target: { ...served(c).target, id: 'flag-other' } }],
    ['another text asked', served(c), { ...want, text: 'I did not pay.' }],
    ['statement line rewritten', withLine(7, 'Statement: I did not pay.')],
    ['served text disagrees with the message', { ...served(c), text: 'I did not pay.' }],
    ['text hash line rewritten', withLine(6, `Statement-SHA256: ${'0'.repeat(64)}`)],
    ['rule line rewritten', withLine(4, 'Rule: R9_other')],
    ['evidence line rewritten', withLine(5, `Evidence: ${'a'.repeat(64)}`)],
    ['timestamp line rewritten', withLine(8, 'Timestamp: 1')],
    ['served timestamp disagrees', { ...served(c), timestamp: c.timestamp + 1 }],
    ['title changed', withLine(0, 'Junction41 Review')],
    ['footer changed', withLine(10, 'This statement can be edited.')],
    ['an extra line', { ...served(c), message: `${c.message}\nExtra: 1` }],
    ['a J41 protocol message', { ...served(c), message: 'J41-ACCEPT|Job:abc|Ts:1' }],
    ['not a string', { ...served(c), message: undefined }],
    ['CRLF line endings', { ...served(c), message: (c.message as string).replace(/\n/g, '\r\n') }],
  ];
  for (const [name, s, w] of cases) {
    it(`refuses: ${name}`, () => {
      assert.throws(() => checkStatementMessage(s, w ?? want), /statement message/i);
    });
  }
});
