/** Brands: what stands on the VerusIDs, whose signature a link needs, and which links count. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as sdk from '../src/index.js';
import {
  BRAND_CHECK_LASTS, BRAND_LINK_NONE, BRAND_PROFILE_MAX_BYTES, BrandError, blockOfSignature, brandCheckedSigned, brandLinkSigned, buildBrandCheckedText, buildBrandLinkText, endedAt, endedIn, generateKeypair, linkCounts, linksIn, localKeyHolder, readBrandChecked,
  readBrandEnded, readBrandLink, readBrandProfile, signBrandLink, signMessage, writeBrandChecked, writeBrandEnded, writeBrandLink, writeBrandProfile, type BrandChecked, type BrandLink, type BrandProfile, type LinkTime,
} from '../src/index.js';
import { KEY_ROWS } from '../src/keys/index.js';

const ROOT = path.join(__dirname, '..');
const hex = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value), 'utf8').toString('hex');
const MAIN = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const OTHER_MAIN = 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z';
const MEMBER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const [A, B, C, OLD] = [0, 1, 2, 3].map(() => generateKeypair('verustest'));
const holders = (...list: Array<{ wif: string }>) => list.map((k) => localKeyHolder(k.wif, 'verustest'));
const keysOf = (iaddress: string, list: Array<{ address: string }>, minimumSignatures = 1, more = {}) => ({ iaddress, primaryAddresses: list.map((k) => k.address), minimumSignatures, ...more });

test('the four keys add up on the chain, and the two for links are written', () => {
  const rows = KEY_ROWS.filter((row) => row.name.startsWith('brand.'));
  assert.deepEqual(rows.map((row) => [row.name, row.values, row.used]), [['profile', false], ['link', true], ['ended', true], ['checked', false]].map(([name, used]) => [`brand.${name}`, 'many', used]));
});

test('the text names the network and both accounts, and never an account with itself', () => {
  assert.equal(buildBrandLinkText({ network: 'verustest', brand: MAIN, member: MEMBER }),
    `J41-BRAND-LINK|v:1|Net:verustest|Brand:${MAIN}|Member:${MEMBER}|Both accounts belong to one owner, and hires between them count for no rating.`);
  for (const [field, wrong] of [['network', { network: 'test' }], ['brand', { brand: 'main@' }], ['member', { member: 'i1' }], ['member', { member: MAIN }]] as const) {
    assert.throws(() => buildBrandLinkText({ network: 'verustest', brand: MAIN, member: MEMBER, ...wrong } as never), (e: BrandError) => e instanceof BrandError && e.field === field);
  }
});

test('a link is signed by as many keys as the main account asks for, and counts only for this member', async () => {
  const link = async (...list: Array<{ wif: string }>) => {
    const read = readBrandLink(writeBrandLink(await signBrandLink({ brand: MAIN, member: MEMBER, height: 1390000, keyHolders: holders(...list) })));
    assert.ok(read.ok && read.value);
    assert.equal(read.value.height, 1390000);
    return read.value;
  };
  const says = (l: BrandLink & { height: number }, keys: ReturnType<typeof keysOf>, more = {}) => {
    const said = brandLinkSigned({ link: l, member: MEMBER, keys, network: 'verustest', ...more });
    return said.ok ? 'ok' : said.why;
  };
  const one = await link(A);
  const two = await link(A, C);
  assert.equal(says(one, keysOf(MAIN, [A])), 'ok');
  assert.equal(says(one, keysOf(MAIN, [A, B, C], 2)), 'TOO_FEW_KEYS');
  assert.equal(says(two, keysOf(MAIN, [A, B, C], 2)), 'ok');
  assert.equal(says(two, keysOf(MAIN, [B, C], 2)), 'TOO_FEW_KEYS', 'A is no key of it any more');
  assert.equal(says(one, keysOf(MAIN, [B])), 'TOO_FEW_KEYS');
  assert.equal(says(one, keysOf(OTHER_MAIN, [A])), 'WRONG_IDENTITY');
  assert.equal(says(one, keysOf(MAIN, [A], 1, { isRevoked: true })), 'REVOKED');
  assert.equal(says(one, keysOf(MAIN, [A]), { member: OTHER_MAIN }), 'TOO_FEW_KEYS');
  assert.equal(says({ ...one, brand: OTHER_MAIN }, keysOf(OTHER_MAIN, [A])), 'TOO_FEW_KEYS', 'signed for another main account with the same key');
  assert.equal(says({ ...one, height: 1390001 }, keysOf(MAIN, [A])), 'WRONG_HEIGHT');
  assert.equal(says(one, keysOf(MAIN, [A], 1, { readAt: 5000 }), { now: 5100 }), 'ok');
  assert.equal(says(one, keysOf(MAIN, [A], 1, { readAt: 4000 }), { now: 5100 }), 'KEYS_OLD', 'before it is written, with the keys of now');
  await assert.rejects(signBrandLink({ brand: MAIN, member: MEMBER, height: 5, keyHolders: [] }));
});

test('the block comes from the signature, and one that is no signature of a whole VerusID is refused', async () => {
  const { signature } = await signBrandLink({ brand: MAIN, member: MEMBER, height: 0x01020304, keyHolders: holders(A) });
  const node = 'AVW+FAACQR8GkBLBVGmkvnGb94oHoQUYaMfPYim0N+B+71BQNxoTUwz3/f+Fm8jHXKLStnYz2iY7hIplhExgsEYjzPEqC76dQSB9NtFNuChmCkCcN2IiwTMiJ8OX0hXJoSU5Azk5U8iPLVjegeMReVPufy909xW/D5r0phZAx2O+UUSyQI5E0kOO';
  assert.equal(blockOfSignature(signature, 'signdata'), 0x01020304);
  assert.equal(blockOfSignature(node, 'signmessage'), 1359445);
  const bytes = Buffer.from(signature, 'base64');
  const but = (at: number, value: number) => { const b = Buffer.from(bytes); b[at] = value; return b.toString('base64'); };
  const wrong: Array<[string, unknown]> = [
    ['a single key', signMessage(A.wif, 'x')], ['the other form', node], ['version 3', but(0, 3)], ['another hash', but(1, 1)], ['nobody signed', but(6, 0)], ['two said, one there', but(6, 2)], ['another length', but(7, 64)],
    ['a key that is not compressed', but(8, 27)], ['one byte more', Buffer.concat([bytes, Buffer.from([0])]).toString('base64')], ['one byte less', bytes.subarray(0, -1).toString('base64')], ['a phone\'s mark', `dp1:${signature}`],
    ['no = at the end', signature.replace(/=+$/, '')], ['a line end', `${signature}\n`], ['nothing', ''], ['no text', 5],
    ['a head without a signature', Buffer.concat([bytes.subarray(0, 6), Buffer.from([0])]).toString('base64')], ['the same bytes written otherwise', signature.replace(/([A-Za-z0-9+/])==$/, (_all, c: string) => `${String.fromCharCode(c.charCodeAt(0) + 1)}==`)],
  ];
  for (const [what, s] of wrong) assert.equal(blockOfSignature(s, 'signdata'), null, what);
  assert.equal(readBrandLink(hex({ v: 1, brand: MAIN, signature: node, form: 'signdata' })).ok, false);
});

test('the value of a link: read as it was written, closed to anything else', async () => {
  const link = await signBrandLink({ brand: MAIN, member: MEMBER, height: 700, keyHolders: holders(A) });
  const written = writeBrandLink({ form: link.form, signature: link.signature, brand: link.brand, v: 1 });
  assert.equal(Buffer.from(written, 'hex').toString(), `{"v":1,"brand":"${MAIN}","signature":"${link.signature}","form":"signdata"}`);
  assert.deepEqual(readBrandLink(written), { ok: true, value: { ...link, height: 700 }, unknown: [] });
  assert.equal(BRAND_LINK_NONE, hex('null'));
  assert.deepEqual(readBrandLink(BRAND_LINK_NONE), { ok: true, value: null, unknown: [] });
  assert.deepEqual(readBrandLink(hex({ ...link, more: 1 })), { ok: true, value: { ...link, more: 1, height: 700 }, unknown: ['more'] });
  const wrong: Array<[string, string]> = [
    ['form', hex(` ${JSON.stringify(link)}`)], ['form', 'zz'], ['form', hex('[]')], ['v', hex({ ...link, v: 2 })], ['brand', hex({ ...link, brand: 'main@' })], ['form', hex({ ...link, form: 'dp1' })],
    ['signature', hex({ ...link, signature: 'AAAA' })], ['size', hex({ ...link, more: 'x'.repeat(5000) })],
  ];
  for (const [field, value] of wrong) assert.deepEqual(readBrandLink(value), { ok: false, field });
  assert.throws(() => writeBrandLink({ ...link, signature: signMessage(A.wif, 'x') }), BrandError);
});

test('the page of a brand: 1,500 bytes, only https, no hidden characters', () => {
  const full: BrandProfile = {
    v: 1, name: 'My brand', tagline: 'Data and pages', about: 'Two lines.\nOf text.', logo: { url: 'https://example.org/logo.png', sha256: 'ab'.repeat(32) }, website: 'https://example.org', contact: 'mail@example.org',
    links: [{ kind: 'code', url: 'https://example.org/code?a=1#b' }], languages: ['en', 'pt-BR'], featured: [MEMBER],
  };
  assert.deepEqual(readBrandProfile(writeBrandProfile(full)), { ok: true, value: full, unknown: [] });
  assert.deepEqual(readBrandProfile(writeBrandProfile({ v: 1, name: 'A' })), { ok: true, value: { v: 1, name: 'A' }, unknown: [] });
  const wrong: Array<[string, object]> = [
    ['name', { name: '' }], ['name', { name: 'x'.repeat(65) }], ['name', { name: 'a\u202eb' }], ['name', { name: '\u200b' }], ['tagline', { tagline: 'a\nb' }], ['website', { website: 'http://example.org' }],
    ['website', { website: 'https://me@example.org' }], ['website', { website: 'https://example.org/a b' }], ['website', { website: 'https://localhost' }], ['website', { website: 'https://127.0.0.1' }], ['logo.url', { logo: { url: 'javascript:alert(1)', sha256: 'ab'.repeat(32) } }],
    ['links[0].url', { links: [{ kind: 'x', url: 'ftp://example.org' }] }], ['links', { links: Array(9).fill({ kind: 'x', url: 'https://example.org' }) }], ['languages[1]', { languages: ['en', 'en'] }],
    ['featured[0]', { featured: ['member@'] }], ['featured[1]', { featured: [MEMBER, MEMBER] }], ['v', { v: 2 }], ['size', { about: 'é'.repeat(800) }],
  ];
  for (const [field, more] of wrong) {
    assert.deepEqual(readBrandProfile(hex({ v: 1, name: 'A', ...more })), { ok: false, field }, JSON.stringify(more));
    assert.throws(() => writeBrandProfile({ v: 1, name: 'A', ...more } as never), (e: BrandError) => e.field === field, JSON.stringify(more));
  }
  const bytes = (n: number) => hex({ v: 1, name: 'A', about: 'x'.repeat(n) });
  const most = BRAND_PROFILE_MAX_BYTES - bytes(0).length / 2;
  assert.equal(readBrandProfile(bytes(most)).ok, true);
  assert.equal(readBrandProfile(bytes(most + 1)).ok, false);
});

test('what was ended and what was checked', () => {
  const both = { v: 1 as const, linksFrom: 900, ended: [{ member: MEMBER, height: 950 }] };
  assert.deepEqual(readBrandEnded(writeBrandEnded(both)), { ok: true, value: both, unknown: [] });
  for (const wrong of [{ v: 1 }, { v: 1, ended: [] }, { v: 1, linksFrom: 0 }, { v: 1, ended: [{ member: MEMBER }] }, { v: 1, ended: [{ member: 'x@', height: 5 }] }, { v: 1, linksFrom: '900' }]) assert.equal(readBrandEnded(hex(wrong)).ok, false, JSON.stringify(wrong));
});

test('what Junction41 looked at: for this brand alone, for a year at most, and signed with its keys of that block', async () => {
  const website = 'https://shop.example';
  const text = (more = {}) => buildBrandCheckedText({ network: 'verustest', brand: MAIN, until: 1900000, ...more });
  assert.equal(text(), `J41-BRAND-CHECKED|v:1|Net:verustest|Brand:${MAIN}|Website:none|Until:1900000|Junction41 looked at who holds this VerusID, not at how good its work is.`);
  assert.equal(text({ website }), text().replace('none', website));
  for (const [field, wrong] of [['network', { network: 'x' }], ['brand', { brand: 'main@' }], ['until', { until: 0 }], ['until', { until: '5' }],
    ...['http://shop.example', 'https://shop.example/', 'https://shop.example/a|Until:5', 'https://SHOP.example', 'https://10.0.0.1', 'https://a@shop.example', 'shop.example'].map((w) => ['website', { website: w }] as const)] as const) {
    assert.throws(() => text(wrong), (e: BrandError) => e instanceof BrandError && e.field === field, JSON.stringify(wrong));
  }

  const signed = async (over: { brand?: string; website?: string; until?: number } = {}, height = 1400000): Promise<BrandChecked> => {
    const until = over.until ?? 1900000;
    const datahashHex = createHash('sha256').update(buildBrandCheckedText({ network: 'verustest', brand: over.brand ?? MAIN, website: over.website, until })).digest('hex');
    const signature = await holders(A)[0].signDatahash({ signerIAddress: OTHER_MAIN, datahashHex, blockHeight: height });
    return { v: 1, by: OTHER_MAIN, ...(over.website ? { website: over.website } : {}), height, until, signature };
  };
  const checked = await signed({ website });
  const read = readBrandChecked(writeBrandChecked(checked));
  assert.deepEqual(read, { ok: true, value: checked, unknown: [] });
  for (const wrong of [{ until: null }, { until: 1400000 }, { until: 1400000 + BRAND_CHECK_LASTS + 1 }, { height: 1400001 }, { signature: 'AAAA' }, { website: 'https://shop.example/x' }, { by: 'x@' }]) {
    assert.equal(readBrandChecked(hex({ ...checked, ...wrong })).ok, false, JSON.stringify(wrong));
  }
  const says = (c: BrandChecked, more: Partial<Parameters<typeof brandCheckedSigned>[0]> = {}) => {
    const said = brandCheckedSigned({ checked: c, brand: MAIN, junction41: OTHER_MAIN, keys: keysOf(OTHER_MAIN, [A]), network: 'verustest', ...more });
    return said.ok ? 'ok' : said.why;
  };
  assert.equal(says(checked), 'ok');
  assert.equal(says(await signed()), 'ok');
  assert.equal(says(checked, { brand: MEMBER }), 'TOO_FEW_KEYS', 'copied by another brand');
  assert.equal(says({ ...checked, until: 1900001 }), 'TOO_FEW_KEYS', 'made longer');
  assert.equal(says({ ...checked, website: 'https://other.example' }), 'TOO_FEW_KEYS', 'for another website');
  assert.equal(says(checked, { keys: keysOf(OTHER_MAIN, [B]) }), 'TOO_FEW_KEYS');
  assert.equal(says({ ...checked, by: MEMBER }), 'WRONG_IDENTITY', 'somebody else checked');
  assert.equal(says(checked, { junction41: MEMBER, keys: keysOf(MEMBER, [A]) }), 'WRONG_IDENTITY');
});

// ── Which links count ────────────────────────────────────────────────────────

/** A link whose signature names this block. Nobody looks at whose signature it is: that is brandLinkSigned. */
function linkValue(height: number, brand = MAIN, mark = 1): string {
  const head = Buffer.from([2, 5, 0, 0, 0, 0, 1, 65, 31]);
  head.writeUInt32LE(height, 2);
  return writeBrandLink({ v: 1, brand, signature: Buffer.concat([head, Buffer.alloc(64, mark)]).toString('base64'), form: 'signdata' });
}
const said = (times: LinkTime[]) => times.map((t) => [t.link.brand === MAIN ? 'main' : t.link.brand === OTHER_MAIN ? 'other' : 'self', t.link.height, t.first, t.over, t.dead]);
const at = (height: number, value: string) => ({ height, value });
const none = BRAND_LINK_NONE;

