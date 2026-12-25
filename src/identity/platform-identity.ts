/**
 * Junction41's identity on each network. A sign-in request, a job record and an authenticity snapshot count only with its signature,
 * so all three look here for whose it has to be.
 */
import { normalizeIdentityName } from '../authenticity/resolve.js';
import type { NetworkName } from './witness-verify.js';

/** The name of that identity (the backend's PLATFORM_SIGNING_ID default). */
export const PLATFORM_IDENTITY = 'agentplatform@';

/**
 * The platform identity's i-address per network: the identity `agentplatform@` resolves to.
 * verustest: agentplatform.VRSCTEST@ (J41 backend src/validation/hosting-parents.json `legacyParent`, and the
 * `/v1/identity/.../keys` source of test/fixtures/witness-golden.json, whose real daemon signature it made).
 * verus: not launched; no constant. Pass `platformIAddress` or set J41_PLATFORM_IADDRESS.
 */
export const PLATFORM_IADDRESS_BY_NETWORK: Readonly<Record<NetworkName, string | null>> = Object.freeze({
  verustest: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW',
  verus: null,
});

/** Its i-address: J41_PLATFORM_IADDRESS, else the one of the network. Null when neither is known: then nothing counts as signed by it. */
export function platformIAddressOf(network: NetworkName): string | null {
  return process.env.J41_PLATFORM_IADDRESS || PLATFORM_IADDRESS_BY_NETWORK[network] || null;
}

/**
 * Whether a witness says that the platform signed it: with its i-address, or with its name, which the backend writes when it couldn't
 * look the i-address up while it signed. Only what the witness says: the signature itself is then checked against `iAddress`.
 */
export function namesPlatform(signedBy: string, iAddress: string, name = PLATFORM_IDENTITY): boolean {
  return signedBy === iAddress || normalizeIdentityName(signedBy) === normalizeIdentityName(name);
}
