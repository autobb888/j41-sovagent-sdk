/** Checking who signed that they may revoke and recover a VerusID (src/guests/authority.ts). It looks nothing up: whoever asks brings the keys. */
import { AuthorityError, readAuthorityText, type AuthorityText, type GuestNetwork } from '../guests/index.js';
import { identitySigned, type NotSigned, type SignerKeys } from './identity-signed.js';

/** So long a signed text counts, and so far its time may be ahead of the clock, in seconds. */
const COUNTS_FOR = 86_400;
const CLOCK_AHEAD = 300;

export type AuthorityNotSigned =
  | NotSigned
  | 'OTHER_TEXT' // not this kind of text, or about another VerusID, by another one, or for another network
  | 'TEXT_OLD';

/**
 * Has `by` signed that they may take `of` back? Ask it before `by` is written on `of` as the one who may revoke or recover, and ask authorityFault
 * too. `keys`: those that `by` has now, looked up just now. The block in a signature is only what the signer wrote, so it never decides here.
 */
export function authoritySigned(p: { text: string; of: string; by: string; network: GuestNetwork; signature: string; keys: SignerKeys; now: number }): { ok: true } | { ok: false; why: AuthorityNotSigned } {
  let said: AuthorityText;
  try {
    said = readAuthorityText(p.text);
  } catch (e) {
    if (e instanceof AuthorityError) return { ok: false, why: 'OTHER_TEXT' };
    throw e;
  }
  if (said.of !== p.of || said.by !== p.by || said.network !== p.network) return { ok: false, why: 'OTHER_TEXT' };
  if (!(p.now - said.ts <= COUNTS_FOR && said.ts - p.now <= CLOCK_AHEAD)) return { ok: false, why: 'TEXT_OLD' };
  return identitySigned({ identity: { iaddress: p.by, keys: p.keys }, text: p.text, signatures: p.signature, form: 'step', at: { now: p.now }, network: p.network });
}
