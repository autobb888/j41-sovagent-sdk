/** A sealed hire for the tests, from the order to one that is paid, with its buyer in a browser. */
import assert from 'node:assert/strict';
import { openBuyerHire, type BuyerHire, type OpenHire } from '../../src/browser-hire/hire';
import { makeOrder } from '../../src/browser-hire/order';
import { readSeller } from '../../src/browser-hire/seller';
import { deriveFromIvk } from '../../src/sealed-hire/index';
import { fixedRandom } from '../sealed-hire/helper';
import { Market, memoryLock, memoryStore } from './market';
import { NOW } from './people';

export const refused = (code: string, field?: string) => (e: any) => {
  assert.equal(e?.code, code, String(e?.stack ?? e));
  if (field !== undefined) assert.equal(e.field, field);
  assert.match(e.message, /^[A-Z][^]*\.$/);
  return true;
};
export const ivk = fixedRandom('Bea\'s wallet')(32);
export const derive = deriveFromIvk(ivk);

/** Ordered with the phone. */
export async function ordered({ isOwned = false, signedSteps = true, text = 'Translate this page.', reads = ['hire-1', 'steps-1'] } = {}): Promise<Market> {
  const m = await new Market().open();
  Object.assign(m, { isOwned, signedSteps });
  const from = readSeller({ network: 'verustest', seller: m.seller.id, service: 'Translation', binding: m.binding(), keys: m.seller.keys, order: m.order({ reads }), seen: null, isMarked: true, now: NOW });
  m.take((await makeOrder({ derive, keyNumber: 11, buyer: m.buyer.id, from, text, sovguardToBuyer: null, sovguardToSeller: null, now: NOW })).body);
  return m;
}
export const open = (m: Market, part: Partial<OpenHire> = {}) =>
  openBuyerHire({ network: 'verustest', derive, job: m.job(), store: memoryStore(), lock: memoryLock(), now: () => m.now, ...part });
/** All pages of the log. */
export async function all(m: Market, hire: BuyerHire) {
  const items = [];
  for (let at = 0; ;) {
    const page = m.page(at);
    if (!page.length) return items;
    items.push(...await hire.take(page, m.keys));
    at = page.at(-1)!.no;
  }
}
/** A hire that is paid, and open in one browser. */
export async function running(o: Parameters<typeof ordered>[0] = {}): Promise<{ m: Market; hire: BuyerHire; store: ReturnType<typeof memoryStore> }> {
  const m = await ordered(o);
  await m.taken();
  m.paid();
  const store = memoryStore();
  const hire = await open(m, { store });
  await hire.look(m.job(), m.keys);
  return { m, hire, store };
}
export const words = (items: any[]) => items.filter((i) => i.type === 'message').map((i) => `${i.by}: ${i.text}`);
