/**
 * Hands src/guests/ to the backend, as export-brands.mjs does with src/brands/. It needs the copies of src/offers/ and src/keys/ beside it.
 *
 *   node scripts/export-guests.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-guests.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'guests', from: 'j41-sovagent-sdk/src/guests' });
