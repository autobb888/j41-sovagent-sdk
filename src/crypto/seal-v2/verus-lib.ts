/**
 * The Verus layer of j41-seal-v2: Verus's own Sapling encryption (z_getencryptionaddress,
 * encryptData, decryptData), from J41's pinned build of veruszsupport.
 *
 * - The build is vendor/veruszsupport/, made by scripts/build-veruszsupport.sh. Both files are
 *   hashed before every load and refused if either differs from the pins below.
 * - The module is never re-implemented here. This file only validates inputs, copies outputs
 *   out of WASM memory, and turns any throw (a Rust panic traps the module) into a SealError
 *   and a fresh module instance.
 * - Only the ivk is kept. The extfvk the library returns is wiped and dropped, and a returned
 *   spending key is refused.
 */
import { createHash, webcrypto } from 'crypto';
import { readFileSync } from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { SealError } from './errors';

/** sha256 of vendor/veruszsupport/veruszsupport_bg.wasm (J41's build; see PROVENANCE.md). */
export const VERUS_LIB_SHA256 = 'c13568dde37dce899f24dbb5dd19d90bf1c8a077311e08d63454f7864d34da4b';
/** sha256 of vendor/veruszsupport/veruszsupport.js (the wasm-bindgen glue for that build). */
export const VERUS_GLUE_SHA256 = '30059450ca6b03f8333ad4bc6e819681c0e3a0590e0064cdf46a78fa043a6718';

/** Same three levels up from src/crypto/seal-v2 and from dist/crypto/seal-v2. */
export const VENDOR_DIR = path.resolve(__dirname, '..', '..', '..', 'vendor', 'veruszsupport');

const GLUE = 'veruszsupport.js';
const WASM = 'veruszsupport_bg.wasm';
const ADDRESS_BYTES = 43;
const IVK_BYTES = 32;
const SEED_BYTES = 32;
const ID_BYTES = 20;

/** The raw wasm-bindgen exports this file uses. */
export interface RawVerusLib {
  z_get_encryptionaddress(
    seed: Uint8Array | undefined,
    spendingKey: Uint8Array | undefined,
    hdIndex: number | undefined,
    encryptionIndex: number | undefined,
    fromId: Uint8Array | undefined,
    toId: Uint8Array | undefined,
    returnSecret: boolean,
  ): any;
  encrypt_v_data(address: Uint8Array, data: Uint8Array, returnSsk: boolean): any;
  decrypt_v_data(ivk: Uint8Array | undefined, epk: Uint8Array | undefined, data: Uint8Array, ssk?: Uint8Array): Uint8Array;
}

export interface VerusLib {
  zGetEncryptionAddress(seed: Uint8Array, fromId: Uint8Array, toId: Uint8Array, index: number): {
    address: Uint8Array;
    ivk: Uint8Array;
  };
  encryptData(address: Uint8Array, data: Uint8Array): { epk: Uint8Array; objectdata: Uint8Array };
  decryptData(ivk: Uint8Array, epk: Uint8Array, objectdata: Uint8Array): Uint8Array;
}

export interface LoadVerusLibOptions {
  /** Test seam: a directory holding veruszsupport.js and veruszsupport_bg.wasm. */
  dir?: string;
  /** Test seam: supplies the raw library instead of loading the vendored build. */
  rawFactory?: () => RawVerusLib;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Hash both files, then require a fresh instance of the glue (which instantiates the WASM). */
export function loadVendoredRaw(dir: string = VENDOR_DIR): RawVerusLib {
  const gluePath = path.join(dir, GLUE);
  const wasmPath = path.join(dir, WASM);
  let glue: Buffer;
  let wasm: Buffer;
  try {
    glue = readFileSync(gluePath);
    wasm = readFileSync(wasmPath);
  } catch {
    throw new SealError('SEAL_LIB_HASH', 'The Verus library files are missing.');
  }
  if (sha256Hex(wasm) !== VERUS_LIB_SHA256 || sha256Hex(glue) !== VERUS_GLUE_SHA256) {
    throw new SealError('SEAL_LIB_HASH', 'The Verus library does not match its pinned hash; refusing to load it.');
  }
  if (!(globalThis as any).crypto) (globalThis as any).crypto = webcrypto;
  // Run the glue source that was hashed, against the WASM bytes that were hashed, without
  // `require`. Node keeps every required module in its parent's `children` for the life of the
  // process, so a module per instance would never be released (review C1); and `require` would
  // re-read both files after the hash check. The glue asks only for `fs`, to read the .wasm.
  const glueRequire = (id: string): unknown => {
    if (id !== 'fs') throw new SealError('SEAL_LIB', 'The Verus library glue asked for an unexpected module.');
    return {
      readFileSync: (p: string) => {
        if (path.basename(String(p)) !== WASM) throw new SealError('SEAL_LIB', 'The Verus library glue asked for an unexpected file.');
        return wasm;
      },
    };
  };
  const mod = { exports: {} as Record<string, unknown> };
  const run = vm.compileFunction(glue.toString('utf8'), ['exports', 'require', 'module', '__filename', '__dirname'], {
    filename: gluePath,
  });
  run(mod.exports, glueRequire, mod, gluePath, dir);
  return mod.exports as unknown as RawVerusLib;
}

/** A trap leaves the instance mid-call and unusable; an ordinary refusal (a thrown string) does not. */
function isTrap(e: unknown): boolean {
  return e instanceof WebAssembly.RuntimeError;
}

function bytes(x: unknown, want: number | undefined, what: string): Uint8Array {
  if (!(x instanceof Uint8Array) && !(x && typeof x === 'object' && ArrayBuffer.isView(x))) {
    throw new SealError('SEAL_LIB', `The Verus library returned no ${what}.`);
  }
  const out = new Uint8Array(x as Uint8Array);
  if (want !== undefined && out.length !== want) {
    throw new SealError('SEAL_LIB', `The Verus library returned a ${what} of the wrong length.`);
  }
  return out;
}

function wipe(x: unknown): void {
  if (x instanceof Uint8Array) x.fill(0);
}

function requireLength(x: Uint8Array, n: number, code: 'SEAL_SEED' | 'SEAL_SCOPE', what: string): void {
  if (!(x instanceof Uint8Array) || x.length !== n) throw new SealError(code, `${what} must be ${n} bytes.`);
}

/** encryptionIndex masked below 2^31 (a larger value panics the module). */
export function maskEncryptionIndex(index: number): number {
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new SealError('SEAL_SCOPE', 'encryptionIndex must be a non-negative integer.');
  }
  return Number(BigInt(index) & 0x7fffffffn);
}

