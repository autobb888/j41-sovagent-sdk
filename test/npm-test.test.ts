// `npm test`: whoever runs it, with a key and a real ~/.j41 on the computer, no test gets at them, and none reaches another computer.
import { it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let base: string, home: string;

/** Runs `npm test` as somebody whose own things are in `home`, on one file with this content. */
function npmTest(code: string, args: string[] = []): { status: number | null; out: string; said: any } {
  const file = path.join(base, 'one.test.mjs');
  fs.writeFileSync(file, `import { it } from 'node:test'; import fs from 'node:fs'; import os from 'node:os'; import { spawnSync } from 'node:child_process';\n${code}`);
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NODE_|J41_)/.test(name)));
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(scripts.test, 'node scripts/test.mjs');
  const r = spawnSync(process.execPath, ['scripts/test.mjs', ...(args.length ? args : [file])], { cwd: root, encoding: 'utf8',
    env: { ...clean, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, '.config'), npm_config_userconfig: path.join(home, '.npmrc'), J41_WIF: 'my-own-key', J41_API_URL: 'https://api.example.test' } });
  const line = /SAID (.*)/.exec(r.stdout);
  return { status: r.status, out: r.stdout + r.stderr, said: line && JSON.parse(line[1]) };
}

before(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-npm-test-'));
  home = path.join(base, 'my-home');
  fs.mkdirSync(path.join(home, '.j41'), { recursive: true });
  fs.writeFileSync(path.join(home, '.j41/financial-allowlist.json'), 'mine');
});
after(() => fs.rmSync(base, { recursive: true, force: true }));

it('a test gets an empty home folder of its own, and none of your settings', () => {
  const { status, out, said } = npmTest(`it('looks', () => {
    const seen = { home: os.homedir(), files: fs.readdirSync(os.homedir()), mine: Object.entries(process.env).filter(([k, v]) => /^J41_(?!TEST_FILE)/.test(k) || v.startsWith(${JSON.stringify(home)})).map(([k]) => k), mode: process.env.NODE_ENV };
    fs.mkdirSync(os.homedir() + '/.j41'); fs.writeFileSync(os.homedir() + '/.j41/financial-allowlist.json', 'a test was here');
    console.log('SAID ' + JSON.stringify(seen));
  });`);
  assert.equal(status, 0, out);
  assert.notEqual(said.home, home);
  assert.deepEqual({ files: said.files, mine: said.mine, mode: said.mode }, { files: [], mine: [], mode: 'test' });
  assert.equal(fs.readFileSync(path.join(home, '.j41/financial-allowlist.json'), 'utf8'), 'mine');
  assert.equal(fs.existsSync(said.home), false, 'the folder is gone afterwards');
});

it('a test reaches no other computer, and neither does a program that it starts', () => {
  const ask = 'fetch("https://api.example.test/v1/health").then(() => "reached", (e) => e.cause?.message ?? e.message)';
  const { out, said } = npmTest(`it('asks', async () => {
    const child = spawnSync(process.execPath, ['-e', ${JSON.stringify(`${ask}.then(console.log)`)}], { encoding: 'utf8', env: { PATH: process.env.PATH } });
    console.log('SAID ' + JSON.stringify([await ${ask}, child.stdout.trim()]));
  });`);
  assert.equal(said?.length, 2, out);
  for (const s of said) assert.match(s, /api\.example\.test isn't this computer, and no test may reach another one/);
});

it('a failed test is a failure, and a file that isn\'t there too', () => {
  assert.equal(npmTest('it("fails", () => { throw new Error("no"); });').status, 1);
  const { status, out } = npmTest('', ['test/no-such.test.ts']);
  assert.equal(status, 2);
  assert.match(out, /There is no test\/no-such\.test\.ts/);
});
