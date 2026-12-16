/** Which ephemeral public keys (a sealed item's 32-byte header) must not be opened. */
const EPK_BYTES = 32;

/** Jubjub's base field modulus. */
const JUBJUB_Q = BigInt('0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001');

/** y-coordinates of Jubjub's eight small-order points (8P = identity); every sign bit is refused. */
const SMALL_ORDER_Y = new Set<bigint>([
  0n,
  1n,
  BigInt('0x2a94e9a11036e51a1c98a7d25c54659ec2b6b5720c79b75d00f2df96100b6924'),
  BigInt('0x4958bdb21966982e16a13035ad4d72669106ee90f384a4a1ff0d2068eff496dd'),
  JUBJUB_Q - 1n,
]);

/**
 * True for an epk that is a small-order point (the library would open it under any ivk) or a
 * non-canonical encoding (y >= q). Decoding the sign bit is left to the library.
 */
export function isUnsafeEpk(epk: Uint8Array): boolean {
  if (!(epk instanceof Uint8Array) || epk.length !== EPK_BYTES) return true;
  let y = 0n;
  for (let i = EPK_BYTES - 1; i >= 0; i--) y = (y << 8n) | BigInt(i === EPK_BYTES - 1 ? epk[i] & 0x7f : epk[i]);
  return y >= JUBJUB_Q || SMALL_ORDER_Y.has(y);
}
