/** What the bytes of a file are: a text, or a picture. Everything else is refused, because a person can't read it. */
import { hiddenIn } from './hidden.js';
import { Refused } from './words.js';

const startsWith = (bytes: Uint8Array, start: readonly number[], at = 0): boolean => start.every((x, i) => bytes[at + i] === x);
const letters = (text: string): number[] => Array.from(text, (c) => c.charCodeAt(0));

/** By the ending of the name: how such a picture begins, and how it ends. A picture is only looked at from outside. */
const PNG_END = [0, 0, 0, 0, ...letters('IEND'), 0xae, 0x42, 0x60, 0x82];
const isJpeg = (b: Uint8Array): boolean => startsWith(b, [0xff, 0xd8, 0xff]) && startsWith(b, [0xff, 0xd9], b.length - 2);
const PICTURES: ReadonlyMap<string, (bytes: Uint8Array) => boolean> = new Map([
  ['png', (b) => startsWith(b, [0x89, ...letters('PNG\r\n\x1a\n')]) && startsWith(b, PNG_END, b.length - PNG_END.length)],
  ['jpg', isJpeg],
  ['jpeg', isJpeg],
  ['gif', (b) => (startsWith(b, letters('GIF87a')) || startsWith(b, letters('GIF89a'))) && b[b.length - 1] === 0x3b],
  ['webp', (b) => startsWith(b, letters('RIFF')) && startsWith(b, letters('WEBP'), 8) && (b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) === b.length - 8],
]);

/** How built programs and archives begin. Only for the words: neither is a text. */
const PROGRAMS = ['7f454c46', '4d5a', '0061736d', 'cafebabe', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', '6465780a'];
const ARCHIVES = ['504b0304', '504b0506', '1f8b', '377abcaf271c', '526172211a07', 'fd377a585a00', '425a68', '28b52ffd', '213c617263683e0a', '4d534346'];
const fromHex = (hex: string): number[] => hex.match(/../g)!.map((x) => parseInt(x, 16));
const beginsLike = (bytes: Uint8Array, starts: string[]): boolean => starts.some((start) => startsWith(bytes, fromHex(start)));

/** Controls that no text has. The ones that a text can have, and nobody sees, are a matter of hidden.ts. */
const NO_TEXT = /[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/;

/** The text of the file, or null for a picture. Throws Refused. */
export function textOf(path: string, bytes: Uint8Array): string | null {
  const isPicture = PICTURES.get(/\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '');
  if (isPicture !== undefined) {
    if (!isPicture(bytes)) throw new Refused('NOT_A_PICTURE', path);
    return null;
  }
  let text: string | null = null;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch { /* below */ }
  if (text === null || NO_TEXT.test(text)) {
    const isArchive = beginsLike(bytes, ARCHIVES) || startsWith(bytes, letters('ustar'), 257);
    throw new Refused(beginsLike(bytes, PROGRAMS) ? 'PROGRAM' : isArchive ? 'ARCHIVE' : 'NOT_TEXT', path);
  }
  const hidden = hiddenIn(text);
  if (hidden !== null) throw new Refused('HIDDEN_IN_TEXT', path, hidden);
  return text.startsWith('\ufeff') ? text.slice(1) : text;
}
