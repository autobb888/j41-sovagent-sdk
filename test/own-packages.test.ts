/**
 * The package that goes on npm has the library of Verus in it, with everything that library needs. `npm audit` doesn't look in there, and
 * the library asks for a `wif` by its exact number: `overrides` and `resolutions` in package.json raise it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

const ROOT = join(__dirname, '..');
const versionFrom = (from: string, ...names: string[]): string => {
  let at = join(ROOT, from, 'package.json');
  for (const name of names) at = createRequire(at).resolve(`${name}/package.json`);
  return JSON.parse(readFileSync(at, 'utf8')).version;
};

test('the library of Verus reads keys and addresses with the raised packages', () => {
  const lib = 'node_modules/@bitgo/utxo-lib';
  assert.equal(versionFrom(lib, 'wif'), '2.0.6');
  assert.equal(versionFrom(lib, 'wif', 'bs58check', 'bs58', 'base-x'), '3.0.11');
  assert.equal(versionFrom(lib, 'bs58check', 'bs58', 'base-x'), '3.0.11');
});

test('npm and yarn raise it alike', () => {
  const { overrides, resolutions } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.deepEqual(overrides, { wif: '2.0.6' });
  assert.deepEqual(resolutions, overrides);
});
