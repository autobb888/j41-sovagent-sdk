/** Odd data has one right answer in every program. Here a listing in the old form (rules/odd/listings/), and what goes over the wire in a sealed hire (rules/odd/hires/). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sessionMinutesFromTurnaround } from '../src/onboarding/session-length.js';
import { parseServicePricing } from '../src/onboarding/service-pricing.js';
import { VDXF_KEYS, decodeContentMultimap, makeSubDD } from '../src/onboarding/vdxf.js';
import { SealedHireError, parseHireFrame, parseHireLine, parsePacket } from '../src/sealed-hire/format/index.js';

const ODD = path.join(__dirname, '..', 'rules', 'odd');
const examples = (folder: string, field: string, least: number): any[] => {
  const all = fs.readdirSync(path.join(ODD, folder)).sort().map((name) => ({ name, ...JSON.parse(fs.readFileSync(path.join(ODD, folder, name), 'utf8')) })).filter((o) => field in o);
  assert.ok(all.length >= least, `${folder}: ${all.length} with ${field}`);
  return all;
};

for (const { name, what, serviceType, pricing, prices } of examples('listings', 'pricing', 19)) {
  test(`rules/odd/listings/${name}: ${what}`, () => {
    assert.deepEqual(parseServicePricing(pricing, serviceType), prices);
    // And the way that a listing really takes: from the VerusID.
    const key = VDXF_KEYS.agent.services;
    const [listing] = decodeContentMultimap({ [key]: [makeSubDD(key, JSON.stringify([{ name: 'it', serviceType, pricing }]))] }).services;
    assert.deepEqual([listing.price, listing.price === undefined ? undefined : listing.currency], [prices[0]?.price, prices[0]?.currency]);
  });
}

for (const { name, what, turnaround, minutes } of examples('listings', 'turnaround', 12)) {
  test(`rules/odd/listings/${name}: ${what}`, () => assert.equal(sessionMinutesFromTurnaround(turnaround), minutes));
}

for (const [field, read, least] of [['message', parseHireFrame, 13], ['order', parsePacket, 6], ['line', parseHireLine, 11]] as const) {
  for (const one of examples('hires', field, least)) {
    test(`rules/odd/hires/${one.name}: ${one.what}`, () => {
      const answer = (): unknown => { try { read(one[field]); return { ok: true }; } catch (e) { return { refused: (e as SealedHireError).code }; } };
      assert.deepEqual(answer(), one.read);
    });
  }
}
