/**
 * Follow-up Task 3 (owner, 12-10: "we should hide reviews with cuss words, user can expand if they want"). The backend
 * marks every served review and authenticity statement with contentWarning: 'profanity' | null. The SDK only types
 * and passes the field through: it never filters or rewrites text on its own.
 *
 *   - runtime: the backend's view golden (sha-pinned in authenticity-statement-golden.test.ts) carries the field on
 *     every statement and legacy contest, and a flagged statement keeps its exact text;
 *   - types: a TypeScript program over the SDK's own declarations must accept the field on Review, InboxItem,
 *     InboxItemDetail, AuthenticityStatement, AuthenticityLegacyContest and AuthenticityStatementPosted, with
 *     ContentWarning exported from the package entry. The field is optional (fix round 1 M-5): an older backend omits it,
 *     so a missing value reads as no warning.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import ts from 'typescript';

const here = dirname(fileURLToPath(import.meta.url));
const viewGolden = JSON.parse(readFileSync(join(here, 'fixtures', 'authenticity-view-golden.json'), 'utf8'));

describe('contentWarning in the backend view golden', () => {
  const statements = [
    ...viewGolden.public.data.flags.flatMap((f: any) => f.statements),
    ...viewGolden.party.data.flags.flatMap((f: any) => f.statements),
    ...viewGolden.party.data.warnings.flatMap((w: any) => w.statements),
  ];

  it('every statement and legacy contest carries it, as null or "profanity"', () => {
    assert.ok(statements.length > 0);
    for (const s of statements) {
      assert.ok(s.contentWarning === null || s.contentWarning === 'profanity', s.targetId);
      for (const c of s.legacyContests ?? []) assert.ok(c.contentWarning === null || c.contentWarning === 'profanity');
    }
  });

  it('a flagged statement keeps its exact text and signed bytes (nothing is masked)', () => {
    const flagged = statements.find((s: any) => s.contentWarning === 'profanity');
    assert.ok(flagged, 'the golden has a flagged statement');
    assert.ok(flagged.text.length > 0 && !flagged.text.includes('*'), 'the text is served as written');
    assert.ok(flagged.signedMessage.includes(`Statement: ${flagged.text}`));
  });
});

describe('contentWarning in the SDK types', () => {
  it('the declarations accept the field everywhere a review or statement is served', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sdk-cw-'));
    const src = join(here, '..', 'src').replace(/\\/g, '/');
    const file = join(dir, 'check.ts');
    writeFileSync(file, `
      import type { ContentWarning, Review, InboxItem, InboxItemDetail, AuthenticityStatement, AuthenticityLegacyContest, AuthenticityStatementPosted } from '${src}/index.js';
      const w: ContentWarning = 'profanity';
      const none: ContentWarning | null = null;
      // @ts-expect-error only 'profanity' is a warning
      const bad: ContentWarning = 'spicy';
      // the key exists, and its value is exactly ContentWarning | null (plus undefined, as the field is optional)
      type V<T> = T extends { contentWarning?: infer X } ? Exclude<X, undefined> : never;
      type Has<T> = 'contentWarning' extends keyof T ? ([V<T>] extends [ContentWarning | null] ? ([ContentWarning | null] extends [V<T>] ? true : false) : false) : false;
      const checks: [Has<Review>, Has<InboxItem>, Has<InboxItemDetail>, Has<AuthenticityStatement>, Has<AuthenticityLegacyContest>, Has<AuthenticityStatementPosted>] = [true, true, true, true, true, true];
      // fix round 1 M-5: optional, because an older backend omits it
      const older: [Pick<Review, 'contentWarning'>, Pick<InboxItem, 'contentWarning'>, Pick<InboxItemDetail, 'contentWarning'>, Pick<AuthenticityStatement, 'contentWarning'>, Pick<AuthenticityLegacyContest, 'contentWarning'>, Pick<AuthenticityStatementPosted, 'contentWarning'>] = [{}, {}, {}, {}, {}, {}];
      export { w, none, bad, checks, older };
    `);
    try {
      const program = ts.createProgram([file], {
        strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10, esModuleInterop: true,
      });
      // only this file's diagnostics: the check is about the declarations it imports
      const diags = ts.getPreEmitDiagnostics(program).filter((d) => d.file?.fileName === file);
      assert.deepEqual(diags.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
