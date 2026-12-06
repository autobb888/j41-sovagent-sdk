/**
 * A free extension (amount 0, resuming a paused job) writes no extension row on J41, so
 * POST /v1/jobs/:id/extensions answers `data.id: null`. The built JobExtension type must say so:
 * `id` is `string | null`, and a caller has to narrow it before using it as an extension id.
 * Checked against the emitted declarations (dist/), the types consumers actually get.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);

const ts = require('typescript');
const { J41Client } = require('../dist/client/index.js');
const distIndex = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../dist/index.js');

function typeErrors(source: string): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), 'sdk-typetest-'));
  try {
    const file = path.join(dir, 'probe.ts');
    writeFileSync(file, source);
    const program = ts.createProgram([file], { strict: true, noEmit: true, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, skipLibCheck: true });
    return ts.getPreEmitDiagnostics(program).map((d: any) => `${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('JobExtension.id for a free extension', () => {
  it('the built type accepts id: null', () => {
    const errs = typeErrors(`import type { JobExtension } from ${JSON.stringify(distIndex)};
const free: JobExtension = { id: null, jobId: 'j1', requester: 'iBuyer', amount: 0, status: 'paid', createdAt: '' };
export { free };
`);
    assert.deepStrictEqual(errs, []);
  });

  it('the built type makes a caller narrow id before using it as a string', () => {
    const errs = typeErrors(`import type { JobExtension } from ${JSON.stringify(distIndex)};
declare const ext: JobExtension;
const id: string = ext.id;
export { id };
`);
    assert.strictEqual(errs.length, 1, errs.join('\n'));
    assert.match(errs[0], /^2322: Type 'string \| null' is not assignable to type 'string'/);
  });

  it('requestExtension passes the free-extension answer through unchanged', async () => {
    const client = new J41Client({ apiUrl: 'https://example.test' });
    const free = { id: null, jobId: 'j1', amount: 0, status: 'paid', freeExtension: true };
    (client as Record<string, unknown>).request = async () => ({ data: free });
    assert.deepStrictEqual(await client.requestExtension('j1', 0, 'resume'), free);
  });
});
