/**
 * Units (map §3.4, ruling 6): the seller bills with this function and the buyer recounts with it, over the message
 * contents of the request and the returned text. Never the upstream model's own usage figure.
 */
export interface UnitMessage {
  content?: unknown;
  [k: string]: unknown;
}

const utf8Length = (s: string): number => Buffer.byteLength(s, 'utf8');

/** One entry per name in terms.ts's SUPPORTED_TOKENIZERS. */
export const TOKENIZERS: Readonly<Record<string, (text: string) => number>> = Object.freeze({
  'j41-utf8-4': (text: string) => Math.ceil(utf8Length(text) / 4),
});

function textsOf(content: unknown): string[] {
  if (typeof content === 'string') return [content];
  if (!Array.isArray(content)) return [];
  const out: string[] = [];
  for (const part of content) {
    if (part && typeof part === 'object' && (part as any).type === 'text' && typeof (part as any).text === 'string') {
      out.push((part as any).text);
    }
  }
  return out;
}

export function countUnits(tokenizer: string, messages: readonly UnitMessage[], responseText: string): { unitsIn: number; unitsOut: number } {
  if (!Object.prototype.hasOwnProperty.call(TOKENIZERS, tokenizer)) {
    throw new Error(`countUnits: unsupported tokenizer ${JSON.stringify(tokenizer)}`);
  }
  const count = TOKENIZERS[tokenizer];
  let unitsIn = 0;
  for (const m of messages) for (const t of textsOf(m?.content)) unitsIn += count(t);
  return { unitsIn, unitsOut: count(typeof responseText === 'string' ? responseText : '') };
}
