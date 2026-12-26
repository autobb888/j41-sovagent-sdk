/** Lines of a text, and the blocks of code in Markdown. */

export interface Line {
  text: string;
  /** From 1 on. */
  number: number;
}

/** One after the other, because a text can have millions. */
export function* linesOf(text: string): Generator<Line> {
  let number = 1;
  for (let at = 0; ; number++) {
    const end = text.indexOf('\n', at);
    if (end === -1) {
      yield { text: text.slice(at), number };
      return;
    }
    yield { text: text.slice(at, text[end - 1] === '\r' && end > at ? end - 1 : end), number };
    at = end + 1;
  }
}

/** The lines in which the pattern is found, each once. The pattern has the flag `g` and ends on the line on which it begins. */
export function* linesWith(text: string, pattern: RegExp): Generator<Line> {
  const lineOf = lineCounter(text);
  let done = 0;
  for (const { 0: found, index } of text.matchAll(pattern)) {
    const at = found[0] === '\n' ? index + 1 : index;
    if (at < done) continue;
    const end = text.indexOf('\n', at);
    done = end === -1 ? text.length : end;
    yield { text: text.slice(text.lastIndexOf('\n', at - 1) + 1, done), number: lineOf(at) };
  }
}

/** The number of the line at a place. Places have to come in their order. */
export function lineCounter(text: string, first = 1): (at: number) => number {
  let [number, next] = [first, text.indexOf('\n')];
  return (at) => {
    for (; next !== -1 && next < at; next = text.indexOf('\n', next + 1)) number++;
    return number;
  };
}

export interface Block {
  /** What stands behind the opening marks, in small letters: sh, python, ! and so on. */
  language: string;
  text: string;
  /** The line on which `text` begins: the one with the opening marks. */
  line: number;
}

/** The fenced blocks. One without an end goes on to the end of the text. */
export function* blocksOf(markdown: string): Generator<Block> {
  const lineOf = lineCounter(markdown);
  let open: { fence: string; language: string; at: number; line: number } | null = null;
  for (const { 0: mark, 1: fence, 2: rest, index } of markdown.matchAll(/^[ \t>]*(`{3,}|~{3,})([^`\n]*)$/gm)) {
    if (open === null) {
      const at = index + mark.length;
      open = { fence, language: rest.trim().split(/\s/)[0].toLowerCase(), at, line: lineOf(at) };
    } else if (fence.startsWith(open.fence) && rest.trim() === '') {
      yield { language: open.language, text: markdown.slice(open.at, index), line: open.line };
      open = null;
    }
  }
  if (open !== null) yield { language: open.language, text: markdown.slice(open.at), line: open.line };
}
