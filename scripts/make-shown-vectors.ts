/**
 * Writes test/sealed-hire/shown-vectors.json: lines of the hire in vectors.json as they are shown in a dispute, true and false.
 *
 *   npx tsx scripts/make-shown-vectors.ts
 *
 * `body` is what POST /v1/jobs/:id/dispute/shown takes. `says` is what verifyShown or verifyShownOrder gives for it, `code` the one with
 * which both of them and Junction41 refuse it. It draws no random numbers, so it is the same as long as vectors.json is.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { HireFrames, jobRef, verifyShown, verifyShownOrder, type FrameStore, type HireKeys, type HireRole } from '../src/sealed-hire/index';

const FOLDER = path.join(__dirname, '..', 'test', 'sealed-hire');
const V = JSON.parse(readFileSync(path.join(FOLDER, 'vectors.json'), 'utf8'));
const bytes = (hex: string) => Uint8Array.from(Buffer.from(hex, 'hex'));

function memory(): FrameStore {
  let saved: any = null;
  return { async update(change) { const { state, result } = change(saved); saved = state; return result; } };
}
const hire = { ref: V.line.ref, buyerSigKey: V.order.send.buyerSigKey, sellerSigKey: V.accept.send.sellerSigKey };
const side = (role: HireRole) => new HireFrames({
  keys: { ref: hire.ref, job: bytes(V.keys.job), b2s: bytes(V.keys.b2s), s2b: bytes(V.keys.s2b) } satisfies HireKeys, role,
  signSecret: bytes(role === 'buyer' ? V.order.keep.signSecret : V.accept.keep.signSecret), otherSigKey: role === 'buyer' ? hire.sellerSigKey : hire.buyerSigKey, store: memory(), now: () => 1766469800,
});
const buyer = side('buyer');
const found = (kind: string) => V.messages.list.find((m: any) => m.kind === kind);
const changed = (frame: string, header: object) => { const f = JSON.parse(frame); return JSON.stringify({ ...f, h: { ...f.h, ...header } }); };

const line = V.shown;
const order = V.order.shown;
const holds = [
  ['a message of the buyer', { line }],
  ['the delivery, with what it is about', { line: buyer.show(found('delivery').frame) }],
  ['the reason of the dispute', { line: buyer.show(found('dispute_reason').frame) }],
  ['the text of the order', { order }],
] as const;
const otherRef = createHash('sha256').update('another hire').digest('hex');
const refused = [
  ['another text', 'HIRE_SHOWN_WRONG', { line: { ...line, content: `${line.content} ` } }],
  ['the key of another proof', 'HIRE_SHOWN_WRONG', { line: { ...line, kf: order.kd } }],
  ['another time', 'HIRE_FRAME_SIGNATURE', { line: { ...line, frame: changed(line.frame, { ts: 1766469801 }) } }],
  ['another sender', 'HIRE_FRAME_SIGNATURE', { line: { ...line, frame: changed(line.frame, { sender: 'seller' }) } }],
  ['a message of another hire', 'HIRE_FRAME_OTHER_HIRE', { line: { ...line, frame: changed(line.frame, { jobRef: otherRef, prev: otherRef }) } }],
  ['a list of files', 'HIRE_FRAME_KIND', { line: { ...line, frame: found('file').frame } }],
  ['the private note of the review', 'HIRE_FRAME_KIND', { line: { ...line, frame: found('review_note').frame } }],
  ['no message', 'HIRE_FRAME_FORM', { line: { ...line, frame: '{}' } }],
  ['another text of the order', 'HIRE_SHOWN_WRONG', { order: { ...order, text: `${order.text} ` } }],
  ['the key of a message for the order', 'HIRE_SHOWN_WRONG', { order: { ...order, kd: line.kf } }],
] as const;

const says = (body: any) => (body.line ? verifyShown(body.line, hire) : verifyShownOrder(V.line.text, body.order));
if (jobRef(V.line.text) !== hire.ref) throw new Error('vectors.json doesn\'t fit together');
const out = {
  note: 'Made by scripts/make-shown-vectors.ts from vectors.json, the same hire.',
  hire: { ...hire, line: V.line.text },
  holds: holds.map(([what, body]) => ({ what, body, says: says(body) })),
  refused: refused.map(([what, code, body]) => ({ what, code, body })),
};
writeFileSync(path.join(FOLDER, 'shown-vectors.json'), JSON.stringify(out, null, 1) + '\n');
console.log('wrote test/sealed-hire/shown-vectors.json');
