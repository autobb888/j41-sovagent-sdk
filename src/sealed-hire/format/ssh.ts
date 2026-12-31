/**
 * The public half of an SSH key as one line, `ssh-ed25519 <base64>`, and nothing else: no options in front, no comment behind, no second line. The buyer's
 * ends up in the list of keys on the seller's computer, and the seller's in a file that the buyer's `ssh` reads. So the 32 bytes are taken out
 * (sshKeyBytes), and whoever writes such a line makes it anew from them (sshLine), never from the text that came.
 */
import { b64u, concat, fixedB64u, lp, utf8 } from './bytes.js';
import { SealedHireError } from './errors.js';

const NAME = 'ssh-ed25519';
/** In front of the 32 bytes: the name after its length, and the length of the key. */
const HEAD = concat(lp(utf8(NAME)), Uint8Array.of(0, 0, 0, 32));
/** 51 bytes are 68 characters, without a filler at the end. */
const LINE = /^ssh-ed25519 ([A-Za-z0-9+/]{68})$/;

export function sshLine(key: Uint8Array): string {
  if (!(key instanceof Uint8Array) || key.length !== 32) throw new SealedHireError('HIRE_VALUE', 'ssh');
  return `${NAME} ${b64u(concat(HEAD, key)).replace(/-/g, '+').replace(/_/g, '/')}`;
}

/** The 32 bytes of the key, or null where this isn't exactly what sshLine writes. */
export function sshKeyBytes(line: unknown): Uint8Array | null {
  const text = typeof line === 'string' ? LINE.exec(line)?.[1] : undefined;
  const key = text && fixedB64u(text.replace(/\+/g, '-').replace(/\//g, '_'), HEAD.length + 32)?.slice(HEAD.length);
  return key && sshLine(key) === line ? key : null;
}
