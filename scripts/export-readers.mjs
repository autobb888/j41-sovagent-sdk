/**
 * Hands src/readers/, the words on who can read what, to the website, as export-sovdata.mjs does with src/sovdata/.
 *
 *   node scripts/export-readers.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-readers.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * Programs that aren't written in TypeScript take rules/readers.json (export-rules.mjs), or whoCanRead of the package.
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'readers', from: 'j41-sovagent-sdk/src/readers' });
