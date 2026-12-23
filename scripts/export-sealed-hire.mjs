/**
 * Hands src/sealed-hire/format/ to the backend, as export-sovdata.mjs does with src/sovdata/: the lines and forms of a sealed
 * hire, and nothing that opens one.
 *
 *   node scripts/export-sealed-hire.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sealed-hire.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'sealed-hire/format', from: 'j41-sovagent-sdk/src/sealed-hire/format', script: 'sealed-hire' });
