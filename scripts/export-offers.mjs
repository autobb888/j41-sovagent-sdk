/**
 * Hands src/offers/ to the backend and the website, as export-sovdata.mjs does with src/sovdata/.
 *
 *   node scripts/export-offers.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-offers.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'offers', from: 'j41-sovagent-sdk/src/offers' });
