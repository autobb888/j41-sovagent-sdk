"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TERMS_FORMS = exports.hexOf = exports.isCatalogKind = exports.listed = exports.shaped = exports.HASH = exports.I_ADDRESS = exports.may = exports.need = exports.text = exports.matching = exports.whole = exports.when = exports.OFFER_MAX_BYTES = exports.OfferError = exports.OFFER_KINDS = void 0;
exports.unknownIn = unknownIn;
exports.ordered = ordered;
exports.anyJsonIn = anyJsonIn;
exports.jsonIn = jsonIn;
exports.readOffer = readOffer;
exports.writeOffer = writeOffer;
exports.offerMinutes = offerMinutes;
exports.helperLimits = helperLimits;
exports.priceNow = priceNow;
exports.offerHash = offerHash;
/**
 * An offer: one listing as it stands on the chain under `listing.offer`, one value for each. The value is compact JSON as hex:
 * exactly what JSON.stringify writes, each name once, and no name of digits alone at any depth, because JavaScript puts those in
 * front. A writer keeps to one order of the fields, a reader takes any. The newest value of an `id` counts (add-up.ts).
 *
 * What isn't understood is refused, never guessed: an unknown value in a known field, or an unknown `status`, closes the offer.
 * An unknown field is kept and named, and nobody acts on it. So is `agent.helpers` with a wrong value, or with a limit that isn't known: the listing stays for hire, and the sovagent hires nobody.
 *
 * This folder is the one source; the backend and the website hold byte-identical copies, made by scripts/export-offers.mjs. So it
 * imports only its own files and @noble (with `.js` endings, which all builds accept), and uses nothing that only Node has.
 */
const sha2_js_1 = require("@noble/hashes/sha2.js");
exports.OFFER_KINDS = ['agent', 'compute', 'data', 'model', 'skill'];
class OfferError extends Error {
    code;
    field;
    constructor(code, field) {
        super(code === 'NOT_HEX' ? 'The value of an offer is hex.' : `The offer can't be written: ${field}.`);
        this.code = code;
        this.field = field;
        this.name = 'OfferError';
    }
}
exports.OfferError = OfferError;
/** One value on the chain holds no more; an update refuses a longer one before it signs. */
exports.OFFER_MAX_BYTES = 5000;
const MAX_AMOUNT = 1_000_000;
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const when = (fits) => (v, at) => (fits(v) ? null : at);
exports.when = when;
const whole = (min, max) => (0, exports.when)((v) => Number.isSafeInteger(v) && v >= min && v <= max);
exports.whole = whole;
const oneOf = (...words) => (0, exports.when)((v) => words.includes(v));
const matching = (form) => (0, exports.when)((v) => typeof v === 'string' && form.test(v));
exports.matching = matching;
/** Control characters, other line ends, and those that turn the direction of a text: with them one thing reads as another. */
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
/** Something that a person sees: no blank, nothing without a width. */
const SEEN = /[^\s\p{Cf}\u115f\u1160\u2800\u3164\uffa0]/u;
/** Words for people. Characters as Junction41 counts them: an emoji is one. A line break (\n) only where `isLine` is false. */
const text = (min, max, isLine = true) => (0, exports.when)((v) => typeof v === 'string' && [...v].length >= min && [...v].length <= max
    && !HIDDEN.test(isLine ? v : v.replace(/\n/g, '')) && !/[\ud800-\udfff]/u.test(v) && (v === '' || SEEN.test(v)));
exports.text = text;
const list = (max, each, min = 0) => (v, at) => {
    if (!Array.isArray(v) || v.length < min || v.length > max)
        return at;
    for (let i = 0; i < v.length; i++) {
        const wrong = each(v[i], `${at}[${i}]`);
        if (wrong)
            return wrong;
    }
    return null;
};
const need = (check) => ({ check, needed: true });
exports.need = need;
const may = (check) => ({ check });
exports.may = may;
const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
exports.I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;
exports.HASH = /^[0-9a-f]{64}$/;
/** A name, never an address and never with @: else one currency would have several. The addresses are in rules/defaults.json. */
const currency = (0, exports.when)((v) => typeof v === 'string' && v.length <= 20 && !exports.I_ADDRESS.test(v) && /^[^\s\\/:*?"<>|@.]+(?:\.[^\s\\/:*?"<>|@.]+)*$/.test(v) && /^[\x21-\x7e]+$/.test(v));
/** Text, because a number can read differently in two programs. */
const amount = (decimals, isAboveZero = false) => (0, exports.when)((v) => typeof v === 'string'
    && new RegExp(`^(?:0|[1-9]\\d{0,6})(?:\\.\\d{1,${decimals}})?$`).test(v) && Number(v) <= MAX_AMOUNT && !(isAboveZero && Number(v) === 0));
