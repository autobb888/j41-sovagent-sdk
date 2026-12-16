/** The hash functions, passed in by each program, because this folder imports no library. */
export interface Hashes {
  sha256(b: Uint8Array): Uint8Array;
  /** 32 bytes, with Verus's personalisation `VerusDefaultHash`. */
  blake2b(b: Uint8Array): Uint8Array;
}
