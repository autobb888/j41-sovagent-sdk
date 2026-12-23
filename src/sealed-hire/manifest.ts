/**
 * The list of files that goes with a delivery or an upload: one sealed message of the kind `file`. For each file it has the
 * name under which it is stored, its key, its size, its real name and type, and the hash of the whole sealed file. So a file
 * that somebody seals anew, even with the right key, isn't taken.
 *
 * The real names are written by the other side. One that could lead to another folder is refused, here and when it is read.
 */
import { MAX_PADDED_CONTENT } from '../crypto/seal-v2/primitives';
import { fixedB64u, isHash, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { readJson } from './format/packet.js';

/** What opens one file, and only that one: SovGuard gets this and nothing else of a hire. */
export interface HireFileKey {
  /** 32 bytes, base64url. */
  key: string;
  /** Of the file itself, in bytes. */
  size: number;
  /** SHA-256 of the whole sealed file. */
  hash: string;
}

export interface HireFile extends HireFileKey {
  /** The name at Junction41: 32 hex digits, random. */
  stored: string;
  name: string;
  type: string;
}

/** 100 MB, as a file of a hire is allowed to have. */
export const HIRE_FILE_MAX = 100 * 1024 * 1024;
export const HIRE_FILES_MAX = 50;
/** Beside it lies the key of the commit, 32 bytes. */
const CONTENT_MAX = MAX_PADDED_CONTENT - 32;
const NAME_BYTES = 255;
const STORED = /^[0-9a-f]{32}$/;
const TYPE = /^[\x20-\x7e]{1,100}$/;
/** Separators of folders, what a terminal or a disk doesn't take as a letter, and marks that make `exe` look like `pdf`. */
const NO_NAME = /[/\\\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u;

export const isFileName = (v: unknown): v is string => typeof v === 'string' && v !== '' && v !== '.' && v !== '..' && !NO_NAME.test(v) && utf8(v).length <= NAME_BYTES;
export const isFileType = (v: unknown): v is string => typeof v === 'string' && TYPE.test(v);
export const isFileKey = (f: any): f is HireFileKey =>
  Boolean(f) && fixedB64u(f.key, 32) !== null && Number.isInteger(f.size) && f.size >= 0 && f.size <= HIRE_FILE_MAX && isHash(f.hash);

function isFile(f: any): f is HireFile {
  return isFileKey(f) && STORED.test(String((f as any).stored)) && isFileName((f as any).name) && isFileType((f as any).type);
}

const isList = (files: unknown): files is HireFile[] =>
  Array.isArray(files) && files.length > 0 && files.every(isFile) && new Set(files.map((f) => f.stored)).size === files.length;

const write = (files: readonly HireFile[]): string =>
  JSON.stringify({ files: files.map(({ stored, key, size, hash, name, type }) => ({ stored, key, size, hash, name, type })) });

export function writeManifest(files: readonly HireFile[]): string {
  if (Array.isArray(files) && files.length > HIRE_FILES_MAX) throw new SealedHireError('HIRE_FILES_TOO_MANY');
  if (!isList(files)) throw new SealedHireError('HIRE_VALUE', 'files');
  const text = write(files);
  if (utf8(text).length > CONTENT_MAX) throw new SealedHireError('HIRE_FILES_TOO_MANY');
  return text;
}

export function readManifest(content: string): HireFile[] {
  const files = readJson(content)?.files;
  if (!isList(files) || files.length > HIRE_FILES_MAX || write(files) !== content) throw new SealedHireError('HIRE_FILES_FORM');
  return files;
}
