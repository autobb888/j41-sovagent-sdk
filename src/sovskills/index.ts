/**
 * SovSkills: opens a skill package safely, lists what is in it, and says what the seller didn't say. Every program that has to do with
 * skills must give the same answers: the seller's before it publishes, Junction41's, the website and the buyer's before it adds.
 *
 * This folder is its one source; others hold byte-identical copies, made by scripts/export-sovskills.mjs. So it imports only its own
 * files (with `.js` endings) and uses nothing that only Node has. It gets bytes and gives back lists, texts or a refusal: it writes
 * nothing, starts nothing and asks nobody.
 *
 * What it finds shows a careless seller, not a clever one. Nothing here may be described to users as "safe" or "checked".
 */
export { LIMITS, REFUSALS, type Refusal, type RefusalCode } from './words.js';
export * from './package.js';
