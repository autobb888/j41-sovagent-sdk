/**
 * Hands src/packs/ to the backend, as export-sovdata.mjs does with src/sovdata/. It needs the copies of src/signing/hire-v1.ts and
 * src/sealed-hire/format/ beside it.
 *
 *   node scripts/export-packs.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-packs.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'packs', from: 'j41-sovagent-sdk/src/packs' });
