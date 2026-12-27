/** Who may take a VerusID back says so themselves: a mistyped name would give it to a stranger. J41-AUTHORITY|v:1, and the one check of it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthorityError, authoritySigned, buildAuthorityText, generateKeypair, readAuthorityText, signMessage, type AuthorityText } from '../src/index.js';

const [OF, BY, OTHER] = ['iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW', 'iKtoihpBbpnHp6kZdwPtSbX4ETJUaKRG1z', 'i5WpjyEsnU1W93JezQTkL7SqXGHbe2ZZGg'];
const TEXT: AuthorityText = { network: 'verustest', of: OF, by: BY, ts: 1797000000 };
const GOOD = `J41-AUTHORITY|v:1|Net:verustest|Of:${OF}|By:${BY}|Ts:1797000000|I take the right to revoke this VerusID and to recover it.`;

test('the text is written in one way and read back', () => {
  assert.equal(buildAuthorityText(TEXT), GOOD);
  assert.deepEqual(readAuthorityText(GOOD), TEXT);
  assert.deepEqual(readAuthorityText(buildAuthorityText({ ...TEXT, network: 'verus' })), { ...TEXT, network: 'verus' });
});

test('nothing else is built or read', () => {
  for (const wrong of [{ network: 'test' }, { of: 'bob@' }, { by: 'i1' }, { by: `${BY}|Ts:1` }, { ts: 0 }, { ts: 1.5 }, { ts: '01' }, { by: OF }]) {
    assert.throws(() => buildAuthorityText({ ...TEXT, ...wrong } as never), (e: AuthorityError) => e instanceof AuthorityError && e.code === 'AUTHORITY_VALUE', JSON.stringify(wrong));
  }
  for (const text of [undefined, '', `${GOOD} `, `${GOOD}\n`, ` ${GOOD}`, GOOD.replace('v:1', 'v:2'), GOOD.replace('Of:', 'of:'), GOOD.replace('recover', 'own'), GOOD.replace('Ts:', 'Ts:0'), GOOD.replace(OF, BY), GOOD.replace('|Net:verustest', '')]) {
    assert.throws(() => readAuthorityText(text), (e: AuthorityError) => e instanceof AuthorityError && e.code === 'AUTHORITY_TEXT', String(text));
  }
});

const [owner, thief] = [generateKeypair('verustest'), generateKeypair('verustest')];
const NOW = TEXT.ts + 100;
const says = ({ text = GOOD, by = owner, keys = {}, ...more }: { text?: string; by?: { wif: string }; keys?: object; of?: string; now?: number; network?: 'verus' | 'verustest'; signature?: string } = {}) => {
  const said = authoritySigned({
    text, of: OF, by: BY, network: 'verustest', now: NOW, signature: signMessage(by.wif, text, 'verustest'),
    keys: { iaddress: BY, primaryAddresses: [owner.address], minimumSignatures: 1, readAt: (more.now ?? NOW) - 10, ...keys }, ...more,
  });
  return said.ok ? 'ok' : said.why;
};

test('it counts with the key that the owner has now', () => {
  assert.equal(says(), 'ok');
  assert.equal(says({ by: thief }), 'TOO_FEW_KEYS');
  assert.equal(says({ keys: { minimumSignatures: 2, primaryAddresses: [owner.address, thief.address] } }), 'TOO_FEW_KEYS', 'one key where the VerusID asks for two');
  assert.equal(says({ keys: { isRevoked: true } }), 'REVOKED');
  assert.equal(says({ keys: { iaddress: OTHER } }), 'WRONG_IDENTITY');
  assert.equal(says({ keys: { readAt: NOW - 601 } }), 'KEYS_OLD');
  assert.equal(says({ signature: 'x' }), 'SIGNATURE_FORM');
});

test('a signature for another VerusID, by another one or on another network says nothing about this one', () => {
  assert.equal(says({ of: OTHER }), 'OTHER_TEXT');
  assert.equal(says({ text: buildAuthorityText({ ...TEXT, of: OTHER }) }), 'OTHER_TEXT');
  assert.equal(says({ text: buildAuthorityText({ ...TEXT, by: OTHER }) }), 'OTHER_TEXT');
  assert.equal(says({ text: buildAuthorityText({ ...TEXT, network: 'verus' }) }), 'OTHER_TEXT');
  assert.equal(says({ text: 'hello' }), 'OTHER_TEXT');
});

test('it counts for a day', () => {
  assert.equal(says({ now: TEXT.ts + 86_400 }), 'ok');
  assert.equal(says({ now: TEXT.ts + 86_401 }), 'TEXT_OLD');
  assert.equal(says({ now: TEXT.ts - 300 }), 'ok');
  assert.equal(says({ now: TEXT.ts - 301 }), 'TEXT_OLD', 'from a clock that is wrong');
});
