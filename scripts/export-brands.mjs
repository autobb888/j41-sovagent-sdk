/**
 * Hands src/brands/ to the backend, as export-offers.mjs does with src/offers/. It needs the copy of src/offers/ beside it.
 *
 *   node scripts/export-brands.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-brands.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'brands', from: 'j41-sovagent-sdk/src/brands' });
