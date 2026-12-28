// `npm test`: all tests, or the files that you name: `npm test -- test/pricing.test.ts`. What begins with `-` goes to the test runner of Node.js.
//
// The tests get an empty home folder, which is deleted afterwards, and none of your own J41_ settings. So no test can read or change your ~/.j41,
// sign with your key, or ask the Junction41 that you use. And none reaches another computer: test/helpers/no-network.cjs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const options = process.argv.slice(2).filter((a) => a.startsWith('-'));
const named = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const gone = named.filter((f) => !fs.existsSync(f));
if (gone.length) {
  console.error(`There is no ${gone.join(', ')}.`);
  process.exit(2);
}
const inFolder = (folder) => fs.readdirSync(folder).filter((f) => /\.test\.(ts|mjs)$/.test(f)).map((f) => path.join(folder, f));
const files = named.length ? named : [...inFolder('test'), ...inFolder('test/sealed-hire'), ...inFolder('test/browser-hire')];

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-test-home-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(J41_|XDG_|npm_)/i.test(name)));
Object.assign(env, { HOME: home, USERPROFILE: home, NODE_ENV: 'test' });
const tests = spawn(process.execPath, ['--require', './test/helpers/no-network.cjs', '--import', 'tsx', '--test', ...options, ...files], { env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => tests.kill(signal));
tests.on('close', (code) => {
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(code ?? 1);
});
