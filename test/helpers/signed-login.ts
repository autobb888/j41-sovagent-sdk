/** A sign-in request as Junction41 makes it (src/wallet-requests/build.ts there), signed with a key that is made up here. */
import { randomBytes } from 'node:crypto';
import * as P from 'verus-typescript-primitives';
import { PLATFORM_IADDRESS_BY_NETWORK } from '../../src/authenticity/verify';
import { generateKeypair } from '../../src/identity/keypair';
import { signDatahashOffline } from '../../src/identity/witness-verify';

const CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'; // verustest
export const PLATFORM = PLATFORM_IADDRESS_BY_NETWORK.verustest!;
const key = generateKeypair('verustest');
/** What `/v1/identity/<PLATFORM>/keys` says. */
export const PLATFORM_KEYS = { iaddress: PLATFORM, name: 'agentplatform.VRSCTEST@', primaryAddresses: [key.address], minimumSignatures: 1 };

/** `server`: where the answer goes. */
export function signedLogin(server: string, { signer = PLATFORM, wif = key.wif, answerTo = [`${server}/auth/consent/callback`] }: { signer?: string; wif?: string; answerTo?: string[] } = {}) {
  const challengeId = P.toBase58Check(randomBytes(20), 102);
  const requestID = P.CompactIAddressObject.fromAddress(challengeId);
  const request = new P.GenericRequest({
    details: [new P.AuthenticationRequestOrdinalVDXFObject({ data: new P.AuthenticationRequestDetails({ requestID }) })],
    requestID, createdAt: new P.BigNumber(Math.floor(Date.now() / 1000)), salt: randomBytes(16),
    responseURIs: answerTo.map((uri) => P.ResponseURI.fromUriString(uri, P.ResponseURI.TYPE_POST)),
  });
  request.setIsTestnet();
  request.setSigned();
  const challengeHash = request.getRawDataSha256().toString('hex');
  request.signature = new P.VerifiableSignatureData({
    signatureVersion: new P.BigNumber(2), isTestnet: true, systemID: P.CompactIAddressObject.fromAddress(CHAIN), identityID: P.CompactIAddressObject.fromAddress(signer),
    signatureAsVch: Buffer.from(signDatahashOffline({ wif, signerIAddress: signer, datahashHex: challengeHash, blockHeight: 1_374_804, network: 'verustest' }), 'base64'),
  });
  return { challengeId, challengeHash, request: request.toBuffer().toString('base64'), expiresAt: new Date(Date.now() + 300_000).toISOString() };
}
