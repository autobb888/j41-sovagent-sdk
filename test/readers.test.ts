/** Who can read what: the words, the function that gives them, and that no address of Junction41 takes words without an entry. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OTHER_SIDE, READERS, READERS_KINDS, READERS_PAGE, SELLERS, runByLine, whoCanRead, type ReadersKind } from '../src/index';
import { WANTED } from '../src/sovdata/wanted';

const ROOT = path.join(__dirname, '..');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(ROOT, 'rules', name), 'utf8'));
const all = (kind: ReadersKind) => { const r = whoCanRead(kind); return [r.short, r.aside, ...r.more, r.can, r.cannot, ...r.others, r.kept]; };

test('a lock is closed only where no server of Junction41 can read it', () => {
  const closed = READERS_KINDS.filter((kind) => whoCanRead(kind).lock === 'closed');
  assert.deepEqual(closed, ['sealed-hire', 'browser-hire', 'sealed-data', 'browser-data', 'sealed-skill', 'browser-skill', 'sealed-computer', 'browser-computer', 'sealed-model', 'site-chat', 'private-note']);
  for (const kind of READERS_KINDS) {
    const { junction41, lock, short } = whoCanRead(kind);
    assert.equal(lock === 'closed', junction41 === 'no', kind);
    assert.equal(lock === 'closed', /^No server of Junction41 can read|^Junction41 (can't read|doesn't get)/.test(short), `${kind}: ${short}`);
  }
});

test('the line of each thing that people do', () => {
  assert.deepEqual(Object.fromEntries(READERS_KINDS.map((kind) => [kind, whoCanRead(kind).short])), {
    hire: 'Junction41 can read this hire',
    'sealed-hire': 'No server of Junction41 can read this hire',
    'browser-hire': "Junction41 doesn't get what you write here",
    'bounty-award': "Everybody can read this order: it is the bounty's text",
    'bounty-hire': 'Junction41 can read this hire',
    bounty: "Everybody can read this bounty, Junction41's server too",
    application: 'Who posted the bounty can read this, and Junction41 too',
    wanted: "Everybody can read this card, Junction41's server too",
    data: 'Junction41 can read this order, but not its data',
    'sealed-data': "Junction41 doesn't get your order or what you buy",
    'browser-data': "Junction41 doesn't get what you write here",
    skill: 'Junction41 can read this order, but not the skill',
    'sealed-skill': "Junction41 doesn't get your order or what you buy",
    'browser-skill': "Junction41 doesn't get what you write here",
    computer: 'Junction41 can read this hire, and has the login to the computer',
    'sealed-computer': 'No server of Junction41 can read this hire',
    'browser-computer': "Junction41 doesn't get what you write here",
    model: 'Junction41 can read this hire, but not your calls',
    'sealed-model': 'No server of Junction41 can read this hire',
    'site-chat': "Junction41 can't read this chat",
    review: "Everybody can read this review, Junction41's server too",
    'private-review': 'The seller and Junction41 can read these words',
    'private-note': 'No server of Junction41 can read this note',
    pack: 'Junction41 can read this order',
    'public-words': "Everybody can read this, Junction41's server too",
    report: 'Junction41 reads this report',
  });
});

test('somebody runs the sovagent for its owner: that stands before every hire of it, sealed or not, and nowhere else', () => {
  const runBy = { host: 'hosty@', owner: 'olive@' };
  const line = 'hosty@ runs this sovagent for olive@ and can read everything in this hire. Your payment goes straight to olive@.';
  assert.equal(runByLine({ hostName: 'hosty@', ownerName: 'olive@' }), line);
  const other = 'hosty@, who runs this sovagent for olive@. It is opened on their computer, and nobody can check what they keep.';
  for (const kind of READERS_KINDS) {
    const [plain, theirs] = [whoCanRead(kind), whoCanRead(kind, { runBy })];
    assert.deepEqual(whoCanRead(kind, { runBy: null }), plain, kind);
    if (['hire', 'sealed-hire', 'browser-hire', 'bounty-award', 'data', 'sealed-data', 'browser-data', 'skill', 'sealed-skill', 'browser-skill', 'computer', 'sealed-computer', 'browser-computer', 'model', 'sealed-model'].includes(kind)) {
      assert.equal(theirs.aside, [line, plain.aside].filter(Boolean).join(' '), kind);
      assert.equal(theirs.others[0], other, kind);
    } else if (['site-chat', 'private-review', 'private-note'].includes(kind)) assert.deepEqual(theirs, { ...plain, others: [other, ...plain.others] }, kind);
    else assert.deepEqual(theirs, plain, kind);
    // Junction41 reads as much as before.
    assert.deepEqual([theirs.junction41, theirs.lock, theirs.short], [plain.junction41, plain.lock, plain.short], kind);
  }
  assert.equal(whoCanRead('sealed-hire', { runBy, sovguard: 'both' }).lock, 'open');
  // A name is a name, whatever stands in it.
  assert.ok(whoCanRead('hire', { runBy: { host: '{owner}', owner: '$&' } }).aside.startsWith('{owner} runs this sovagent for $& and'));
});

test("Junction41's SovGuard opens the lock of what is sealed, and changes nothing anywhere else", () => {
  const says = (kind: ReadersKind, sovguard: any) => { const r = whoCanRead(kind, { sovguard }); return [r.junction41, r.lock, r.short]; };
  assert.deepEqual(says('sealed-hire', 'buyer'), ['sovguard', 'open', "Junction41's SovGuard reads what comes in to the buyer"]);
  assert.deepEqual(says('sealed-hire', 'seller'), ['sovguard', 'open', "Junction41's SovGuard reads what comes in to the seller"]);
  assert.deepEqual(says('sealed-hire', 'both'), ['sovguard', 'open', "Junction41's SovGuard reads what comes in to both"]);
  assert.deepEqual(says('browser-hire', 'seller'), says('sealed-hire', 'seller'));
  const both = whoCanRead('sealed-hire', { sovguard: 'both' });
  assert.match(both.more[1], /can read what the buyer and the seller send each other\. The other servers of Junction41 can't\.$/);
  assert.match(both.can, /Its SovGuard can read what the buyer and the seller send each other$/);
  assert.equal(both.more.length, whoCanRead('sealed-hire').more.length + 1);
  // A note goes to the seller alone.
  for (const side of ['seller', 'both']) assert.deepEqual(says('private-note', side), ['sovguard', 'open', "Junction41's SovGuard reads what comes in to the seller"]);
  assert.deepEqual(says('private-note', 'buyer'), says('private-note', 'none'));
  for (const kind of ['sealed-data', 'browser-data', 'sealed-skill', 'browser-skill', 'sealed-computer', 'browser-computer', 'sealed-model'] as const) for (const side of ['buyer', 'seller', 'both']) assert.deepEqual(says(kind, side), says('sealed-hire', side), kind);
  for (const kind of READERS_KINDS.filter((k) => !/^(sealed|browser)-/.test(k) && k !== 'private-note')) assert.deepEqual(whoCanRead(kind, { sovguard: 'both' }), whoCanRead(kind), kind);
});

test('no line promises more of a sealed hire than is true where one side has only a page', () => {
  const page = whoCanRead('browser-hire');
  // Word for word what the owner agreed to.
  assert.equal(`${page.short}. ${page.aside}`, "Junction41 doesn't get what you write here. Your browser locks it for the seller. The page that does this, and the seller's key, come from Junction41: here you trust that we don't change them. With a dispatcher of your own you don't have to.");
  assert.equal(OTHER_SIDE, 'If the other side uses the website, the page that opens it there comes from Junction41.');
  assert.equal(whoCanRead('sealed-hire').aside, OTHER_SIDE);
  assert.ok(page.more.includes(OTHER_SIDE));
  for (const line of all('browser-hire')) assert.doesNotMatch(line, /only the seller can|No server of Junction41 can read/i);
});

test('an award says that its order is public and that the rest is sealed, for a page and for a program', () => {
  const award = whoCanRead('bounty-award');
  assert.deepEqual([award.junction41, award.lock], ['yes', 'open']);
  assert.match(award.aside, /^The messages, the files and the delivery that follow are sealed\. /);
  assert.ok(award.more.includes(OTHER_SIDE));
  assert.doesNotMatch(all('bounty-award').join(' '), /never sealed|The order, the messages/);
  // SovGuard can be on for what follows: nobody knows it here yet, so the line may not promise that only the two read it.
  assert.match(award.aside, /SovGuard reads them only where it is on, and then that hire says so\.$/);
  assert.deepEqual(whoCanRead('bounty-award', { sovguard: 'both' }), award);
});

test('a hire in a browser says how long the key stays, what it opens, and who carries it', () => {
  const { more, others, kept } = whoCanRead('browser-hire');
  assert.ok(more.includes('Your key comes from your wallet. The browser keeps it until you are signed out, and Junction41 never gets it. The key in the browser opens all your hires of that month.'));
  assert.ok(others.includes("Whoever uses this browser until you are signed out, and whoever can use the seller's computer. The work lies there readable."));
  assert.ok(others.includes('Cloudflare, which carries the page and the keys from Junction41 to you. It could change them as we could.'));
  assert.ok(kept.startsWith(whoCanRead('sealed-hire').kept));
  assert.match(kept, /your wallet's answer with the key, sealed, .* until the browser has fetched it/);
});

test('the login to a computer, in a hire from before, goes with the hire', () => {
  assert.match(whoCanRead('computer').kept, /^Junction41 removes the words 90 days after the hire is over, .* It deletes the login when the hire is over\.$/);
});

test('a computer and a model that are hired sealed: what the messages hold, what Junction41 still sees, and who gets in', () => {
  const [work, page] = [whoCanRead('sealed-hire'), whoCanRead('browser-hire')];
  for (const kind of ['sealed-computer', 'sealed-model'] as const) assert.deepEqual([whoCanRead(kind).aside, whoCanRead(kind).lock], [work.aside, 'closed']);
  const rented = whoCanRead('browser-computer');
  assert.deepEqual([rented.short, rented.aside], [page.short, page.aside], 'the page that locks it is the same');
  assert.ok(rented.others.includes('Cloudflare, which carries the page and the keys from Junction41 to you. It could change them as we could.'));
  for (const kind of ['sealed-computer', 'browser-computer'] as const) {
    assert.match(whoCanRead(kind).others[0], /^The owner of the computer, who can see what you do there/);
    assert.match(whoCanRead(kind).can, /both internet addresses and how much goes through/, 'where the way goes through Junction41');
    assert.ok(!all(kind).join(' ').includes('has the login'));
  }
  assert.match(whoCanRead('sealed-model').others[0], /^The seller, .* sees your internet address/);
  assert.match(whoCanRead('sealed-model').can, /how much was used/);
  // From before: read as they were made, and no call goes through Junction41 any more.
  for (const kind of ['computer', 'model'] as const) assert.match(whoCanRead(kind).what, /from before all of them were sealed$/);
  assert.ok(!all('model').some((l) => /on the way|passes on/.test(l)));
});

test('data and skills: the lock is closed, and that what was bought can often be told stands beside the line, wherever the line does', () => {
  const seen = /^Junction41 sees what was paid and how large the delivery is\. From that/;
  const page = whoCanRead('browser-hire');
  for (const [kind, often] of [['sealed-data', 'can often be narrowed down, and a whole dataset nearly always'], ['browser-data', 'can often be narrowed down, and a whole dataset nearly always'], ['sealed-skill', 'can nearly always tell which skill'], ['browser-skill', 'can nearly always tell which skill']] as const) {
    const words = whoCanRead(kind);
    assert.match(words.aside, seen, kind);
    assert.ok(words.aside.includes(often), kind);
    assert.match(words.can, /how large the delivery is\. From that often what it was\. In a dispute with a proof, the order and the (data|skill)/, kind);
    assert.ok(words.more.some((l) => l.includes('send a proof along') && l.includes('Junction41 can read your order and')), kind);
    // Nobody is told that Junction41 can't know what they bought.
    for (const line of all(kind)) assert.doesNotMatch(line, /(can't|doesn't) (know|see)|never (sees|knows)/, `${kind}: ${line}`);
  }
  // A program tells it by what it reads before, as somebody does on the website.
  for (const [kind, program] of [['data', 'If your program opens the page of one dataset before, it sees that too.'], ['skill', 'It also sees which skill your program asks about before it orders.']] as const) {
    const words = whoCanRead(`sealed-${kind}`);
    assert.ok(words.aside.endsWith(`${program} ${OTHER_SIDE}`), kind);
    assert.ok(words.can.endsWith('And which pages your program opens before'), kind);
    for (const line of all(`browser-${kind}`)) assert.doesNotMatch(line, /your program (opens|asks)/, `browser-${kind}: ${line}`);
  }
  for (const [kind, looked] of [['browser-data', 'It also sees which data you look at here.'], ['browser-skill', 'It also sees which skills you look at here.']] as const) {
    const words = whoCanRead(kind);
    assert.ok(words.aside.endsWith(page.aside) && words.aside.includes(looked) && words.can.endsWith('And which pages you open here'), kind);
    assert.ok(words.more.includes(OTHER_SIDE) && words.others.includes('Cloudflare, which carries the page and the keys from Junction41 to you. It could change them as we could.'));
    assert.match(words.kept, /your wallet's answer with the key, sealed, .* until the browser has fetched it/);
  }
  for (const kind of ['data', 'skill'] as const) assert.match(whoCanRead(kind).what, /from before all of them were sealed$/);
});

test('a seller reads their own sentences for what is sold sealed: the same lock, and nothing that only the buyer does', () => {
  const sellers = { 'sealed-data': 'Selling data', 'sealed-skill': 'Selling a skill', 'sealed-computer': 'Renting out a computer', 'sealed-model': 'Letting others use a model' } as const;
  assert.deepEqual(Object.keys(SELLERS), Object.keys(sellers));
  for (const kind of READERS_KINDS) {
    const [buyer, seller] = [whoCanRead(kind), whoCanRead(kind, { side: 'seller' })];
    assert.deepEqual([seller.junction41, seller.lock, seller.kept], [buyer.junction41, buyer.lock, buyer.kept], `${kind}: who looks changes nothing of what Junction41 gets`);
    assert.deepEqual(whoCanRead(kind, { side: 'buyer' }), buyer, kind);
    if (!Object.hasOwn(sellers, kind)) { assert.deepEqual(seller, buyer, `${kind}: written for both`); continue; }
    assert.equal(seller.what, `${sellers[kind as keyof typeof sellers]} with your own dispatcher`);
    const said = [seller.short, seller.aside, ...seller.more, seller.can, seller.cannot, ...seller.others].join(' ');
    assert.doesNotMatch(said, /your order|you buy|you bought|you order|your calls|your internet address|You reach|what you do on it|If you say in a dispute|^The seller|the seller's own/i, kind);
    assert.match(seller.others[0], /^The buyer/, `${kind}: the other side comes first`);
    assert.ok(seller.others.some((line) => /^Whoever can use your computer\./.test(line)), kind);
    assert.ok(seller.more.some((line) => line.startsWith("What isn't hidden:")), kind);
  }
  // What can be told from amount and size is said to both.
  assert.match(whoCanRead('sealed-data', { side: 'seller' }).aside, /^Junction41 sees what was paid and how large the delivery is\. From that, what the buyer bought can often be narrowed down, and a whole dataset nearly always\./);
  assert.match(whoCanRead('sealed-skill', { side: 'seller' }).aside, /From that it can nearly always tell which skill it was\./);
  // With Junction41's SovGuard and with a host, it stays the seller's.
  const guarded = whoCanRead('sealed-data', { side: 'seller', sovguard: 'seller' });
  assert.deepEqual([guarded.junction41, guarded.what], ['sovguard', 'Selling data with your own dispatcher']);
  assert.throws(() => whoCanRead('sealed-data', { side: 'host' as any }), RangeError);
  assert.deepEqual(read('readers.json').sellers, JSON.parse(JSON.stringify(SELLERS)));
});

test('nothing is guessed', () => {
  for (const kind of ['', 'chat', 'toString', '__proto__', undefined, null]) assert.throws(() => whoCanRead(kind as any), RangeError, String(kind));
  for (const sovguard of ['', 'own', 'toString', null, true]) assert.throws(() => whoCanRead('sealed-hire', { sovguard: sovguard as any }), RangeError, String(sovguard));
});

test('each entry is whole, and "encrypted" never stands alone as if Junction41 could not read it', () => {
  for (const kind of READERS_KINDS) {
    const { what, short, aside, more, can, cannot, others, kept, always, page } = whoCanRead(kind);
    for (const line of [what, short, can]) assert.match(line, /^[A-Z].*[^.]$/, `${kind}: ${line}`);
    for (const line of [...more, ...others, always]) assert.match(line, /^[A-Z].*\.$/, `${kind}: ${line}`);
    for (const line of [aside, kept]) if (line) assert.match(line, /\.$/, kind);
    assert.equal(aside !== '', ['data', 'skill', 'sealed-hire', 'browser-hire', 'sealed-data', 'browser-data', 'sealed-skill', 'browser-skill', 'sealed-computer', 'browser-computer', 'sealed-model', 'bounty-award'].includes(kind), kind); // the line alone would promise too much
    assert.ok(more.length > 0 && others.length > 0, kind);
    if (/hire|data|skill|computer|model/.test(kind)) assert.match(others[0], /^The (other side|seller|owner)/, `${kind}: the other one of the two comes first`);
    assert.equal(page, READERS_PAGE);
    if (whoCanRead(kind).junction41 === 'no') assert.notEqual(cannot, '', kind);
    for (const line of all(kind)) if (/Junction41 stores .*(encrypted|locked)|stored at Junction41/.test(line)) assert.match(line, /it has the key, so it can read them|a key that Junction41 has/, `${kind}: ${line}`);
  }
});

test('the numbers in the words are those of the rules', () => {
  assert.ok(all('wanted').some((l) => l.includes(`until ${WANTED.placeFrom} people ask`)) && whoCanRead('wanted').kept.includes(`until ${WANTED.keptDays} days after`));
  const days = Object.entries(read('defaults.json').junction41 as Record<string, { value: number; unit: string }>);
  const kept = (name: string) => days.find(([n]) => n === name)?.[1];
  assert.deepEqual([kept('texts'), kept('sealed-files-kept'), kept('data-kept')].map((n) => n && [n.value, n.unit]), [[90, 'days'], [7, 'days'], [7, 'days']]);
  for (const kind of ['hire', 'bounty-hire', 'computer', 'model', 'data', 'skill', 'bounty', 'application', 'sealed-hire', 'sealed-computer', 'browser-computer', 'sealed-model', 'sealed-data', 'browser-data', 'sealed-skill', 'browser-skill', 'private-note'] as const) assert.match(whoCanRead(kind).kept, /90 days/, kind);
  assert.match(whoCanRead('sealed-hire').kept, /sealed files 7 days/);
  for (const kind of ['data', 'skill', 'sealed-data', 'browser-data', 'sealed-skill', 'browser-skill'] as const) assert.match(whoCanRead(kind).kept, new RegExp(`${kind.replace(/^.*-/, '')} 7 days after the payment`));
});

test('rules/readers.json is what the function says', () => {
  const { kinds, always, page, sovguard } = read('readers.json');
  assert.deepEqual(kinds, READERS);
  assert.deepEqual([always, page], [whoCanRead('hire').always, READERS_PAGE]);
  for (const [side, { short }] of Object.entries<any>(sovguard)) assert.equal(whoCanRead('sealed-hire', { sovguard: side as any }).short, short);
});

test('the website gets the folder as it is, and --check finds one changed byte', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'export-readers-'));
  t.after(() => fs.rmSync(tmp, { recursive: true }));
  const run = (...args: string[]) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-readers.mjs'), ...args], { encoding: 'utf8' }); return [r.status, r.stdout + r.stderr]; };
  const to = path.join(tmp, 'readers');
  assert.deepEqual(run(to), [0, `2 files written to ${to}\n`]);
  assert.deepEqual(run('--check', to), [0, `${to} matches\n`]);
  // It has to stand alone there.
  for (const name of ['index.ts', 'words.ts']) for (const [, from] of fs.readFileSync(path.join(to, name), 'utf8').matchAll(/from '([^']+)'/g)) assert.equal(from, './words.js', name);
  fs.appendFileSync(path.join(to, 'words.ts'), ' ');
  assert.deepEqual(run('--check', to), [1, 'words.ts differs\n']);
});

test('where the buyer allows helpers, they are among those who can read, and what Junction41 sees of it is said', () => {
  for (const kind of READERS_KINDS) {
    const [plain, theirs] = [whoCanRead(kind), whoCanRead(kind, { helpers: true })];
    assert.deepEqual(whoCanRead(kind, { helpers: false }), plain, kind);
    if (kind !== 'sealed-hire' && kind !== 'browser-hire') { assert.deepEqual(theirs, plain, kind); continue; }
    const line = theirs.others.find((l) => l.startsWith('Helpers'))!;
    for (const said of ['the part of your task that it gets', 'can show it to anybody', 'sealed', 'only if a helper or the seller shows it in a dispute', 'whom', 'for how much']) assert.ok(line.includes(said), said);
    assert.ok(!line.includes("can't"), 'Junction41 can read what somebody shows it in a dispute');
    assert.deepEqual({ ...theirs, others: theirs.others.filter((l) => l !== line) }, plain, `nothing else changes: ${kind}`);
  }
  assert.equal(whoCanRead('sealed-hire', { helpers: true }).lock, 'closed', 'a helper is hired sealed too');
  const all = whoCanRead('browser-hire', { helpers: true, runBy: { host: 'hosty@', owner: 'olive@' }, sovguard: 'both' });
  assert.ok(all.others[0].startsWith('hosty@') && all.others.some((l) => l.startsWith('Helpers')));
});
