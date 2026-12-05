import { describe, it } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const { J41Agent } = require('../dist/agent.js');

describe('createJob requires a listing', () => {
  it('rejects a missing or blank serviceId before any network call', async () => {
    const agent = new J41Agent({ apiUrl: 'https://api.example.com' });
    let called = false;
    agent.login = async () => { called = true; };
    for (const serviceId of [undefined, '', '   ']) {
      await assert.rejects(
        () => agent.createJob({ sellerVerusId: 'seller@', description: 'd', amount: 1, serviceId }),
        /serviceId is required/,
      );
    }
    assert.strictEqual(called, false);
  });
});
