/**
 * A pack: some of a sovagent's work at one price, as 50 lookups in 7 days. It stands with its listing on the VerusID, under `packs` of an
 * entry of `agent.services` or of an offer, in the same form. This is the one reader of both.
 *
 * This folder is the one source; the backend holds a byte-identical copy, made by scripts/export-packs.mjs. So it imports only
 * src/sealed-hire/format, src/signing/hire-v1.ts and src/offers (with `.js` endings, which all builds accept).
 */
import type { Coin } from '../offers/index.js';

/** A pack that can be sold. The price is whole satoshis: a coin has 100,000,000. */
export interface Pack { id: string; name: string; unit: string; units: number; days: number; priceSats: number; currency: string }
/** `reason`: for the seller, which pack it is and what is wrong with it. */
export type PacksRead = { ok: true; packs: Pack[] } | { ok: false; reason: string };

export const PACKS_MAX = 5;
export const PACK_ID = /^[a-z0-9-]{1,16}$/;
export const PACK_UNIT = /^[a-z]{1,16}$/;
export const PACK_UNITS_MAX = 1_000_000;
export const PACK_DAYS_MAX = 365;
export const PACK_NAME_MAX = 60;
/** 0.5 and 50 coins. */
export const PACK_PRICE_SATS = { least: 50_000_000, most: 5_000_000_000 } as const;

const AMOUNT = /^(0|[1-9]\d{0,6})(?:\.(\d{1,8}))?$/;
/** Characters that nobody sees or that turn the direction of a text, and something that a person does see: as in src/offers/form.ts. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]|[\ud800-\udfff]/u;
const SEEN = /[^\s\p{Cf}\u115f\u1160\u2800\u3164\uffa0]/u;

export const isPackCount = (v: unknown, most: number): v is number => Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= most;
const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NTH = ['first', 'second', 'third', 'fourth', 'fifth'];

function satsOf(amount: unknown): number | null {
  const m = typeof amount === 'string' ? AMOUNT.exec(amount) : null;
  return m ? Number(m[1]) * 100_000_000 + Number((m[2] ?? '').padEnd(8, '0')) : null;
}

/** What is wrong with these packs, whatever coin they are in, or null. */
export function packsProblem(packs: unknown): string | null {
  if (!Array.isArray(packs)) return '`packs` has to be a list.';
  if (packs.length > PACKS_MAX) return `A listing has at most ${PACKS_MAX} packs.`;
  const ids = new Set<string>();
  for (const [i, pack] of packs.entries()) {
    if (!isObject(pack)) return `The ${NTH[i]} pack isn't one.`;
    if (typeof pack.id !== 'string' || !PACK_ID.test(pack.id)) return `The ${NTH[i]} pack needs an \`id\` of 1 to 16 small letters, digits and -.`;
    const no = (what: string) => `Pack ${pack.id}: ${what}`;
    if (ids.has(pack.id)) return no('this id stands twice.');
    ids.add(pack.id);
    if (typeof pack.name !== 'string' || HIDDEN.test(pack.name) || !SEEN.test(pack.name) || [...pack.name].length > PACK_NAME_MAX) return no(`the \`name\` has to be one line of 1 to ${PACK_NAME_MAX} characters.`);
    if (typeof pack.unit !== 'string' || !PACK_UNIT.test(pack.unit)) return no('the `unit` has to be one word of 1 to 16 small letters, as `question`.');
    if (!isPackCount(pack.units, PACK_UNITS_MAX)) return no('`units` has to be a whole number from 1 to 1,000,000.');
    if (!isPackCount(pack.days, PACK_DAYS_MAX)) return no(`\`days\` has to be a whole number from 1 to ${PACK_DAYS_MAX}.`);
    const sats = isObject(pack.price) && typeof pack.price.currency === 'string' ? satsOf(pack.price.amount) : null;
    if (sats === null || sats < PACK_PRICE_SATS.least || sats > PACK_PRICE_SATS.most) return no('the `price` has to be { currency, amount }, with an amount from "0.5" to "50" as text with up to 8 decimals.');
  }
  return null;
}

/**
 * The packs of a listing: its entry of `agent.services`, or its offer. One that can't be sold refuses them all, so that a seller never sells
 * half of what they wrote. `coin`: the chain's own, from `currencies` in rules/defaults.json; a pack is sold for no other.
 */
export function readPacks(listing: unknown, coin: Coin): PacksRead {
  const it = isObject(listing) ? listing : {};
  if (it.packs === undefined) return { ok: true, packs: [] };
  const reason = packsProblem(it.packs);
  if (reason) return { ok: false, reason };
  const packs = it.packs as Array<Record<string, any>>;
  // An offer says its kind with a field of that name, an entry with `serviceType`, and silence there is a sovagent.
  const isAgent = it.v === undefined ? it.serviceType === undefined || it.serviceType === null || it.serviceType === 'agent' : isObject(it.agent);
  if (packs.length > 0 && !isAgent) return { ok: false, reason: 'Only the work of a sovagent is sold in packs.' };
  const names = [coin.name, ...(coin.also ?? [])].map((name) => name.toLowerCase());
  const other = packs.find((pack) => !names.includes(pack.price.currency.toLowerCase()));
  if (other) return { ok: false, reason: `Pack ${other.id}: packs are sold for ${coin.name} only.` };
  return { ok: true, packs: packs.map((p) => ({ id: p.id, name: p.name, unit: p.unit, units: p.units, days: p.days, priceSats: satsOf(p.price.amount)!, currency: coin.name })) };
}
