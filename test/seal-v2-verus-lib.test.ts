import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, webcrypto } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  loadVerusLib,
  VERUS_LIB_SHA256,
  VERUS_GLUE_SHA256,
  VENDOR_DIR,
  loadVendoredRaw,
  type RawVerusLib,
} from '../src/crypto/seal-v2/verus-lib';
import { SealError } from '../src/crypto/seal-v2/errors';

const SEED = Uint8Array.from({ length: 32 }, (_, i) => i);
const ID_A = new Uint8Array(20).fill(2);
const ID_B = new Uint8Array(20).fill(3);

// Captured from testnet verusd 1.3.0 (z_getencryptionaddress), 2026-12-13:
// seed 00..1f, fromid agentplatform@ (i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW),
// toid vari1.agentplatform@ (iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW).
const DAEMON = {
  fromIAddr: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW',
  toIAddr: 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW',
  index0: 'zs14an8evte7q3n37lfgw0xffh9v7rhcpa7ad5glxcdgk3hg5873s0d2g5xq38pnda96fkwzf4f99g',
  index5: 'zs1xxm6l6xa2sqrn8y0lw3hgz5drmgxhwuq7vck7dlkxzzz2cez94v4nk89q8jv4xj3y9jwzejy3jf',
  ivk0: '6ccec62d00dd2423d5015225ab4134f96f6e3498197860782644e69750177006',
};

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function iAddrHash(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const hex = n.toString(16).padStart(50, '0');
  return Uint8Array.from(Buffer.from(hex, 'hex').subarray(1, 21));
}
const CH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function bech32Data(s: string): Buffer {
  const d = s.slice(s.lastIndexOf('1') + 1, -6);
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const c of d) {
    acc = ((acc << 5) | CH.indexOf(c)) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 255);
    }
  }
  return Buffer.from(out);
}

function code(e: unknown): string | undefined {
  return e instanceof SealError ? e.code : undefined;
}

test('refuses a bundle whose sha256 differs from VERUS_LIB_SHA256', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-v2-lib-'));
  for (const f of fs.readdirSync(VENDOR_DIR)) fs.copyFileSync(path.join(VENDOR_DIR, f), path.join(dir, f));
  const wasm = path.join(dir, 'veruszsupport_bg.wasm');
  const bytes = fs.readFileSync(wasm);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(wasm, bytes);
  await assert.rejects(loadVerusLib({ dir }), (e) => code(e) === 'SEAL_LIB_HASH');

  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'seal-v2-lib-'));
  for (const f of fs.readdirSync(VENDOR_DIR)) fs.copyFileSync(path.join(VENDOR_DIR, f), path.join(dir2, f));
  fs.appendFileSync(path.join(dir2, 'veruszsupport.js'), '\n// changed\n');
  await assert.rejects(loadVerusLib({ dir: dir2 }), (e) => code(e) === 'SEAL_LIB_HASH');
  assert.match(VERUS_LIB_SHA256, /^[0-9a-f]{64}$/);
  assert.match(VERUS_GLUE_SHA256, /^[0-9a-f]{64}$/);
});

test('masks encryptionIndex below 2^31', async () => {
  const lib = await loadVerusLib();
  const a = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 2 ** 31 + 5);
  const b = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 5);
  assert.deepEqual(a.address, b.address);
  assert.throws(() => lib.zGetEncryptionAddress(SEED, ID_A, ID_B, -1), (e) => code(e) === 'SEAL_SCOPE');
  assert.throws(() => lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 1.5), (e) => code(e) === 'SEAL_SCOPE');
});

test('a refused input (42-byte address) becomes SealError SEAL_LIB and the next call works', async () => {
  const lib = await loadVerusLib();
  const keys = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 0);
  assert.throws(() => lib.encryptData(keys.address.subarray(0, 42), new Uint8Array([1, 2, 3])), (e) => code(e) === 'SEAL_LIB');
  const msg = randomBytes(100);
  const sealed = lib.encryptData(keys.address, msg);
  assert.deepEqual(Buffer.from(lib.decryptData(keys.ivk, sealed.epk, sealed.objectdata)), msg);
});

