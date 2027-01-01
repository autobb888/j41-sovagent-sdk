/**
 * Makes the files of rules/ that come from code, and holds the ones that are written by hand against it.
 *
 *   node scripts/make-rules.mjs           write the files of rules/ that are made: texts, schema, signatures, skills, readers, person-key and hire-kinds
 *   node scripts/make-rules.mjs --check   exit 1 and say what is wrong: a file that isn't what the code says, a number without its rule
 *
 * rules/api.json, the list of the addresses of Junction41, is made on the server. It is only looked at here, if it is there.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { register } from 'tsx/cjs/api';
import { hireKindsOf } from './lib/rules-hire-kinds.mjs';
import { personKeyOf } from './lib/rules-person-key.mjs';
import { readersOf, readersProblems } from './lib/rules-readers.mjs';
import { schemaOf } from './lib/rules-schema.mjs';
import { signaturesOf } from './lib/rules-signatures.mjs';
import { skillsOf } from './lib/rules-skills.mjs';
import { VALUES, jsonTextsOf, maxAgeOf, textsOf } from './lib/rules-texts.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const RULES = path.join(ROOT, 'rules');
const args = process.argv.slice(2);
const check = args[0] === '--check';
if (args.length > (check ? 1 : 0)) {
  console.error('Usage: node scripts/make-rules.mjs [--check]');
  process.exit(2);
}

register();
const load = createRequire(import.meta.url);
const src = (name) => load(path.join(ROOT, 'src', name));
const json = (...name) => JSON.parse(fs.readFileSync(path.join(ROOT, ...name), 'utf8'));
const problems = [];

const sdk = src('index.ts');
const { sha256 } = load('@noble/hashes/sha256');
const more = {
  ...src('sealed-hire/sovguard/bindings.ts'), ...src('sealed-hire/sovguard/answer.ts'), ACTIONS: src('crypto/canonical.ts').ACTIONS,
  lines: src('signing/messages.ts'), canonicalize: load('json-canonicalize').canonicalize, jcsDatahash: sdk.jcsDatahash, data: src('sovdata/index.ts'), skills: src('sovskills/index.ts'), hashes: { sha256: (bytes) => sha256(bytes) },
};
const made = {
  vectors: json('test', 'sealed-hire', 'vectors.json'), priceQuestion: json('test', 'sealed-hire', 'price-question-vectors.json'), contracts: json('test', 'fixtures', 'contract-text-goldens.json'),
  datasetTerms: json('test', 'fixtures', 'dataset-terms-goldens.json'), witness: json('test', 'fixtures', 'witness-golden.json'),
};

const quoted = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The pattern of a whole text, out of its pieces. Between them stands |. */
function wholeOf(pieces) {
  const one = (p) => {
    if (p.text !== undefined) return quoted(p.text);
    if (p.oneOf) return `(?:${p.oneOf.map(quoted).join('|')})`;
    const value = `(?:${VALUES[p.value][0]}${p.nothing === undefined ? '' : `|${quoted(p.nothing)}`})`;
    return (p.name ? `${quoted(p.name)}:` : '') + value;
  };
  return `^${pieces.map((p, i) => (p.optional ? `(?:\\|${one(p)})?` : (i > 0 ? '\\|' : '') + one(p))).join('')}$`;
}

const ageOf = (id) => {
  try { return maxAgeOf(id); } catch (e) { problems.push(e.message); return null; }
};
const lines = textsOf(sdk, more, made).map(({ build, read, pieces, examples, notes, ...text }) => {
  const make = build ?? sdk[text.builder] ?? more.lines[text.builder];
  const pattern = wholeOf(pieces);
  if (examples.length < 1 || (text.state === 'used' && examples.length < 2)) problems.push(`texts: ${text.id} has too few examples`);
  return {
    ...text, maxAge: ageOf(text.id), form: 'line', pieces, pattern, ...(notes ? { notes } : {}),
    examples: examples.map((input) => {
      const said = make(...input);
      if (!new RegExp(pattern).test(said)) problems.push(`texts: ${text.id} doesn't have the form that is written down: ${said}`);
      if (read && read(said) !== said) problems.push(`texts: ${text.id} isn't read as it was built: ${said}`);
      return { input, text: said };
    }),
  };
});
const jsons = jsonTextsOf(sdk, more, made).map(({ examples, ...text }) => ({ ...text, maxAge: ageOf(text.id), form: 'json', examples }));
for (const { id, examples } of jsons) for (const { value, text } of examples) if (more.canonicalize(value) !== text) problems.push(`texts: ${id} isn't canonical JSON`);
const ids = [...lines, ...jsons].map((t) => t.id);
if (new Set(ids).size !== ids.length) problems.push('texts: an id stands twice');

