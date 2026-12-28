/**
 * The Verus layer of j41-seal-v2: Verus's own Sapling encryption (z_getencryptionaddress,
 * encryptData, decryptData), from J41's pinned build of veruszsupport.
 *
 * - The build is vendor/veruszsupport/, made by scripts/build-veruszsupport.sh. Both files are
 *   hashed before every load and refused if either differs from the pins below.
 * - This file only loads it, in Node. The checks on its inputs and outputs, the wiping and the
 *   recovery from a trap are in src/sovdata/verus-raw.ts, shared with the browser.
 */
import { createHash, webcrypto } from 'crypto';
import { readFileSync } from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import { SealError } from './errors';
import { wrapRawLib, type RawVerusLib, type VerusLib } from '../../sovdata/verus-raw';

export { maskEncryptionIndex, type RawVerusLib, type VerusLib } from '../../sovdata/verus-raw';

/** sha256 of vendor/veruszsupport/veruszsupport_bg.wasm (J41's build; see PROVENANCE.md). */
export const VERUS_LIB_SHA256 = 'c13568dde37dce899f24dbb5dd19d90bf1c8a077311e08d63454f7864d34da4b';
/** sha256 of vendor/veruszsupport/veruszsupport.js (the wasm-bindgen glue for that build). */
export const VERUS_GLUE_SHA256 = '30059450ca6b03f8333ad4bc6e819681c0e3a0590e0064cdf46a78fa043a6718';

/** Same three levels up from src/crypto/seal-v2 and from dist/crypto/seal-v2. */
export const VENDOR_DIR = path.resolve(__dirname, '..', '..', '..', 'vendor', 'veruszsupport');

const GLUE = 'veruszsupport.js';
const WASM = 'veruszsupport_bg.wasm';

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

/** Load the pinned Verus library, behind the checks in src/sovdata/verus-raw.ts. */
export async function loadVerusLib(opts: LoadVerusLibOptions = {}): Promise<VerusLib> {
  return wrapRawLib(opts.rawFactory ?? (() => loadVendoredRaw(opts.dir ?? VENDOR_DIR)));
}

let shared: Promise<VerusLib> | undefined;

/** Takes this library in place of the pinned one, from now on. In a browser it is the only way: see verus-lib.browser.ts. */
export function useVerusLib(lib: VerusLib): void {
  shared = Promise.resolve(lib);
}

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
