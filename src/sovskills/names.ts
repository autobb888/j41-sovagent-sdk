/** Which names a file of a package may have: they stay in the folder, and are the same names on every computer. */
import { isClearName } from './hidden.js';
import { LIMITS, type RefusalCode } from './words.js';

/** What Windows takes for a device, whatever its ending. */
const DEVICE = /^(?:con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)(?:\.|$)/i;

/** Why a file can't have this path, or null. */
export function pathFault(path: string): RefusalCode | null {
  if (!isClearName(path)) return 'HIDDEN_IN_NAME';
  if (/^(?:[/\\]|[a-z]:)/i.test(path) || path.split(/[/\\]/).includes('..')) return 'OUTSIDE';
  if (new TextEncoder().encode(path).length > LIMITS.pathBytes || /[\\:*?"<>|]/.test(path)) return 'BAD_NAME';
  // Windows drops a dot or a blank at the end, and has short names such as DOCUME~1 for long ones.
  return path.split('/').some((step) => step === '' || /^ |[. ]$|~\d/.test(step) || DEVICE.test(step)) ? 'BAD_NAME' : null;
}

/** Two names with the same key are one name on some computer, or differ only in capitals or accents. */
function keyOf(path: string): string {
  return path.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().toLowerCase().normalize('NFKD');
}

/** Remembers paths, and finds one that is the same as another. */
export class Names {
  private readonly known = new Map<string, { path: string; isFile: boolean }>();

  /** The path that this one can't stand beside, or null. A folder may come as often as it likes. */
  add(path: string, isFile = true): string | null {
    const steps = path.split('/');
    for (let i = 1; i <= steps.length; i++) {
      const part = steps.slice(0, i).join('/');
      const isFileHere = isFile && i === steps.length;
      const key = keyOf(part);
      const there = this.known.get(key);
      if (there === undefined) this.known.set(key, { path: part, isFile: isFileHere });
      else if (there.path !== part || there.isFile || isFileHere) return there.path;
    }
    return null;
  }
}