/**
 * Load the pinned Verus library. Every call through the returned object that throws becomes a
 * SealError. After a trap the next call runs on a fresh module instance; an ordinary refusal
 * keeps the instance, which is still healthy (and re-initialising on it would add time).
 */
export async function loadVerusLib(opts: LoadVerusLibOptions = {}): Promise<VerusLib> {
  const make = opts.rawFactory ?? (() => loadVendoredRaw(opts.dir ?? VENDOR_DIR));
  let raw: RawVerusLib = make();

  function call<T>(fn: (r: RawVerusLib) => T): T {
    try {
      return fn(raw);
    } catch (e) {
      if (e instanceof SealError) throw e;
      if (isTrap(e)) raw = make();
      throw new SealError('SEAL_LIB', 'The Verus library refused the input.');
    }
  }

  return {
    zGetEncryptionAddress(seed, fromId, toId, index) {
      requireLength(seed, SEED_BYTES, 'SEAL_SEED', 'The seal seed');
      requireLength(fromId, ID_BYTES, 'SEAL_SCOPE', 'fromId');
      requireLength(toId, ID_BYTES, 'SEAL_SCOPE', 'toId');
      const idx = maskEncryptionIndex(index);
      return call((r) => {
        const res = r.z_get_encryptionaddress(
          new Uint8Array(seed), undefined, undefined, idx, new Uint8Array(fromId), new Uint8Array(toId), false,
        );
        try {
          if (res && res.spendingKey != null) {
            throw new SealError('SEAL_SPENDING_KEY', 'The Verus library returned a spending key; refusing it.');
          }
          return { address: bytes(res && res.address, ADDRESS_BYTES, 'address'), ivk: bytes(res && res.ivk, IVK_BYTES, 'ivk') };
        } finally {
          if (res) {
            wipe(res.extfvk);
            wipe(res.spendingKey);
            wipe(res.ivk);
          }
        }
      });
    },
    encryptData(address, data) {
      return call((r) => {
        const res = r.encrypt_v_data(new Uint8Array(address), new Uint8Array(data), false);
        try {
          if (res && res.symmetricKey != null) {
            throw new SealError('SEAL_LIB', 'The Verus library returned a symmetric key; refusing it.');
          }
          return { epk: bytes(res && res.ephemeralPublicKey, 32, 'epk'), objectdata: bytes(res && res.encryptedData, undefined, 'ciphertext') };
        } finally {
          if (res) wipe(res.symmetricKey);
        }
      });
    },
    decryptData(ivk, epk, objectdata) {
      return call((r) => bytes(r.decrypt_v_data(new Uint8Array(ivk), new Uint8Array(epk), new Uint8Array(objectdata)), undefined, 'plaintext'));
    },
  };
}

let shared: Promise<VerusLib> | undefined;

/** One process-wide instance of the pinned library. It re-initialises itself after a trap. */
export function sharedVerusLib(): Promise<VerusLib> {
  if (!shared) {
    shared = loadVerusLib().catch((e) => {
      shared = undefined;
      throw e;
    });
  }
  return shared;
}