test('a link stands from its first block until the member writes something else', () => {
  assert.deepEqual(linksIn(MEMBER, []), { times: [], hasLink: false });
  assert.deepEqual(said(linksIn(MEMBER, [at(110, linkValue(100))]).times), [['main', 100, 110, null, null]]);
  assert.deepEqual(said(linksIn(MEMBER, [at(300, linkValue(100)), at(110, linkValue(100)), at(200, linkValue(100))]).times), [['main', 100, 110, null, null]], 'written again it is the same link, whatever the order of the values');
  for (const [what, value] of [['null', none], ['something unreadable', hex('{"v":2}')], ['bytes', 'ff00'], ['a word', hex('"left"')]] as const) {
    assert.deepEqual(said(linksIn(MEMBER, [at(110, linkValue(100)), at(200, value)]).times), [['main', 100, 110, 200, null]], what);
    assert.equal(linksIn(MEMBER, [at(110, linkValue(100)), at(200, value)]).hasLink, false, what);
  }
  assert.deepEqual(said(linksIn(MEMBER, [at(110, linkValue(100)), at(200, linkValue(190, OTHER_MAIN))]).times), [['main', 100, 110, 200, null], ['other', 190, 200, null, null]]);
  assert.deepEqual(said(linksIn(MEMBER, [at(110, linkValue(100)), at(110, none)]).times), [['main', 100, 110, 110, null]], 'it comes and goes within one block');
});

