/** Which identity is Junction41's SovGuard: known by the program, never asked of Junction41. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateSealKeys, unwrapSecret, wrapSecret, type WrapContext } from '../../src/crypto/seal-v2/index';
import { SOVGUARD_IDENTITY, sovguardIdentity } from '../../src/sealed-hire/index';
import { refused } from './helper';

test('each network has one i-address, or it is said that there is none yet', () => {
  assert.deepEqual(Object.keys(SOVGUARD_IDENTITY).sort(), ['verus', 'verustest']);
  for (const network of ['verustest', 'verus'] as const) {
    const id = SOVGUARD_IDENTITY[network];
    if (id === null) assert.throws(() => sovguardIdentity(network), refused('HIRE_SOVGUARD_UNKNOWN'));
    else {
      assert.match(id, /^i[1-9A-HJ-NP-Za-km-z]{33}$/);
      assert.equal(sovguardIdentity(network), id);
    }
  }
  for (const wrong of ['mainnet', 'toString', undefined]) assert.throws(() => sovguardIdentity(wrong as any), refused('HIRE_VALUE', 'network'));
});

const SOVGUARD = 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV';

test('a key can be wrapped for SovGuard with a fixed text in the place of the asker, so that SovGuard doesn\'t learn who asks', async () => {
  const sovguard = await generateSealKeys(new Uint8Array(32).fill(7), { fromIAddr: SOVGUARD, toIAddr: SOVGUARD, index: 0 });
  const key = new Uint8Array(32).fill(9);
  const context: WrapContext = { jobRef: 'a question of its own', senderIAddr: 'j41-sovguard-asker', recipientIAddr: SOVGUARD, recipientKeyId: sovguard.pub.keyId, purpose: 'sovguard' };
  const wrap = await wrapSecret(key, sovguard.pub, context);
  assert.deepEqual(await unwrapSecret(wrap, sovguard, context), key);
  for (const other of [{ senderIAddr: 'iAnotherAsker' }, { jobRef: 'another question' }, { purpose: 'job' }]) await assert.rejects(unwrapSecret(wrap, sovguard, { ...context, ...other }));
});
