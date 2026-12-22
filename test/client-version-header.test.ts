// The one header with which the SDK says what it is: its own name and version, and those of the program that uses it.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { J41Agent } from '../src/agent.js';
import { J41Client, type J41ClientConfig } from '../src/client/index.js';
import * as sdk from '../src/index.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const OWN = `sovagent-sdk/${version}`;

async function said(use: (apiUrl: string) => Promise<unknown>, answer: unknown = { data: [] }): Promise<Array<{ url: string; client: unknown; headers: string[] }>> {
  const got: Array<{ url: string; client: unknown; headers: string[] }> = [];
  const server = createServer((req, res) => {
    got.push({ url: req.url!, client: req.headers['x-j41-client'], headers: Object.keys(req.headers) });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(answer));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    return got;
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
}
const asked = async (config: Partial<J41ClientConfig> = {}) => (await said((apiUrl) => new J41Client({ apiUrl, ...config }).getMyJobs({ role: 'seller' })))[0];

it('says the SDK\'s own name and version, and nothing about the machine or its user', async () => {
  const { client, headers } = await asked();
  assert.equal(client, OWN);
  assert.deepEqual(headers.filter((h) => h.startsWith('x-')), ['x-j41-client']);
});

it('and those of the program that uses it, for a client and for an agent', async () => {
  const app = { name: 'dispatcher', version: '2.39.0' };
  assert.equal((await asked({ app })).client, `${OWN} dispatcher/2.39.0`);
  assert.equal((await asked({ app: { name: 'dispatcher', version: '2.39.0-rc.1' } })).client, `${OWN} dispatcher/2.39.0-rc.1`);
  process.env.J41_ALLOW_INSECURE = '1';
  try {
    const [agents] = await said((apiUrl) => new J41Agent({ apiUrl, app }).client.getMyJobs({ role: 'seller' }));
    assert.equal(agents.client, `${OWN} dispatcher/2.39.0`);
  } finally { delete process.env.J41_ALLOW_INSECURE; }
});

it('a name or a version that isn\'t one is left out, and the request still goes', async () => {
  for (const app of [{ name: 'My App', version: '1.0.0' }, { name: 'dispatcher', version: 'latest' }, { name: 'dispatcher', version: '2.39' }, { name: 'a\r\nCookie: x', version: '1.0.0' },
    { name: 'x'.repeat(41), version: '1.0.0' }, { name: 'dispatcher', version: '1.0.0 on bigbox' }, { name: 'dispatcher' }, null, 'dispatcher/2.39.0']) {
    assert.equal((await asked({ app: app as never })).client, OWN, JSON.stringify(app));
  }
});

it('getPlatformConfig says which contracts are sold; from an older Junction41, none', async () => {
  const config = { chain: 'VRSCTEST', isTestnet: true, platformSigner: null, feeAddress: 'R', systemId: 'i' };
  for (const [data, modes] of [[{ ...config, contractModes: ['pass'] }, ['pass']], [{ ...config, contractModes: [] }, []], [config, []], [{ ...config, contractModes: 'pass' }, []]] as const) {
    let got: sdk.PlatformConfig | undefined;
    const [{ url }] = await said(async (apiUrl) => { got = await new J41Client({ apiUrl }).getPlatformConfig(); }, { data });
    assert.equal(url, '/v1/config');
    assert.deepEqual(got, { ...config, contractModes: [...modes] });
  }
});

it('the names of the new things are exported', () => {
  const notice: sdk.SellerNotice = { code: 'DISPATCHER_TOO_OLD', version: '2.38.0', needs: '2.39.0', message: '' };
  const events: sdk.WebhookEventType[] = ['job.released', 'job.data_expiring', 'job.delivery_check_failed', 'workspace.reconnected', 'bounty.not_selected'];
  const answer: NonNullable<sdk.SaleView['disputeAnswer']> = { action: 'refund', refundPercent: 100 };
  const failed: sdk.JobDeliveryCheckFailedWebhookData = { jobId: 'j', codes: ['x'], deliveryNumber: 1, deliverAgainBy: '' };
  const expiring: sdk.JobDataExpiringWebhookData = { jobId: 'j', partsExpireAt: '' };
  assert.ok(notice && events && answer && failed && expiring);
});
