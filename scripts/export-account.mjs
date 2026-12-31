/**
 * Hands src/account/ to the backend, as export-sovdata.mjs does with src/sovdata/.
 *
 *   node scripts/export-account.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-account.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'account', from: 'j41-sovagent-sdk/src/account' });
