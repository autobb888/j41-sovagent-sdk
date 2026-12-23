/**
 * Writes test/sealed-hire/vectors.json: one hire from the order to a dispute, with every random number that went into it.
 *
 *   npx tsx scripts/make-sealed-hire-vectors.ts
 *
 * Everything comes out the same each time, but for the two wraps: Verus's encryption and ML-KEM take random numbers of their
 * own. So `wrap` and `swrap` are for opening, and what is made from them (the lines, jobRef, the keys of the hire, and the
 * messages) is new with each run. Another run is another set of vectors: every copy of them has to be made again.
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { generateSealKeys } from '../src/crypto/seal-v2/index';
import {
  buildDeliver, buildDispute, buildHireLine, buildKeysLost, confirmTag, HireFrames, jobRef, listingTermsHash, packetKey, sealAccept, sealFile, sealHirePacket, showOrder, type FrameStore, type HireAbout, type HireRole,
} from '../src/sealed-hire/index';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const BUYER = 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';

/** Bytes from a name, and a list of what was given out. */
function recorded(name: string) {
  const given: string[] = [];
  const random = (n: number) => {
    const out = new Uint8Array(createHash('sha512').update(`j41 sealed hire vectors/${name}/${given.length}`).digest().subarray(0, n));
    given.push(hex(out));
    return out;
  };
  return { random, given };
}
function memory(): FrameStore {
  let saved: any = null;
  return { async update(change) { const { state, result } = change(saved); saved = state; return result; } };
}

async function main() {
  const intakeSecret = recorded('intake').random(32);
  const scope = { fromIAddr: SELLER, toIAddr: SELLER, index: 1 };
  const intake = await generateSealKeys(intakeSecret, scope);
  const listing = { name: 'Café | Übersetzung', price: 12.5, currency: 'VRSCTEST', refund: { percent: 50 } };

  const text = 'Übersetze die Notizen vom 3. Mai. \u{1F600}';
  const order = recorded('order');
  const { facts, send, keep } = await sealHirePacket({ text, from: BUYER, to: SELLER, intakeKey: intake.pub, random: order.random });
  const lineFacts = {
    from: BUYER, to: SELLER, service: listing.name, termsHash: listingTermsHash(listing), ...facts, amount: '12.5', fee: '0.625', currency: 'VRSCTEST', payment: 'prepay' as const, payTo: SELLER,
    sovguardToBuyer: 'j41' as const, sovguardToSeller: null,
    dataTerms: { retention: 'none' as const, allowTraining: false, allowThirdParty: false, requireDeletionAttestation: true }, deadline: 1766556000, ts: 1766469600,
  };
  const line = buildHireLine(lineFacts);
  const ref = jobRef(line);

  const answer = recorded('answer');
  const accept = await sealAccept({ line, buyerJobKey: send.buyerJobKey, kHire: keep.kHire, ts: 1766469700, random: answer.random });

  const fileRandom = recorded('file');
  const content = Buffer.from('a,b\n1,2\n');
  const f = sealFile([content], { name: 'Größen.csv', type: 'text/csv' }, { random: fileRandom.random });
  const pieces = [];
  for await (const p of f.sealed) pieces.push(p);

  const randoms = { buyer: recorded('buyer'), seller: recorded('seller') };
  let clock = 1766469800;
  const side = (role: HireRole) => new HireFrames({
    keys: accept.keys, role, signSecret: role === 'buyer' ? keep.signSecret : accept.keep.signSecret, otherSigKey: role === 'buyer' ? accept.send.sellerSigKey : send.buyerSigKey,
    store: memory(), now: () => clock++, random: randoms[role].random,
  });
  const sides = { buyer: side('buyer'), seller: side('seller') };
  const messages: unknown[] = [];
  /** The one who writes has read everything before it. */
  const say = async (by: HireRole, kind: any, words: string | null, about: HireAbout | null = null) => {
    const sealed = words === null ? await sides[by].sealManifest([f.file()]) : await sides[by].seal(kind, words, about ?? undefined);
    const read = await sides[by === 'buyer' ? 'seller' : 'buyer'].open(sealed.frame);
    messages.push({ by, kind, text: words, about: read.about, ...sealed, key: kind === 'file' ? null : hex(sides[by].frameKey(sealed.frame)) });
    return sealed;
  };
  const chat = await say('buyer', 'chat', 'Bitte bis morgen.');
  await say('buyer', 'chat', '');
  const list = await say('seller', 'file', null);
  const delivery = await say('seller', 'delivery', 'Fertig.', { manifest: list.hash });
  await say('buyer', 'rejection_reason', 'Seite 3 fehlt.', { delivery: delivery.hash });
  await say('seller', 'extension_reason', 'Noch eine Seite.', { amount: '1.5', currency: 'VRSCTEST', tokens: 20000 });
  await say('seller', 'budget_reason', 'Und Bilder.', { amount: '2', currency: 'VRSCTEST', breakdown: '4 × 0.5' });
  const reason = await say('buyer', 'dispute_reason', 'Eine Seite fehlt.');
  await say('buyer', 'review_note', 'Nur für dich.');

  const out = {
    note: 'Made by scripts/make-sealed-hire-vectors.ts. Bytes are hex, sealed things base64url as they travel. `random` lists the random numbers in the order in which they were asked for.',
    intake: { secret: hex(intakeSecret), scope, keyId: hex(intake.pub.keyId) },
    listing: { entry: listing, termsHash: listingTermsHash(listing) },
    order: {
      random: order.given, text, keep: { kHire: hex(keep.kHire), jobSecret: hex(keep.jobSecret), signSecret: hex(keep.signSecret) }, facts, send,
      packetKey: hex(packetKey(keep.kHire, facts.hireNonce)), shown: showOrder({ line, packet: send.packet }, keep.kHire),
    },
    line: { facts: lineFacts, text: line, ref },
    accept: { random: answer.given, ts: 1766469700, keep: { s: hex(accept.keep.s), signSecret: hex(accept.keep.signSecret) }, send: accept.send },
    keys: { job: hex(accept.keys.job), b2s: hex(accept.keys.b2s), s2b: hex(accept.keys.s2b), confirm: { buyer: confirmTag(accept.keys, 'buyer'), seller: confirmTag(accept.keys, 'seller') } },
    file: { random: fileRandom.given, content: hex(content), sealed: Buffer.concat(pieces).toString('base64url'), entry: f.file() },
    messages: { firstTs: 1766469800, random: { buyer: randoms.buyer.given, seller: randoms.seller.given }, list: messages },
    shown: sides.seller.show(chat.frame),
    deliver: buildDeliver({ ref, delivery: delivery.hash, ts: 1766469900 }),
    dispute: buildDispute({ ref, reason: reason.commit, ts: 1766470000 }),
    keysLost: buildKeysLost({ ref, ts: 1766470100 }),
  };
  writeFileSync(path.join(__dirname, '..', 'test', 'sealed-hire', 'vectors.json'), JSON.stringify(out, null, 1) + '\n');
  console.log('wrote test/sealed-hire/vectors.json');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
