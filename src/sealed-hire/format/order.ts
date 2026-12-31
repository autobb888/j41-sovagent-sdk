/**
 * What stands in the sealed text of an order, by what is hired.
 *
 *   work, model   the words of the buyer
 *   computer      {"note":"<words>","ssh":"ssh-ed25519 <base64>","v":1}      the key that the buyer will come with
 *   data          the terms of the sale (src/sovdata/terms.ts), also for a skill
 *
 * The last two are canonical JSON, so there is one text for each order. The signed line names the text by DescCommit, whatever kind it is.
 */
import { canonicalJson } from '../../sovdata/canonical.js';
import { utf8 } from './bytes.js';
import { SealedHireError } from './errors.js';
import { HIRE_ORDER_BYTES, HIRE_TEXT_MAX, readJson } from './packet.js';
import { sshKeyBytes } from './ssh.js';

export const ORDER_KINDS = Object.freeze(['work', 'computer', 'model', 'data'] as const);
export type OrderKind = (typeof ORDER_KINDS)[number];

/** What a text says, by kind. */
export interface OrderSays {
  work: string;
  model: string;
  /** `ssh`: the public half of the buyer's key, as sshLine writes it. */
  computer: { note: string; ssh: string };
  /** Whether these are good terms, saleTerms says, with the catalog. */
  data: Record<string, unknown>;
}

const OF_LISTING = new Map<unknown, OrderKind>([['gpu-rental', 'computer'], ['api-endpoint', 'model'], ['dataset', 'data']]);
/** `serviceType` of a listing. A word that nobody knows is work, as Junction41 reads it. */
export const orderKindOf = (serviceType: unknown): OrderKind => OF_LISTING.get(serviceType) ?? 'work';

/** The word of a seller's program that takes sealed orders of this kind, in the header X-J41-Reads. For a sovagent's work none is needed: the key for sealed hires says it (`hires-v2`). Data and skills have one. */
export const READS_ORDERS: Readonly<Record<Exclude<OrderKind, 'work'>, string>> = Object.freeze({ computer: 'computer-1', model: 'model-1', data: 'data-1' });

const wrong = (field?: string): SealedHireError => new SealedHireError('HIRE_ORDER_FORM', field);

function words(text: string): string {
  if (text.length > HIRE_TEXT_MAX) throw new SealedHireError('HIRE_TEXT_TOO_LONG');
  return text;
}

function canonical(value: unknown): string {
  let text: string;
  try {
    text = canonicalJson(value);
  } catch {
    throw wrong();
  }
  if (utf8(text).length > HIRE_ORDER_BYTES) throw new SealedHireError('HIRE_ORDER_TOO_LARGE');
  return text;
}

/** The one object that this text is, or a refusal: other JSON, or the same written in another way. */
function objectOf(text: unknown): Record<string, unknown> {
  if (typeof text === 'string' && utf8(text).length > HIRE_ORDER_BYTES) throw new SealedHireError('HIRE_ORDER_TOO_LARGE');
  const value = readJson(text);
  if (!value || Array.isArray(value) || canonical(value) !== text) throw wrong();
  return value;
}

function computer(value: Record<string, unknown>): OrderSays['computer'] {
  const { note, ssh, v, ...more } = value;
  if (v !== 1 || typeof note !== 'string' || Object.keys(more).length > 0) throw wrong();
  if (!sshKeyBytes(ssh)) throw wrong('ssh');
  return { note: words(note), ssh: ssh as string };
}

function kindOf(kind: unknown): OrderKind {
  if (!ORDER_KINDS.includes(kind as OrderKind)) throw new SealedHireError('HIRE_VALUE', 'kind');
  return kind as OrderKind;
}

/** What this text says, as an order of this kind. HIRE_ORDER_FORM where it isn't one: then the seller declines. */
export function readOrderText<K extends OrderKind>(kind: K, text: string): OrderSays[K];
export function readOrderText(kind: OrderKind, text: string): OrderSays[OrderKind] {
  switch (kindOf(kind)) {
    case 'computer': return computer(objectOf(text));
    case 'data': return objectOf(text);
    default:
      if (typeof text !== 'string') throw new SealedHireError('HIRE_VALUE', 'text');
      return words(text);
  }
}

/** The text for an order of this kind. It reads back as what it was made of, or it isn't made. */
export function orderText<K extends OrderKind>(kind: K, says: OrderSays[K]): string;
export function orderText(kind: OrderKind, says: OrderSays[OrderKind]): string {
  if (kindOf(kind) === 'work' || kind === 'model') return readOrderText(kind, says as string) as string;
  if (typeof says !== 'object' || says === null || Array.isArray(says)) throw wrong();
  if (kind === 'data') return canonical(says);
  const { note, ssh } = computer({ ...says, v: 1 });
  return canonical({ note, ssh, v: 1 });
}
