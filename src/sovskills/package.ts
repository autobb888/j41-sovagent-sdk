/**
 * Opens a skill package: one zip with a folder, whose texts, scripts and pictures a person can look at. It gets bytes and gives back
 * the files or a refusal. It writes nothing, starts nothing and asks nobody.
 *
 * Whoever made the zip may want to harm the one who opens it. So nothing that the zip says of itself is believed: what comes out is
 * counted while it comes, and everything that two programs could read differently is refused.
 */
import { textOf } from './content.js';
import { inflate } from './inflate.js';
import { Names, pathFault } from './names.js';
import { LIMITS, nameless, Refused, refusal, type Refusal } from './words.js';
import { entriesOf, type Entry } from './zip.js';

/** SHA-256, passed in by each program, because this folder imports no library. */
export interface PackageHashes {
  sha256(bytes: Uint8Array): Uint8Array;
}

export interface PackageFile {
  /** From the top of the package on, with `/`. */
  path: string;
  bytes: Uint8Array;
}

/**
 * `folder` is the one folder in which everything lay, or empty. `files` are in the order of the file list. `texts` has all files but
 * the pictures, without the mark for the order of bytes.
 */
export type PackageResult = { ok: true; folder: string; files: PackageFile[]; texts: Map<string, string> } | Refusal;

const byPath = <T extends { path: string }>(files: readonly T[]): T[] => [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

/** The content of one entry, if no more than `left` bytes come out. */
function open(entry: Entry, left: number): Uint8Array {
  const { name, body, size } = entry;
  let bytes = body;
  if (entry.isPacked) {
    const most = Math.min(size, left);
    const out = inflate(body, most);
    if (!out.ok) {
      if (out.why === 'BROKEN') throw new Refused('BROKEN', name);
      throw new Refused(most === size ? 'WRONG_SIZE' : 'TOO_LARGE_OPEN', name);
    }
    if (out.used !== body.length) throw new Refused('HIDDEN_PART', name);
    bytes = out.bytes;
  } else if (body.length > left) throw new Refused('TOO_LARGE_OPEN', name);
  if (bytes.length !== size) throw new Refused('WRONG_SIZE', name);
  if (crc32(bytes) !== entry.crc) throw new Refused('BROKEN', name);
  if (entry.isFolder && size > 0) throw new Refused('HIDDEN_PART', name);
  return bytes;
}

function checkNames(entries: Entry[]): void {
  const names = new Names();
  for (const { name, isFolder } of entries) {
    const path = isFolder ? name.slice(0, -1) : name;
    const fault = pathFault(path);
    if (fault !== null) throw new Refused(fault, name);
    const other = names.add(path, !isFolder);
    if (other !== null) throw new Refused('SAME_NAME', name, { other });
  }
}

/** `format`: a package of another format than `skill-md` needs no SKILL.md. */
export function readPackage(zip: Uint8Array, { format = 'skill-md' }: { format?: string } = {}): PackageResult {
  if (zip.length > LIMITS.packedBytes) return refusal('TOO_LARGE');
  try {
    // Plain bytes, also where a Buffer of Node came in.
    const entries = entriesOf(new Uint8Array(zip.buffer, zip.byteOffset, zip.length));
    const count = entries.filter((e) => !e.isFolder).length;
    if (count > LIMITS.files || entries.length - count > LIMITS.files) throw new Refused('TOO_MANY');
    if (count === 0) throw new Refused('EMPTY');
    checkNames(entries);

    let left: number = LIMITS.openBytes;
    const files: PackageFile[] = [];
    for (const entry of entries) {
      const bytes = open(entry, left);
      left -= bytes.length;
      if (!entry.isFolder) files.push({ path: entry.name, bytes });
    }

    const texts = new Map<string, string>();
    const [top] = files[0].path.split('/');
    const folder = files.every((f) => f.path.startsWith(`${top}/`)) ? top : '';
    const sorted = byPath(files.map((f) => ({ path: folder === '' ? f.path : f.path.slice(folder.length + 1), bytes: f.bytes })));
    for (const { path, bytes } of sorted) {
      const text = textOf(path, bytes);
      if (text !== null) texts.set(path, text);
    }
    if (format === 'skill-md' && !texts.has('SKILL.md')) throw new Refused('NO_SKILL_MD');
    return { ok: true, folder, files: sorted, texts };
  } catch (e) {
    if (e instanceof Refused) return e.refusal;
    throw e;
  }
}

// ── the list of the files ───────────────────────────────────────────────────

export interface ListedFile {
  path: string;
  size: number;
  sha256: string;
}

export interface FileList {
  files: ListedFile[];
  /** The one written form: {"v":1,"files":[{"path":…,"size":…,"sha256":…}, …]}, compact, in the order of JavaScript's `<`. */
  text: string;
  /** Of the text, in UTF-8. */
  sha256: string;
}

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
const written = (files: readonly ListedFile[]): string => JSON.stringify({ v: 1, files: byPath(files).map(({ path, size, sha256 }) => ({ path, size, sha256 })) });

export function fileList(files: readonly PackageFile[], { sha256 }: PackageHashes): FileList {
  const listed = byPath(files.map(({ path, bytes }) => ({ path, size: bytes.length, sha256: hexOf(sha256(bytes)) })));
  const text = written(listed);
  return { files: listed, text, sha256: hexOf(sha256(new TextEncoder().encode(text))) };
}

const isRow = (x: unknown): x is ListedFile => {
  if (typeof x !== 'object' || x === null) return false;
  const { path, size, sha256 } = x as Record<string, unknown>;
  return typeof path === 'string' && pathFault(path) === null && Number.isSafeInteger(size) && (size as number) >= 0 && typeof sha256 === 'string' && /^[0-9a-f]{64}$/.test(sha256);
};

/** Reads a list that somebody else wrote. `sha256` is of its bytes: hold it against the one in the catalog. */
export function checkFileList(bytes: Uint8Array, { sha256 }: PackageHashes): { ok: true; files: ListedFile[]; sha256: string } | Refusal {
  const wrong = refusal('BAD_LIST');
  // Of each file no more than its path, in which a character can take two, and 120 characters around it.
  if (bytes.length > LIMITS.files * (2 * LIMITS.pathBytes + 120)) return wrong;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const files: unknown = (JSON.parse(text) as { files?: unknown } | null)?.files;
    if (!Array.isArray(files) || files.length < 1 || files.length > LIMITS.files || !files.every(isRow)) return wrong;
    const names = new Names();
    if (files.some((f) => names.add(f.path) !== null) || files.reduce((sum, f) => sum + f.size, 0) > LIMITS.openBytes || written(files) !== text) return wrong;
    return { ok: true, files, sha256: hexOf(sha256(bytes)) };
  } catch {
    return wrong;
  }
}

