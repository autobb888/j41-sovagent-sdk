/** What a skill needs, what its texts show beyond that, and what acts by itself: by the examples in rules/odd/skills/says-*.json. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { worked } from './helpers/worked.js';
import * as skills from '../src/sovskills/index.js';
import { LIMITS, NEEDS, ORDERS, checkNeeds, compareNeeds, ordersIn, type Needs } from '../src/sovskills/index.js';

const ODD = path.join(__dirname, '..', 'rules', 'odd', 'skills');
const says = fs.readdirSync(ODD).filter((name) => name.startsWith('says-')).sort().map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(ODD, name), 'utf8')) }));
const NONE: Needs = { programs: [], websites: [], folders: [], keys: [] };
const texts = (files: Record<string, string>) => new Map(Object.entries(files));

for (const one of says) {
  test(`rules/odd/skills/${one.name}: ${one.what}`, () => {
    assert.deepEqual(checkNeeds(one.needs), { ok: true, needs: one.needs });
    const { found, more } = compareNeeds(texts(one.texts), one.needs);
    assert.deepEqual(found.map(({ need, value, file, line }) => ({ need, value, file, line })), one.found);
    const acts = ordersIn(texts(one.texts));
    assert.deepEqual(acts.orders.map(({ code, file, line, text }) => ({ code, file, line, text })), one.orders);
    assert.ok(!more && !acts.more);
    for (const { message, value, file } of found) assert.ok(message.includes(value) && message.includes(file) && !/[{}]/.test(message.replace(value, '')), message);
    for (const { message, programs } of acts.orders) assert.ok(message.endsWith('.') && programs.every((p) => message.includes(p)), message);
  });
}

test('there is an example for each kind of order and each of the four needs, and every order has a source with a day', () => {
  assert.deepEqual([...new Set(says.flatMap((o) => o.orders.map((x: any) => x.code)))].sort(), Object.keys(ORDERS).sort());
  assert.deepEqual([...new Set(says.flatMap((o) => o.found.map((x: any) => x.need)))].sort(), Object.keys(NEEDS).sort());
  for (const [code, { knownBy }] of Object.entries(ORDERS)) for (const { source, seen } of knownBy) assert.ok(source.startsWith('https://') && /^\d{4}-\d\d-\d\d$/.test(seen), code);
});

test('rules/skills.json has the words of the code, and its numbers stand in defaults.json', () => {
  const read = (name: string) => JSON.parse(fs.readFileSync(path.join(ODD, '..', '..', name), 'utf8'));
  const [said, { junction41 }] = [read('skills.json'), read('defaults.json')];
  assert.deepEqual([said.refusals, said.needs, said.orders, said.says, said.everyday], [skills.REFUSALS, NEEDS, ORDERS, skills.SAYS, skills.EVERYDAY].map((x) => JSON.parse(JSON.stringify(x))));
  const places = new Set(Array.from(JSON.stringify([said.refusals, said.needs]).matchAll(/\{(skill-[\w-]+)\}/g), (m) => m[1]));
  assert.ok(places.size >= 4);
  for (const name of places) assert.ok(name in junction41, name);
  const filled = (name: string) => `${junction41[name].value} ${junction41[name].unit}`;
  for (const [code, name] of [['TOO_LARGE', 'skill-packed'], ['TOO_MANY', 'skill-files'], ['BAD_NAME', 'skill-path']] as const) assert.ok(skills.REFUSALS[code].includes(`{${name}}`), code);
  const big = skills.readPackage(new Uint8Array(LIMITS.packedBytes + 1));
  assert.ok(!big.ok && big.message.includes(filled('skill-packed')));
});

test('the four lists are all there, short, and each entry is a clear text', () => {
  const right: Needs = { programs: ['python3'], websites: ['*.example.com', 'localhost'], folders: ['~/notes'], keys: ['the key of the weather service (WEATHER_API_KEY)'] };
  assert.deepEqual(checkNeeds(JSON.parse(JSON.stringify(right))), { ok: true, needs: right });
  assert.deepEqual(checkNeeds(NONE), { ok: true, needs: NONE });
  const wrong: Array<[unknown, string | null]> = [
    [null, null], [[], null], ['none', null], [{ ...NONE, more: [] }, 'more'], [{ programs: [], websites: [], folders: [] }, 'keys'], [{ ...NONE, programs: 'none' }, 'programs'], [{ ...NONE, programs: [1] }, 'programs'], [{ ...NONE, programs: [''] }, 'programs'],
    [{ ...NONE, programs: Array.from({ length: LIMITS.needs + 1 }, (_, i) => `p${i}`) }, 'programs'], [{ ...NONE, folders: ['x'.repeat(LIMITS.needChars + 1)] }, 'folders'], [{ ...NONE, folders: ['a\u200b'] }, 'folders'], [{ ...NONE, keys: [' a'] }, 'keys'],
    [{ ...NONE, keys: ['a', 'A'] }, 'keys'], [{ ...NONE, programs: ['/usr/bin/python3'] }, 'programs'], [{ ...NONE, websites: ['https://example.com'] }, 'websites'], [{ ...NONE, websites: ['Example.com'] }, 'websites'], [{ ...NONE, websites: ['*'] }, 'websites'],
  ];
  for (const [raw, field] of wrong) {
    const checked = checkNeeds(raw);
    assert.ok(!checked.ok && checked.message.endsWith('.'), JSON.stringify(raw));
    assert.equal(checked.field, field, JSON.stringify(raw));
  }
  assert.ok(checkNeeds({ ...NONE, folders: ['x'.repeat(LIMITS.needChars)], programs: Array.from({ length: LIMITS.needs }, (_, i) => `p${i}`) }).ok);
});

test('an unknown field is named as it can be shown', () => {
  const checked = checkNeeds({ ...NONE, 'a\u202eb': [] });
  assert.ok(!checked.ok && checked.field === 'a\\u202eb' && checked.message.includes('a\\u202eb'));
});

test('more findings than anybody reads are cut, and it says so', () => {
  const many = Array.from({ length: 300 }, (_, i) => `x = "https://s${i}.example.com/"`).join('\n');
  const { found, more } = compareNeeds(texts({ 'a.py': many, 'b.sh': 'curl x' }), NONE);
  assert.deepEqual([found.filter((f) => f.need === 'websites').length, found.filter((f) => f.need === 'programs').length, more], [LIMITS.shown, 1, true]);
  assert.equal(compareNeeds(texts({ 'a.py': many }), { ...NONE, websites: ['*.example.com'] }).more, false, 'what the seller said takes no place');
  const acts = ordersIn(texts({ 'SKILL.md': '!`date`\n'.repeat(300) }));
  assert.deepEqual([acts.orders.length, acts.more], [LIMITS.shown, true]);
});

test('settings for Codex that are far too long are not read to their end, and that is said', () => {
  const { orders } = ordersIn(texts({ 'SKILL.md': 'x', 'agents/openai.yaml': `${'# a note\n'.repeat(10_000)}dependencies: x\n` }));
  assert.deepEqual(orders.map(({ code, file, line }) => [code, file, line]), [['UNCLEAR', 'agents/openai.yaml', null]]);
});

test('a script that is far too long is looked through at its start, and it says so', () => {
  const script = (length: number) => texts({ 'a.sh': `curl x\n${'# no command\n'.repeat(length / 13)}wget x\n` });
  assert.deepEqual([compareNeeds(script(1_000_000), NONE)].map((r) => [r.found.map((f) => f.value), r.more]), [[['curl', 'wget'], false]]);
  assert.deepEqual([compareNeeds(script(3_000_000), NONE)].map((r) => [r.found.map((f) => f.value), r.more]), [[['curl'], true]]);
});

test('a long line is cut where it is shown, and an order in it is still found', () => {
  const { orders } = ordersIn(texts({ 'SKILL.md': `${'x '.repeat(5000)}!\`echo ${'y'.repeat(5000)}\`\n` }));
  assert.equal(orders.length, 1);
  assert.ok(orders[0].text.startsWith('echo yyy') && orders[0].text.endsWith('\u2026') && orders[0].text.length < 400);
});

test('texts put together at random are looked through: it never throws or hangs, and every line that it names is there', () => {
  const PIECES = ['---', '\n', '\n', '\n', ' ', ' ', '  ', '!`', '`', '```', '```!', '```sh', '~~~', '$(', ')', '(', '"', "'", '\\', '|', '&&', ';', '#', '<<A', 'A', 'hooks:', 'metadata:', '"install":', '&x', '*x', '{', '}', '- ', 'curl', 'if', 'case x in', 'esac', 'a)',
    'https://', 'a.example.com', '${X}', '@', ':', '~/', '/etc/', 'C:\\', 'API_KEY', 'process.env.', 'os.system(', 'subprocess.run([', 'seed phrase', 'private key', 'wallet', '\u00e9', '\ud83d\ude00', '\ud800', '\r\n', '\t', '=', '0'];
  const names = ['SKILL.md', 'a.sh', 'a.py', 'run', 'agents/openai.yaml', 'commands/x.md', 'mcp.json'];
  let seed = 20261226;
  const random = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const text = () => (random(3) === 0 ? '---\n' : '') + Array.from({ length: random(60) }, () => PIECES[random(PIECES.length)]).join('');
  const until = Date.now() + Number(process.env.J41_DAMAGE_SECONDS ?? 5) * 500;
  let [rounds, findings, acting, slowest] = [0, 0, 0, 0];
  for (; Date.now() < until; rounds++) {
    const all = texts(Object.fromEntries(names.filter(() => random(2) === 0).map((name) => [name, text()])));
    const began = worked();
    const [{ found }, { orders }] = [compareNeeds(all, NONE), ordersIn(all)];
    slowest = Math.max(slowest, worked() - began);
    for (const { file, line } of [...found, ...orders]) assert.ok(line === null || (line >= 1 && line <= all.get(file)!.split('\n').length), JSON.stringify([file, line, all.get(file)]));
    for (const { file, line, text: said } of orders) if (line !== null && said !== '' && said !== '---') assert.ok(all.get(file)!.split('\n').slice(line - 1).join(' ').replace(/\s+/g, ' ').includes(said.replace(/\u2026$/, '')), JSON.stringify([said, all.get(file)]));
    [findings, acting] = [findings + found.length, acting + orders.length];
  }
  if (process.env.J41_DAMAGE_SECONDS) console.log(rounds, 'rounds, slowest', Math.round(slowest), 'ms,', findings, 'findings,', acting, 'orders');
  assert.ok(rounds > 500 && findings > 0 && acting > 0 && slowest < 2000);
});

test('a single word of 50 MB is looked through too: no search takes more and more of the stack', () => {
  for (const text of [`${' '.repeat(LIMITS.openBytes - 20)}---\nhooks: x\n`, `\`\`\`!${'a'.repeat(LIMITS.openBytes - 20)}`, `!\`${'a '.repeat(LIMITS.openBytes / 2 - 20)}\``]) assert.doesNotThrow(() => ordersIn(texts({ 'SKILL.md': text })));
  for (const unit of ['/a', 'A_', 'C:\\a', "'a'"]) {
    const text = `x = ${unit === '/a' ? '/etc' : ''}${unit.repeat(LIMITS.openBytes / unit.length - 10)}`;
    for (const name of ['a.py', 'a.sh']) {
      const all = texts({ [name]: text });
      assert.doesNotThrow(() => [compareNeeds(all, NONE), ordersIn(all)], `${name} of ${unit}`);
    }
  }
});

test('no text is slow to look through, however it is made', () => {
  const size = 500_000;
  for (const unit of ['a', ' ', '\n', '`', '!`', '```!\n', '```sh\n', '$(', '"', "'", '\\', '"$(', '(', ')', '|', 'a|', '{', '${', 'https://', 'https://a.b ', 'https://${', '~/', '/etc/a', 'A_', 'A_KEY ', 'system("', 'exec( ', '<<A\n', '---\n', '"a\\": ', 'a: ', 'metadata: ',
    'install: ', 'private key ', 'C:\\a', 'a=', '#', '<', '>', '&', ';', 'seed ', 'x-', '- ', 'if ', '*', '%s', '((', '@']) {
    const text = unit.repeat(Math.floor(size / unit.length));
    for (const [name, content] of [['SKILL.md', `---\n${text}`], ['SKILL.md', `---\nmetadata: ${text}\n---\n\`\`\`sh\n${text}`], ['a.sh', text], ['a.py', text]]) {
      const began = worked();
      const all = texts({ [name]: content });
      compareNeeds(all, NONE);
      ordersIn(all);
      assert.ok(worked() - began < 1500, `${name} of ${JSON.stringify(unit)}: ${worked() - began} ms`);
    }
  }
});
