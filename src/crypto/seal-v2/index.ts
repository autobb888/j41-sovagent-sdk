/**
 * j41-seal-v2: the public surface. Nothing here may be described to users as "sealed" or
 * "encrypted" until the outside cryptographic review passes (harness-gateway spec §8 D1).
 */
export { SealError, type SealErrorCode } from './errors';
export { loadVerusLib, sharedVerusLib, VERUS_LIB_SHA256, VERUS_GLUE_SHA256, type VerusLib } from './verus-lib';
export { BUCKETS, MAX_PADDED_CONTENT } from './primitives';
export {
  SUITE,
  generateSealKeys,
  computeKeyId,
  iAddressHash,
  isValidEncapsulationKey,
  type SealKeyPair,
  type SealPublicKey,
  type SealScope,
} from './keys';
export { wrapSecret, unwrapSecret, type Wrap, type WrapContext } from './wrap';
export {
  deriveDirectionKeys,
  sealFrame,
  openFrame,
  verifyFrank,
  ReplayWindow,
  MAX_FRAME_PLAINTEXT,
  type Frame,
  type FrameDir,
  type FrameHeader,
  type OpenFrameOptions,
  type OpenedFrame,
} from './frame';
export { encodeFrame, decodeFrame } from './wire';
