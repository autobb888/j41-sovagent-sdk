/**
 * What a skill needs: which programs it starts, which websites it calls, where it writes, which passwords it asks for. The seller says
 * it in four lists. Here the lists are checked, and held against what stands in the files.
 *
 * It reads the texts and runs nothing. So it finds what a careless seller forgot, and not what a clever one hides.
 */
import { isClearName, shownName } from './hidden.js';
import { blocksOf, lineCounter } from './lines.js';
import { isScript, scriptsFirst } from './package.js';
import { programsIn } from './shell.js';
import { LIMITS, NEEDS, filled, type Need, type Needs } from './words.js';

const LISTS = Object.keys(NEEDS) as Need[];

export type NeedsVerdict = { ok: true; needs: Needs } | { ok: false; field: string | null; message: string };

const WEBSITE = /^(?:(?:\*\.)?[^\s.:/@?#*\\[\]]+(?:\.[^\s.:/@?#*\\[\]]+)*|\[[0-9a-f:.]+\])$/;

/** What is wrong with an entry, or null. */
function entryFault(need: Need, entry: unknown): string | null {
  if (typeof entry !== 'string' || entry === '' || Array.from(entry).length > LIMITS.needChars) return filled('An entry has 1 to {skill-need}.', {});
  if (!isClearName(entry) || entry !== entry.trim()) return "An entry has no blank at its ends and no character that can't be seen.";
  const isRight = need === 'websites' ? WEBSITE.test(entry) && entry === entry.toLowerCase() : need !== 'programs' || !/[/\\]/.test(entry);
  return isRight ? null : NEEDS[need].form;
}

/** Reads the four lists as they came from JSON. All four have to be there, so that "none" is said and not forgotten. */
export function checkNeeds(raw: unknown): NeedsVerdict {
  const refuse = (field: string | null, message: string): NeedsVerdict => ({ ok: false, field, message });
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return refuse(null, `What a skill needs is said in four lists: ${LISTS.join(', ')}.`);
  const unknown = Object.keys(raw).find((k) => !(LISTS as string[]).includes(k));
  if (unknown !== undefined) return refuse(shownName(unknown), `There is no list ${shownName(unknown)}, only ${LISTS.join(', ')}.`);
  const needs = {} as Needs;
  for (const need of LISTS) {
    const list: unknown = (raw as Record<string, unknown>)[need];
    const about = (what: string) => refuse(need, `${NEEDS[need].title}: ${what}`);
    if (!Array.isArray(list)) return about('the list is missing. An empty list means "none".');
    if (list.length > LIMITS.needs) return about(filled('the list has more than {skill-needs}.', {}));
    for (const entry of list) {
      const fault = entryFault(need, entry);
      if (fault !== null) return about(fault);
    }
    if (new Set(list.map((entry: string) => entry.toLowerCase())).size !== list.length) return about('an entry is there twice.');
    needs[need] = [...list];
  }
  return { ok: true, needs };
}

export interface Finding {
  need: Need;
  value: string;
  file: string;
  line: number;
  message: string;
}

// ── what the texts show ─────────────────────────────────────────────────────

const ADDRESS = /\b(?:https?|wss?|ftps?|sftp|ssh|git):\/\/(\[[0-9a-f:.]+\]|[^\s/?#"'`<>()[\]|\\^,;]+)/gi;
/** A place in an address that is filled in while the script runs. */
const FILLED_IN = /\$?\{[^{}]*\}|\$\w+|%[sdv]/g;

/** The website of an address, or null if its name is put together while the script runs. */
function websiteOf(authority: string): string | null {
  if (authority[0] === '[') return authority.toLowerCase();
  const host = authority.slice(0, 1000).slice(authority.slice(0, 1000).lastIndexOf('@') + 1).replace(FILLED_IN, '*').replace(/:[\d*]*$/, '').replace(/[.:!*_~}]+$/, '').toLowerCase();
  if (!host.includes('*')) return host === '' ? null : host;
  const known = host.indexOf('.', host.lastIndexOf('*'));
  return known === -1 ? null : `*${host.slice(known)}`;
}

// Each repeated group has an end. Without one, a single word of many megabytes takes more stack than there is.
const HOME = '(?:~|\\$HOME|\\$\\{HOME\\}|%(?:USERPROFILE|APPDATA|LOCALAPPDATA|HOMEPATH|TEMP)%)[/\\\\][\\w.@+/\\\\-]{0,1000}';
const FROM_THE_ROOT = '\\/(?:etc|usr|var|opt|home|root|Users|Library|Applications|System|boot|srv|mnt|media|Volumes|private|tmp)(?:\\/[\\w.@+-]{1,255}){1,40}';
const FOLDER = new RegExp(`(?:^|[^\\w.~:/$}*\\\\-])(${HOME}|${FROM_THE_ROOT}|[A-Z]:(?:\\\\{1,2}[\\w.-]{1,255}){1,40})|\\bPath\\.home\\(\\)|\\bhomedir\\(\\)|\\bexpanduser\\(["']~["']`, 'gm');
const OF_PROGRAMS = /^\/(?:usr\/)?(?:local\/)?s?bin\//;

/** One way to write a folder: `~` for the home folder, `/` between the steps, none of them back up, nothing at the end. */
function folderOf(path: string): string {
  const [first, ...others] = path.replace(/^\$(?:HOME|\{HOME\})/, '~').split(/[/\\]+/);
  const steps: string[] = [];
  for (const step of others) {
    if (step === '..') steps.pop();
    else if (step !== '' && step !== '.') steps.push(step);
  }
  return [first, ...steps].join('/').replace(/\.+$/, '');
}

/** A setting that a script asks for, whatever its name looks like, or a name in capitals such as WEATHER_API_KEY. */
const KEY_NAMES = /\b(?:process\.env\.|environ(?:\.get\(|\[)["']|getenv\(["'])(\w+)|\b[A-Z][A-Z0-9]{0,99}(?:_[A-Z0-9]{1,100}){1,20}\b/g;
const IS_SECRET = /(?:^|_)(?:key|token|secret|password|passwd|passphrase|credentials?|pat|wif|mnemonic|seed)$/i;
const NO_SECRET = /^(?:PRIMARY|FOREIGN|PUBLIC|UNIQUE|SORT|CACHE)_KEY$/i;

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'shell', 'console', 'shell-session', 'command']);
const STARTS_A_PROGRAM = /(^|[^.\w]|\b(?:child_process|cp|subprocess|os)\.)(?:run|call|check_call|check_output|Popen|popen|getoutput|getstatusoutput|system|startfile|exec|execl|execv|execlp|execvp|execSync|execFile|execFileSync|spawn|spawnl|spawnv|spawnSync)\((?:\s{0,20}\[)?\s{0,20}[rbfu]{0,2}(["'`])([^"'`\n]{1,500})/gim;
/** Names so common that they count only as a call of subprocess, or in a file that takes its functions by name. */
const BY_NAME = /\bfrom subprocess import\b/;
const ONLY_OF_SUBPROCESS = /^[^.\w]?(?:run|call)\(/;

interface Seen {
  value: string;
  line: number;
}

function* websitesIn(text: string): Generator<Seen> {
  const lineOf = lineCounter(text);
  for (const m of text.matchAll(ADDRESS)) {
    // The name of a kind of XML looks like an address, and nobody calls it.
    if (/xmlns(?::[\w-]{1,40})?=["']$/.test(text.slice(Math.max(0, m.index - 60), m.index))) continue;
    const value = websiteOf(m[1]);
    if (value !== null) yield { value, line: lineOf(m.index) };
  }
}

function* foldersIn(text: string): Generator<Seen> {
  const lineOf = lineCounter(text);
  for (const m of text.matchAll(FOLDER)) {
    if (m[1] === undefined) yield { value: '~', line: lineOf(m.index) };
    else if (!OF_PROGRAMS.test(m[1])) yield { value: folderOf(m[1]), line: lineOf(m.index + m[0].length - m[1].length) };
  }
}

function* keysIn(text: string): Generator<Seen> {
  const lineOf = lineCounter(text);
  for (const { 0: found, 1: setting, index } of text.matchAll(KEY_NAMES)) {
    const value = setting ?? found;
    if (IS_SECRET.test(value) && !NO_SECRET.test(value)) yield { value, line: lineOf(index) };
  }
}

/** In a block that shows a dialogue, only what stands behind `$ ` is a command. */
function commandsOf(block: string): string {
  return /^[ \t]*\$ /m.test(block) ? block.replace(/^(?![ \t]*\$ ).+$/gm, '') : block;
}

/** Beyond so many characters of scripts it isn't looked for programs any more, and `more` says so. */
const MAX_SCRIPTS = 2_000_000;

function* programsOf(path: string, text: string, ownFiles: ReadonlySet<string>, left: { characters: number }): Generator<Seen> {
  const starts = /^#!\s*(\S+)(?:[ \t]+(?:-S[ \t]+)?([\w.+-]+))?/.exec(text.slice(0, 200));
  const first = starts === null ? null : /(?:^|\/)env$/.test(starts[1]) ? starts[2] : starts[1].slice(starts[1].lastIndexOf('/') + 1);
  if (first) yield { value: first, line: 1 };

  const inShell = function* (script: string, line: number): Generator<Seen> {
    const lineOf = lineCounter(script, line);
    const looked = script.slice(0, Math.max(0, left.characters));
    left.characters -= script.length + 20;
    for (const { name, at } of programsIn(looked, ownFiles)) yield { value: name, line: lineOf(at) };
  };
  if (/\.(?:md|markdown|mdx)$/i.test(path)) {
    const lineOf = lineCounter(text);
    for (const { 1: before, 2: command, index } of text.matchAll(INLINE_COMMAND)) {
      if (left.characters < 0) return;
      yield* inShell(command, lineOf(index + before.length));
    }
    for (const { language, text: block, line } of blocksOf(text)) if (SHELLS.has(language) || language[0] === '!') yield* inShell(commandsOf(block), line);
  } else if (/\.(?:sh|bash|zsh|command)$/i.test(path) || SHELLS.has(first ?? '')) yield* inShell(text, 1);
  else if (isScript(path) || first) {
    const lineOf = lineCounter(text);
    const byName = BY_NAME.test(text);
    for (const m of text.matchAll(STARTS_A_PROGRAM)) {
      if (left.characters < 0) return;
      if (!byName && ONLY_OF_SUBPROCESS.test(m[0])) continue;
      for (const { value } of inShell(m[3], 1)) yield { value, line: lineOf(m.index + m[1].length) };
    }
  }
}

/** `!`command``. The mark stands at the start of a line, behind a blank or behind another sign, and not behind a letter: `Hello!` is no order. */
export const INLINE_COMMAND = /(^|[^\w`])!`([^`]+)`/gm;

// ── held against the lists ──────────────────────────────────────────────────

const nameOfProgram = (name: string): string => name.toLowerCase().replace(/\.exe$/, '').replace(/-?[\d.]+$/, '');

/** Whether the seller has said it. */
const isSaid: Record<Need, (value: string, entry: string) => boolean> = {
  programs: (value, entry) => nameOfProgram(value) === nameOfProgram(entry),
  websites: (value, entry) => value === entry || (entry.startsWith('*.') && value.endsWith(entry.slice(1))),
  folders: (value, entry) => value === folderOf(entry) || value.startsWith(`${folderOf(entry)}/`),
  keys: (value, entry) => entry.toLowerCase().split(/[^\w]+/).includes(value.toLowerCase()),
};

/**
 * What the files show and the seller didn't say: each thing once, with the first file and line that has it, scripts first. With empty
 * lists it is all that the files show, which helps a seller to fill the lists. `more`: there is more than is given back.
 */
export function compareNeeds(texts: ReadonlyMap<string, string>, needs: Needs): { found: Finding[]; more: boolean } {
  const files = scriptsFirst([...texts.keys()].map((path) => ({ path }))).map((f) => f.path);
  const ownFiles = new Set(files.map((path) => path.slice(path.lastIndexOf('/') + 1)));
  const left = { characters: MAX_SCRIPTS };
  const inFile: Record<Need, (path: string, text: string) => Generator<Seen>> = {
    programs: (path, text) => programsOf(path, text, ownFiles, left),
    websites: (_, text) => websitesIn(text),
    folders: (_, text) => foldersIn(text),
    keys: (_, text) => keysIn(text),
  };
  let isCut = false;
  const found = LISTS.flatMap((need) => {
    const first = new Map<string, Finding>();
    for (const file of files) {
      for (const { value: whole, line } of inFile[need](file, texts.get(file)!)) {
        if (first.has(whole) || needs[need].some((entry) => isSaid[need](whole, entry))) continue;
        if (first.size === LIMITS.shown) {
          isCut = true;
          return [...first.values()];
        }
        const value = shownName(whole);
        first.set(whole, { need, value, file: shownName(file), line, message: filled(NEEDS[need].found, { value, file: shownName(file), line: String(line) }) });
      }
    }
    return [...first.values()];
  });
  return { found, more: isCut || left.characters < 0 };
}