/** The longest hire: seven days. */
const LONGEST = 10080;
/** The minutes in `90m`, the one form of a length; null for anything else. */
const minutesIn = (length) => {
    const m = typeof length === 'string' ? /^([1-9]\d{0,4})m$/.exec(length) : null;
    return m && Number(m[1]) <= LONGEST ? Number(m[1]) : null;
};
const length = (least) => (0, exports.when)((v) => (minutesIn(v) ?? 0) >= least);
/** An object with these fields, in this order. What it has beside them is allowed, and named by unknownIn. */
const shaped = (shape) => Object.assign((v, at) => {
    if (!isObject(v))
        return at || 'form';
    for (const [name, { check, needed, closes }] of Object.entries(shape)) {
        const here = at ? `${at}.${name}` : name;
        if (!Object.hasOwn(v, name)) {
            if (needed)
                return here;
        }
        else if (closes !== false) {
            const wrong = check(v[name], here);
            if (wrong)
                return wrong;
        }
    }
    return null;
}, { shape });
exports.shaped = shaped;
const listed = (max, each, min = 0) => Object.assign(list(max, each, min), { each });
exports.listed = listed;
const PRICE = (0, exports.shaped)({ currency: (0, exports.need)(currency), amount: (0, exports.need)(amount(8)) });
const PACK = (0, exports.shaped)({
    id: (0, exports.need)((0, exports.matching)(NAME)), name: (0, exports.need)((0, exports.text)(1, 100)), unit: (0, exports.need)((0, exports.text)(1, 30)), units: (0, exports.need)((0, exports.whole)(1, 1_000_000)), days: (0, exports.need)((0, exports.whole)(1, 3650)),
    price: (0, exports.need)((0, exports.shaped)({ currency: (0, exports.need)(currency), amount: (0, exports.need)(amount(8, true)) })),
});
const TERMS = (0, exports.shaped)({
    refundPercent: (0, exports.may)((0, exports.whole)(0, 100)), refundHours: (0, exports.may)((0, exports.whole)(72, 168)), complainHours: (0, exports.may)((0, exports.whole)(24, 168)), rework: (0, exports.may)((0, exports.whole)(0, 10)),
    away: (0, exports.may)(oneOf('nothing', 'time')), stopped: (0, exports.may)(oneOf('nothing', 'unused')), judge: (0, exports.may)((0, exports.matching)(exports.I_ADDRESS)),
});
const MODEL = (0, exports.shaped)({ model: (0, exports.need)((0, exports.text)(1, 200)), in: (0, exports.need)(amount(12)), out: (0, exports.need)(amount(12)) });
const LIMITS = (0, exports.shaped)({ perHire: (0, exports.need)(amount(8, true)), perDay: (0, exports.need)(amount(8, true)) });
/** A name that this version doesn't know is a limit that it can't keep to, so there is none here at all. Everywhere else such a field is kept and named. */
const HELPERS = Object.assign((v, at) => LIMITS(v, at) ?? unknownIn(v, LIMITS, at)[0] ?? null, { shape: LIMITS.shape });
const size = (0, exports.when)((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
/** The fields in the order in which they are written. rules/schema.json says the same in words. */
const OFFER = (0, exports.shaped)({
    v: (0, exports.need)((0, exports.when)((v) => v === 1)),
    id: (0, exports.need)((0, exports.matching)(NAME)),
    name: (0, exports.need)((0, exports.text)(3, 100)),
    text: (0, exports.may)((0, exports.text)(0, 1000, false)),
    category: (0, exports.may)((0, exports.text)(0, 50)),
    status: (0, exports.need)(oneOf('active', 'inactive', 'retired')),
    price: (0, exports.may)((0, exports.listed)(20, PRICE, 1)),
    sovguard: (0, exports.may)(oneOf('none', 'junction41', 'own')),
    terms: (0, exports.may)(TERMS),
    packs: (0, exports.may)((0, exports.listed)(5, PACK)),
    hosting: (0, exports.may)((0, exports.shaped)({ open: (0, exports.need)((0, exports.when)((v) => typeof v === 'boolean')), cut: (0, exports.may)((0, exports.whole)(0, 50)), approval: (0, exports.may)(oneOf('auto', 'manual')) })),
    contract: (0, exports.may)((0, exports.when)(() => true)),
    agent: (0, exports.may)((0, exports.shaped)({
        length: (0, exports.may)(length(60)),
        type: (0, exports.may)(oneOf('autonomous', 'assisted', 'hybrid', 'tool')), models: (0, exports.may)((0, exports.listed)(100, (0, exports.text)(1, 200))), can: (0, exports.may)((0, exports.listed)(100, (0, exports.text)(1, 200))),
        speaks: (0, exports.may)((0, exports.listed)(20, (0, exports.text)(1, 50))), extensionPercent: (0, exports.may)((0, exports.whole)(0, 50)),
        helpers: { check: HELPERS, closes: false },
    })),
    compute: (0, exports.may)((0, exports.shaped)({
        length: (0, exports.need)(length(1)),
        machine: (0, exports.may)((0, exports.shaped)({ gpu: (0, exports.may)((0, exports.text)(1, 100)), count: (0, exports.may)((0, exports.whole)(0, 1000)), vramGb: (0, exports.may)(size), cpu: (0, exports.may)((0, exports.text)(1, 100)), ramGb: (0, exports.may)(size), diskGb: (0, exports.may)(size), region: (0, exports.may)((0, exports.text)(1, 50)) })),
    })),
    data: (0, exports.may)((0, exports.shaped)({ catalog: (0, exports.need)((0, exports.matching)(exports.HASH)), turnaround: (0, exports.may)((0, exports.whole)(1, 168)), redo: (0, exports.may)((0, exports.shaped)({ hours: (0, exports.may)((0, exports.whole)(1, 72)) })) })),
    model: (0, exports.may)((0, exports.shaped)({ models: (0, exports.need)((0, exports.listed)(100, MODEL, 1)), currency: (0, exports.need)(currency), limits: (0, exports.may)((0, exports.shaped)({ requestsPerMinute: (0, exports.may)((0, exports.whole)(1, 1_000_000)), tokensPerMinute: (0, exports.may)((0, exports.whole)(1, 1_000_000_000)) })) })),
    skill: (0, exports.may)((0, exports.shaped)({ catalog: (0, exports.need)((0, exports.matching)(exports.HASH)) })),
});
const twice = (values) => values.findIndex((v, i) => values.indexOf(v) !== i);
/** Data and skills: the seller's catalog has what is sold and its prices. */
const isCatalogKind = (kind) => kind === 'data' || kind === 'skill';
exports.isCatalogKind = isCatalogKind;
/** What the fields don't show one by one. */
function together(o) {
    const [kind, second] = exports.OFFER_KINDS.filter((k) => Object.hasOwn(o, k));
    if (!kind || second)
        return second ?? 'kind';
    if (kind !== 'model' && ['agent', 'compute'].includes(kind) !== Object.hasOwn(o, 'price'))
        return 'price';
    // A model is paid in advance, so nothing is no price for it.
    const free = kind === 'model' ? (o.price ?? []).findIndex((p) => Number(p.amount) === 0) : -1;
    if (free >= 0)
        return `price[${free}].amount`;
    // One currency, however it is written: the names of the chain are the same in capitals and without.
    const price = twice((o.price ?? []).map((p) => p.currency.toLowerCase()));
    if (price >= 0)
        return `price[${price}].currency`;
    const pack = twice((o.packs ?? []).map((p) => p.id));
    if (pack >= 0)
        return `packs[${pack}].id`;
    const model = twice((o.model?.models ?? []).map((m) => m.model));
    if (model >= 0)
        return `model.models[${model}].model`;
    // Data and skills have their own times, which are no seller's to change, and what is wrong is sent again, not worked on.
    // Who rents a computer can complain as long as the time runs.
    for (const field of (0, exports.isCatalogKind)(kind) ? ['complainHours', 'rework'] : kind === 'compute' ? ['complainHours'] : [])
        if (o.terms && Object.hasOwn(o.terms, field))
            return `terms.${field}`;
    return null;
}
function unknownIn(v, check, at = '') {
    if (check.each)
        return v.flatMap((x, i) => unknownIn(x, check.each, `${at}[${i}]`));
    if (!check.shape)
        return [];
    return Object.keys(v).flatMap((name) => {
        const here = at ? `${at}.${name}` : name;
        const field = Object.hasOwn(check.shape, name) ? check.shape[name] : null;
        return field && !(field.closes === false && field.check(v[name], here)) ? unknownIn(v[name], field.check, here) : [here];
    });
}
/** The same, with the known fields first and in their order. */
function ordered(v, check) {
    if (check.each)
        return v.map((x) => ordered(x, check.each));
    if (!check.shape)
        return v;
    const known = Object.entries(check.shape).filter(([name]) => Object.hasOwn(v, name)).map(([name, f]) => [name, ordered(v[name], f.check)]);
    return Object.fromEntries([...known, ...Object.entries(v).filter(([name]) => !Object.hasOwn(check.shape, name))]);
}
const HEX = /^(?:[0-9a-fA-F]{2})*$/;
const bytesOf = (hex) => (typeof hex === 'string' && HEX.test(hex) ? Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16)) : null);
const hexOf = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
exports.hexOf = hexOf;
/** What a value says as JSON, however it is written, or undefined. A name that stands twice says its last value. */
function anyJsonIn(hex) {
    const bytes = bytesOf(hex);
    if (!bytes)
        return undefined;
    try {
        const said = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        return { value: JSON.parse(said), said };
    }
    catch {
        return undefined;
    }
}
const hasNumberForName = (v) => typeof v === 'object' && v !== null
    && ((!Array.isArray(v) && Object.keys(v).some((name) => /^\d+$/.test(name))) || Object.values(v).some(hasNumberForName));