/** What in a package isn't as the seller's list says, in the order of the paths. Nothing: it is what was promised. */
export function compareFiles(files: readonly ListedFile[], sellers: readonly ListedFile[]): Refusal[] {
  const [mine, theirs] = [files, sellers].map((list) => new Map(list.map((f) => [f.path, f])));
  return byPath([...new Map([...mine, ...theirs]).values()]).flatMap(({ path }) => {
    const [here, there] = [mine.get(path), theirs.get(path)];
    if (there === undefined) return [refusal('NOT_ON_LIST', path)];
    if (here === undefined) return [refusal('MISSING', path)];
    return here.sha256 === there.sha256 && here.size === there.size ? [] : [refusal('CHANGED', path)];
  });
}

/** Why a package isn't what was sold. `detail` has only words of ours. */
export interface PackageFault {
  code: 'PACKAGE_BREAKS_RULES' | 'PACKAGE_DIFFERS';
  detail: string;
}

/**
 * Do these bytes keep the rules for a package, and are its files those of the list that the seller published (`filesSha256` of the catalog)?
 * Null: yes. The buyer's program asks this of what it paid for, the seller's before it delivers, and Junction41 in a dispute, so all of them
 * find the same: `checkContent` of src/sovdata takes it.
 */
export function packageFault(zip: Uint8Array, { format, filesSha256 }: { format: string; filesSha256: string }, h: PackageHashes): PackageFault | null {
  const read = readPackage(zip, { format });
  if (!read.ok) return { code: 'PACKAGE_BREAKS_RULES', detail: `This package breaks the rules for a skill. ${nameless(read)}` };
  if (fileList(read.files, h).sha256 === filesSha256) return null;
  return { code: 'PACKAGE_DIFFERS', detail: "The files in this package aren't those of the list that the seller published with it." };
}

const SCRIPT = /(?:^|\/)(?:scripts|bin)\/|\.(?:sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|pyw|js|mjs|cjs|jsx|ts|mts|cts|tsx|rb|pl|pm|php|lua|r|jl|go|rs|java|kt|swift|c|cc|cpp|cs|applescript|vbs|tcl|awk|sql)$/i;

/** By its name alone, because before a purchase nobody has more. */
export function isScript(path: string): boolean {
  return SCRIPT.test(path);
}

/** The order in which a person sees the files. */
export function scriptsFirst<T extends { path: string }>(files: readonly T[]): T[] {
  const sorted = byPath(files);
  return [...sorted.filter((f) => isScript(f.path)), ...sorted.filter((f) => !isScript(f.path))];
}
