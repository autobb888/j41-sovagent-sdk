/** A made-up signature in the form a real one has: 65 bytes in base64, another for each label. For tests that only pass one on. */
import { createHash } from 'node:crypto';

export function aSignature(label: string = ''): string {
  return Buffer.concat([Buffer.from([0x20]), createHash('sha512').update(`made up: ${label}`).digest()]).toString('base64');
}
