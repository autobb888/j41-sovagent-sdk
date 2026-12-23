/**
 * SovGuard's answer: signed with its signing key, and sealed under the key of the question, so that nobody in between reads
 * it. `{"v":1,"n":"<nonce>","c":"<sealed>"}`; every answer has the same size. Signed (Ed25519) are these bytes:
 *
 *   J41-SG-ANSWER|v:1|Question:<hash>|Sealed:<hash>|Result:<…>|Code:<…>|Rules:<hash>|Ts:<Unix seconds>
 *
 * Question: SHA-256 of the whole question, with the rules of who asked and a random number in it. So an answer fits one
 *           question only, and one from earlier fits none.
 * Sealed:   SHA-256 of the sealed message, order or file.
 * Result:   passed, stopped or not_checked. `passed` has one code, `checked`: all of it was read, by the model too.
 *           Whatever was looked at only in part is not_checked, with a code that says why.
 * Rules:    a hash that SovGuard makes over its own patterns, models and limits, so that two answers can be compared.
 *
 * There is no score and no piece of the text: with a score somebody could tune an attack until it passes.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { ed25519 } from '@noble/curves/ed25519';
import { pad, unpad } from '../../crypto/seal-v2/primitives';
import { b64u, fixedB64u, fromB64u, fromUtf8, isHash, lp, utf8 } from '../format/bytes.js';
import { NONCE_BYTES } from '../format/packet.js';
import { fresh, type RandomBytes } from '../given';
import type { QuestionKeys } from './question';
import { NotChecked } from './reasons';

export type SovguardVerdict = 'passed' | 'stopped' | 'not_checked';

export interface SovguardAnswer {
  result: SovguardVerdict;
  code: string;
  rules: string;
  /** Unix time in seconds, by SovGuard's clock. */
  ts: number;
}
export interface AnswerWire { v: 1; n: string; c: string }

const TEXT = /^J41-SG-ANSWER\|v:1\|Question:([0-9a-f]{64})\|Sealed:([0-9a-f]{64})\|Result:(passed|stopped|not_checked)\|Code:([a-z0-9_]{1,40})\|Rules:([0-9a-f]{64})\|Ts:(0|[1-9][0-9]{0,9})$/;

export const answerText = (a: SovguardAnswer & { question: string; sealed: string }): string =>
  `J41-SG-ANSWER|v:1|Question:${a.question}|Sealed:${a.sealed}|Result:${a.result}|Code:${a.code}|Rules:${a.rules}|Ts:${a.ts}`;

/** `passed` and `checked` only come together, so nothing that wasn't read whole can look like it was. */
const fits = (result: string, code: string): boolean => (result === 'passed') === (code === 'checked');

function readText(text: unknown): (SovguardAnswer & { question: string; sealed: string }) | null {
  const m = typeof text === 'string' ? TEXT.exec(text) : null;
  if (!m || !fits(m[3], m[4])) return null;
  const a = { question: m[1], sealed: m[2], result: m[3] as SovguardVerdict, code: m[4], rules: m[5], ts: Number(m[6]) };
  return answerText(a) === text ? a : null;
}

const aad = (hash: string): Uint8Array => lp(utf8('j41/v2/sovguard-answer'), utf8(hash));

/** Whether SovGuard may sign this at all. */
export const isAnswer = (a: SovguardAnswer): boolean => isHash(a.rules) && readText(answerText({ ...a, question: a.rules, sealed: a.rules })) !== null;

export function sealAnswer(text: string, signSecret: Uint8Array, keys: QuestionKeys, random?: RandomBytes): AnswerWire {
  const nonce = fresh(random, NONCE_BYTES);
  const content = JSON.stringify({ text, sig: b64u(ed25519.sign(utf8(text), signSecret)) });
  return { v: 1, n: b64u(nonce), c: b64u(xchacha20poly1305(keys.answer, nonce, aad(keys.hash)).encrypt(pad(utf8(content)))) };
}

/**
 * The answer to exactly this question about exactly this sealed thing, signed by `signer`. Anything else throws NotChecked.
 * The time in it is given as it is; askSovguard compares it with its own.
 */
export function openAnswer(wire: unknown, keys: QuestionKeys, sealed: string, signer: string): SovguardAnswer {
  const w = wire as any;
  const isObject = typeof w === 'object' && w !== null && Object.keys(w).length === 3;
  const nonce = isObject ? fixedB64u(w.n, NONCE_BYTES) : null;
  const ct = isObject ? fromB64u(w.c) : null;
  if (!nonce || !ct || w.v !== 1) throw new NotChecked('answer_form');
  let text: unknown;
  let sig: Uint8Array | null;
  try {
    const o = JSON.parse(fromUtf8(unpad(xchacha20poly1305(keys.answer, nonce, aad(keys.hash)).decrypt(ct)))!);
    text = o.text;
    sig = fixedB64u(o.sig, 64);
  } catch {
    throw new NotChecked('answer_form');
  }
  const key = fixedB64u(signer, 32);
  if (typeof text !== 'string' || !sig || !key) throw new NotChecked('answer_form');
  if (!ed25519.verify(sig, utf8(text), key, { zip215: false })) throw new NotChecked('answer_signature');
  const a = readText(text);
  if (!a) throw new NotChecked('answer_form');
  if (a.question !== keys.hash || a.sealed !== sealed) throw new NotChecked('answer_other');
  return { result: a.result, code: a.code, rules: a.rules, ts: a.ts };
}
