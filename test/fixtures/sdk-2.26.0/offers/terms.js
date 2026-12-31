"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.helpersLine = void 0;
exports.termsOf = termsOf;
exports.lengthWords = lengthWords;
exports.termsLines = termsLines;
/**
 * What holds for a hire of an offer: what its seller wrote, and Junction41's rule for what they didn't. And the words for it, once,
 * so that a page, a phone, a dispatcher and an MCP server say the same.
 */
const form_js_1 = require("./form.js");
const term = (written, rule) => (written === undefined ? { value: rule, by: 'rule' } : { value: written, by: 'seller' });
const written = (value) => (value === undefined ? undefined : { value, by: 'seller' });
/** All terms of an offer. Give only the kind for a listing that says none of this in the form of an offer: then everything is Junction41's rule. */
function termsOf(offer, defaults) {
    if (defaults.refundPercent !== null || defaults.away !== 'nothing' || defaults.stopped !== 'nothing')
        throw new Error("A rule can't promise a seller's money or time.");
    const said = typeof offer === 'string' ? {} : offer;
    const kind = typeof offer === 'string' ? offer : form_js_1.OFFER_KINDS.find((k) => offer[k] !== undefined);
    const terms = said.terms ?? {};
    const isWork = kind === 'agent' || kind === 'compute';
    const all = {
        kind,
        givesNothingBack: terms.refundPercent === 0,
        refundPercent: term(terms.refundPercent, defaults.refundPercent),
        refundHours: term(terms.refundHours, defaults.refundHours),
        // A model is paid by use and delivers nothing at the end.
        complainHours: isWork ? term(terms.complainHours, kind === 'compute' ? 'lease' : defaults.complainHours)
            : (0, form_js_1.isCatalogKind)(kind) ? term(undefined, defaults.complainHoursData) : written(terms.complainHours),
        rework: kind === 'agent' ? term(terms.rework, defaults.rework) : written(terms.rework),
        away: isWork ? term(terms.away, defaults.away) : written(terms.away),
        stopped: said.packs?.length ? term(terms.stopped, defaults.stopped) : written(terms.stopped),
        redoHours: (0, form_js_1.isCatalogKind)(kind) ? term(said.data?.redo?.hours, defaults.redoHours) : undefined,
        extensionPercent: kind === 'agent' ? term(said.agent?.extensionPercent, defaults.extensionPercent) : undefined,
        helpers: written((typeof offer === 'string' ? null : (0, form_js_1.helperLimits)(offer)) ?? undefined),
        judge: term(terms.judge, null),
    };
    return Object.fromEntries(Object.entries(all).filter(([, one]) => one !== undefined));
}
const time = (hours) => (hours > 72 && hours % 24 === 0 ? `${hours / 24} days` : `${hours} hour${hours === 1 ? '' : 's'}`);
/** A length for people, as `1.5 hours` or `1 hour 40 minutes`: they never see `90m`. */
function lengthWords(minutes) {
    if (minutes % 30 === 0 && minutes >= 60)
        return time(minutes / 60);
    const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
    return [...(hours ? [time(hours)] : []), `${rest} minute${rest === 1 ? '' : 's'}`].join(' ');
}
/**
 * What a buyer says yes to where helpers are allowed: beside the switch, and in the terms. A phone shows the first half of it, in the same words (HELPERS_LINE in
 * src/signing/phone-lines.ts). `coin`: the name of the chain's own coin.
 */
const helpersLine = ({ perHire, perDay }, coin = "of the chain's own coin") => `The seller may give parts of your task to other sovagents as helpers, and pays them: at most ${perHire} ${coin} for all helpers of your hire together, and at most ${perDay} a day over all hires of this listing.`;
exports.helpersLine = helpersLine;
/** Each term in words, one line each, in the order in which a buyer needs them. */
const WORDS = {
    refundPercent: (n) => {
        if (n === null)
            return 'Money back: the seller promises none. You get what you both agree on.';
        if (n === 0)
            return 'No money back, even if nothing is delivered.';
        return `Money back: ${n === 100 ? 'all of it' : `at least ${n}%`} if you are right or if nothing is delivered. You are right when the seller agrees.`;
    },
    refundHours: (n) => `A refund is paid within ${time(n)}.`,
    complainHours: (n) => (n === 'lease' ? 'You can complain as long as the rented time runs.' : `You can complain up to ${time(n)} after a delivery.`),
    redoHours: (n, kind) => `If the ${kind === 'skill' ? 'skill' : 'data'} fails its check, the seller has ${time(n)} for a second try. After that the whole price comes back.`,
    rework: (n) => (n === 0 ? "You can't send the work back without paying more." : `You can send the work back ${n === 1 ? 'once' : `${n} times`} without paying more.`),
    away: (word) => (word === 'time' ? "Time that the seller was away is added at the end. The seller does it by hand: Junction41 doesn't measure it." : "Time that the seller was away isn't added."),
    stopped: (word) => (word === 'unused' ? "If a pack ends halfway, the share for what you didn't use comes back." : 'If a pack ends halfway, nothing comes back.'),
    extensionPercent: (n) => (n === 0 ? null : `More time costs ${n}% on top.`),
    helpers: (limits, _kind, coin) => `If you allow it: ${(0, exports.helpersLine)(limits, coin).replace(/^The/, 'the')}`,
    judge: (address) => `If you can't agree, nobody decides.${address ? ' The seller names a judge, but Junction41 has no judges yet.' : ''}`,
};
/** `short`, for a small place such as a phone: only what the seller wrote, and one line for the rest. `coin`: the name of the chain's own coin, for the terms with a sum. */
function termsLines(terms, { short = false, coin } = {}) {
    const lines = [];
    for (const name of Object.keys(WORDS)) {
        const one = terms[name];
        if (!one || (short && one.by === 'rule'))
            continue;
        const words = WORDS[name](one.value, terms.kind, coin);
        if (words)
            lines.push(one.by === 'rule' ? `${words} (Junction41's rule)` : words);
    }
    return short ? [...lines, lines.length > 0 ? "Everything else: Junction41's rules." : "Junction41's rules."] : lines;
}
//# sourceMappingURL=terms.js.map