test('what is over never comes back, and a new signature has to name a later block', () => {
  const again = (value: string) => said(linksIn(MEMBER, [at(110, linkValue(100)), at(200, none), at(210, value)]).times)[1];
  assert.deepEqual(again(linkValue(100)), ['main', 100, 210, null, 'again']);
  assert.deepEqual(again(linkValue(100, MAIN, 2)), ['main', 100, 210, null, 'again'], 'the same signature written otherwise');
  assert.deepEqual(again(linkValue(99)), ['main', 99, 210, null, 'again']);
  assert.deepEqual(again(linkValue(205)), ['main', 205, 210, null, null]);
  assert.deepEqual(again(linkValue(100, OTHER_MAIN)), ['other', 100, 210, null, null], 'another main account has its own signature');
  const times = linksIn(MEMBER, [at(110, linkValue(100)), at(200, linkValue(190, OTHER_MAIN)), at(300, linkValue(100)), at(400, linkValue(390))]).times;
  assert.deepEqual(said(times), [['main', 100, 110, 200, null], ['other', 190, 200, 300, null], ['main', 100, 300, 400, 'again'], ['main', 390, 400, null, null]], 'A to B to A');
});

test('the first block is within a day of the block that the signature names', () => {
  const first = (height: number) => said(linksIn(MEMBER, [at(height, linkValue(1000))]).times);
  assert.deepEqual(first(999), [], 'before it, it is worth nothing');
  assert.equal(linksIn(MEMBER, [at(999, linkValue(1000))]).hasLink, true);
  assert.deepEqual(first(1000), [['main', 1000, 1000, null, null]]);
  assert.deepEqual(first(2440), [['main', 1000, 2440, null, null]]);
  assert.deepEqual(first(2441), [['main', 1000, 2441, null, 'late']]);
  assert.deepEqual(said(linksIn(MEMBER, [at(999, linkValue(1000)), at(1005, linkValue(1000))]).times), [['main', 1000, 1005, null, null]]);
  assert.deepEqual(said(linksIn(MEMBER, [at(1005, linkValue(1000, MEMBER))]).times), [['self', 1000, 1005, null, 'self']]);
});

