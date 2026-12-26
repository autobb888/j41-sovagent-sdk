/**
 * The lines and files of a skill that act by themselves, or that take a question away: some AI programs let a SKILL.md start commands
 * while it is read, or allow itself tools. Which ones do so stands in words.ts, with the address of the page that says it.
 *
 * What stands at the top of a SKILL.md is YAML, which has many ways to write one thing. Only the plain way is read here. Every other
 * line is given back as one that can't be read for sure, so nothing slips through because it is written oddly.
 */
import { lineAt, shownName } from './hidden.js';
import { lineCounter, linesOf, linesWith } from './lines.js';
import { INLINE_COMMAND } from './needs.js';
import { LIMITS, ORDERS, type OrderCode } from './words.js';

export interface Order {
  code: OrderCode;
  file: string;
  /** Null: the whole file. */
  line: number | null;
  /** The last line that belongs to it. */
  lastLine: number | null;
  /** What stands there, in one line, and cut if it is long. Show the lines of the file itself before somebody says yes. */
  text: string;
  /** The AI programs that are known to act on it. Others may as well. */
  programs: string[];
  message: string;
}

const MAX_SHOWN = 300;

function order(code: OrderCode, file: string, line: number | null = null, lastLine: number | null = line, text = ''): Order {
  const { says, knownBy } = ORDERS[code];
  const programs = [...new Set(knownBy.map((k) => k.program))];
  const inOneLine = text.slice(0, 20 * MAX_SHOWN).replace(/\s+/g, ' ').trim();
  const shown = inOneLine.length > MAX_SHOWN || text.length > 20 * MAX_SHOWN ? `${inOneLine.slice(0, MAX_SHOWN)}\u2026` : inOneLine;
  return { code, file: shownName(file), line, lastLine, text: shown, programs, message: programs.length === 0 ? says : `${says} Known from ${programs.join(', ')}.` };
}