test('a WASM trap becomes SEAL_LIB and the next call runs on a fresh module instance', async () => {
  // Only encryptionIndex >= 2^31 traps the module (assert in verus_zfunc), and the loader masks it,
  // so the seam forces that index through on the first call.
  let loads = 0;
  let poison = true;
  const lib = await loadVerusLib({
    rawFactory: () => {
      loads++;
      const real = loadVendoredRaw();
      return {
        z_get_encryptionaddress: (s, sk, hd, idx, f, t, rs) => real.z_get_encryptionaddress(s, sk, hd, poison ? 2 ** 31 : idx, f, t, rs),
        encrypt_v_data: (a, d, r) => real.encrypt_v_data(a, d, r),
        decrypt_v_data: (i, e, d, s) => real.decrypt_v_data(i, e, d, s),
      };
    },
  });
  assert.equal(loads, 1);
  assert.throws(() => lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 0), (e) => code(e) === 'SEAL_LIB');
  assert.equal(loads, 2);
  poison = false;
  assert.equal(lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 0).address.length, 43);
});

test('refuses a spending key in the derivation result', async () => {
  const stub: RawVerusLib = {
    z_get_encryptionaddress: () => ({
      address: new Uint8Array(43),
      ivk: new Uint8Array(32),
      extfvk: new Uint8Array(169),
      spendingKey: new Uint8Array(169).fill(9),
    }),
    encrypt_v_data: () => ({}),
    decrypt_v_data: () => new Uint8Array(0),
  };
  const lib = await loadVerusLib({ rawFactory: () => stub });
  assert.throws(() => lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 0), (e) => code(e) === 'SEAL_SPENDING_KEY');
});

test('same (seed, fromId, toId, index) gives the same address; swapping fromId and toId gives a different one', async () => {
  const lib = await loadVerusLib();
  const a = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 3);
  const b = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 3);
  const c = lib.zGetEncryptionAddress(SEED, ID_B, ID_A, 3);
  assert.equal(a.address.length, 43);
  assert.equal(a.ivk.length, 32);
  assert.deepEqual(a.address, b.address);
  assert.notDeepEqual(a.address, c.address);
  assert.equal(Object.keys(a).sort().join(','), 'address,ivk');
});

test('refuses a seed that is not 32 bytes and ids that are not 20 bytes', async () => {
  const lib = await loadVerusLib();
  assert.throws(() => lib.zGetEncryptionAddress(new Uint8Array(31), ID_A, ID_B, 0), (e) => code(e) === 'SEAL_SEED');
  assert.throws(() => lib.zGetEncryptionAddress(SEED, new Uint8Array(19), ID_B, 0), (e) => code(e) === 'SEAL_SCOPE');
});

test('derivation agrees with testnet verusd (address and ivk)', async () => {
  const lib = await loadVerusLib();
  const f = iAddrHash(DAEMON.fromIAddr);
  const t = iAddrHash(DAEMON.toIAddr);
  const k0 = lib.zGetEncryptionAddress(SEED, f, t, 0);
  const k5 = lib.zGetEncryptionAddress(SEED, f, t, 5);
  assert.equal(Buffer.from(k0.address).toString('hex'), bech32Data(DAEMON.index0).toString('hex'));
  assert.equal(Buffer.from(k5.address).toString('hex'), bech32Data(DAEMON.index5).toString('hex'));
  assert.equal(Buffer.from(k0.ivk).toString('hex'), DAEMON.ivk0);
});