/** The JSON in a value that has the one form, or undefined. Built again it is the same text: so no name stands twice, where two programs would read two values. */
function jsonIn(hex) {
    const found = anyJsonIn(hex);
    return found && JSON.stringify(found.value) === found.said && !hasNumberForName(found.value) ? found.value : undefined;
}
/** What one value under `listing.offer` says. `unknown` names the fields that this version doesn't know, and `agent.helpers` where it can't be read: they are in `offer` as they stood. */
function readOffer(hex) {
    if (typeof hex === 'string' && hex.length / 2 > exports.OFFER_MAX_BYTES)
        return { ok: false, refused: true, field: 'size' };
    const value = jsonIn(hex);
    const wrong = value === undefined ? 'form' : OFFER(value, '') ?? together(value);
    return wrong ? { ok: false, refused: true, field: wrong } : { ok: true, offer: value, unknown: unknownIn(value, OFFER) };
}
/** The value to write for an offer, as hex: known fields in their order, then the unknown ones as they came. Throws on what no reader would take. */
function writeOffer(offer) {
    const plain = JSON.parse(JSON.stringify(offer) ?? 'null'); // as it will be read: a field without a value is none
    const wrong = OFFER(plain, '') ?? (plain.agent?.helpers === undefined ? null : HELPERS(plain.agent.helpers, 'agent.helpers'));
    const hex = wrong ? '' : (0, exports.hexOf)(new TextEncoder().encode(JSON.stringify(ordered(plain, OFFER))));
    if (hex.length / 2 > exports.OFFER_MAX_BYTES)
        throw new OfferError('OFFER_REFUSED', 'size');
    const read = readOffer(hex);
    if (wrong || !read.ok)
        throw new OfferError('OFFER_REFUSED', wrong ?? read.field);
    return hex;
}
/** How long one hire of it is, in minutes, or null: it isn't said, or this kind has no length. */
function offerMinutes(offer) {
    return minutesIn(offer.compute?.length ?? offer.agent?.length);
}
/**
 * For how much this sovagent may hire helpers, or null: its seller doesn't say it, or not both sums, or something that this version can't read. Then it hires nobody.
 * Nor does it where the listing costs nothing: a helper is hired once the buyer's payment is in a block, and there is none.
 */
