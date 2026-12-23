/**
 * Files of a sealed hire: up to 100 MB, sealed and opened in pieces of 64 KB, never whole in memory.
 *
 * A sealed file is 24 bytes (`J41F`, 2, 19 random ones) and then the pieces, each XChaCha20-Poly1305 under the file's own
 * random key. The nonce of a piece is the 19 bytes, its number (4 bytes, big-endian), and 1 for the last piece, 0 for the
 * others. So no piece can be left out, repeated or moved, and an end can't be missing. Behind the content come zeros, up to
 * the next power of two and from 1 MB on to the next full MB: only that step is seen from outside.
 *
 * The other side gets the key, the true size and the hash of all the sealed bytes in the sealed list of files.
 */
import { b64u, sha256, toHex } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { fresh, type RandomBytes } from './given';
import { HIRE_FILE_MAX, isFileName, isFileType, type HireFile, type HireFileKey } from './manifest';
import { bytesOf, cipher, FileOpener, filledSize, HEAD_BYTES, PIECE, PREFIX_BYTES, START } from './open-file';

export { sealedFileSize } from './open-file';

export type ByteSource = AsyncIterable<Uint8Array> | Iterable<Uint8Array>;

/**
 * Seals a file. Read `sealed` to its end and write it to the folder of the hire; then `file()` is its entry for sealManifest.
 * An upload that was cut goes on from the sealed file on the disk: calling this again gives another key and another file.
 */
export function sealFile(source: ByteSource, { name, type }: { name: string; type?: string }, { random }: { random?: RandomBytes } = {}): {
  sealed: AsyncIterable<Uint8Array>; file: () => HireFile;
} {
  if (!isFileName(name)) throw new SealedHireError('HIRE_VALUE', 'name');
  const kind = type || 'application/octet-stream';
  if (!isFileType(kind)) throw new SealedHireError('HIRE_VALUE', 'type');
  let done: HireFile | null = null;

  async function* pieces(): AsyncGenerator<Uint8Array> {
    const key = fresh(random, 32);
    const prefix = fresh(random, PREFIX_BYTES);
    const stored = toHex(fresh(random, 16));
    const hash = sha256.create();
    const piece = new Uint8Array(PIECE);
    let at = 0;
    let i = 0;
    let size = 0;
    const seal = (last: boolean): Uint8Array => {
      const out = cipher(key, prefix, i++, last).encrypt(piece.subarray(0, at));
      hash.update(out);
      at = 0;
      return out;
    };

    const head = new Uint8Array(HEAD_BYTES);
    head.set(START);
    head.set(prefix, START.length);
    hash.update(head);
    yield head;
    for await (const some of source) {
      size += bytesOf(some).length;
      if (size > HIRE_FILE_MAX) throw new SealedHireError('HIRE_FILE_TOO_LARGE');
      // A full piece is only sealed when more comes: until then it could be the last one.
      for (let from = 0; from < some.length;) {
        if (at === PIECE) yield seal(false);
        const n = Math.min(PIECE - at, some.length - from);
        piece.set(some.subarray(from, from + n), at);
        at += n;
        from += n;
      }
    }
    for (let left = filledSize(size) - size; left > 0;) {
      if (at === PIECE) yield seal(false);
      const n = Math.min(PIECE - at, left);
      piece.fill(0, at, at + n);
      at += n;
      left -= n;
    }
    const last = seal(true);
    piece.fill(0);
    done = { stored, key: b64u(key), size, hash: toHex(hash.digest()), name, type: kind };
    key.fill(0);
    yield last;
  }

  return {
    sealed: pieces(),
    file: () => {
      if (!done) throw new SealedHireError('HIRE_FILE_NOT_DONE');
      return { ...done };
    },
  };
}

/**
 * Opens a sealed file with its entry in the list.
 *
 * DON'T USE A PIECE BEFORE THIS HAS ENDED WITHOUT AN ERROR. Only at its end is it known that the file is whole and the one
 * that was sent: somebody else who has its key (SovGuard, if it was asked) could seal other content with it, and all pieces
 * but the last come out before that is seen. Write them to a temporary place, and throw it away on an error. openFileInto
 * does just that.
 */
export async function* openFile(source: ByteSource, file: HireFileKey): AsyncGenerator<Uint8Array> {
  const opener = new FileOpener(file);
  for await (const some of source) yield* opener.push(some);
  yield* opener.end();
}

/** Where openFileInto writes, for example a file under a temporary name beside the place where it belongs. */
export interface FilePlace<T> {
  /** Adds a piece. The next one comes once this is done. */
  write(piece: Uint8Array): void | Promise<void>;
  /** The file is whole and the one that was sent: hand it over, for example under its true name. */
  finish(): T | Promise<T>;
  /** It isn't, or it couldn't be written: throw away what was written. */
  discard(): void | Promise<void>;
}

/** Opens a sealed file into a temporary place, and gives what `finish` gives. Nothing is handed over before its end was checked. */
export async function openFileInto<T>(source: ByteSource, file: HireFileKey, place: FilePlace<T>): Promise<T> {
  if ([place?.write, place?.finish, place?.discard].some((f) => typeof f !== 'function')) throw new SealedHireError('HIRE_VALUE', 'place');
  try {
    for await (const piece of openFile(source, file)) await place.write(piece);
    return await place.finish();
  } catch (error) {
    // What went wrong first is what the caller has to know.
    await Promise.resolve().then(() => place.discard()).catch(() => undefined);
    throw error;
  }
}
