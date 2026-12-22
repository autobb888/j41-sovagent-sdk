/**
 * Hands src/keys/ to the backend, as export-sovdata.mjs does with src/sovdata/.
 *
 *   node scripts/export-keys.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-keys.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'keys', from: 'j41-sovagent-sdk/src/keys' });
