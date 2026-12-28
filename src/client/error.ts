/** What the client throws. It stands alone, so that what checks a hire in a browser can throw it too. */
export class J41Error extends Error {
  code: string;
  statusCode: number;
  /**
   * Upstream diagnostic detail from the platform's `error.detail`, when present.
   *
   * Added 2026-08-04. The platform began returning the daemon's actual
   * `sendrawtransaction` error here (e.g. `TX_REJECTED` →
   * `"-25 - bad-txns-failed-precheck"`), but this class dropped every field
   * except message/code/statusCode, so the most useful part of a failure was
   * discarded before any caller could see it — a broken `update-profile` took a
   * two-agent bisection to diagnose for exactly this reason.
   *
   * `undefined` when the platform sent no detail. Never assume it is present.
   *
   * `declare` deliberately: a plain field declaration would emit the property as
   * `undefined` on every instance, so `'detail' in err` would be true even when
   * the platform sent nothing. Only set when there is a value.
   */
  declare detail?: string;

  /**
   * Seconds from the response's `Retry-After` header (delta-seconds or HTTP-date), when it carried
   * a readable one (e.g. 503 `RETRY`, 429). The server's value, not clamped (a past HTTP-date reads
   * as 0; a value that is not a finite number is left unset): the backend's 429 sends up to 60 s.
   * Only the client's own resend waits are capped: 30 s for a 503 RETRY, 60 s for a 429.
   * Set only when present, like `detail`.
   */
  declare retryAfter?: number;

  /**
   * What else the platform's `error` had beside code, message and detail, as it was sent: `usedBytes`, `allowedBytes`,
   * `neededBytes` and `nextFreeAt` of STORAGE_ALLOWANCE, for example. An `error.details` of its own is this too, not
   * `details.details`: for VALIDATION_ERROR the list of `{ path, message }`. Set only when there is something.
   */
  declare details?: Record<string, unknown> | unknown[];

  /**
   * Set by broadcast() when the outcome is unknown (timeout, 5xx, socket lost after sending, a 2xx
   * without a txid, an unconfirmed "already in block chain"): the transaction may be live. Check
   * `txid` with getTxStatus before paying again.
   */
  declare broadcastAmbiguous?: boolean;

  /** With broadcastAmbiguous: the txid computed from the signed rawhex that was sent. */
  declare txid?: string;

  constructor(message: string, code: string, statusCode: number, detail?: string) {
    super(message);
    this.name = 'J41Error';
    this.code = code;
    this.statusCode = statusCode;
    if (detail !== undefined) this.detail = detail;
  }
}