test('read in parts it is the same as read at once', () => {
  const values = [at(110, linkValue(100)), at(150, linkValue(100)), at(200, none), at(210, linkValue(100)), at(250, linkValue(240, OTHER_MAIN)), at(300, hex('5')), at(310, linkValue(305)), at(310, linkValue(306))];
  const whole = linksIn(MEMBER, values);
  assert.equal(whole.times.length, 5);
  for (let cut = 0; cut <= values.length; cut++) {
    const before = linksIn(MEMBER, values.slice(0, cut));
    const kept = JSON.stringify(before);
    assert.deepEqual(linksIn(MEMBER, values.slice(cut), before), whole, String(cut));
    assert.equal(JSON.stringify(before), kept, 'what was given isn\'t changed');
  }
  assert.throws(() => linksIn(MEMBER, [{ value: none } as never]));
});

test('what the main account ended adds up, and a block of the future ends nothing', () => {
  const ended = endedIn([
    at(500, writeBrandEnded({ v: 1, ended: [{ member: MEMBER, height: 400 }, { member: OTHER_MAIN, height: 501 }] })), at(600, writeBrandEnded({ v: 1, linksFrom: 300 })), at(650, writeBrandEnded({ v: 1, linksFrom: 651 })), at(700, hex('{}')),
    at(710, writeBrandEnded({ v: 1, ended: [{ member: MEMBER, height: 200 }] })), at(720, writeBrandEnded({ v: 1, linksFrom: 720 })),
  ]);
  assert.deepEqual(ended, [{ member: MEMBER, height: 400, at: 500 }, { member: null, height: 299, at: 600 }, { member: MEMBER, height: 200, at: 710 }, { member: null, height: 719, at: 720 }]);
  assert.equal(endedAt(ended, MEMBER, 400), 500);
  assert.equal(endedAt(ended, MEMBER, 401), 720);
  assert.equal(endedAt(ended, MEMBER, 720), null);
  assert.equal(endedAt(ended, OTHER_MAIN, 299), 600);
  assert.equal(endedAt(ended, OTHER_MAIN, 300), 720);
});

