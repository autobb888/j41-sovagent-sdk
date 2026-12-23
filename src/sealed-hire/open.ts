/**
 * Opens one thing with its own key: the order here, one message in frames.ts, one file in files.ts. That is what somebody
 * can do who is given one key and nothing else, as SovGuard is.
 */
import { aeadOpen, unpad } from '../crypto/seal-v2/primitives';
import { equalText, fromUtf8 } from './format/bytes.js';
import { SealedHireError, type HireErrorCode } from './format/errors.js';
import type { HireLine } from './format/lines.js';
import { checkPacket, HIRE_TEXT_MAX, packetHeaderBytes, textCommit } from './format/packet.js';
import { key32 } from './keys';

const COMMIT_KEY_BYTES = 32;

/** The key of the commit and the content, out of a sealed text. */
export function openSealed(key: Uint8Array, nonce: Uint8Array, ct: Uint8Array, header: Uint8Array, failed: HireErrorCode): { k: Uint8Array; content: Uint8Array } {
  let body: Uint8Array;
  try {
    body = unpad(aeadOpen(key, nonce, ct, header));
  } catch {
    throw new SealedHireError(failed);
  }
  if (body.length < COMMIT_KEY_BYTES) throw new SealedHireError(failed);
  return { k: body.slice(0, COMMIT_KEY_BYTES), content: body.slice(COMMIT_KEY_BYTES) };
}

/** The order that a line names, opened with packetKey(kHire, line.hireNonce). `kd` is the key of DescCommit. */
export function openPacketWithKey(line: HireLine, packet: string, key: Uint8Array): { text: string; kd: Uint8Array } {
  const p = checkPacket(line, packet);
  const { k: kd, content } = openSealed(key32('key', key), p.nonce, p.ct, packetHeaderBytes(p.header), 'HIRE_NOT_OPENED');
  if (!equalText(textCommit(kd, content), line.descCommit)) throw new SealedHireError('HIRE_TEXT_CHANGED');
  const text = fromUtf8(content);
  if (text === null) throw new SealedHireError('HIRE_PACKET_FORM');
  if (text.length > HIRE_TEXT_MAX) throw new SealedHireError('HIRE_TEXT_TOO_LONG');
  return { text, kd };
}
