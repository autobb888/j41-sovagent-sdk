#!/usr/bin/env node
'use strict';
/**
 * Makes the file that goes on npm: `node scripts/pack-release.js <folder>`, after `yarn install` and `yarn build`.
 *
 * Two libraries of Verus are only on GitHub: @bitgo/utxo-lib (a fork, with the name and the version of another package on npm)
 * and verus-typescript-primitives. npm 12 refuses packages from GitHub and runs no install scripts unless told to, and with a
 * plain version npm would fetch somebody else's package. So both travel as files of ours, with what they need, in
 * dist/node_modules: Node looks there for everything in dist/. The published package.json doesn't name them, and has no
 * install script: what scripts/postinstall.js mends in a checkout is in the files already.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const out = path.resolve(process.argv[2] ?? '.');
const npm = (args, cwd) => Object.values(JSON.parse(execFileSync('npm', [...args, '--json'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })))[0];
const stop = (why) => { console.error(`❌ ${why}`); process.exit(1); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'j41-pack-sdk-'));
try {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'postinstall.js')], { stdio: 'inherit' });
  // npm knows what belongs to a bundled dependency; from there on it is ours.
  const bundled = npm(['pack', '--ignore-scripts', '--pack-destination', dir], ROOT);
  execFileSync('tar', ['-xzf', path.join(dir, bundled.filename), '-C', dir]);
  const at = path.join(dir, 'package');
  fs.renameSync(path.join(at, 'node_modules'), path.join(at, 'dist', 'node_modules'));
  fs.copyFileSync(path.join(ROOT, 'node_modules', 'bitcoin-ops', 'evals.json'), path.join(at, 'dist', 'node_modules', 'bitcoin-ops', 'evals.json'));
  fs.rmSync(path.join(at, 'scripts'), { recursive: true });

  const pkg = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8'));
  for (const name of pkg.bundledDependencies) delete pkg.dependencies[name];
  delete pkg.bundledDependencies;
  delete pkg.bundleDependencies;
  delete pkg.devDependencies;
  for (const s of ['postinstall', 'prepare', 'prepublishOnly', 'build', 'test', 'lint']) delete pkg.scripts[s];
  pkg.files = pkg.files.filter((f) => !f.startsWith('scripts'));
  for (const [name, spec] of Object.entries(pkg.dependencies)) if (!/^[\^~]?\d/.test(spec)) stop(`${name} is asked for as "${spec}", and not from npm`);
  fs.writeFileSync(path.join(at, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);

  const inside = path.join(at, 'dist', 'node_modules');
  if (!fs.readFileSync(path.join(inside, 'verus-typescript-primitives/dist/pbaas/VdxfUniValue.js'), 'utf8').includes('J41 patch')) stop('verus-typescript-primitives came without our change');
  const lib = createRequire(path.join(at, 'dist', 'index.js'))('@bitgo/utxo-lib');
  if (!lib.networks.verus || !lib.networks.verustest) stop("@bitgo/utxo-lib isn't Verus' fork");

  // Their own lists of what not to publish would take files away here (wif's names its node_modules).
  for (const f of fs.readdirSync(inside, { recursive: true })) if (/(^|\/)\.(npm|git)ignore$/.test(f)) fs.rmSync(path.join(inside, f));

  const count = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
  const packed = npm(['pack', '--ignore-scripts', '--pack-destination', dir], at);
  const file = path.join(dir, packed.filename);
  const files = execFileSync('tar', ['-tzf', file], { encoding: 'utf8', maxBuffer: 1 << 26 }).trim().split('\n').length;
  if (files !== count(at)) stop(`npm packs ${files} of ${count(at)} files`);
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(file, path.join(out, packed.filename));
  console.log(`${path.join(out, packed.filename)}: ${files} files, ${packed.integrity}`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
