/**
 * src/sovdata/ is copied byte for byte into the backend and the website, where it runs in a browser worker. So it may
 * import only its own files, and use nothing that only Node has. src/keys/ and src/sovskills/ go to other repos under the same rule.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const NODE_ONLY = new Set(['Buffer', 'process', 'require', 'module', 'global', 'NodeJS', '__dirname', '__filename', 'setImmediate']);

function nodeOnlyNames(file: string, text: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && NODE_ONLY.has(node.text)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.ES2022));
  return found;
}

for (const [folder, one] of [['sovdata', 'part.ts'], ['keys', 'table.ts'], ['sovskills', 'package.ts']]) {
  test(`src/${folder} imports nothing outside its folder and no Buffer, process or require`, () => {
    const dir = path.join(__dirname, '..', 'src', folder);
    const names = fs.readdirSync(dir);
    assert.ok(names.includes('index.ts') && names.includes(one));
    for (const name of names) {
      assert.match(name, /^[\w-]+\.ts$/, 'only flat .ts files: the copy takes nothing else');
      const text = fs.readFileSync(path.join(dir, name), 'utf8');
      const info = ts.preProcessFile(text, true, true);
      for (const { fileName } of info.importedFiles) {
        assert.match(fileName, /^\.\/[\w-]+\.js$/, `${name} imports ${fileName}`);
        assert.ok(names.includes(fileName.slice(2, -3) + '.ts'), `${name} imports ${fileName}, which is not here`);
      }
      assert.equal(info.referencedFiles.length + info.typeReferenceDirectives.length, 0, `${name} has a /// reference`);
      assert.deepEqual(nodeOnlyNames(name, text), [], `${name} uses a Node-only name`);
    }
  });
}
