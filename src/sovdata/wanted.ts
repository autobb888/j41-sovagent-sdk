/**
 * "Data wanted": a card on which somebody says which data they would buy, and how well a dataset that is for sale fits it.
 * Who writes a card, Junction41 and whoever answers check it by the rules here (rules/RULES.md, part 14).
 *
 * A card has fields and no free text, and never says who asks.
 */
import { toHex } from './bytes.js';
import { canonicalJson } from './canonical.js';
import type { CatalogDataset } from './catalog.js';
import type { Hashes } from './hashes.js';
import { PRICE_FORM, isPrice, units } from './price.js';
import { MAX_SALE_ROWS } from './question.js';
import { UNCLEAR, isClear, isCount, isObject, shownKey } from './values.js';

/** The numbers of a card and of those who ask and answer. In words: rules/RULES.md, part 14. */
export const WANTED = {
  topic: 80,
  place: 60,
  columns: 20,
  columnName: 64,
  freshDays: 3650,
  rows: MAX_SALE_ROWS,
  /** So many who bought here before have to ask, and a hidden place is shown. */
  placeFrom: 5,
  /** The smallest hire that makes its buyer one who bought here before: in the chain's own coin, after refunds. */
  boughtFrom: 1,
  /** A card ends so long after the last one joined, and those who took part see it so long after that. */
  endsAfterDays: 60,
  keptDays: 90,
  /** For one VerusID. */
  openCards: 10,
  newCards: 5,
  joinsADay: 50,
  answersOnCard: 3,
  answersADay: 20,
  reportsADay: 10,
  /** For one card, of everybody. */
  answersOfAll: 50,
} as const;

/** Why somebody reports a card, or an answer on it, to Junction41. There is no free text. */
export const WANTED_REPORTS = ['unlawful', 'private_person', 'advertising', 'dishonest'] as const;
export type WantedReport = (typeof WANTED_REPORTS)[number];

export interface WantedColumn {
  name: string;
  /** A dataset's `enum` holds texts, so `string` finds it. */
  type: 'string' | 'number' | 'boolean';
}

export interface WantedCard {
  topic: string;
  /** Two capital letters (WANTED_COUNTRIES), or `world`. */
  country: string;
  /** Empty: none. */
  place: string;
  /** The place stays hidden until WANTED.placeFrom people ask who bought here before. */
  placeFrom5: boolean;
  columns: WantedColumn[];
  /** Null: any age will do. */
  freshDays: number | null;
  /** The most for one row, in the chain's own coin, written like the price in a catalog. */
  maxPrice: string;
  rows: number;
}

/** `field` is null when it isn't a card at all. */
export type WantedVerdict = { ok: true; card: WantedCard } | { ok: false; field: string | null; message: string };

/** What of a dataset decides how well it fits. Both the record in a catalog and the answer of GET /v1/datasets have it. */
export type FitDataset = Pick<CatalogDataset, 'rows' | 'fields'> & {
  pricing?: CatalogDataset['pricing'] | null;
  wholePrice?: CatalogDataset['wholePrice'] | null;
  edition?: { date: string | null } | null;
};

export interface WantedFit {
  /** How many of the card's columns it has, and the names of the others. */
  columns: number;
  missing: string[];
  price: 'fits' | 'higher' | 'other currency' | 'unknown';
  age: 'fits' | 'older' | 'unknown';
  /** The day that the age is counted from. */
  date: string | null;
  rows: 'fits' | 'fewer';
  /** The best fit has the most. First come the columns, then price, age and rows. */
  points: number;
}

/** ISO 3166-1. */
export const WANTED_COUNTRIES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR '
  + 'CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU '
  + 'ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ '
  + 'MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI '
  + 'SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

const FIELDS = ['topic', 'country', 'place', 'placeFrom5', 'columns', 'freshDays', 'maxPrice', 'rows'];
const TYPES: readonly unknown[] = ['string', 'number', 'boolean'] satisfies WantedColumn['type'][];

/** What is wrong with a text, or null. Counted in characters: an emoji is one. */
function textFault(what: string, x: unknown, max: number): string | null {
  if (typeof x !== 'string' || x === '' || Array.from(x).length > max) return `${what} has 1 to ${max} characters.`;
  return isClear(x) ? null : `${what} must not have ${UNCLEAR}.`;
}

/** Price EUR, price_eur and price-eur are one name. */
const sameName = (name: string): string => name.toLowerCase().replace(/[ _-]/g, '');

function columnsFault(columns: unknown): string | null {
  if (!Array.isArray(columns) || !isCount(columns.length, WANTED.columns)) return `A card has 1 to ${WANTED.columns} columns.`;
  const names = new Set<string>();
  for (const [i, c] of columns.entries()) {
    const at = `Column ${i + 1}`;
    if (!isObject(c) || Object.keys(c).some((k) => k !== 'name' && k !== 'type')) return `${at} has a name and a type, and nothing else.`;
    const wrong = textFault(`${at}: the name`, c.name, WANTED.columnName);
    if (wrong) return wrong;
    if (!TYPES.includes(c.type)) return `${at}: the type is string, number or boolean.`;
    const name = sameName(c.name as string);
    if (names.has(name)) return `${at} is there twice.`;
    names.add(name);
  }
  return null;
}