test('J41 build behaves identically to the shipped v1 library (200 random cases)', async () => {
  if (!globalThis.crypto) (globalThis as any).crypto = webcrypto;
  const v1: any = await import(pathToFileURL(path.join(__dirname, 'fixtures', 'veruszsupportlib-v1', 'index.mjs')).href);
  const lib = await loadVerusLib();
  for (let i = 0; i < 200; i++) {
    const seed = new Uint8Array(randomBytes(32));
    const f = new Uint8Array(randomBytes(20));
    const t = new Uint8Array(randomBytes(20));
    const idx = (i * 7919) % 2147483647;
    const a = v1.z_getEncryptionAddress({ seed, fromId: f, toId: t, encryptionIndex: idx, returnSecret: false });
    const b = lib.zGetEncryptionAddress(seed, f, t, idx);
    assert.deepEqual(Buffer.from(b.address), Buffer.from(a.address), `address ${i}`);
    assert.deepEqual(Buffer.from(b.ivk), Buffer.from(a.ivk), `ivk ${i}`);
    const msg = new Uint8Array(randomBytes(1 + ((i * 37) % 3000)));
    const e1 = v1.encryptData({ address: a.address, data: msg, returnSsk: false });
    assert.deepEqual(Buffer.from(lib.decryptData(b.ivk, e1.ephemeralPublicKey, e1.objectdata)), Buffer.from(msg), `v1→J41 ${i}`);
    const e2 = lib.encryptData(b.address, msg);
    const d2 = v1.decryptData({ ivk: a.ivk, epk: e2.epk, objectdata: e2.objectdata });
    assert.deepEqual(Buffer.from(d2), Buffer.from(msg), `J41→v1 ${i}`);
  }
});

// Forced GC, so memory is measured after garbage is gone (review C1).
import v8 from 'node:v8';
import vm from 'node:vm';
v8.setFlagsFromString('--expose_gc');
const forceGc = vm.runInNewContext('gc') as () => void;
function externalAfterGc(): number {
  forceGc();
  forceGc();
  return process.memoryUsage().external;
}
const MB = 2 ** 20;

test('an ordinary refusal keeps the module instance; only a trap (WebAssembly.RuntimeError) replaces it', async () => {
  let loads = 0;
  let trap = false;
  const lib = await loadVerusLib({
    rawFactory: () => {
      loads++;
      const real = loadVendoredRaw();
      return {
        z_get_encryptionaddress: (s, sk, hd, idx, f, t, rs) => real.z_get_encryptionaddress(s, sk, hd, idx, f, t, rs),
        encrypt_v_data: (a, d, r) => real.encrypt_v_data(a, d, r),
        decrypt_v_data: (i, e, d, s) => {
          if (trap) throw new WebAssembly.RuntimeError('unreachable');
          return real.decrypt_v_data(i, e, d, s);
        },
      };
    },
  });
  const k = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 0);
  const c = lib.encryptData(k.address, new Uint8Array(32).fill(9));
  c.objectdata[0] ^= 1;
  assert.throws(() => lib.decryptData(k.ivk, c.epk, c.objectdata), (e) => code(e) === 'SEAL_LIB');
  assert.equal(loads, 1, 'an ordinary refusal must not reload the module');
  trap = true;
  assert.throws(() => lib.decryptData(k.ivk, c.epk, c.objectdata), (e) => code(e) === 'SEAL_LIB');
  assert.equal(loads, 2, 'a trap must reload the module');
});

test('a thousand refused decryptions leave memory flat (review C1)', async () => {
  const lib = await loadVerusLib();
  const k = lib.zGetEncryptionAddress(SEED, ID_A, ID_B, 0);
  const c = lib.encryptData(k.address, new Uint8Array(32).fill(9));
  c.objectdata[0] ^= 1;
  const refuse = () => assert.throws(() => lib.decryptData(k.ivk, c.epk, c.objectdata), (e) => code(e) === 'SEAL_LIB');
  for (let i = 0; i < 20; i++) refuse();
  const before = externalAfterGc();
  for (let i = 0; i < 1000; i++) refuse();
  const grown = externalAfterGc() - before;
  assert.ok(grown < 64 * MB, `external memory grew ${(grown / MB).toFixed(0)} MB`);
});

test('reloading the library 200 times leaves memory flat: a dropped instance is released (review C1)', () => {
  for (let i = 0; i < 5; i++) loadVendoredRaw();
  const before = externalAfterGc();
  for (let i = 0; i < 200; i++) loadVendoredRaw();
  const grown = externalAfterGc() - before;
  assert.ok(grown < 64 * MB, `external memory grew ${(grown / MB).toFixed(0)} MB`);
});
