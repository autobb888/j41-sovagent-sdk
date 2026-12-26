/** What a program says of itself: a name and a version, nothing about its machine or who runs it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface ClientApp {
  /** Lower-case letters, digits and dashes, 40 at most: `dispatcher`. */
  name: string;
  /** As in package.json: `2.39.0`. */
  version: string;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}(-[0-9A-Za-z.-]{1,40})?$/;
const line = (name: unknown, version: unknown): string | null =>
  (typeof name === 'string' && NAME.test(name) && typeof version === 'string' && VERSION.test(version) ? `${name}/${version}` : null);

function ownLine(): string | null {
  try {
    const { version } = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version?: unknown };
    return line('sovagent-sdk', version);
  } catch {
    return null; // bundled without its package.json: it says nothing
  }
}
const OWN = ownLine();

/** The header of a client's requests: this SDK, and the program that uses it. What isn't a name and a version is left out. */
export function clientHeader(app?: ClientApp | null): Record<string, string> {
  if (!OWN) return {};
  const used = line(app?.name, app?.version);
  return { 'X-J41-Client': used ? `${OWN} ${used}` : OWN };
}

const READS_WORD = /^[a-z][a-z0-9]{0,31}-[0-9]{1,3}$/;

/** The header that says which new texts this program reads, as `hire-1 steps-1`. What isn't such a word is left out. */
export function readsHeader(reads?: readonly string[] | null): Record<string, string> {
  const words = [...new Set(Array.isArray(reads) ? reads.filter((w) => typeof w === 'string' && READS_WORD.test(w)) : [])];
  return words.length ? { 'X-J41-Reads': words.join(' ') } : {};
}
