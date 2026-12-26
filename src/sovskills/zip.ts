/**
 * Reads the build of a zip and nothing of its files. Everything that the zip says twice has to be the same both times, and every byte
 * has to belong to something: then all programs that open zips see the same files in it.
 */
import { LIMITS, Refused } from './words.js';

export interface Entry {
  /** As it stands there. A folder ends with a slash. */
  name: string;
  isFolder: boolean;
  isPacked: boolean;
  /** The bytes in the zip. */
  body: Uint8Array;
  /** What the zip says that comes out. Not yet true. */
  size: number;
  crc: number;
}

const [FILE, LISTED, END, SIZES] = [0x04034b50, 0x02014b50, 0x06054b50, 0x08074b50];
const [END_LENGTH, LISTED_LENGTH, FILE_LENGTH] = [22, 46, 30];

/** Bits of a file: a password; its sizes stand behind it. Beside them, two about how well it is packed, and "the name is UTF-8". */
const [IS_LOCKED, SIZES_BEHIND, KNOWN_BITS] = [0x2041, 0x0008, 0x080e];
/** Fields beside a name: for more than 4 GB, with a password, and two that can make a file a link. */
const OTHER_FORMS = [0x0001, 0x0017, 0x9901, 0x756e, 0x000d];
const SECOND_NAME = 0x7075;
/** The kinds of a file on Unix, and the mark of a link on Windows. */
const [KIND, PLAIN, FOLDER, WINDOWS_LINK] = [0xf000, 0x8000, 0x4000, 0x0400];

const isEqual = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

function nameOf(bytes: Uint8Array): { name: string; isRight: boolean } {
  try {
    return { name: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), isRight: true };
  } catch {
    return { name: new TextDecoder().decode(bytes), isRight: false };
  }
}

/** The files and folders, in the order in which they lie in the zip. Throws Refused. */
export function entriesOf(zip: Uint8Array): Entry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);

  // The end is found from behind, because a comment of any length may follow it.
  let end = -1;
  for (let at = zip.length - END_LENGTH; at >= Math.max(0, zip.length - END_LENGTH - 0xffff); at--) {
    if (u32(at) !== END || at + END_LENGTH + u16(at + 20) !== zip.length) continue;
    if (end !== -1) throw new Refused('HIDDEN_PART');
    end = at;
  }
  if (end === -1) throw new Refused('NOT_A_ZIP');
  const [disk, listDisk, countHere, count, listLength, listAt] = [u16(end + 4), u16(end + 6), u16(end + 8), u16(end + 10), u32(end + 12), u32(end + 16)];
  if (disk !== 0 || listDisk !== 0 || countHere !== count || count === 0xffff || listLength === 0xffffffff || listAt === 0xffffffff) throw new Refused('PACKED_OTHERWISE');
  if (count > 2 * LIMITS.files) throw new Refused('TOO_MANY');
  if (listAt + listLength !== end) throw new Refused('HIDDEN_PART');

  /** What stands beside a name, from `at` to `to`. */
  function checkFields(at: number, to: number, name: string, raw: Uint8Array): void {
    while (at < to) {
      if (to - at < 4 || u16(at + 2) > to - at - 4) throw new Refused('BROKEN', name);
      const [id, length] = [u16(at), u16(at + 2)];
      if (OTHER_FORMS.includes(id)) throw new Refused('PACKED_OTHERWISE', name);
      if (id === SECOND_NAME && !isEqual(zip.subarray(at + 9, at + 4 + length), raw)) throw new Refused('BROKEN', name);
      at += 4 + length;
    }
  }

  const found: Array<Entry & { from: number; to: number }> = [];
  let at = listAt;
  for (let i = 0; i < count; i++) {
    if (end - at < LISTED_LENGTH || u32(at) !== LISTED) throw new Refused('BROKEN');
    const [flags, method, crc, packedSize, size] = [u16(at + 8), u16(at + 10), u32(at + 16), u32(at + 20), u32(at + 24)];
    const [nameLength, fieldsLength, commentLength, ofDisk, attributes, from] = [u16(at + 28), u16(at + 30), u16(at + 32), u16(at + 34), u32(at + 38), u32(at + 42)];
    const fieldsAt = at + LISTED_LENGTH + nameLength;
    const next = fieldsAt + fieldsLength + commentLength;
    if (next > end) throw new Refused('BROKEN');
    const raw = zip.subarray(at + LISTED_LENGTH, fieldsAt);
    const { name, isRight } = nameOf(raw);
    if (!isRight) throw new Refused('BAD_NAME', name);
    if ((flags & IS_LOCKED) !== 0 || method === 99) throw new Refused('LOCKED', name);
    if ((flags & ~KNOWN_BITS) !== 0 || (method !== 0 && method !== 8) || ofDisk !== 0) throw new Refused('PACKED_OTHERWISE', name);
    checkFields(fieldsAt, fieldsAt + fieldsLength, name, raw);

    const isFolder = name.endsWith('/');
    const kind = (attributes >>> 16) & KIND;
    if ((attributes & WINDOWS_LINK) !== 0 || (kind !== 0 && kind !== PLAIN && kind !== FOLDER) || (kind === FOLDER && !isFolder)) throw new Refused('LINK', name);

    // The file itself says most of it again.
    if (from > listAt - FILE_LENGTH || u32(from) !== FILE || u16(from + 6) !== flags || u16(from + 8) !== method) throw new Refused('BROKEN', name);
    const areBehind = (flags & SIZES_BEHIND) !== 0;
    const isSame = (offset: number, value: number) => u32(from + offset) === value || (areBehind && u32(from + offset) === 0);
    const bodyAt = from + FILE_LENGTH + u16(from + 26) + u16(from + 28);
    let to = bodyAt + packedSize;
    if (to > listAt || !isSame(14, crc) || !isSame(18, packedSize) || !isSame(22, size) || !isEqual(zip.subarray(from + FILE_LENGTH, from + FILE_LENGTH + u16(from + 26)), raw)) throw new Refused('BROKEN', name);
    checkFields(bodyAt - u16(from + 28), bodyAt, name, raw);
    if (areBehind) {
      const areThere = (offset: number) => to + offset + 12 <= listAt && u32(to + offset) === crc && u32(to + offset + 4) === packedSize && u32(to + offset + 8) === size;
      if (to + 4 <= listAt && u32(to) === SIZES && areThere(4)) to += 16;
      else if (areThere(0)) to += 12;
      else throw new Refused('BROKEN', name);
    }
    found.push({ name, isFolder, isPacked: method === 8, body: zip.subarray(bodyAt, bodyAt + packedSize), size, crc, from, to });
    at = next;
  }
  if (at !== end) throw new Refused('BROKEN');

  // One stands right behind the other, from the first byte to the list.
  found.sort((a, b) => a.from - b.from);
  let expected = 0;
  for (const { from, to } of found) {
    if (from !== expected) throw new Refused('HIDDEN_PART');
    expected = to;
  }
  if (expected !== listAt) throw new Refused('HIDDEN_PART');
  return found.map(({ from: _from, to: _to, ...entry }) => entry);
}
