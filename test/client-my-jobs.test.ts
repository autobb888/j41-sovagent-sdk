// getMyJobs asks for a page. Junction41 gives 20 jobs when nobody says how many, the newest first, and 100 at most.
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { J41Client } from '../src/client/index.js';

const asked = async (params?: Parameters<J41Client['getMyJobs']>[0]): Promise<string> => {
  let url = '';
  const server = createServer((req, res) => { url = req.url!; res.setHeader('content-type', 'application/json'); res.end('{"data":[]}'); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    await new J41Client({ apiUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }).getMyJobs(params);
    return url;
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
};

it('names the page that the caller wants, also the first one', async () => {
  assert.equal(await asked({ status: 'requested', role: 'seller', limit: 100, offset: 200 }), '/v1/me/jobs?status=requested&role=seller&limit=100&offset=200');
  assert.equal(await asked({ limit: 100, offset: 0 }), '/v1/me/jobs?limit=100&offset=0');
});

it('asks as before when nobody names a page', async () => {
  assert.equal(await asked(), '/v1/me/jobs');
  assert.equal(await asked({ status: 'accepted', role: 'buyer' }), '/v1/me/jobs?status=accepted&role=buyer');
});
