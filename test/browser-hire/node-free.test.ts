/** The buyer's side for a browser takes nothing of Node, and no package but the ones that the website has. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import ts from 'typescript';
import * as pkg from '../../src/index';

const ROOT = path.join(__dirname, '../..');
const { browser } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('nothing that it imports is a Node module, and none of its files speaks of one', () => {
  const instead = new Map(Object.entries(browser as Record<string, string>).map(([from, to]) => [from, to].map((f) => f.replace('./dist/', 'src/').replace(/\.js$/, '.ts')) as [string, string]));
  assert.ok([...instead].flat().every((f) => existsSync(path.join(ROOT, f))), 'the "browser" field names files that are there');
  const seen = new Set<string>();
  const packages = new Set<string>();
  (function follow(name: string) {
    if (seen.has(name)) return;
    seen.add(name);
    const code = readFileSync(path.join(ROOT, name), 'utf8');
    assert.doesNotMatch(code.replace(/\/\*[^]*?\*\/|(^|\s)\/\/.*/g, ''), /\bBuffer\b|\bprocess\.|\brequire\(|__dirname|setImmediate/, name);
    for (const { fileName: to } of ts.preProcessFile(code, true, true).importedFiles) {
      if (!to.startsWith('.')) { packages.add(to.split('/').slice(0, 2).join('/')); continue; }
      const at = path.posix.join(path.posix.dirname(name), to).replace(/\.js$/, '');
      const file = existsSync(path.join(ROOT, `${at}.ts`)) ? `${at}.ts` : `${at}/index.ts`;
      follow(instead.get(file) ?? file);
    }
  })('src/browser-hire/index.ts');
  assert.deepEqual([...packages].sort(), ['@noble/ciphers', '@noble/curves', '@noble/hashes', '@noble/post-quantum']);
  assert.ok(seen.size > 40);
  assert.ok(seen.has('src/crypto/seal-v2/verus-lib.browser.ts'));
});

test('the rules that both sides need are in the package', () => {
  for (const file of ['price', 'intake', 'view', 'places', 'answers', 'asks', 'events']) {
    for (const [name, value] of Object.entries(require(path.join(ROOT, `src/hires/${file}`)))) assert.equal((pkg as any)[name], value, `${name} of ${file}`);
  }
});
