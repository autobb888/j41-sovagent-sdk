/**
 * Which programs a shell script starts, as far as one can tell from its text: the first word of each command. It finds what somebody
 * wrote down plainly. Who puts a name together while the script runs isn't found out.
 */
import { EVERYDAY } from './words.js';

const PLAIN = new Set(EVERYDAY);
/** After these another command follows. */
const BEFORE_A_COMMAND = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', 'time', '!', '{', '}', '$', 'env', 'exec', 'command', 'builtin', 'nohup', 'nice', 'timeout', 'xargs', 'eval', 'watch', 'sudo', 'doas']);
/** Of those, the ones that are programs to be named. */
const ALSO_NAMED = new Set(['nohup', 'timeout', 'watch', 'sudo', 'doas']);

/** A word without a double quote and without a command in it. A longer one is no name of a program. */
const WORD = /(?:[^\s;&|()<>`"'\\$]|\\[^]|\$(?!\()|'[^']*'){1,1000}/y;
/** What makes a word at the start of a line one of the cases of `case`: a bracket that was never opened, at most so far away. */
const REST_OF_A_CASE = /[ \t]*(?:\|[ \t]*[^\s|()]{1,40}[ \t]*){0,20}\)/y;
const MAX_CASE = 200;
const EMPTY_BRACKETS = /[ \t]*\([ \t]*\)/y;
const TEXT_FOLLOWS = /<<-?[ \t]*(['"]?)([\w.-]+)\1/y;

const nextAt = (pattern: RegExp, text: string, at: number): RegExpExecArray | null => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

/** Gives each name with its place, in their order. `ownFiles`: names of files of the package, which are no programs of others. */
export function* programsIn(script: string, ownFiles: ReadonlySet<string>): Generator<{ name: string; at: number }> {
  const functions = new Set<string>();
  /** What is open: a double quote, a bracket or a backtick, and whether a command could begin where it was opened. */
  const open: Array<{ by: '"' | ')' | '`'; starts: boolean }> = [];
  const ends: string[] = [];
  let [at, starts, skipsWord, bracket] = [0, true, false, 0];

  const begin = (by: '"' | ')' | '`', length: number) => {
    // A value that is put together (A="$(x)") leaves the place of the command to what follows. Anything else takes it.
    open.push({ by, starts: starts && script[at - 1] === '=' });
    at += length;
    starts = by !== '"';
  };
  const end = () => {
    starts = open.pop()!.starts;
    at++;
  };

  while (at < script.length) {
    const [char, next] = [script[at], script[at + 1]];
    const inside = open[open.length - 1]?.by;
    if (char === '$' && next === '(' && script[at + 2] !== '(') begin(')', 2);
    else if (char === '`') {
      if (inside === '`') end();
      else begin('`', 1);
    } else if (inside === '"') {
      if (char === '"') end();
      else at += char === '\\' ? 2 : 1;
    } else if (char === '"') begin('"', 1);
    else if (char === '\n') {
      at++;
      starts = true;
      skipsWord = false;
      while (ends.length > 0) {
        // The lines up to this word are a text for the command.
        const word = ends.shift()!;
        for (let isOver = false; !isOver && at < script.length;) {
          const to = script.indexOf('\n', at);
          const line = script.slice(at, to === -1 ? script.length : to);
          at = to === -1 ? script.length : to + 1;
          isOver = line.trim() === word;
        }
      }
    } else if (char === '\\' && (next === '\n' || (next === '\r' && script[at + 2] === '\n'))) at += next === '\n' ? 2 : 3;
    else if (/\s/.test(char)) at++;
    else if (char === '#' && (at === 0 || /[\s;(]/.test(script[at - 1]))) at = script.indexOf('\n', at) === -1 ? script.length : script.indexOf('\n', at);
    else if (char === '(' && next === '(') {
      const to = script.indexOf('))', at);
      at = to === -1 ? script.length : to + 2;
      starts = false;
    } else if (char === '(') begin(')', 1);
    else if (char === ')') {
      if (inside === ')') end();
      else {
        at++;
        starts = true;
      }
    } else if ((char === '<' || char === '>') && next === '(') begin(')', 2);
    else if (char === '<' || char === '>' || (char === '&' && next === '>')) {
      const text = script[at + 2] === '<' ? null : nextAt(TEXT_FOLLOWS, script, at);
      if (text !== null && ends.length < 20) ends.push(text[2]);
      at += text === null ? /^[<>&|]+/.exec(script.slice(at, at + 4))![0].length : text[0].length;
      skipsWord = text === null;
    } else if (char === ';' || char === '&' || char === '|') {
      at++;
      starts = true;
    } else {
      const from = at;
      const word = nextAt(WORD, script, at)?.[0] ?? char;
      at += word.length;
      const isWhole = script[at] !== '"' && script[at] !== '`' && script[at] !== '$';
      if (skipsWord) {
        skipsWord = false;
        continue;
      }
      if (!starts || /^\w+(?:\[[^\]]*\])?\+?=/.test(word.slice(0, 200)) || (/^[-+\d]/.test(word) && !/[a-z]$/i.test(word)) || word[0] === '-') continue;
      if (bracket !== -1 && bracket < at) bracket = script.indexOf(')', at);
      if (inside !== ')' && bracket !== -1 && bracket - at < MAX_CASE) {
        const isCase = nextAt(REST_OF_A_CASE, script, at);
        if (isCase !== null) {
          at += isCase[0].length;
          continue;
        }
      }
      const brackets = nextAt(EMPTY_BRACKETS, script, at);
      if (brackets !== null) {
        if (functions.size < 1000) functions.add(word);
        at += brackets[0].length;
        continue;
      }
      starts = BEFORE_A_COMMAND.has(word);
      if ((starts && !ALSO_NAMED.has(word)) || !isWhole || word.length > 200) continue;
      const name = word.slice(word.lastIndexOf('/') + 1);
      if (!/^[\w.+@-]*[a-z][\w.+@-]*$/i.test(name) || functions.has(name) || (word === name ? PLAIN.has(name) : ownFiles.has(name) || PLAIN.has(name))) continue;
      yield { name, at: from };
    }
  }
}
