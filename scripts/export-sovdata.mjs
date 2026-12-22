/**
 * Hands src/sovdata/ to another repo.
 *
 *   node scripts/export-sovdata.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-sovdata.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 *
 * SOURCE.json lets the other repo check its copy without this one. Nothing is ever deleted: a file that is no longer
 * in the source is named, and is yours to remove. It writes only into a new or empty folder, or one it wrote before.
 */
import { exportFolder } from './lib/export-folder.mjs';

exportFolder({ folder: 'sovdata', from: 'j41-sovagent-sdk' });
