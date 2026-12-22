/**
 * What a signature looks like, asked before one is sent. A forgotten `await` makes `{}` of a signature in JSON, and where a
 * failure is only logged nobody sees it: this says so before anything leaves.
 */
import { J41Error } from '../client/index.js';

/** A signature over a text has 65 bytes; an identity's has more, and more again for each further key. */
const MIN_BYTES = 65;
const MAX_BYTES = 1024;
const DEPTH = 8;

function refuse(where: string, what: string): never {
  throw new J41Error(`${where}: ${what}. Nothing was sent.`, 'NOT_A_SIGNATURE', 400);
}

/**
 * Throws NOT_A_SIGNATURE unless `value` is base64 of 65 to 1,024 bytes. It says nothing about who signed, or what.
 * @param where Named in the error: `POST /v1/jobs/…/accept`.
 */
export function assertSignature(value: unknown, where: string): asserts value is string {
  if (typeof value !== 'string') refuse(where, `the signature is ${isPromise(value) ? 'a promise (an await is missing)' : value === null ? 'null' : `of type ${typeof value}`}`);
  if (value.length > MAX_BYTES * 2 || /^[0-9a-f]*$/i.test(value)) refuse(where, 'the signature isn\'t base64');
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) refuse(where, 'the signature isn\'t base64');
  if (bytes.length < MIN_BYTES || bytes.length > MAX_BYTES) refuse(where, `the signature has ${bytes.length} bytes, and not ${MIN_BYTES} to ${MAX_BYTES}`);
}

const isPromise = (v: unknown): v is PromiseLike<unknown> => typeof v === 'object' && v !== null && typeof (v as { then?: unknown }).then === 'function';

/** Throws NOT_A_SIGNATURE when a promise stands anywhere in `body`, to a depth of 8: in JSON it would be `{}`. */
export function assertSettled(body: unknown): void {
  const seen = new Set<object>();
  const look = (value: unknown, depth: number): void => {
    if (typeof value !== 'object' || value === null) return;
    if (isPromise(value)) {
      if (value instanceof Promise) value.catch(() => {}); // the error that counts is the one below
      refuse('The body', 'it holds a promise (an await is missing)');
    }
    if (depth === DEPTH || ArrayBuffer.isView(value) || seen.has(value)) return;
    seen.add(value);
    for (const inner of Object.values(value)) look(inner, depth + 1);
  };
  look(body, 0);
}
