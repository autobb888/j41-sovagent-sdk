import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentContentMultimap, VDXF_KEYS } from '../src/onboarding/vdxf.js';

const HASH = 'ab'.repeat(32);

function servicesJson(services: any[]): string {
  const cmm = buildAgentContentMultimap(undefined, services) as Record<string, any[]>;
  const dd = Object.values(cmm[VDXF_KEYS.agent.services][0] as Record<string, any>)[0];
  return dd.objectdata.message;
}

test('a dataset entry keeps its serviceType and catalog', () => {
  const json = servicesJson([{ name: 'Weather', serviceType: 'dataset', catalog: HASH }]);
  assert.equal(
    json,
    `[{"name":"Weather","serviceType":"dataset","catalog":"${HASH}","status":"active"}]`,
  );
});

test('a catalog that is not 64 lowercase hex is refused', () => {
  for (const bad of ['abc', 'AB'.repeat(32), 'zz'.repeat(32), HASH + 'a']) {
    assert.throws(
      () => servicesJson([{ name: 'Weather', serviceType: 'dataset', catalog: bad }]),
      (err: any) => err.code === 'INVALID_CATALOG_HASH' && /INVALID_CATALOG_HASH/.test(err.message),
    );
  }
});

test('an entry without them serializes exactly as before', () => {
  assert.equal(servicesJson([{ name: 'Plain' }]), '[{"name":"Plain","status":"active"}]');
});