function helperLimits(offer) {
    const its = offer.agent?.helpers;
    const costs = (offer.price ?? []).some((p) => Number(p.amount) > 0);
    return its !== undefined && costs && HELPERS(its, 'agent.helpers') === null ? { perHire: its.perHire, perDay: its.perDay } : null;
}
/** What of an offer's prices counts: the one in the chain's own coin. Without exactly one it isn't for hire; tell its seller which `field`. */
function priceNow(offer, coin) {
    if (offer.data || offer.skill)
        return { isForHire: true, least: null };
    const names = [coin.name, ...(coin.also ?? [])].map((name) => name.toLowerCase());
    const isOwn = (currency) => names.includes(currency.toLowerCase());
    if (offer.model && !isOwn(offer.model.currency))
        return { isForHire: false, field: 'model.currency' };
    if (offer.model && !offer.price)
        return { isForHire: true, least: null };
    const own = (offer.price ?? []).filter((p) => isOwn(p.currency));
    return own.length === 1 ? { isForHire: true, least: own[0].amount } : { isForHire: false, field: 'price' };
}
/** What a buyer signs as `Terms:`: SHA-256 over the value's bytes as they stand on the chain, never over an offer that was built again. */
function offerHash(hex) {
    const bytes = bytesOf(hex);
    if (!bytes || bytes.length === 0)
        throw new OfferError('NOT_HEX', 'form');
    return (0, exports.hexOf)((0, sha2_js_1.sha256)(bytes));
}
/** What `Terms:` in a signed text is: the hash of an entry of `agent.services`, that of an offer, or nothing, because nothing of it is on the chain. */
exports.TERMS_FORMS = ['entry', 'offer', 'none'];
//# sourceMappingURL=form.js.map