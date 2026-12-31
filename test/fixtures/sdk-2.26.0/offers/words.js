"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NEW_WORDS = void 0;
exports.newWord = newWord;
/**
 * The words of older listings (an entry of `agent.services`) and what they are called in an offer: the one table for it. Whoever
 * reads both forms goes through it. A word that isn't here is unknown, and closes a listing.
 */
exports.NEW_WORDS = {
    serviceType: { agent: 'agent', 'api-endpoint': 'model', 'gpu-rental': 'compute', dataset: 'data' },
    status: { active: 'active', inactive: 'inactive', deprecated: 'retired' },
    /** Written as true and false there, not as words. */
    sovguard: { true: 'junction41', false: 'none' },
};
/** The word in an offer for one in an older listing, or null for one that nobody knows. What isn't there at all is for the caller. */
function newWord(field, old) {
    const words = exports.NEW_WORDS[field];
    return typeof old === (field === 'sovguard' ? 'boolean' : 'string') && Object.hasOwn(words, String(old)) ? words[String(old)] : null;
}
//# sourceMappingURL=words.js.map