const texts = {
  about: "Every text that is signed, made from the SDK's own functions. A line is its pieces with | between them. A piece is a fixed text, one of a few, or a field: Name:value, or only the value where the name is empty. "
    + '`state`: used, off (switched off, no hire uses it) or over (no program takes it any more). `nothing` is what stands there for nothing. Check a text by building it again and comparing every byte. Refuse a field that you do not know. '
    + '`maxAge`: how many seconds old a text may be when it comes, and how many ahead of the clock. `old` null: no such end, or the text itself says until when it counts. null alone: its time decides nothing.',
  signing: {
    'by a program': 'signmessage. A node signs for the VerusID itself: one signature that names the block height and holds as many keys as the VerusID asks for. A program that has the key signs with it alone, as signmessage does for an R-address: 65 bytes as base64. That is enough where the VerusID asks for one key.',
    'by a phone': 'Verus Mobile signs SHA-256 of the text as data (signdata). Junction41 writes dp1: in front of such a signature.',
    'as data': 'signdata over SHA-256 of the text. The signature is bound to the chain, the block height and the VerusID.',
    'Ed25519': 'A key of its own, named by its hash in a text that a VerusID signed.',
  },
  values: Object.fromEntries(Object.entries(VALUES).map(([name, [pattern, what]]) => [name, { pattern: `^(?:${pattern})$`, what }])),
  texts: [
    ...lines, ...jsons,
    {
      id: 'hire-message', state: 'used', signedBy: "the sender's key for this hire (Ed25519), named by its hash in J41-JOB|v:2 or J41-ACCEPT|v:2", maxAge: ageOf('hire-message'), form: 'bytes', what: 'One message of a sealed hire.',
      signed: 'SHA-256 of three parts, each with its length in front (4 bytes, the lowest first): the words j41/v2/hire-frame, the header as JSON in the order below, and nonce and sealed content together.',
      fields: { 'v, suite': '2, j41-seal-v2', jobRef: 'The number of the hire.', sender: 'buyer or seller', device: '16 random bytes for each installed program.', seq: 'From 1 on, without a gap, for each device.', lastSeen: 'Up to where this side has the messages of the other.', prev: 'The hash of the message before it.', commit: 'A hash of the content with a key that is sealed in it, so that a message can be shown later.', kind: sdk.HIRE_KINDS.join(', '), ts: 'Unix time in seconds.' },
      examples: made.vectors.messages.list.flat().filter((m) => m.frame).slice(0, 2).map((m) => ({ text: m.frame, hash: m.hash })),
    },
  ],
};

const signatures = signaturesOf({ sdk, utxolib: load('@bitgo/utxo-lib'), bs58check: load('bs58check') });
for (const { what, says, ...asked } of signatures.examples) {
  const answer = sdk.identitySigned(asked);
  if ((answer.ok ? 'ok' : answer.why) !== says) problems.push(`signatures: "${what}" is ${says}, and the SDK says ${answer.ok ? 'ok' : answer.why}`);
}

const skills = src('sovskills/index.ts');
const readers = readersOf(src('readers/index.ts'));
problems.push(...readersProblems(readers));
const files = {
  'texts.json': texts, 'schema.json': schemaOf(sdk), 'signatures.json': signatures, 'skills.json': skillsOf(skills), 'readers.json': readers,
  'person-key.json': await personKeyOf({ ...src('sealed-hire/format/person-key.ts'), ...src('sealed-hire/person-key.ts'), ...src('crypto/seal-v2/verus-lib.ts'), ...src('crypto/base58check.ts') }),
  'hire-kinds.json': await hireKindsOf({ ...src('sealed-hire/index.ts'), ...src('sealed-hire/extra-keys.ts'), ...more.data, hashes: more.hashes }, made),
};
for (const [name, value] of Object.entries(files)) {
  const text = `${JSON.stringify(value, null, 1)}\n`;
  const file = path.join(RULES, name);
  if (!check) fs.writeFileSync(file, text);
  else if (!fs.existsSync(file)) problems.push(`rules/${name} is missing`);
  else if (fs.readFileSync(file, 'utf8') !== text) problems.push(`rules/${name} isn't what the code says: run node scripts/make-rules.mjs`);
}

