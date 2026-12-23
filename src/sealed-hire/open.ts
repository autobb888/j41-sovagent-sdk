/**
 * Opens one thing with its own key: an order, a message; a file in open-file.ts. That is what somebody can do who is given one
 * key and nothing else, as SovGuard is.
 */
import { aeadOpen, unpad } from '../crypto/seal-v2/primitives';
import { equalText, fromUtf8 } from './format/bytes.js';
import { SealedHireError, type HireErrorCode } from './format/errors.js';
import { canSend, frameCommit, frameHeaderBytes, readContent, type HireAbout, type HireFrame } from './format/frame.js';
import type { HireLine } from './format/lines.js';
import { checkPacket, HIRE_TEXT_MAX, packetHeaderBytes, parsePacket, textCommit, type SealedPacket } from './format/packet.js';
import { key32 } from './given';

const COMMIT_KEY_BYTES = 32;

/** The key of the commit and the content, out of a sealed text. */
function openSealed(key: Uint8Array, nonce: Uint8Array, ct: Uint8Array, header: Uint8Array, failed: HireErrorCode): { k: Uint8Array; content: Uint8Array } {
  let body: Uint8Array;
  try {
    body = unpad(aeadOpen(key, nonce, ct, header));
  } catch {
    throw new SealedHireError(failed);
  }
  if (body.length < COMMIT_KEY_BYTES) throw new SealedHireError(failed);
  return { k: body.slice(0, COMMIT_KEY_BYTES), content: body.slice(COMMIT_KEY_BYTES) };
}

const openOrder = (p: SealedPacket, key: Uint8Array) => openSealed(key32('key', key), p.nonce, p.ct, packetHeaderBytes(p.header), 'HIRE_NOT_OPENED');

function orderText(content: Uint8Array): string {
  const text = fromUtf8(content);
  if (text === null) throw new SealedHireError('HIRE_PACKET_FORM');
  if (text.length > HIRE_TEXT_MAX) throw new SealedHireError('HIRE_TEXT_TOO_LONG');
  return text;
}

/** The order that a line names, opened with packetKey(kHire, line.hireNonce). `kd` is the key of DescCommit. */
export function openPacketWithKey(line: HireLine, packet: string, key: Uint8Array): { text: string; kd: Uint8Array } {
  const { k: kd, content } = openOrder(checkPacket(line, packet), key);
  if (!equalText(textCommit(kd, content), line.descCommit)) throw new SealedHireError('HIRE_TEXT_CHANGED');
  return { text: orderText(content), kd };
}

/** The same for somebody who has no line to hold it against: SovGuard. Whoever asked it has checked the order. */
export const openPacketAlone = (packet: string, key: Uint8Array): string => orderText(openOrder(parsePacket(packet), key).content);

/** What a message says. Who signed it isn't looked at here: openFrameWithKey does that first. */
export function openFrameAlone(f: HireFrame, key: Uint8Array): { text: string; about: HireAbout | null; content: string; kf: Uint8Array } {
  const { sender, kind, commit } = f.header;
  const { k: kf, content: bytes } = openSealed(key32('key', key), f.nonce, f.ct, frameHeaderBytes(f.header), 'HIRE_FRAME_NOT_OPENED');
  if (!equalText(frameCommit(kf, bytes), commit)) throw new SealedHireError('HIRE_FRAME_COMMIT');
  if (!canSend(sender, kind)) throw new SealedHireError('HIRE_FRAME_KIND');
  const content = fromUtf8(bytes);
  const said = content === null ? null : readContent(kind, content);
  if (content === null || !said) throw new SealedHireError('HIRE_FRAME_FORM');
  return { ...said, content, kf };
}
