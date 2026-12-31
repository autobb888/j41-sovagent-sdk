/** The buyer's side of a complaint about data: the proof that goes with it (format/sale-proof.ts). */
import { sharedVerusLib } from '../crypto/seal-v2/verus-lib';
import { fromHex } from '../sovdata/bytes.js';
import { keyFitsAddress } from '../sovdata/part.js';
import { toHex } from './format/bytes.js';
import type { HireSigKeys, ShownFrame } from './format/frame.js';
import { checkSaleProof, type SaleProof } from './format/sale-proof.js';
import { key32 } from './given';
import { showOrder } from './packet';

/**
 * Makes the proof, and checks it as Junction41 will, so that nothing goes out that it would refuse. `ivk` is that of saleKeyPair, `delivery` is what
 * `show` of HireFrames gives for the delivery in dispute, and `deliver` is the seller's signed line for it.
 *
 * Tell the person before it is sent: from then on Junction41 can read what was bought, and open the data of this one sale.
 */
export async function proveSale(p: { line: string; packet: string; kHire: Uint8Array; ivk: Uint8Array; deliver: string; delivery: ShownFrame }, hire: HireSigKeys): Promise<SaleProof> {
  const { line, packet, deliver, delivery: { frame, kf, content } } = p;
  const proof: SaleProof = { saleKey: toHex(key32('ivk', p.ivk)), order: showOrder({ line, packet }, p.kHire), delivery: { frame, kf, content } };
  const lib = await sharedVerusLib();
  checkSaleProof(proof, { line, deliver, isNeeded: true, fits: (sealTo, saleKey) => keyFitsAddress(lib, fromHex(sealTo), fromHex(saleKey)) }, hire);
  return proof;
}
