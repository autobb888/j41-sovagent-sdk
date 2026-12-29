/**
 * Hands the new signed texts of a hire (hire-v1.ts, steps-v1.ts and bounty-v1.ts of src/signing/, and phone-lines.ts with what a phone shows beside
 * them, for which it needs review-line.ts, verus-name.ts and warning-words.ts) to the backend and the website, as export-sealed-hire.mjs does with src/sealed-hire/format/, of which it needs the copy beside it:
 * src/signing/ and src/sealed-hire/format/.
 *
 *   node scripts/export-hire-texts.mjs <folder>           copy the files, and write SOURCE.json with their fingerprints
 *   node scripts/export-hire-texts.mjs --check <folder>   exit 1 and name each file that isn't the same as here
 */
import fs from 'node:fs';
import path from 'node:path';
import { exportFiles } from './lib/export-folder.mjs';

const NAMES = ['hire-v1.ts', 'steps-v1.ts', 'bounty-v1.ts', 'phone-lines.ts', 'review-line.ts', 'verus-name.ts', 'warning-words.ts'];
const source = path.join(import.meta.dirname, '..', 'src', 'signing');
exportFiles({
  files: new Map(NAMES.map((name) => [name, fs.readFileSync(path.join(source, name))])), of: 'the signed texts of a hire', from: 'j41-sovagent-sdk/src/signing', script: 'hire-texts',
});