// The page names each file of the folder, once.
const page = fs.readFileSync(path.join(RULES, 'RULES.md'), 'utf8');
for (const name of fs.readdirSync(RULES).filter((f) => f.endsWith('.json'))) {
  const times = page.split(`](${name}), `).length - 1;
  if (times !== 1) problems.push(`rules/RULES.md names ${name} ${times} times at the top, and not once`);
}

// The numbers. Each stands in RULES.md too, under the rule that it names.
const rules = fs.readFileSync(path.join(RULES, 'RULES.md'), 'utf8');
const ruleOf = new Map([...rules.matchAll(/^\*\*(\d+\.\d+)\*\* (.*(?:\n(?!\n|\*\*\d).*)*)/gm)].map((m) => [m[1], m[2]]));
const numbers = [...rules.matchAll(/^\*\*(\d+)\.(\d+)\*\*/gm)].map((m) => [Number(m[1]), Number(m[2])]);
numbers.forEach(([part, n], i) => {
  const [lastPart, last] = numbers[i - 1] ?? [part, 0];
  if (n !== (part === lastPart ? last + 1 : 1)) problems.push(`rules/RULES.md: ${part}.${n} is out of order`);
});
const defaults = json('rules', 'defaults.json');
const said = (value) => (typeof value === 'number' && value >= 1000 ? value.toLocaleString('en-US') : String(value));
function holdToRule(name, { value, unit, rule }) {
  const text = ruleOf.get(rule)?.replace(/\s+/g, ' ');
  if (!text) problems.push(`rules/defaults.json: ${name} names rule ${rule}, and RULES.md has none`);
  else if (!new RegExp(`(?<![\\d.,])${quoted(said(value))}${unit === '%' ? '%' : ` ${quoted(value === 1 ? unit.replace(/s$/, '') : unit)}`}(?![\\w])`).test(text)) problems.push(`rules/defaults.json: ${name} is ${said(value)} ${unit}, and rule ${rule} says something else`);
}
for (const [name, number] of Object.entries(defaults.junction41)) holdToRule(name, number);
const zero = defaults.editions.find((e) => e.id === defaults.inForce);
if (!zero) problems.push('rules/defaults.json: the edition in force is missing');
else {
  const terms = { ...zero.terms, ...zero.other };
  for (const [name, { unit, rule }] of Object.entries(defaults.termRules)) {
    // What the edition in force has no word for any more still holds for the hires of the last one that had it.
    const its = name in terms ? zero : defaults.editions.findLast((e) => name in e.terms || name in e.other);
    if (its) holdToRule(`edition ${its.id}: ${name}`, { value: { ...its.terms, ...its.other }[name], unit, rule });
    else problems.push(`rules/defaults.json: termRules has ${name}, and no edition has it`);
  }
}
for (const edition of defaults.editions) {
  try { sdk.termsLines(sdk.termsOf('agent', edition.terms)); } catch (e) { problems.push(`rules/defaults.json: edition ${edition.id}: ${e.message}`); }
}
const coins = defaults.currencies.filter((c) => c.isOwnCoin);
if (coins.length !== 1 || coins[0].address !== src('sealed-hire/sovguard/identity-signature.ts').CHAIN_OF.verustest) problems.push("rules/defaults.json: `currencies` names the chain's own coin once, with the address of the chain");
const own = {
  'order-text': sdk.HIRE_TEXT_MAX, 'sealed-file': sdk.HIRE_FILE_MAX / 1024 / 1024, 'sealed-files': sdk.HIRE_FILES_MAX, 'sealed-message': src('crypto/seal-v2/wire.ts').MAX_WIRE_CHARS,
  'data-rows': more.data.MAX_SALE_ROWS, 'data-size': more.data.MAX_SALE_BYTES / 1024 / 1024,
  'text-old': maxAgeOf('J41-ACCEPT').old / 60, 'text-ahead': maxAgeOf('J41-ACCEPT').ahead / 60, 'review-old': maxAgeOf('J41-REVIEW').old / 3600, 'way-old': maxAgeOf('J41-DATA-OPEN').old / 60,
  'brand-offer': sdk.BRAND_LINK_LASTS, 'brand-counts-after': sdk.BRAND_LINK_DEEP, 'brand-check': sdk.BRAND_CHECK_LASTS, 'account-page': sdk.ACCOUNT_PAGE_MAX_BYTES,
  'skill-packed': skills.LIMITS.packedBytes / 1024 / 1024, 'skill-open': skills.LIMITS.openBytes / 1024 / 1024, 'skill-files': skills.LIMITS.files, 'skill-path': skills.LIMITS.pathBytes,
  'skill-needs': skills.LIMITS.needs, 'skill-need': skills.LIMITS.needChars, 'skill-shown': skills.LIMITS.shown, 'skill-licence': more.data.LICENCE_MAX, 'skill-list-old': maxAgeOf('J41-WITHDRAWN|v:1').old / 86400,
};
for (const [name, value] of Object.entries(own)) if (defaults.junction41[name]?.value !== value) problems.push(`rules/defaults.json: ${name} is ${defaults.junction41[name]?.value}, and the SDK keeps to ${value}`);