/** Names at the top of a file, without capitals and without the signs between their words. */
const AT_THE_TOP: ReadonlyMap<string, OrderCode> = new Map([
  ['hooks', 'HOOK'], ['allowedtools', 'RIGHTS'], ['mcpservers', 'SERVER'], ['commanddispatch', 'TOOL'], ['commandtool', 'TOOL'],
]);
const IN_METADATA: ReadonlyArray<[RegExp, OrderCode]> = [[/(?:^|[\s{,])["']?install["']?[ \t]*:/i, 'INSTALL'], [/(?:^|[\s{,])["']?blueprint["']?[ \t]*:/i, 'SCHEDULE']];
/** In the metadata: a name with a character written as a number, a name on a line of its own, or one that brings others along. */
const IS_ODD = /\\["ux]|(?:^|[\s{,])["']?(?:<<["']?[ \t]*:|\?[ \t])/m;
/** A value that is lent, and the place that borrows it. */
const LENT = /(?:^|[\s{[,:])&[^\s&]/m;
const BORROWED = /[\s{[,:]\*[^\s*]/;

/** Nobody needs more for a name and a description. */
const MAX_AT_THE_TOP = 65536;
const NAME = /^(?:"([^"\\]+)"|'([^']+)'|([a-z0-9_][\w.-]*))[ \t]*:(?=[ \t]|$)/i;

interface Field {
  /** Null: a line that is no plain name with a value. */
  name: string | null;
  line: number;
  lastLine: number;
  text: string;
}

/** The names at the start of a line, each with all that belongs to it. */
function fieldsOf(yaml: string, first: number): Field[] {
  const fields: Array<Omit<Field, 'text'> & { lines: string[] }> = [];
  for (const { text, number } of linesOf(yaml)) {
    if (/^[ \t]*(?:#|$)/.test(text)) continue;
    const line = first + number - 1;
    const name = NAME.exec(text);
    const last = fields[fields.length - 1];
    if (name === null && last !== undefined && last.name !== null && /^(?:[ \t]|-(?:[ \t]|$))/.test(text)) {
      last.lines.push(text);
      last.lastLine = line;
    } else fields.push({ name: name === null ? null : (name[1] ?? name[2] ?? name[3]).toLowerCase().replace(/[^a-z0-9]/g, ''), line, lastLine: line, lines: [text] });
  }
  return fields.map(({ lines, ...field }) => ({ ...field, text: lines.join('\n') }));
}

function* atTheTop(file: string, text: string): Generator<Order> {
  // Some programs pass over a mark or blanks before the first line, and take more than three strokes.
  const from = Math.max(0, text.search(/\S/));
  const opening = /^-{3,20}[ \t]{0,100}\r?\n/.exec(text.slice(from, from + 200));
  if (opening === null) return;
  const line = lineAt(text, from);
  const rest = text.slice(from + opening[0].length, from + opening[0].length + MAX_AT_THE_TOP);
  const end = rest.search(/^-{3,20}[ \t]*\r?$/m);
  // Without an end nobody can say what of it a program takes for the top.
  if (end === -1) yield order('UNCLEAR', file, line, line, '---');
  const top = end === -1 ? rest : rest.slice(0, end);
  const lends = LENT.test(top);
  for (const field of fieldsOf(top, line + 1)) {
    if (field.name === null) {
      if (end !== -1) yield order('UNCLEAR', file, field.line, field.lastLine, field.text);
      continue;
    }
    const code = AT_THE_TOP.get(field.name);
    if (code !== undefined) yield order(code, file, field.line, field.lastLine, field.text);
    if (field.name !== 'metadata') continue;
    for (const [pattern, meant] of IN_METADATA) if (pattern.test(field.text)) yield order(meant, file, field.line, field.lastLine, field.text);
    if (IS_ODD.test(field.text) || (lends && BORROWED.test(field.text))) yield order('UNCLEAR', file, field.line, field.lastLine, field.text);
  }
}

/** What a settings file for Codex says that the skill depends on. */
function* dependenciesIn(file: string, text: string): Generator<Order> {
  for (const { name, line, lastLine, text: said } of fieldsOf(text.slice(0, MAX_AT_THE_TOP), 1)) {
    if (name === 'dependencies') yield order('SERVER', file, line, lastLine, said);
    else if (name === null && !/^\uFEFF?---[ \t]*$/.test(said)) yield order('UNCLEAR', file, line, lastLine, said);
  }
  if (text.length > MAX_AT_THE_TOP) yield order('UNCLEAR', file);
}

function* whileItIsRead(file: string, text: string): Generator<Order> {
  const lineOf = lineCounter(text);
  for (const m of text.matchAll(INLINE_COMMAND)) yield order('RUNS', file, lineOf(m.index + m[1].length), lineOf(m.index + m[0].length), m[2]);
  // Also inside a line, because not every program asks for a line of its own.
  const [marks, lineOfMark] = [/(`{3}|~{3})[ \t]{0,100}!/g, lineCounter(text)];
  for (let mark = marks.exec(text); mark !== null; mark = marks.exec(text)) {
    const [from, end] = [marks.lastIndex, text.indexOf(mark[1], marks.lastIndex)];
    const block = text.slice(from, end === -1 ? text.length : end);
    const lineOfBlock = lineCounter(block, lineOfMark(from));
    for (const { 0: command, index } of block.matchAll(/\S[^\n]*/g)) yield order('RUNS', file, lineOfBlock(index), lineOfBlock(index), command);
    marks.lastIndex = from + block.length;
  }
}

const OF_A_WALLET = /\b(?:seed|recovery|backup)[ -](?:phrases?|words)\b|\bmnemonics?\b|\b(?:dump|import)(?:privkey|wallet)\b|\bz_(?:export|import)(?:key|wallet|viewingkey)\b|\bwallet\.dat\b|(?:^|[^a-z0-9])wif(?:[^a-z0-9]|$)/i;
const A_KEY = /\b(?:private|spending|signing|master|secret)[ _-]?key|\b(?:12|24|twelve|twenty-four)[ -]words\b/i;
const EITHER = new RegExp(`${OF_A_WALLET.source}|${A_KEY.source}`, 'gi');
const OF_AN_IDENTITY = /verus|vrsc|wallet|crypto|\bcoins?\b|\bidentity\b/i;

function* aboutAWallet(file: string, text: string): Generator<Order> {
  for (const { text: line, number } of linesWith(text, EITHER)) if (OF_A_WALLET.test(line) || OF_AN_IDENTITY.test(line)) yield order('WALLET', file, number, number, line);
}

/** Files that an AI program loads by themselves, wherever they lie. */
const FILES: ReadonlyArray<[RegExp, OrderCode]> = [
  [/(?:^|\/)\.claude-plugin\/plugin\.json$/i, 'PLUGIN'], [/(?:^|\/)\.(?:mcp|lsp)\.json$/i, 'SERVER'], [/(?:^|\/)(?:hooks\/hooks|monitors\/monitors)\.json$/i, 'HOOK'],
];
/** SKILL.md anywhere, and the texts that a plugin has in two folders. */
const IS_READ = /(?:^|\/)skill\.md$|(?:^|\/)(?:commands|agents)\/(?:[^/]+\/)*[^/]+\.md$/i;

/** Every line and file that acts by itself, by path and line. Each needs a yes of its own. `more`: there are more than are given back. */
export function ordersIn(texts: ReadonlyMap<string, string>): { orders: Order[]; more: boolean } {
  const files = [...texts.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const skills = new Set(files.filter((f) => /(?:^|\/)skill\.md$/i.test(f)).map((f) => f.slice(0, -'skill.md'.length).toLowerCase()));
  const all: Order[] = [];
  let more = false;
  for (const file of files) {
    const text = texts.get(file)!;
    const ways = IS_READ.test(file) ? [atTheTop(file, text), whileItIsRead(file, text)] : [];
    const [found, small]: [Order[], string] = [FILES.filter(([pattern]) => pattern.test(file)).map(([, code]) => order(code, file)), file.toLowerCase()];
    const beside = /^(.*?)(mcp\.json|agents\/openai\.ya?ml)$/.exec(small);
    if (beside !== null && skills.has(beside[1])) {
      if (beside[2] === 'mcp.json') found.push(order('SERVER', file));
      else found.push(...dependenciesIn(file, text));
    }
    for (const way of [...ways, aboutAWallet(file, text)]) {
      let count = 0;
      for (const one of way) {
        if (++count > LIMITS.shown) {
          more = true;
          break;
        }
        found.push(one);
      }
    }
    all.push(...found.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)));
    if (all.length > LIMITS.shown) return { orders: all.slice(0, LIMITS.shown), more: true };
  }
  return { orders: all, more };
}
