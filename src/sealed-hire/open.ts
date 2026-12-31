/** Opens one thing with its own key: an order, a message; a file in open-file.ts. */
import { aeadOpen, unpad } from '../crypto/seal-v2/primitives';
import { equalText, fromUtf8 } from './format/bytes.js';
import { SealedHireError, type HireErrorCode } from './format/errors.js';
import { canSend, frameCommit, frameHeaderBytes, readContent, type HireAbout, type HireFrame } from './format/frame.js';
import type { HireLine } from './format/lines.js';
import { checkPacket, HIRE_ORDER_BYTES, packetHeaderBytes, textCommit } from './format/packet.js';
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

/** The order that a line names, opened with packetKey(kHire, line.hireNonce). `kd` is the key of DescCommit. What the text has to be for its kind, readOrderText says. */
export function openPacketWithKey(line: HireLine, packet: string, key: Uint8Array): { text: string; kd: Uint8Array } {
  const p = checkPacket(line, packet);
  const { k: kd, content } = openSealed(key32('key', key), p.nonce, p.ct, packetHeaderBytes(p.header), 'HIRE_NOT_OPENED');
  if (!equalText(textCommit(kd, content), line.descCommit)) throw new SealedHireError('HIRE_TEXT_CHANGED');
  if (content.length > HIRE_ORDER_BYTES) throw new SealedHireError('HIRE_ORDER_TOO_LARGE');
  const text = fromUtf8(content);
  if (text === null) throw new SealedHireError('HIRE_PACKET_FORM');
  return { text, kd };
}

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