const { STANDARD_FIELDS } = more.data;
for (const name of new Set([...Object.keys(STANDARD_FIELDS), ...Object.keys(defaults.dataColumns)])) {
  const { rule, ...is } = defaults.dataColumns[name] ?? {};
  if (JSON.stringify(is) !== JSON.stringify(STANDARD_FIELDS[name] ?? null)) problems.push(`rules/defaults.json: dataColumns.${name} isn't what the SDK's STANDARD_FIELDS says`);
  if (rule && !ruleOf.get(rule)?.includes(`\`${name}\``)) problems.push(`rules/defaults.json: dataColumns.${name} names rule ${rule}, and that says nothing of it`);
}

// The words of the dispatcher's local door. What is Junction41's own is only named there, and its lines are those of `termsLines`.
const door = json('rules', 'door.json');
for (const name of [...Object.values(door.lengths), door.kept]) if (!defaults.junction41[name]) problems.push(`rules/door.json: ${name} is not in defaults.json`);
for (const kind of ['agent', 'data']) {
  const its = { ...zero?.terms, judge: null };
  const lines = Object.entries(door.terms[kind]).map(([name, line]) => {
    if (!(name in its)) problems.push(`rules/door.json: terms.${kind}: ${name} is not in defaults.json`);
    const words = name === 'rework' ? (its[name] === 1 ? 'once' : `${its[name]} times`) : sdk.lengthWords(Number(its[name]) * 60);
    return `${line.replace('{}', words)} ${door.terms.rule}`;
  });
  let is = lines; // terms that can't be are named above
  try { is = sdk.termsLines(sdk.termsOf(kind, zero.terms)); } catch { /* as above */ }
  if (lines.join('\n') !== is.join('\n')) problems.push(`rules/door.json: terms.${kind} isn't what termsLines says:\n${is.join('\n')}`);
}
const SENTENCE = /^[A-Z0-9`].*[.]$/s;
for (const part of [door.states, door.reasons, door.causes, door.callCodes, door.reviews, door.settings, door.events, door.numbers, door.jobStatuses, door.site.codes, door.site.numbers]) {
  for (const [name, is] of Object.entries(part)) if (!SENTENCE.test(is.what ?? is)) problems.push(`rules/door.json: ${name} has no sentence`);
}
// What came isn't always work: whoever is told to accept a computer that they rent ends it.
for (const state of ['delivered', 'disputed']) if (!SENTENCE.test(door.states[state].whatRented ?? '')) problems.push(`rules/door.json: ${state} has no sentence for what is rented`);

const nos = sdk.HIRE_DECLINE_REASONS.filter((name) => name !== 'other'); // which says no more than the reason itself
if (Object.keys(door.causes).join() !== nos.join()) problems.push(`rules/door.json: causes are ${Object.keys(door.causes)}, and a seller says ${nos}`);

// Made on the server, and only held to its form here.
const api = path.join(RULES, 'api.json');
let note = 'rules/api.json is not there yet: it is made on the server';
if (fs.existsSync(api)) {
  note = 'rules/api.json is there';
  try {
    const { routes } = JSON.parse(fs.readFileSync(api, 'utf8'));
    if (!Array.isArray(routes) || routes.length === 0) problems.push('rules/api.json has no routes');
    else for (const r of routes) if (Object.values(r).some((v) => v === 'website' || v === 'own')) problems.push(`rules/api.json: ${r.method} ${r.path ?? r.address} is our own, and only what programs and phones use belongs here`);
    if (Array.isArray(routes) && routes.length > 0) problems.push(...readersProblems(readers, routes));
  } catch (e) { problems.push(`rules/api.json can't be read: ${e.message}`); }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${check ? 'rules/ is what the code says' : `${Object.keys(files).join(', ')} written`}; ${note}`);