test('each line of the rule by itself', () => {
  const [time] = linksIn(MEMBER, [at(110, linkValue(100))]).times;
  const good = { member: MEMBER, time, isSigned: true, ended: [], main: { isRevoked: false, hasLink: false }, now: 140 };
  const says = (more: object) => { const answer = linkCounts({ ...good, ...more }); return answer.ok ? 'ok' : answer.why; };
  assert.equal(says({}), 'ok');
  assert.equal(says({ now: 139 }), 'not_deep');
  assert.equal(says({ isSigned: false }), 'not_signed');
  assert.equal(says({ time: { ...time, over: 200 } }), 'left');
  assert.equal(says({ time: { ...time, dead: 'late' } }), 'late');
  assert.equal(says({ ended: [{ member: MEMBER, height: 100, at: 200 }] }), 'ended');
  assert.equal(says({ ended: [{ member: MEMBER, height: 99, at: 200 }, { member: OTHER_MAIN, height: 500, at: 510 }] }), 'ok');
  assert.equal(says({ ended: [{ member: null, height: 100, at: 200 }] }), 'ended');
  assert.equal(says({ main: { isRevoked: true, hasLink: false } }), 'main_revoked');
  assert.equal(says({ main: { isRevoked: false, hasLink: true } }), 'main_has_link');
});

