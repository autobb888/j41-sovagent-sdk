/**
 * What every SovData program must compute alike: sealing, questions on a dataset, and the proof that rows belong to it.
 * This folder is its one source; the backend and the website hold byte-identical copies, made by
 * scripts/export-sovdata.mjs, and the website runs it in a browser worker. So it imports only its own files (with `.js`
 * endings, which all three builds accept) and uses nothing that only Node has.
 *
 * Nothing here may be described to users as "sealed" or "encrypted" until the outside cryptographic
 * review passes (harness-gateway spec §8 D1).
 */
export * from './errors.js';
export * from './verus-raw.js';
export * from './epk.js';
export * from './bytes.js';
export * from './part.js';
export * from './wallet-answer.js';
export * from './hashes.js';
export * from './canonical.js';
export * from './question.js';
export * from './mmr.js';
export * from './row-proof.js';
