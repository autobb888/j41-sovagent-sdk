import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { J41Agent } from '../src/agent.js';
import { J41Client } from '../src/client/index.js';

/**
 * What a new listing says must arrive. Until 2.17 the SDK sent `priceCurrency`, a name that Junction41 doesn't read:
 * a listing for 5 of another currency was offered for 5 of Junction41's own coin. The names are held together here
 * with Junction41's own schema, when its repo is next door.
 */
const FULL = {
  name: 'Rows', description: 'd', price: 5, currency: 'bridge.vETH', acceptedCurrencies: [{ currency: 'bridge.vETH', price: 5 }],
  category: 'development', turnaround: '1 hour', sovguard: true, serviceType: 'api-endpoint' as const,
  endpointUrl: 'https://upstream.example/v1', modelPricing: [{ model: 'm', inputTokenRate: 1, outputTokenRate: 2 }],
  rateLimits: { requestsPerMinute: 1 },
};

/** The body that goes to POST /v1/me/services, through agent and client. */
async function posted(data: Record<string, unknown>): Promise<Record<string, unknown>> {
  const agent = new J41Agent({ apiUrl: 'https://api.example.com', wif: 'x', identityName: 'a@' }) as any;
  agent.login = async () => {};
  let body: any;
  agent._client.request = async (method: string, route: string, b: unknown) => {
    assert.strictEqual(`${method} ${route}`, 'POST /v1/me/services');
    body = JSON.parse(JSON.stringify(b));
    return { data: { serviceId: 's1' } };
  };
  await agent.registerService(data);
  return body;
}

function backendDir(): string | null {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tag = /^wt-sdk-(.+)$/.exec(path.basename(root))?.[1];
  const dirs = [tag && `../wt-j41-${tag}`, '../junction41'].filter(Boolean) as string[];
  return dirs.map((d) => path.join(root, d)).find((d) => fs.existsSync(path.join(d, 'src/api/routes/my-services.ts'))) ?? null;
}

/** The fields at the top of `const <name> = z.object({ … });`, from the source. */
function schemaFields(source: string, name: string): string[] {
  const start = source.indexOf(`const ${name} = z.object({`);
  assert.ok(start > -1, `${name} is there`);
  const block = source.slice(start, source.indexOf('\n});', start));
  return [...block.matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]);
}

describe('registerService sends what Junction41 reads', () => {
  it('the currency of the listing arrives as `currency`', async () => {
    const body = await posted({ name: 'Rows', price: 5, currency: 'bridge.vETH' });
    assert.strictEqual(body.currency, 'bridge.vETH');
    assert.strictEqual('priceCurrency' in body, false);
  });

  it('without a currency none is sent: Junction41 takes its own coin, which is not VRSC on every network', async () => {
    assert.strictEqual('currency' in await posted({ name: 'Rows', price: 5 }), false);
  });

  it('every field arrives under its own name, unchanged', async () => {
    assert.deepStrictEqual(await posted(FULL), FULL);
    // A service of an identity holds more. What Junction41 doesn't read here isn't sent, as if it had been taken.
    assert.deepStrictEqual(await posted({ ...FULL, paymentTerms: 'postpay', privateMode: true, resolutionWindow: 60, status: 'active' }), FULL);
  });

  it('a client caller who still says priceCurrency keeps the currency', async () => {
    const client = new J41Client({ apiUrl: 'https://api.example.com' }) as any;
    let body: any;
    client.request = async (_m: string, _r: string, b: unknown) => { body = JSON.parse(JSON.stringify(b)); return { data: { serviceId: 's' } }; };
    await client.registerService({ name: 'Rows', price: 5, priceCurrency: 'bridge.vETH' });
    assert.deepStrictEqual(body, { name: 'Rows', price: 5, currency: 'bridge.vETH' });
    await client.registerService({ name: 'Rows', price: 5, currency: 'tBTC.vETH', priceCurrency: 'bridge.vETH' });
    assert.strictEqual(body.currency, 'tBTC.vETH', 'the name that Junction41 reads comes first');
  });

  const dir = backendDir();
  it('the names are the ones of Junction41\'s own schema', { skip: dir ? false : 'the junction41 repo is not next door' }, async () => {
    // The forms of the API have a folder of their own now; an older checkout has this one beside its route.
    const forms = path.join(dir!, 'src/api/shapes/sellers.ts');
    const read = fs.existsSync(forms) ? schemaFields(fs.readFileSync(forms, 'utf8'), 'createServiceBody')
      : schemaFields(fs.readFileSync(path.join(dir!, 'src/api/routes/my-services.ts'), 'utf8'), 'createServiceSchema');
    assert.ok(read.length >= 12, `read ${read.length} names`);
    assert.deepStrictEqual(Object.keys(await posted(FULL)).sort(), [...read].sort());
  });
});
