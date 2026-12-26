/** Making and checking the main account's signature of a link (src/brands/). It looks nothing up: whoever asks brings the keys. */
import { createHash } from 'node:crypto';
import { buildBrandLinkText, type BrandLink, type BrandNetwork } from '../brands/form.js';
import type { KeyHolder } from '../identity/key-holder.js';
import { identitySigned, type IdentitySignedResult, type SignerKeys } from './identity-signed.js';

/**
 * Has the main account signed this link with this member? `keys`: those of the main account. `now`: before the link is written, with the
 * keys of now. Without it: for a link that is on the chain, with the keys that the main account had at the block that the signature names.
 */
export function brandLinkSigned(p: {
  link: BrandLink & { height: number }; member: string; keys: SignerKeys; network: BrandNetwork; now?: number;
}): IdentitySignedResult {
  return identitySigned({
    identity: { iaddress: p.link.brand, keys: p.keys }, text: buildBrandLinkText({ network: p.network, brand: p.link.brand, member: p.member }), signatures: p.link.signature,
    form: p.link.form === 'signdata' ? 'data' : 'message', at: p.now === undefined ? { height: p.link.height } : { now: p.now }, network: p.network,
  });
}

/**
 * The main account's yes to a link, signed by a program: `keyHolders` are as many of its keys as it asks for. `height`: the newest block. The
 * member has a day from then on to write it into its own VerusID (writeBrandLink).
 */
export async function signBrandLink(p: { brand: string; member: string; height: number; keyHolders: ReadonlyArray<Pick<KeyHolder, 'network' | 'signDatahash'>> }): Promise<BrandLink> {
  const [first] = p.keyHolders;
  if (!first || p.keyHolders.some((k) => k.network !== first.network)) throw new Error('A link is signed with one key or more, all for the same network.');
  const datahashHex = createHash('sha256').update(buildBrandLinkText({ network: first.network, brand: p.brand, member: p.member })).digest('hex');
  const each = await Promise.all(p.keyHolders.map(async (k) => Buffer.from(await k.signDatahash({ signerIAddress: p.brand, datahashHex, blockHeight: p.height }), 'base64')));
  // Version, kind of hash and block, then how many signed, then each signature: so several become one.
  const signature = Buffer.concat([each[0].subarray(0, 6), Buffer.from([each.length]), ...each.map((b) => b.subarray(7))]).toString('base64');
  return { v: 1, brand: p.brand, signature, form: 'signdata' };
}
