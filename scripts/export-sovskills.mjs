/**
 * Hands src/sovskills/ to another repo, as export-sovdata.mjs does with src/sovdata/.
 *
 *   node scripts/export-sovskills.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sovskills.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * The examples to test a copy with go along with export-rules.mjs, in odd/skills/.
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'sovskills', from: 'j41-sovagent-sdk/src/sovskills' });