/** Reads a card as it came from JSON. What may be left out is there afterwards, so that one card has one form. */
export function checkWantedCard(raw: unknown): WantedVerdict {
  const refuse = (field: string | null, message: string): WantedVerdict => ({ ok: false, field, message });
  if (!isObject(raw)) return refuse(null, 'A card is an object.');
  const unknown = Object.keys(raw).find((k) => !FIELDS.includes(k));
  if (unknown !== undefined) return refuse(unknown, `A card has no ${shownKey(unknown)}.`);
  const { topic, country, place = '', placeFrom5 = place === '' ? false : undefined, columns, freshDays = null, maxPrice, rows } = raw;

  const topicFault = textFault('The topic', topic, WANTED.topic);
  if (topicFault) return refuse('topic', topicFault);
  if (country !== 'world' && !WANTED_COUNTRIES.includes(country as string)) return refuse('country', 'The country is two capital letters, such as DE, or world.');
  if (typeof place !== 'string' || Array.from(place).length > WANTED.place) return refuse('place', `The place has at most ${WANTED.place} characters.`);
  if (!isClear(place)) return refuse('place', `The place must not have ${UNCLEAR}.`);
  if (typeof placeFrom5 !== 'boolean') {
    return refuse('placeFrom5', `With a place, placeFrom5 says whether it stays hidden until ${WANTED.placeFrom} people ask who bought here before: true or false.`);
  }
  if (place === '' && placeFrom5) return refuse('placeFrom5', 'placeFrom5 is for a card with a place.');
  const columnFault = columnsFault(columns);
  if (columnFault) return refuse('columns', columnFault);
  if (freshDays !== null && !isCount(freshDays, WANTED.freshDays)) return refuse('freshDays', `freshDays is a whole number from 1 to ${WANTED.freshDays}, or left out.`);
  if (!isPrice(maxPrice)) return refuse('maxPrice', `maxPrice is ${PRICE_FORM}.`);
  if (!isCount(rows, WANTED.rows)) return refuse('rows', `rows is a whole number from 1 to ${WANTED.rows}.`);

  return {
    ok: true,
    card: {
      topic: topic as string, country: country as string, place, placeFrom5,
      columns: (columns as WantedColumn[]).map(({ name, type }) => ({ name, type })),
      freshDays, maxPrice, rows,
    },
  };
}

/** Two cards that say the same have the same hash. `card` is what checkWantedCard gave. */
export function cardHash(card: WantedCard, hashes: Pick<Hashes, 'sha256'>): string {
  return toHex(hashes.sha256(new TextEncoder().encode(canonicalJson(card))));
}

const DAY_MS = 86400000;

/**
 * How well a dataset fits. `day` is today (YYYY-MM-DD, UTC), `coin` the names of the chain's own coin.
 *
 * A row's price fits up to the card's. The whole fits if it costs no more than that for each row the asker gets out of it,
 * which is at most as many as they want.
 */
export function fitOf(card: WantedCard, dataset: FitDataset, { day, coin }: { day: string; coin: readonly string[] }): WantedFit {
  const has = new Map(dataset.fields.map((f) => [sameName(f.name), f.type === 'enum' ? 'string' : f.type]));
  const missing = card.columns.filter((c) => has.get(sameName(c.name)) !== c.type).map((c) => c.name);

  const highest = units(card.maxPrice)!;
  const paidFor = BigInt(Math.min(card.rows, dataset.rows));
  const offers = [
    ...(dataset.pricing ? [{ ...dataset.pricing, most: highest }] : []),
    ...(dataset.wholePrice ? [{ ...dataset.wholePrice, most: highest * paidFor }] : []),
  ];
  const inCoin = offers.filter((o) => coin.includes(o.currency) && units(o.amount) !== null);
  let price: WantedFit['price'] = 'higher';
  if (inCoin.some((o) => units(o.amount)! <= o.most)) price = 'fits';
  else if (inCoin.length === 0) price = offers.some((o) => !coin.includes(o.currency)) ? 'other currency' : 'unknown';

  // When rows say themselves on which day they were seen, the age counts from there, and this is the place for it.
  const date = dataset.edition?.date ?? null;
  let age: WantedFit['age'] = 'fits';
  if (card.freshDays !== null) age = date === null ? 'unknown' : Date.parse(day) - Date.parse(date) <= card.freshDays * DAY_MS ? 'fits' : 'older';

  const rows: WantedFit['rows'] = dataset.rows >= card.rows ? 'fits' : 'fewer';
  const columns = card.columns.length - missing.length;
  const points = columns * 8 + (price === 'fits' ? 4 : 0) + (age === 'fits' ? 2 : 0) + (rows === 'fits' ? 1 : 0);
  return { columns, missing, price, age, date, rows, points };
}
