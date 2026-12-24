/**
 * Looks at Junction41's sign-in request before its hash is signed. The hash alone says nothing: a false server could pass on the
 * hash of a request that it got from the true one, and be signed in there with the signature that it gets back.
 *
 * The request that comes along says two things, and both are inside the hash: where the answer goes, and which identity asks.
 * It is signed only when the answer goes to the server that this program talks to, and when Junction41's identity asks.
 */
import { GenericRequest } from 'verus-typescript-primitives';
import { PLATFORM_IADDRESS_BY_NETWORK } from '../authenticity/verify.js';
import { verifySigndataOffline } from '../identity/witness-verify.js';
import { assertConsentChallengeHash } from './challenge-hash.js';

export interface LoginChallenge {
  challengeId: string;
  /** What is signed: the hash of `request`. */
  challengeHash: string;
  /** The whole sign-in request, base64. */
  request: string;
  expiresAt: string;
}

export interface LoginRequestCheck {
  /** The address of the server that this program talks to, as that server calls itself. */
  server: string;
  network: 'verus' | 'verustest';
  /** Gives the keys of Junction41's identity. */
  keysOf: (iAddress: string) => Promise<{ iaddress: string; primaryAddresses: string[]; minimumSignatures: number }>;
}

const JUNCTION41_API = 'https://api.junction41.io';
const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])$/;
/** Scheme, name and port. All names of this machine are one. */
const placeOf = (url: string): string => {
  const { protocol, hostname, port } = new URL(url);
  return `${protocol}//${LOOPBACK.test(hostname) ? 'localhost' : hostname}${port ? `:${port}` : ''}`;
};

/** @throws {Error} with the reason: nothing may be signed. */
export async function checkLoginRequest(challenge: LoginChallenge, { server, network, keysOf }: LoginRequestCheck): Promise<void> {
  assertConsentChallengeHash(challenge.challengeHash);
  let answerTo: string[];
  let signer: string;
  let signature: string;
  let hash: string;
  try {
    const request = new GenericRequest();
    request.fromBuffer(Buffer.from(challenge.request, 'base64'));
    hash = request.getRawDataSha256().toString('hex');
    answerTo = (request.responseURIs ?? []).map((uri) => placeOf(uri.getUriString()));
    signer = request.signature!.identityID.toIAddress();
    signature = request.signature!.signatureAsVch.toString('base64');
  } catch {
    throw new Error('The sign-in request can\'t be read');
  }
  if (hash !== challenge.challengeHash.toLowerCase()) throw new Error('The hash to sign isn\'t the one of the sign-in request that came with it');

  const here = placeOf(server);
  const other = answerTo.find((place) => place !== here);
  if (answerTo.length === 0 || other) {
    throw new Error(`The answer to this sign-in request would go to ${other ?? 'nobody'}, and this program talks to ${here}. `
      + (other === JUNCTION41_API
        ? `Junction41's API is at ${JUNCTION41_API}: give that as apiUrl`
        : 'If that is one and the same installation of your own, set J41_PUBLIC_URL to the address that it has in its own settings (PUBLIC_URL)'));
  }

  const platform = process.env.J41_PLATFORM_IADDRESS || PLATFORM_IADDRESS_BY_NETWORK[network];
  if (!platform) throw new Error('Which identity Junction41 has on this network isn\'t known here. Set J41_PLATFORM_IADDRESS to its i-address');
  if (signer !== platform) throw new Error(`The sign-in request is from ${signer}, and not from Junction41's identity ${platform}. For an installation with another identity, set J41_PLATFORM_IADDRESS`);
  const { iaddress, primaryAddresses, minimumSignatures } = await keysOf(platform);
  const isSigned = iaddress === platform && verifySigndataOffline({ signature, signerIAddress: platform, network, datahashHex: hash, primaryAddresses, minimumSignatures }).verified;
  if (!isSigned) throw new Error('The sign-in request isn\'t signed by Junction41\'s identity');
}
