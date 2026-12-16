/**
 * The checks around Verus's own Sapling encryption (z_getencryptionaddress, encryptData, decryptData),
 * whoever loads the library: Node loads it in crypto/seal-v2/verus-lib.ts, a browser worker its own way.
 *
 * - The module is never re-implemented here. This file only validates inputs, copies outputs
 *   out of WASM memory, and turns any throw (a Rust panic traps the module) into a SealError
 *   and a fresh module instance.
 * - Only the ivk is kept. The extfvk the library returns is wiped and dropped, and a returned
 *   spending key is refused.
 */
import { SealError } from './errors.js';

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
 * Wrap the raw library; `make` supplies a fresh instance of it. Every call through the returned object
 * that throws becomes a SealError. After a trap the next call runs on a fresh module instance; an
 * ordinary refusal keeps the instance, which is still healthy (and re-initialising on it would add time).
 */
export function wrapRawLib(make: () => RawVerusLib): VerusLib {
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