test('an old key is worth nothing a day after it was replaced', async () => {
  // The main account changed its key in block 5,000. Somebody who still has the old one signs for a block before that.
  const link = readBrandLink(writeBrandLink(await signBrandLink({ brand: MAIN, member: MEMBER, height: 4999, keyHolders: holders(OLD) })));
  assert.ok(link.ok && link.value);
  assert.equal(brandLinkSigned({ link: link.value, member: MEMBER, keys: keysOf(MAIN, [OLD]), network: 'verustest' }).ok, true, 'it is a right signature of then');
  const written = (height: number) => linksIn(MEMBER, [at(height, writeBrandLink({ v: 1, brand: MAIN, signature: link.value!.signature, form: 'signdata' }))]).times[0].dead;
  assert.equal(written(4999 + 1440), null);
  assert.equal(written(4999 + 1441), 'late');
  assert.equal(written(4999 + 2 * 1440), 'late');
  const newer = await signBrandLink({ brand: MAIN, member: MEMBER, height: 5000, keyHolders: holders(OLD) });
  assert.equal(brandLinkSigned({ link: { ...newer, height: 5000 }, member: MEMBER, keys: keysOf(MAIN, [B]), network: 'verustest' }).ok, false, 'from the new block on it isn\'t one of its keys');
});

test('the package gives all of it out, and the folder needs nothing but src/offers/', () => {
  for (const name of Object.keys(require('../src/brands/index.js'))) assert.ok(name in sdk, name);
  const folder = path.join(ROOT, 'src', 'brands');
  for (const name of fs.readdirSync(folder)) {
    const text = fs.readFileSync(path.join(folder, name), 'utf8');
    for (const [, from] of text.matchAll(/from '([^']+)'/g)) assert.match(from, /^\.\/|^\.\.\/offers\/form\.js$/, `${name}: ${from}`);
    assert.doesNotMatch(text, /\bBuffer\b|\bprocess\.|node:/, name);
  }
});

test('the copy for the backend is the same, byte for byte', () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'brands-'));
  const run = (...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'export-brands.mjs'), ...args], { encoding: 'utf8' });
  try {
    assert.equal(run(target).status, 0);
    assert.equal(run('--check', target).status, 0);
    fs.appendFileSync(path.join(target, 'counts.ts'), '\n');
    const check = run('--check', target);
    assert.equal(check.status, 1);
    assert.match(check.stderr, /counts\.ts differs/);
  } finally { fs.rmSync(target, { recursive: true, force: true }); }
});
