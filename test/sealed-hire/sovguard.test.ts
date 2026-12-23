/** Which identity is Junction41's SovGuard: known by the program, never asked of Junction41. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
