/**
 * Errors from the sealing code (j41-seal-v2 and this folder). `code` is stable and machine-readable.
 *
 * Opening anything sealed fails with the single code SEAL_OPEN_FAILED and one fixed
 * message, whichever layer failed, so a failure never says why.
 */
export type SealErrorCode =
  | 'SEAL_LIB'
  | 'SEAL_LIB_HASH'
  | 'SEAL_SPENDING_KEY'
  | 'SEAL_SEED'
  | 'SEAL_SCOPE'
  | 'SEAL_TOO_LARGE'
  | 'SEAL_OPEN_FAILED'
  | 'SEAL_EPK'
  | 'SEAL_WIRE'
  | 'SEAL_VERSION'
  | 'SEAL_SIGNATURE'
  | 'SEAL_COMMIT'
  | 'SEAL_REPLAY'
  | 'SEAL_KEY';

export class SealError extends Error {
  readonly code: SealErrorCode;

  constructor(code: SealErrorCode, message: string) {
    super(message);
    this.name = 'SealError';
    this.code = code;
  }
}

export const OPEN_FAILED_MESSAGE = 'The sealed data could not be opened.';

export function openFailed(): SealError {
  return new SealError('SEAL_OPEN_FAILED', OPEN_FAILED_MESSAGE);
}
