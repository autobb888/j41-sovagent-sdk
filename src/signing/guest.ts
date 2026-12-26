/** Checking what host and owner signed about a hosted sovagent (src/guests/). It looks nothing up: whoever asks brings the keys. */
import { readGuestText } from '../guests/form.js';
import { identitySigned, type IdentitySignedResult, type SignerKeys } from './identity-signed.js';

/**
 * Has the host, or the owner, signed this agreement? `keys`: those that this VerusID has now, looked up just now. The block in a signature is only what
 * the signer wrote, and an old key can write an old one: so it never decides here. Throws GuestError when the text itself isn't right.
 */
export function guestSigned(p: { text: string; who: 'host' | 'owner'; signature: string; keys: SignerKeys; now: number }): IdentitySignedResult {
  const said = readGuestText(p.text);
  return identitySigned({ identity: { iaddress: said[p.who], keys: p.keys }, text: p.text, signatures: p.signature, form: 'step', at: { now: p.now }, network: said.network });
}
